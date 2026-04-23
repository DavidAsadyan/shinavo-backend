import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { CircuitBreakerService } from './circuit-breaker.service';
import { ParserConfigService } from './parser-config.service';
import { ProviderCacheService } from './provider-cache.service';
import { RedisService } from '../../common/redis.service';

const FETCH_CRON = '*/30 * * * *'; // every 30 minutes

@Injectable()
export class ParserService implements OnModuleInit {
  private readonly logger = new Logger(ParserService.name);

  constructor(
    @InjectQueue('parser-fetch') private fetchQueue: Queue,
    @InjectQueue('parser-process') private processQueue: Queue,
    @InjectQueue('parser-dead') private deadQueue: Queue,
    private circuitBreaker: CircuitBreakerService,
    private parserConfig: ParserConfigService,
    private providerCache: ProviderCacheService,
    private redis: RedisService,
  ) {}

  async onModuleInit() {
    // Register repeatable fetch jobs for each active provider
    for (const adapter of this.parserConfig.getActiveAdapters()) {
      await this.fetchQueue.add(
        'fetch-updates',
        { providerId: adapter.providerId },
        {
          repeat: { pattern: FETCH_CRON },
          jobId: `fetch-updates-${adapter.providerId}`,
        },
      );
      this.logger.log(`Registered repeatable fetch job for ${adapter.providerId}`);
    }
  }

  async triggerFetch(providerId: string) {
    const adapter = this.parserConfig.getAdapter(providerId);
    if (!adapter) {
      throw new Error(`Unknown provider: ${providerId}`);
    }
    const job = await this.fetchQueue.add(
      'fetch-updates',
      { providerId },
      { removeOnComplete: true },
    );
    return { jobId: job.id, providerId };
  }

  async getStatus() {
    const [fetchWaiting, fetchActive, fetchFailed] = await Promise.all([
      this.fetchQueue.getWaitingCount(),
      this.fetchQueue.getActiveCount(),
      this.fetchQueue.getFailedCount(),
    ]);
    const [processWaiting, processActive, processFailed] = await Promise.all([
      this.processQueue.getWaitingCount(),
      this.processQueue.getActiveCount(),
      this.processQueue.getFailedCount(),
    ]);

    const providerIds = this.parserConfig.getActiveProviderIds();

    const circuits: Record<string, any> = {};
    const cacheStats: Record<string, any> = {};
    const lastSuccessfulSync: Record<string, string | null> = {};

    await Promise.all(
      providerIds.map(async (providerId) => {
        const [state, redisKeys, pgRows, oldestStale, lastSync] = await Promise.all([
          this.circuitBreaker.getCircuitState(providerId),
          this.providerCache.countRedisKeys(providerId),
          this.providerCache.countPostgresRows(providerId),
          this.providerCache.getOldestStaleSeconds(providerId),
          this.redis.get(`parser:last_sync:${providerId}`),
        ]);

        circuits[providerId] = {
          state: state.state,
          failures: state.failures,
          opened_at: state.opened_at ? new Date(state.opened_at).toISOString() : null,
        };

        cacheStats[providerId] = {
          redis_keys: redisKeys,
          postgres_rows: pgRows,
          oldest_stale_seconds: Math.max(0, oldestStale),
        };

        lastSuccessfulSync[providerId] = lastSync ?? null;
      }),
    );

    return {
      queues: {
        fetch: { waiting: fetchWaiting, active: fetchActive, failed: fetchFailed },
        process: { waiting: processWaiting, active: processActive, failed: processFailed },
      },
      circuits,
      cache_stats: cacheStats,
      last_successful_sync: lastSuccessfulSync,
    };
  }

  async getDeadJobs() {
    const jobs = await this.deadQueue.getJobs(['waiting', 'failed'], 0, 50);
    return jobs.map((j) => ({
      id: j.id,
      data: j.data,
      failedAt: j.processedOn,
    }));
  }

  async retryDeadJob(jobId: string) {
    const job = await this.deadQueue.getJob(jobId);
    if (!job) throw new Error('Job not found in dead letter queue');

    await this.processQueue.add('process-anime', job.data, {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
    });
    await job.remove();
    return { success: true, jobId };
  }
}
