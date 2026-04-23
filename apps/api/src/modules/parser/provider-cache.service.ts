import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../common/redis.service';
import { PrismaService } from '../../common/prisma.service';
import { ProviderUnavailableError } from './adapters/provider-adapter.interface';

@Injectable()
export class ProviderCacheService {
  private readonly logger = new Logger(ProviderCacheService.name);

  private readonly ttls: {
    updates: number;
    details: number;
    episodes: number;
    media: number;
  };

  constructor(
    private redis: RedisService,
    private prisma: PrismaService,
    private config: ConfigService,
  ) {
    this.ttls = {
      updates: config.get<number>('PROVIDER_CACHE_UPDATES_TTL') ?? 21600,
      details: config.get<number>('PROVIDER_CACHE_DETAILS_TTL') ?? 86400,
      episodes: config.get<number>('PROVIDER_CACHE_EPISODES_TTL') ?? 43200,
      media: config.get<number>('PROVIDER_CACHE_MEDIA_TTL') ?? 14400,
    };
  }

  get ttl() {
    return this.ttls;
  }

  /**
   * Wraps an async provider call with multi-tier caching (Redis → Postgres → live).
   * On provider failure, returns stale data (throws ProviderUnavailableError with staleData if available).
   */
  async withCache<T>(
    providerId: string,
    cacheKey: string,
    ttlSec: number,
    fn: () => Promise<T>,
  ): Promise<T> {
    const redisKey = `provider:cache:${providerId}:${cacheKey}`;

    // 1. Redis cache hit
    try {
      const cached = await this.redis.get(redisKey);
      if (cached) {
        return JSON.parse(cached) as T;
      }
    } catch (err: any) {
      this.logger.warn(`Redis cache read error for ${redisKey}: ${err.message}`);
    }

    // 2. Postgres cache hit (not expired)
    try {
      const pgRow = await this.prisma.$queryRaw<
        { data: any; cached_at: Date }[]
      >`
        SELECT data, cached_at FROM provider_cache
        WHERE provider_id = ${providerId}
          AND cache_key = ${cacheKey}
          AND expires_at > NOW()
        LIMIT 1
      `;
      if (pgRow.length > 0) {
        const data = pgRow[0].data as T;
        // Restore to Redis
        await this.redis.set(redisKey, JSON.stringify(data), 'EX', ttlSec).catch(() => {});
        return data;
      }
    } catch (err: any) {
      this.logger.warn(`Postgres cache read error for ${providerId}/${cacheKey}: ${err.message}`);
    }

    // 3. Live fetch
    let result: T;
    try {
      result = await fn();
    } catch (originalError: any) {
      this.logger.warn(
        `Provider ${providerId} fetch failed for key ${cacheKey}: ${originalError.message}`,
      );

      // 4. Stale fallback — Postgres ignoring expires_at
      try {
        const staleRow = await this.prisma.$queryRaw<
          { data: any; cached_at: Date }[]
        >`
          SELECT data, cached_at FROM provider_cache
          WHERE provider_id = ${providerId} AND cache_key = ${cacheKey}
          ORDER BY cached_at DESC
          LIMIT 1
        `;
        if (staleRow.length > 0) {
          this.logger.warn(
            `Returning stale cache for ${providerId}/${cacheKey} (cached at ${staleRow[0].cached_at})`,
          );
          throw new ProviderUnavailableError(
            providerId,
            originalError,
            staleRow[0].data,
            staleRow[0].cached_at,
          );
        }
      } catch (err) {
        if (err instanceof ProviderUnavailableError) throw err;
        this.logger.warn(`Stale cache query failed: ${(err as any).message}`);
      }

      throw new ProviderUnavailableError(providerId, originalError);
    }

    // 5. Success — persist in Redis and Postgres
    const expiresAt = new Date(Date.now() + ttlSec * 1000);
    try {
      await this.redis.set(redisKey, JSON.stringify(result), 'EX', ttlSec);
    } catch (err: any) {
      this.logger.warn(`Redis cache write error: ${err.message}`);
    }
    try {
      await this.prisma.$executeRaw`
        INSERT INTO provider_cache (provider_id, cache_key, data, cached_at, expires_at)
        VALUES (${providerId}, ${cacheKey}, ${JSON.stringify(result)}::jsonb, NOW(), ${expiresAt})
        ON CONFLICT (provider_id, cache_key) DO UPDATE
          SET data = EXCLUDED.data, cached_at = NOW(), expires_at = EXCLUDED.expires_at
      `;
    } catch (err: any) {
      this.logger.warn(`Postgres cache write error: ${err.message}`);
    }

    return result;
  }

  /** Read from Redis only (no live fetch). Returns null if no valid cache. */
  async readRedisOnly(providerId: string, cacheKey: string): Promise<string | null> {
    const redisKey = `provider:cache:${providerId}:${cacheKey}`;
    return this.redis.get(redisKey);
  }

  /** Read stale data from Postgres regardless of expiry. Returns null if not found. */
  async readStaleFromPostgres(
    providerId: string,
    cacheKey: string,
  ): Promise<{ data: any; cachedAt: Date } | null> {
    try {
      const rows = await this.prisma.$queryRaw<{ data: any; cached_at: Date }[]>`
        SELECT data, cached_at FROM provider_cache
        WHERE provider_id = ${providerId} AND cache_key = ${cacheKey}
        ORDER BY cached_at DESC
        LIMIT 1
      `;
      if (rows.length === 0) return null;
      return { data: rows[0].data, cachedAt: rows[0].cached_at };
    } catch {
      return null;
    }
  }

  /** Count Redis keys for a provider (for status endpoint). */
  async countRedisKeys(providerId: string): Promise<number> {
    try {
      const keys = await this.redis.keys(`provider:cache:${providerId}:*`);
      return keys.length;
    } catch {
      return 0;
    }
  }

  /** Count Postgres rows for a provider. */
  async countPostgresRows(providerId: string): Promise<number> {
    try {
      const result = await this.prisma.$queryRaw<{ count: string }[]>`
        SELECT COUNT(*)::text AS count FROM provider_cache WHERE provider_id = ${providerId}
      `;
      return parseInt(result[0]?.count ?? '0', 10);
    } catch {
      return 0;
    }
  }

  /** Get oldest stale age in seconds (beyond expires_at). */
  async getOldestStaleSeconds(providerId: string): Promise<number> {
    try {
      const result = await this.prisma.$queryRaw<{ seconds: number }[]>`
        SELECT EXTRACT(EPOCH FROM (NOW() - MIN(expires_at)))::int AS seconds
        FROM provider_cache
        WHERE provider_id = ${providerId} AND expires_at < NOW()
      `;
      return result[0]?.seconds ?? 0;
    } catch {
      return 0;
    }
  }

  /** Purge entries older than 7 days beyond their expiry (daily cleanup). */
  async purgeOldEntries(): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        DELETE FROM provider_cache WHERE expires_at < NOW() - INTERVAL '7 days'
      `;
    } catch (err: any) {
      this.logger.warn(`Cache purge failed: ${err.message}`);
    }
  }
}
