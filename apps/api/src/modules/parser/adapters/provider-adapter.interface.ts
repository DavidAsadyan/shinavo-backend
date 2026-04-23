export interface ProviderAnimeUpdate {
  externalId: string;
  title: string;
  updatedAt: Date;
  changeType: 'new' | 'updated' | 'episode_added';
}

export interface ProviderAnimeDetails {
  externalId: string;
  title: string;
  titleEn?: string;
  titleOriginal?: string;
  description?: string;
  status: string;
  genres: number[];
  year?: number;
  season?: string | null;
  posterUrl?: string;
  externalIds?: Record<string, string | null>;
}

export interface ProviderEpisode {
  externalId: string;
  number: number;
  title?: string;
  durationSec?: number;
  // HLS streams (AniLibria)
  hlsUrlSd?: string | null;
  hlsUrlHd?: string | null;
  hlsUrlFhd?: string | null;
  previewUrl?: string | null;
  // Kodik
  kodikLink?: string | null;
  translationId?: number | null;
  translationName?: string | null;
}

export interface ProviderAdapter {
  readonly providerId: string;
  readonly rateLimit: number; // max req/sec
  fetchUpdates(since: Date): Promise<ProviderAnimeUpdate[]>;
  fetchAnimeDetails(externalId: string): Promise<ProviderAnimeDetails>;
  fetchEpisodes(externalId: string): Promise<ProviderEpisode[]>;
  resolveMediaUrl(episodeExternalId: string, quality: string): Promise<string>;
  healthCheck(): Promise<boolean>;
}

/** Thrown when a provider is unavailable; carries stale data if available */
export class ProviderUnavailableError extends Error {
  readonly code = 'PROVIDER_UNAVAILABLE';
  constructor(
    public readonly providerId: string,
    public readonly originalError: Error,
    public readonly staleData?: unknown,
    public readonly cachedAt?: Date,
  ) {
    super(`Provider ${providerId} is unavailable: ${originalError.message}`);
    this.name = 'ProviderUnavailableError';
  }
}
