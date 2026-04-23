import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../common/redis.service';
import type {
  ProviderAdapter,
  ProviderAnimeUpdate,
  ProviderAnimeDetails,
  ProviderEpisode,
} from './provider-adapter.interface';
import { ProviderCacheService } from '../provider-cache.service';

// AniLibria type string → our AnimeType enum
function mapType(typeStr: string): string {
  const t = typeStr?.toUpperCase() ?? '';
  if (t === 'MOVIE') return 'movie';
  if (t.startsWith('OVA')) return 'ova';
  if (t.startsWith('ONA')) return 'ona';
  if (t.startsWith('SPECIAL')) return 'special';
  return 'tv';
}

// AniLibria status string → our AnimeStatus enum
function mapStatus(statusStr: string): string {
  const s = (statusStr ?? '').toLowerCase();
  if (s.includes('онгоинг') || s.includes('ongoing') || s.includes('continuing')) return 'ongoing';
  if (s.includes('анонс') || s.includes('announced')) return 'announced';
  return 'released';
}

// AniLibria season string → our AnimeSeason enum
function mapSeason(seasonStr?: string): string | null {
  if (!seasonStr) return null;
  const s = (seasonStr ?? '').toLowerCase();
  if (s.includes('зима') || s.includes('winter')) return 'winter';
  if (s.includes('весна') || s.includes('spring')) return 'spring';
  if (s.includes('лето') || s.includes('summer')) return 'summer';
  if (s.includes('осень') || s.includes('fall') || s.includes('autumn')) return 'fall';
  return null;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms),
    ),
  ]);
}

@Injectable()
export class AniLibriaAdapter implements ProviderAdapter {
  readonly providerId = 'anilibria';
  readonly rateLimit = 5;

  private readonly logger = new Logger(AniLibriaAdapter.name);
  private readonly baseUrl: string;

  constructor(
    private config: ConfigService,
    private redis: RedisService,
    private cache: ProviderCacheService,
  ) {
    this.baseUrl =
      this.config.get<string>('ANILIBRIA_API_URL') ?? 'https://api.anilibria.tv/v3';
  }

  async healthCheck(): Promise<boolean> {
    try {
      const res = await withTimeout(
        fetch(`${this.baseUrl}/title?id=1`),
        5000,
      );
      return res.ok;
    } catch {
      return false;
    }
  }

  async fetchUpdates(since: Date): Promise<ProviderAnimeUpdate[]> {
    const sinceTs = Math.floor(since.getTime() / 1000);
    const cacheKey = `updates:${since.toISOString().slice(0, 10)}`;

    return this.cache.withCache(
      this.providerId,
      cacheKey,
      this.cache.ttl.updates,
      async () => {
        const res = await withTimeout(
          fetch(`${this.baseUrl}/title/updates?limit=50&since=${sinceTs}`),
          10000,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        const json: any = await res.json();
        const items: any[] = json.list ?? [];

        const updates: ProviderAnimeUpdate[] = [];
        for (const item of items) {
          // Detect episode_added by comparing with cached episode count
          const epCountKey = `anilibria:ep_count:${item.id}`;
          const lastEpCount = await this.redis.get(epCountKey);
          const currentEpCount = item.player?.episodes?.last ?? 0;
          let changeType: 'updated' | 'episode_added' | 'new' = 'updated';

          if (lastEpCount !== null && currentEpCount > parseInt(lastEpCount, 10)) {
            changeType = 'episode_added';
          }
          await this.redis.set(epCountKey, String(currentEpCount), 'EX', 86400 * 7);

          updates.push({
            externalId: String(item.id),
            title: item.names?.ru ?? item.names?.en ?? String(item.id),
            updatedAt: new Date((item.last_change ?? 0) * 1000),
            changeType,
          });
        }
        return updates;
      },
    );
  }

  async fetchAnimeDetails(externalId: string): Promise<ProviderAnimeDetails> {
    return this.cache.withCache(
      this.providerId,
      `details:${externalId}`,
      this.cache.ttl.details,
      async () => {
        const url = `${this.baseUrl}/title?id=${externalId}&filter=id,names,description,type,status,genres,season,posters,rating,player`;
        const res = await withTimeout(fetch(url), 10000);
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        const data: any = await res.json();

        return {
          externalId: String(data.id),
          title: data.names?.ru ?? data.names?.en ?? String(data.id),
          titleEn: data.names?.en ?? undefined,
          titleOriginal: data.names?.alternative ?? data.names?.en ?? undefined,
          description: data.description ?? undefined,
          status: mapStatus(data.status?.string ?? ''),
          year: data.season?.year ?? undefined,
          season: mapSeason(data.season?.string),
          posterUrl: data.posters?.original?.url ?? undefined,
          genres: [], // AniLibria returns string genres; no integer mapping defined
          externalIds: {
            anilibria_id: String(data.id),
            shikimori_id: data.franchises?.[0]?.releases?.[0]?.id?.toString() ?? null,
          },
        };
      },
    );
  }

  async fetchEpisodes(externalId: string): Promise<ProviderEpisode[]> {
    return this.cache.withCache(
      this.providerId,
      `episodes:${externalId}`,
      this.cache.ttl.episodes,
      async () => {
        const url = `${this.baseUrl}/title?id=${externalId}&filter=player`;
        const res = await withTimeout(fetch(url), 10000);
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        const data: any = await res.json();

        const episodeList: Record<string, any> = data.player?.list ?? {};
        return Object.values(episodeList).map((ep: any) => ({
          externalId: `anilibria:${externalId}:${ep.episode}`,
          number: ep.episode,
          title: ep.name ?? undefined,
          durationSec: undefined,
          hlsUrlSd: ep.hls?.sd ?? null,
          hlsUrlHd: ep.hls?.hd ?? null,
          hlsUrlFhd: ep.hls?.fhd ?? null,
          previewUrl: ep.preview ?? null,
        }));
      },
    );
  }

  async resolveMediaUrl(episodeExternalId: string, quality: string): Promise<string> {
    const cacheKey = `media:${episodeExternalId}:${quality}`;
    return this.cache.withCache(
      this.providerId,
      cacheKey,
      this.cache.ttl.media,
      async () => {
        // Parse: 'anilibria:{titleId}:{episodeNum}'
        const parts = episodeExternalId.split(':');
        if (parts.length < 3 || parts[0] !== 'anilibria') {
          throw new Error(`Invalid episode ID format: ${episodeExternalId}`);
        }
        const titleId = parts[1];
        const episodeNum = parseInt(parts[2], 10);

        const url = `${this.baseUrl}/title?id=${titleId}&filter=player`;
        const res = await withTimeout(fetch(url), 8000);
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
        const data: any = await res.json();

        const ep = (data.player?.list ?? {})[String(episodeNum)];
        if (!ep) throw new Error(`Episode ${episodeNum} not found in title ${titleId}`);

        // quality mapping: 480p→sd, 720p→hd, 1080p→fhd
        const qualityMap: Record<string, keyof typeof ep.hls> = {
          '480p': 'sd',
          '720p': 'hd',
          '1080p': 'fhd',
        };
        const hlsKey = qualityMap[quality] ?? 'hd';
        const hlsUrl =
          ep.hls?.[hlsKey] ??
          ep.hls?.fhd ??
          ep.hls?.hd ??
          ep.hls?.sd;

        if (!hlsUrl) throw new Error(`No HLS URL for episode ${episodeNum}`);
        return hlsUrl as string;
      },
    );
  }
}
