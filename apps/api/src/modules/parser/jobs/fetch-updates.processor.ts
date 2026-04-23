import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, Job } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../../../common/redis.service';
import { ParserConfigService } from '../parser-config.service';
import { CircuitBreakerService } from '../circuit-breaker.service';
import { ProviderUnavailableError } from '../adapters/provider-adapter.interface';

export interface FetchUpdatesJobData {
  providerId: string;
}

@Processor('parser-fetch')
export class FetchUpdatesProcessor extends WorkerHost {
  private readonly logger = new Logger(FetchUpdatesProcessor.name);

  constructor(
    @InjectQueue('parser-process') private processQueue: Queue,
    private parserConfig: ParserConfigService,
    private circuitBreaker: CircuitBreakerService,
    private redis: RedisService,
    private config: ConfigService,
  ) {
    super();
  }

  async process(job: Job<FetchUpdatesJobData>): Promise<void> {
    const { providerId } = job.data;
    const adapter = this.parserConfig.getAdapter(providerId);
    if (!adapter) {
      this.logger.warn(`No adapter found for provider: ${providerId}`);
      return;
    }

    // Circuit open — skip completely, do NOT fail the job
    if (await this.circuitBreaker.isOpen(providerId)) {
      this.logger.log(`Circuit open for ${providerId}, skipping fetch`);
      return;
    }

    const lastSyncRaw = await this.redis.get(`parser:last_sync:${providerId}`);
    const since = lastSyncRaw ? new Date(lastSyncRaw) : new Date(Date.now() - 30 * 60 * 1000);

    let updates;
    try {
      updates = await adapter.fetchUpdates(since);
      await this.circuitBreaker.recordSuccess(providerId);
      await this.redis.set(`parser:last_sync:${providerId}`, new Date().toISOString());
    } catch (err: any) {
      const isUnavailable = err instanceof ProviderUnavailableError;
      this.logger.warn(
        `fetchUpdates failed for ${providerId}: ${err.message} (unavailable=${isUnavailable})`,
      );

      // Open circuit and send alert
      const opened = await this.circuitBreaker.recordFailure(providerId);
      if (opened) {
        await this.sendAlert(providerId, err.message);
      }

      // Do NOT throw — return gracefully so BullMQ doesn't retry
      return;
    }

    // Enqueue process jobs for each update
    for (const update of updates) {
      await this.processQueue.add(
        'process-anime',
        { providerId, externalId: update.externalId, changeType: update.changeType },
        {
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 },
          removeOnComplete: { count: 100 },
          removeOnFail: false,
        },
      );
    }

    this.logger.log(`${providerId}: fetched ${updates.length} updates`);
  }

  private async sendAlert(providerId: string, error: string) {
    const webhookUrl = this.config.get<string>('WEBHOOK_ALERT_URL');
    if (!webhookUrl) return;
    try {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ providerId, error, timestamp: new Date().toISOString() }),
      });
    } catch {
      this.logger.warn(`Failed to send alert to webhook`);
    }
  }
}
