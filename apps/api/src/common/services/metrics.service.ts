import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { RedisService } from '../redis.service';
import * as promClient from 'prom-client';

@Injectable()
export class MetricsService implements OnModuleInit {
  private readonly registry: promClient.Registry;

  // Gauges
  private readonly redisBufferSize: promClient.Gauge<string>;
  private readonly dbConnectionsActive: promClient.Gauge<string>;
  private readonly partitionRowsEstimate: promClient.Gauge<string>;

  // Histograms
  private readonly flushJobDuration: promClient.Histogram<string>;

  // Counters
  private readonly flushJobRecords: promClient.Counter<string>;
  private readonly notificationsDeleted: promClient.Counter<string>;

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {
    this.registry = new promClient.Registry();
    promClient.collectDefaultMetrics({ register: this.registry, prefix: 'shinavo_' });

    this.redisBufferSize = new promClient.Gauge({
      name: 'shinavo_redis_buffer_size',
      help: 'Current number of progress:buffer:* keys in Redis',
      registers: [this.registry],
    });

    this.dbConnectionsActive = new promClient.Gauge({
      name: 'shinavo_db_connections_active',
      help: 'Active connections to Postgres (pg_stat_activity)',
      registers: [this.registry],
    });

    this.partitionRowsEstimate = new promClient.Gauge({
      name: 'shinavo_partition_rows_estimate',
      help: 'Approximate row count for current signals partition',
      labelNames: ['table'],
      registers: [this.registry],
    });

    this.flushJobDuration = new promClient.Histogram({
      name: 'shinavo_flush_job_duration_ms',
      help: 'Duration of FlushProgressJob in milliseconds',
      buckets: [10, 50, 100, 250, 500, 1000, 2500, 5000],
      registers: [this.registry],
    });

    this.flushJobRecords = new promClient.Counter({
      name: 'shinavo_flush_job_records_total',
      help: 'Total number of progress records flushed to Postgres',
      registers: [this.registry],
    });

    this.notificationsDeleted = new promClient.Counter({
      name: 'shinavo_notifications_deleted_total',
      help: 'Total number of expired notifications deleted',
      registers: [this.registry],
    });
  }

  onModuleInit() {
    // Collect dynamic metrics every 30 seconds
    setInterval(() => this.collectDynamicMetrics(), 30_000);
  }

  private async collectDynamicMetrics() {
    try {
      // Redis buffer size — SCAN with COUNT (non-blocking)
      let cursor = '0';
      let bufferCount = 0;
      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', 'progress:buffer:*', 'COUNT', 500);
        cursor = next;
        bufferCount += keys.length;
      } while (cursor !== '0');
      this.redisBufferSize.set(bufferCount);
    } catch {}

    try {
      // DB active connections
      const rows = await this.prisma.$queryRaw<{ count: bigint }[]>`
        SELECT COUNT(*) AS count FROM pg_stat_activity
        WHERE state = 'active' AND datname = current_database()
      `;
      this.dbConnectionsActive.set(Number(rows[0]?.count ?? 0));
    } catch {}

    try {
      // Partition row estimates
      const partitions = await this.prisma.$queryRaw<{ relname: string; estimate: bigint }[]>`
        SELECT c.relname, c.reltuples::BIGINT AS estimate
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname LIKE 'recommendation_signals_%'
          AND c.relname ~ '^recommendation_signals_[0-9]{4}_[0-9]{2}$'
        ORDER BY c.relname DESC
        LIMIT 3
      `;
      for (const p of partitions) {
        this.partitionRowsEstimate.labels(p.relname).set(Number(p.estimate));
      }
    } catch {}
  }

  recordFlush(durationMs: number, records: number) {
    this.flushJobDuration.observe(durationMs);
    this.flushJobRecords.inc(records);
  }

  recordNotificationsDeleted(count: number) {
    this.notificationsDeleted.inc(count);
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }
}
