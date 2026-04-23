import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma.service';
import { createHmac } from 'crypto';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ParserConfigService } from '../parser/parser-config.service';
import { ProviderCacheService } from '../parser/provider-cache.service';
import { ProviderUnavailableError } from '../parser/adapters/provider-adapter.interface';

export interface StreamResult {
  url: string;
  stale?: boolean;
  warning?: string;
}

// Ordered by preference: dedicated → anilibria → kodik
const DEFAULT_FALLBACK_ORDER = ['dedicated', 'anilibria', 'kodik'];

@Injectable()
export class StreamService {
  private readonly logger = new Logger(StreamService.name);
  private mediaSecret: string;
  private mediaUrlTtl: number;
  private dedicatedServerUrl: string;
  private s3Client: S3Client;
  private s3Bucket: string;
  private fallbackOrder: string[];

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private parserConfig: ParserConfigService,
    private providerCache: ProviderCacheService,
  ) {
    this.mediaSecret = this.config.get<string>('media.secretKey')!;
    this.mediaUrlTtl = this.config.get<number>('media.urlTtl')!;
    this.dedicatedServerUrl = this.config.get<string>('media.dedicatedServerUrl')!;
    this.s3Bucket = this.config.get<string>('s3.bucket')!;

    const fallbackEnv = this.config.get<string>('PARSER_FALLBACK_ORDER') ?? '';
    this.fallbackOrder = fallbackEnv
      ? fallbackEnv.split(',').map((s) => s.trim())
      : DEFAULT_FALLBACK_ORDER;

    this.s3Client = new S3Client({
      endpoint: this.config.get<string>('s3.endpoint')!,
      region: this.config.get<string>('s3.region')!,
      credentials: {
        accessKeyId: this.config.get<string>('s3.accessKey')!,
        secretAccessKey: this.config.get<string>('s3.secretKey')!,
      },
      forcePathStyle: true,
    });
  }

  async getSignedUrl(episodeId: string, userId: string): Promise<StreamResult> {
    const episode = await this.prisma.episode.findUnique({
      where: { id: episodeId },
    });

    if (!episode) throw new NotFoundException('Episode not found');
    if (!episode.isAvailable) throw new NotFoundException('Episode is not available');

    switch (episode.mediaSource) {
      case 'dedicated':
        return { url: this.signDedicatedUrl(episode.mediaPath, userId) };

      case 's3':
        return { url: await this.signS3Url(episode.mediaPath) };

      case 'external':
        return this.resolveExternalUrl(episode, userId);

      default:
        throw new NotFoundException('Unknown media source');
    }
  }

  private async resolveExternalUrl(episode: any, userId: string): Promise<StreamResult> {
    // mediaPath format: 'external:{episodeExternalId}' or just '{episodeExternalId}'
    const rawPath = episode.mediaPath as string;
    const episodeExtId = rawPath.startsWith('external:')
      ? rawPath.slice('external:'.length)
      : rawPath;

    // Determine provider from episodeExternalId prefix
    const providerPrefix = episodeExtId.split(':')[0];
    const quality = '720p'; // default; could be from request query later

    // Try primary provider first
    const primaryResult = await this.tryProvider(providerPrefix, episodeExtId, quality);
    if (primaryResult) return primaryResult;

    // Primary failed — walk fallback chain
    for (const fallbackProvider of this.fallbackOrder) {
      if (fallbackProvider === 'dedicated' || fallbackProvider === providerPrefix) continue;

      const fallbackEpisodeId = await this.findFallbackEpisodeId(
        episode.id,
        fallbackProvider,
      );
      if (!fallbackEpisodeId) continue;

      const fallbackResult = await this.tryProvider(fallbackProvider, fallbackEpisodeId, quality);
      if (fallbackResult) return fallbackResult;
    }

    // All providers failed — 503
    throw new ServiceUnavailableException({
      code: 'MEDIA_TEMPORARILY_UNAVAILABLE',
      retry_after: 300,
    });
  }

  /**
   * Try to resolve media URL from a specific provider.
   * Returns StreamResult on success (including stale), null if completely unavailable.
   */
  private async tryProvider(
    providerPrefix: string,
    episodeExtId: string,
    quality: string,
  ): Promise<StreamResult | null> {
    const adapter = this.parserConfig.getAdapter(providerPrefix);
    if (!adapter) return null;

    try {
      // For Kodik: only use cache (iframe fetch is slow and must be done by BullMQ worker)
      if (providerPrefix === 'kodik') {
        const cacheKey = `media:${episodeExtId}:${quality}`;
        const cached = await this.providerCache.readRedisOnly(providerPrefix, cacheKey);
        if (cached) {
          return { url: JSON.parse(cached) };
        }
        // Check Postgres stale
        const stale = await this.providerCache.readStaleFromPostgres(providerPrefix, cacheKey);
        if (stale) {
          const staleAgeSeconds = Math.floor((Date.now() - stale.cachedAt.getTime()) / 1000);
          this.logger.warn({ episodeId: episodeExtId, provider: providerPrefix, stale_age_seconds: staleAgeSeconds }, 'Returning stale Kodik URL');
          return {
            url: typeof stale.data === 'string' ? stale.data : JSON.parse(stale.data),
            stale: true,
            warning: 'media_url_may_be_outdated',
          };
        }
        // No cache — Kodik URL not pre-computed yet by worker
        return null;
      }

      // AniLibria: OK to resolve on-demand
      const url = await adapter.resolveMediaUrl(episodeExtId, quality);
      return { url };
    } catch (err) {
      if (err instanceof ProviderUnavailableError) {
        if (err.staleData) {
          const staleUrl = typeof err.staleData === 'string'
            ? err.staleData
            : JSON.stringify(err.staleData);
          const staleAgeSeconds = err.cachedAt
            ? Math.floor((Date.now() - err.cachedAt.getTime()) / 1000)
            : 0;
          this.logger.warn({
            episodeId: episodeExtId,
            provider: providerPrefix,
            stale_age_seconds: staleAgeSeconds,
          }, 'Provider unavailable, returning stale media URL');
          return { url: staleUrl, stale: true, warning: 'media_url_may_be_outdated' };
        }
        return null;
      }
      this.logger.error(`Unexpected error resolving ${providerPrefix}:${episodeExtId}: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * Find an alternate episodeExternalId for the same anime episode from a different provider.
   */
  private async findFallbackEpisodeId(
    episodeId: string,
    targetProvider: string,
  ): Promise<string | null> {
    try {
      // Get current episode's number and animeId
      const ep = await this.prisma.episode.findUnique({
        where: { id: episodeId },
        select: {
          number: true,
          release: {
            select: {
              animeId: true,
            },
          },
        },
      });
      if (!ep) return null;

      // Find an episode with same number from a different release of the same anime by this provider
      const fallbackEp = await this.prisma.episode.findFirst({
        where: {
          number: ep.number,
          release: {
            animeId: ep.release.animeId,
            providerId: targetProvider,
          },
          mediaSource: 'external',
        },
        select: { mediaPath: true },
      });

      if (!fallbackEp) return null;
      const path = fallbackEp.mediaPath;
      return path.startsWith('external:') ? path.slice('external:'.length) : path;
    } catch {
      return null;
    }
  }

  private signDedicatedUrl(path: string, userId: string): string {
    const expires = Math.floor(Date.now() / 1000) + this.mediaUrlTtl;
    const payload = `${path}${expires}${userId}`;
    const token = createHmac('sha256', this.mediaSecret).update(payload).digest('hex');
    return `${this.dedicatedServerUrl}${path}?token=${token}&expires=${expires}&uid=${userId}`;
  }

  private async signS3Url(key: string): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.s3Bucket, Key: key });
    return getSignedUrl(this.s3Client, command, { expiresIn: this.mediaUrlTtl });
  }

  // Kept for backward-compat (legacy external proxy)
  private signExternalUrl(originalUrl: string, userId: string): string {
    const expires = Math.floor(Date.now() / 1000) + this.mediaUrlTtl;
    const payload = `${originalUrl}${expires}${userId}`;
    const token = createHmac('sha256', this.mediaSecret).update(payload).digest('hex');
    const encoded = Buffer.from(originalUrl).toString('base64url');
    return `${this.dedicatedServerUrl}/proxy/${encoded}?token=${token}&expires=${expires}&uid=${userId}`;
  }
}
