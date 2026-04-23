import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  ProviderAdapter,
  ProviderAnimeUpdate,
  ProviderAnimeDetails,
  ProviderEpisode,
} from './provider-adapter.interface';
import { ProviderCacheService } from '../provider-cache.service';

function mapKodikType(type: string): string {
  if (type === 'movie' || type === 'anime-movie') return 'movie';
  if (type === 'ova') return 'ova';
  return 'tv';
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms),
    ),
  ]);
}

/** POST helper for Kodik — form-encoded body, token masked in logs */
async function kodikPost(baseUrl: string, endpoint: string, params: Record<string, string | number | undefined>): Promise<any> {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) body.append(k, String(v));
  }
  const res = await fetch(`${baseUrl}/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`Kodik HTTP ${res.status}: ${res.statusText}`);
  return res.json();
}

@Injectable()
export class KodikAdapter implements ProviderAdapter {
  readonly providerId = 'kodik';
  readonly rateLimit = 3;

  private readonly logger = new Logger(KodikAdapter.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(
    private config: ConfigService,
    private cache: ProviderCacheService,
  ) {
    this.baseUrl = config.get<string>('KODIK_API_URL') ?? 'https://kodikapi.com';
    this.apiKey = config.get<string>('KODIK_API_KEY') ?? '';
  }

  private get token(): string {
    return this.apiKey;
  }

  async healthCheck(): Promise<boolean> {
    if (!this.apiKey) return false;
    try {
      const data = await withTimeout(
        kodikPost(this.baseUrl, 'list', { token: this.token, limit: 1, types: 'anime-serial' }),
        5000,
      );
      return (data.results?.length ?? 0) > 0;
    } catch {
      return false;
    }
  }

  async fetchUpdates(since: Date): Promise<ProviderAnimeUpdate[]> {
    if (!this.apiKey) return [];
    const cacheKey = `updates:${since.toISOString().slice(0, 10)}`;

    return this.cache.withCache(
      this.providerId,
      cacheKey,
      this.cache.ttl.updates,
      async () => {
        const data = await withTimeout(
          kodikPost(this.baseUrl, 'list', {
            token: this.token,
            limit: 100,
            types: 'anime,anime-serial',
            sort: 'updated_at',
            order: 'desc',
            with_material_data: 'false',
          }),
          10000,
        );

        const results: any[] = data.results ?? [];
        const sinceTs = Math.floor(since.getTime() / 1000);

        return results
          .filter((item: any) => (item.updated_at ?? 0) > sinceTs)
          .map((item: any) => ({
            externalId: item.shikimori_id ?? item.id,
            title: item.title ?? item.title_orig ?? String(item.id),
            updatedAt: new Date((item.updated_at ?? 0) * 1000),
            changeType: 'updated' as const,
          }));
      },
    );
  }

  async fetchAnimeDetails(externalId: string): Promise<ProviderAnimeDetails> {
    if (!this.apiKey) throw new Error('KODIK_API_KEY not configured');

    return this.cache.withCache(
      this.providerId,
      `details:${externalId}`,
      this.cache.ttl.details,
      async () => {
        const data = await withTimeout(
          kodikPost(this.baseUrl, 'search', {
            token: this.token,
            shikimori_id: externalId,
            with_material_data: 'true',
            limit: 1,
          }),
          10000,
        );

        const item = data.results?.[0];
        if (!item) throw new Error(`No results for shikimori_id=${externalId}`);
        const md = item.material_data ?? {};

        return {
          externalId: item.shikimori_id ?? externalId,
          title: md.title_ru ?? item.title ?? String(externalId),
          titleEn: md.title_en ?? undefined,
          titleOriginal: md.anime_title ?? undefined,
          description: md.description ?? undefined,
          status: (md.anime_status ?? '').toLowerCase() === 'ongoing' ? 'ongoing' : 'released',
          year: md.year ?? undefined,
          season: null,
          posterUrl: md.poster_url ?? item.screenshots?.[0] ?? undefined,
          genres: [],
          externalIds: {
            kodik_id: item.id ?? null,
            shikimori_id: item.shikimori_id ?? null,
            kinopoisk_id: item.kinopoisk_id ?? null,
          },
        };
      },
    );
  }

  async fetchEpisodes(externalId: string): Promise<ProviderEpisode[]> {
    if (!this.apiKey) throw new Error('KODIK_API_KEY not configured');

    return this.cache.withCache(
      this.providerId,
      `episodes:${externalId}`,
      this.cache.ttl.episodes,
      async () => {
        // First fetch to get available translations
        const data = await withTimeout(
          kodikPost(this.baseUrl, 'search', {
            token: this.token,
            shikimori_id: externalId,
            with_episodes: 'true',
            limit: 5,
          }),
          10000,
        );

        const results: any[] = data.results ?? [];
        if (results.length === 0) throw new Error(`No Kodik results for ${externalId}`);

        // Pick translation with most episodes
        let primaryTranslation = results[0];
        let maxEpisodes = 0;
        for (const item of results) {
          const epCount = Object.keys(item.seasons ?? {}).length ||
            (item.last_episode ?? 0);
          if (epCount > maxEpisodes) {
            maxEpisodes = epCount;
            primaryTranslation = item;
          }
        }

        const translationId = primaryTranslation.translation?.id;
        const translationName = primaryTranslation.translation?.title ?? 'Unknown';

        // Fetch with specific translation to get episode list
        const epData = await withTimeout(
          kodikPost(this.baseUrl, 'search', {
            token: this.token,
            shikimori_id: externalId,
            translation_id: translationId,
            with_episodes: 'true',
            limit: 1,
          }),
          10000,
        );

        const item = epData.results?.[0];
        if (!item) throw new Error(`No episode data for translation ${translationId}`);

        // Extract episode list from seasons
        const episodes: ProviderEpisode[] = [];
        const seasons = item.seasons ?? {};

        for (const [, season] of Object.entries(seasons) as any) {
          const eps = season.episodes ?? {};
          for (const [epNum] of Object.entries(eps)) {
            const num = parseInt(epNum, 10);
            episodes.push({
              externalId: `kodik:${externalId}:${num}:${translationId}`,
              number: num,
              title: undefined,
              durationSec: undefined,
              kodikLink: item.link ?? null,
              translationId: translationId ?? null,
              translationName,
            });
          }
        }

        // Sort by episode number
        episodes.sort((a, b) => a.number - b.number);
        return episodes;
      },
    );
  }

  async resolveMediaUrl(episodeExternalId: string, quality: string): Promise<string> {
    if (!this.apiKey) throw new Error('KODIK_API_KEY not configured');

    const cacheKey = `media:${episodeExternalId}:${quality}`;
    return this.cache.withCache(
      this.providerId,
      cacheKey,
      this.cache.ttl.media,
      async () => {
        // Parse: 'kodik:{shikimoriId}:{episodeNum}:{translationId}'
        const parts = episodeExternalId.split(':');
        if (parts.length < 4 || parts[0] !== 'kodik') {
          throw new Error(`Invalid Kodik episode ID: ${episodeExternalId}`);
        }
        const shikimoriId = parts[1];
        const episodeNum = parseInt(parts[2], 10);
        const translationId = parseInt(parts[3], 10);

        // Kodik quality mapping: max is 720
        const qualityMap: Record<string, number> = {
          '360p': 360,
          '480p': 480,
          '720p': 720,
          '1080p': 720, // Kodik max
        };
        const numQuality = qualityMap[quality] ?? 720;

        // Get iframe link for this episode+translation
        const epData = await withTimeout(
          kodikPost(this.baseUrl, 'search', {
            token: this.token,
            shikimori_id: shikimoriId,
            translation_id: translationId,
            with_episodes: 'true',
            limit: 1,
          }),
          10000,
        );

        const item = epData.results?.[0];
        if (!item) throw new Error(`No results for ${shikimoriId} translation ${translationId}`);

        // Find episode link in seasons
        let episodeLink: string | null = null;
        for (const [, season] of Object.entries(item.seasons ?? {}) as any) {
          const eps = season.episodes ?? {};
          if (eps[String(episodeNum)]) {
            episodeLink = eps[String(episodeNum)];
            break;
          }
        }

        if (!episodeLink) {
          // Fallback to item.link (series-level)
          episodeLink = item.link;
        }
        if (!episodeLink) throw new Error(`No iframe link for episode ${episodeNum}`);

        // Ensure the link is absolute
        const iframeUrl = episodeLink.startsWith('//') ? `https:${episodeLink}` : episodeLink;

        // Fetch iframe HTML and extract videoInfo
        const iframeRes = await withTimeout(
          fetch(iframeUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; ShinavoBot/1.0)',
              'Referer': 'https://kodikapi.com',
            },
          }),
          15000,
        );
        if (!iframeRes.ok) throw new Error(`Iframe fetch failed: HTTP ${iframeRes.status}`);
        const html = await iframeRes.text();

        // Extract videoInfo JSON from page JavaScript
        const match = html.match(/var\s+videoInfo\s*=\s*(\{[\s\S]*?\});/);
        if (!match) {
          throw new Error('Kodik: videoInfo not found in iframe HTML');
        }

        let videoInfo: any;
        try {
          videoInfo = JSON.parse(match[1]);
        } catch (parseErr) {
          throw new Error(`Kodik: failed to parse videoInfo JSON: ${(parseErr as Error).message}`);
        }

        const links = videoInfo?.links ?? {};
        // Try requested quality, then fallback to best available
        const qualityOrder = [numQuality, 720, 480, 360];
        let src: string | null = null;
        for (const q of qualityOrder) {
          const entry = links[String(q)]?.[0]?.src;
          if (entry) { src = entry; break; }
        }
        if (!src) throw new Error('Kodik: no video links found in videoInfo');

        // Add https: if protocol-relative
        return src.startsWith('//') ? `https:${src}` : src;
      },
    );
  }
}
