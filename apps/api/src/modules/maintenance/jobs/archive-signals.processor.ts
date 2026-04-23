import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../../common/prisma.service';
import { computeLevel } from '../../watch-sessions/utils/xp.util';

const RETENTION_DAYS = 90;

@Processor('maintenance')
export class ArchiveSignalsProcessor extends WorkerHost {
  private readonly logger = new Logger(ArchiveSignalsProcessor.name);

  constructor(private prisma: PrismaService) {
    super();
  }

  async process(job: Job): Promise<any> {
    if (job.name === 'signals:archive') return this.archiveSignals();
    if (job.name === 'signals:create_partitions') return this.createSignalPartitions();
    if (job.name === 'messages:archive') return this.archiveMessages();
    if (job.name === 'notifications:cleanup') return this.cleanupNotifications();
    if (job.name === 'stats:streak-check') return this.streakCheck();
  }

  private async archiveSignals() {
    const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400 * 1000);

    // Find partitions older than 90 days
    const partitions = await this.prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE tablename LIKE 'recommendation_signals_%'
        AND tablename ~ '^recommendation_signals_[0-9]{4}_[0-9]{2}$'
      ORDER BY tablename
    `;

    const detached: string[] = [];
    for (const { tablename } of partitions) {
      // Parse year/month from partition name: recommendation_signals_2026_01
      const parts = tablename.split('_');
      const year = parseInt(parts[parts.length - 2], 10);
      const month = parseInt(parts[parts.length - 1], 10);
      if (isNaN(year) || isNaN(month)) continue;

      const partitionEnd = new Date(year, month, 1); // first day of next month
      if (partitionEnd < cutoff) {
        const countRows = await this.prisma.$queryRawUnsafe<{ count: bigint }[]>(
          `SELECT COUNT(*) as count FROM ${tablename}`,
        );
        const count = Number(countRows[0]?.count ?? 0);
        await this.prisma.$executeRawUnsafe(
          `ALTER TABLE recommendation_signals DETACH PARTITION ${tablename}`,
        );
        detached.push(tablename);
        this.logger.log(`Detached partition ${tablename}, rows: ${count}`);
      }
    }

    return { detached, detached_count: detached.length };
  }

  private async createSignalPartitions() {
    const created: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const d = new Date();
      d.setMonth(d.getMonth() + i, 1);
      const year = d.getFullYear();
      const month = d.getMonth() + 1;
      await this.prisma.$executeRaw`SELECT create_signals_partition(${year}, ${month})`;
      created.push(`recommendation_signals_${year}_${String(month).padStart(2, '0')}`);
    }
    this.logger.log(`Created partitions: ${created.join(', ')}`);
    return { created };
  }

  private async archiveMessages() {
    const cutoffMonths = 12;
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - cutoffMonths, 1);

    const partitions = await this.prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE tablename LIKE 'messages_%'
        AND tablename ~ '^messages_[0-9]{4}_[0-9]{2}$'
      ORDER BY tablename
    `;

    const detached: string[] = [];
    for (const { tablename } of partitions) {
      const parts = tablename.split('_');
      const year = parseInt(parts[parts.length - 2], 10);
      const month = parseInt(parts[parts.length - 1], 10);
      if (isNaN(year) || isNaN(month)) continue;

      const partitionEnd = new Date(year, month, 1);
      if (partitionEnd < cutoff) {
        const countRows = await this.prisma.$queryRawUnsafe<{ count: bigint }[]>(
          `SELECT COUNT(*) as count FROM ${tablename}`,
        );
        const count = Number(countRows[0]?.count ?? 0);
        await this.prisma.$executeRawUnsafe(
          `ALTER TABLE messages DETACH PARTITION ${tablename}`,
        );
        detached.push(tablename);
        this.logger.log(`Detached messages partition ${tablename}, rows: ${count}`);
      }
    }

    return { detached, detached_count: detached.length };
  }

  private async cleanupNotifications() {
    const startMs = Date.now();
    let totalDeleted = 0;
    const BATCH_SIZE = 10000;

    // Delete in batches to avoid table lock
    while (true) {
      const result = await this.prisma.$executeRaw`
        DELETE FROM notifications
        WHERE id IN (
          SELECT id FROM notifications
          WHERE expires_at IS NOT NULL AND expires_at < now()
          LIMIT ${BATCH_SIZE}
        )
      `;
      totalDeleted += result;
      if (result < BATCH_SIZE) break;
    }

    const duration_ms = Date.now() - startMs;
    this.logger.log(JSON.stringify({
      job: 'notifications:cleanup',
      deleted: totalDeleted,
      duration_ms,
    }));
    return { deleted: totalDeleted, duration_ms };
  }

  private async streakCheck() {
    const STREAK_BONUS = 25;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yDate = yesterday.toISOString().slice(0, 10);

    // Users who had verified episodes yesterday
    const active = await this.prisma.$queryRaw<{ user_id: string }[]>`
      SELECT user_id FROM user_stats_daily
      WHERE date = ${yDate}::date AND episodes_verified > 0
    `;

    let bonusGiven = 0;
    for (const { user_id } of active) {
      // Count current streak (consecutive days ending yesterday)
      const streak = await this.prisma.$queryRaw<{ date: Date }[]>`
        SELECT date FROM user_stats_daily
        WHERE user_id = ${user_id}::uuid AND episodes_verified > 0
        ORDER BY date DESC LIMIT 365
      `;

      let streakDays = 0;
      const base = new Date(yDate);
      for (let i = 0; i < streak.length; i++) {
        const d = new Date(streak[i].date);
        d.setHours(0, 0, 0, 0);
        const expected = new Date(base.getTime() - i * 86400000);
        if (d.getTime() === expected.getTime()) streakDays++;
        else break;
      }

      if (streakDays > 0 && streakDays % 7 === 0) {
        const today = new Date().toISOString().slice(0, 10);
        await this.prisma.$executeRaw`
          INSERT INTO xp_logs (user_id, amount, reason)
          VALUES (${user_id}::uuid, ${STREAK_BONUS}, 'daily_streak')
        `;
        await this.prisma.$executeRaw`
          INSERT INTO user_levels (user_id, total_xp, level, updated_at)
          VALUES (${user_id}::uuid, ${STREAK_BONUS}, 1, now())
          ON CONFLICT (user_id) DO UPDATE SET
            total_xp   = user_levels.total_xp + ${STREAK_BONUS},
            updated_at = now()
        `;
        const lvlRows = await this.prisma.$queryRaw<{ total_xp: number }[]>`
          SELECT total_xp FROM user_levels WHERE user_id = ${user_id}::uuid
        `;
        if (lvlRows.length) {
          const level = computeLevel(lvlRows[0].total_xp).level;
          await this.prisma.$executeRaw`
            UPDATE user_levels SET level = ${level} WHERE user_id = ${user_id}::uuid
          `;
        }
        await this.prisma.$executeRaw`
          INSERT INTO user_stats_daily (user_id, date, xp_earned)
          VALUES (${user_id}::uuid, ${today}::date, ${STREAK_BONUS})
          ON CONFLICT (user_id, date) DO UPDATE SET
            xp_earned = user_stats_daily.xp_earned + ${STREAK_BONUS}
        `;
        bonusGiven++;
      }
    }

    this.logger.log(`streak-check: ${active.length} active users, ${bonusGiven} streak bonuses given`);
    return { active: active.length, bonusGiven };
  }
}
