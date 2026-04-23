import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { WatchProgressService, PROGRESS_BUFFER_PREFIX } from '../watch-progress.service';
import { RedisService } from '../../../common/redis.service';

const LAST_FLUSH_KEY = 'progress:last_flush_at';

interface BufferedProgress {
  userId: string;
  episodeId: string;
  position_sec: number;
  duration_sec: number;
  completed: boolean;
  updated_at: number;
}

@Processor('progress-flush')
export class FlushProgressProcessor extends WorkerHost {
  private readonly logger = new Logger(FlushProgressProcessor.name);

  constructor(
    private redis: RedisService,
    private progressService: WatchProgressService,
    private eventEmitter: EventEmitter2,
  ) {
    super();
  }

  async process(_job: Job): Promise<{ flushed: number; scanned: number; duration_ms: number; errors: string[] }> {
    const startMs = Date.now();
    const batch: BufferedProgress[] = [];
    const errors: string[] = [];
    let scanned = 0;
    let cursor = '0';

    // SCAN iteratively — never use KEYS *
    do {
      const [nextCursor, keys] = await this.redis.scan(cursor, 'MATCH', `${PROGRESS_BUFFER_PREFIX}*`, 'COUNT', 500);
      cursor = nextCursor;
      scanned += keys.length;

      for (const key of keys) {
        const raw = await this.redis.get(key);
        if (!raw) continue;

        // Key format: progress:buffer:{userId}:{episodeId}
        const suffix = key.slice(PROGRESS_BUFFER_PREFIX.length);
        const colonIdx = suffix.indexOf(':');
        if (colonIdx === -1) continue;

        const userId = suffix.slice(0, colonIdx);
        const episodeId = suffix.slice(colonIdx + 1);

        try {
          const parsed = JSON.parse(raw);
          batch.push({ userId, episodeId, ...parsed });
        } catch {
          errors.push(`parse error for key ${key}`);
        }
      }
    } while (cursor !== '0');

    if (!batch.length) {
      return { flushed: 0, scanned, duration_ms: Date.now() - startMs, errors };
    }

    // Batch upsert to Postgres
    const successKeys: string[] = [];
    const completedRecords: BufferedProgress[] = [];

    for (const record of batch) {
      try {
        await this.progressService.upsertToPostgres(
          record.userId,
          record.episodeId,
          record.position_sec,
          record.duration_sec,
          record.completed,
          new Date(record.updated_at),
        );
        successKeys.push(`${PROGRESS_BUFFER_PREFIX}${record.userId}:${record.episodeId}`);
        if (record.completed) completedRecords.push(record);
      } catch (err: any) {
        errors.push(`upsert userId=${record.userId} episodeId=${record.episodeId}: ${err.message?.slice(0, 100)}`);
      }
    }

    // UNLINK (async delete) successfully flushed keys
    if (successKeys.length > 0) {
      await this.redis.unlink(...successKeys);
    }

    // Record last flush timestamp for health endpoint
    await this.redis.set(LAST_FLUSH_KEY, Date.now().toString(), 'EX', 3600);

    // Emit events for completed episodes
    for (const rec of completedRecords) {
      this.eventEmitter.emit('watch.progress.flushed', {
        userId: rec.userId,
        episodeId: rec.episodeId,
        completed: true,
      });
    }

    const duration_ms = Date.now() - startMs;
    this.logger.log(JSON.stringify({
      job: 'progress:flush',
      flushed: successKeys.length,
      redis_keys_scanned: scanned,
      duration_ms,
      errors,
    }));

    return { flushed: successKeys.length, scanned, duration_ms, errors };
  }
}
