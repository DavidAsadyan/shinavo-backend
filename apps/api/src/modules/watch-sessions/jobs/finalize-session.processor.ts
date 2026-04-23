import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../../common/prisma.service';
import { RedisService } from '../../../common/redis.service';
import { computeLevel, XP_PER_EPISODE, XP_PER_TITLE, XP_DAILY_LIMIT, VERIFIED_HOURLY_LIMIT } from '../utils/xp.util';

@Processor('sessions-finalize')
export class FinalizeSessionProcessor extends WorkerHost {
  private readonly logger = new Logger(FinalizeSessionProcessor.name);

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {
    super();
  }

  async process(job: Job<{ sessionId: string }>): Promise<any> {
    const { sessionId } = job.data;

    // 1. Fetch session
    const sessions = await this.prisma.$queryRaw<any[]>`
      SELECT * FROM watch_sessions
      WHERE id = ${sessionId}::uuid AND watch_status IN ('verified', 'manual')
    `;
    if (!sessions.length) {
      this.logger.warn(`FinalizeSession: session ${sessionId} not found or invalid status`);
      return { skipped: true };
    }
    const s = sessions[0];
    const userId: string = s.user_id;
    const episodeId: string = s.episode_id;
    const animeId: string = s.anime_id;

    // 2. Check episode_watch_status — idempotency
    const existing = await this.prisma.$queryRaw<{ status: string; xp_given: number }[]>`
      SELECT status, xp_given FROM episode_watch_status
      WHERE user_id = ${userId}::uuid AND episode_id = ${episodeId}::uuid
    `;
    if (existing.length && existing[0].status === 'verified') {
      this.logger.log(`FinalizeSession: ${episodeId} already verified for ${userId}, skipping`);
      return { skipped: true };
    }

    let baseXp = s.watch_status === 'verified' ? XP_PER_EPISODE : 0;

    // 3a. Anti-abuse: too many verified sessions in the last hour
    const recentCount = await this.prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM watch_sessions
      WHERE user_id = ${userId}::uuid
        AND started_at > now() - INTERVAL '1 hour'
        AND watch_status = 'verified'
    `;
    if (Number(recentCount[0].count) > VERIFIED_HOURLY_LIMIT) {
      this.logger.warn(`FinalizeSession: anti-abuse triggered for ${userId} — too many verified in 1h`);
      await this.prisma.$executeRaw`
        UPDATE watch_sessions SET watch_status = 'suspicious' WHERE id = ${sessionId}::uuid
      `;
      return { suspicious: true };
    }

    // 3b. Daily XP limit
    const today = new Date().toISOString().slice(0, 10);
    const dailyXpRows = await this.prisma.$queryRaw<{ sum: bigint | null }[]>`
      SELECT COALESCE(SUM(xp_earned), 0) AS sum FROM user_stats_daily
      WHERE user_id = ${userId}::uuid AND date = ${today}::date
    `;
    const dailyXp = Number(dailyXpRows[0]?.sum ?? 0);
    if (dailyXp >= XP_DAILY_LIMIT) baseXp = 0;

    // 4. Upsert episode_watch_status
    if (existing.length) {
      await this.prisma.$executeRaw`
        UPDATE episode_watch_status SET
          status    = ${s.watch_status},
          xp_given  = ${baseXp},
          session_id = ${sessionId}::uuid,
          watched_at = now()
        WHERE user_id = ${userId}::uuid AND episode_id = ${episodeId}::uuid
      `;
    } else {
      await this.prisma.$executeRaw`
        INSERT INTO episode_watch_status (user_id, episode_id, status, xp_given, session_id)
        VALUES (${userId}::uuid, ${episodeId}::uuid, ${s.watch_status}, ${baseXp}, ${sessionId}::uuid)
      `;
    }

    // Update session xp_given
    await this.prisma.$executeRaw`
      UPDATE watch_sessions SET xp_given = ${baseXp} WHERE id = ${sessionId}::uuid
    `;

    // 5-6. Award XP
    if (baseXp > 0) {
      await this.prisma.$executeRaw`
        INSERT INTO xp_logs (user_id, amount, reason, ref_id)
        VALUES (${userId}::uuid, ${baseXp}, 'episode_verified', ${episodeId}::uuid)
      `;

      // Upsert user_levels
      await this.prisma.$executeRaw`
        INSERT INTO user_levels (user_id, total_xp, level, updated_at)
        VALUES (${userId}::uuid, ${baseXp}, 1, now())
        ON CONFLICT (user_id) DO UPDATE SET
          total_xp   = user_levels.total_xp + ${baseXp},
          updated_at = now()
      `;
      const lvlRows = await this.prisma.$queryRaw<{ total_xp: number }[]>`
        SELECT total_xp FROM user_levels WHERE user_id = ${userId}::uuid
      `;
      if (lvlRows.length) {
        const { level } = computeLevel(lvlRows[0].total_xp);
        await this.prisma.$executeRaw`
          UPDATE user_levels SET level = ${level} WHERE user_id = ${userId}::uuid
        `;
      }
    }

    // 7. Upsert daily stats
    const watchedMin = s.watch_status === 'verified'
      ? Math.round((s.watched_sec_estimate ?? 0) / 60)
      : 0;
    const isVerified = s.watch_status === 'verified';

    await this.prisma.$executeRaw`
      INSERT INTO user_stats_daily (user_id, date, episodes_verified, episodes_manual, minutes_verified, xp_earned)
      VALUES (
        ${userId}::uuid,
        ${today}::date,
        ${isVerified ? 1 : 0},
        ${isVerified ? 0 : 1},
        ${watchedMin},
        ${baseXp}
      )
      ON CONFLICT (user_id, date) DO UPDATE SET
        episodes_verified = user_stats_daily.episodes_verified + ${isVerified ? 1 : 0},
        episodes_manual   = user_stats_daily.episodes_manual + ${isVerified ? 0 : 1},
        minutes_verified  = user_stats_daily.minutes_verified + ${watchedMin},
        xp_earned         = user_stats_daily.xp_earned + ${baseXp}
    `;

    // 8. Check title completion (85% episodes verified)
    const titleCheck = await this.prisma.$queryRaw<{ verified_count: bigint; episodes_count: number | null }[]>`
      SELECT
        COUNT(ews.episode_id) AS verified_count,
        a.episodes_count
      FROM episode_watch_status ews
      JOIN episodes e ON e.id = ews.episode_id
      JOIN releases r ON r.id = e.release_id
      JOIN anime a ON a.id = r.anime_id
      WHERE ews.user_id = ${userId}::uuid
        AND r.anime_id = ${animeId}::uuid
        AND ews.status = 'verified'
      GROUP BY a.episodes_count
    `;

    if (titleCheck.length) {
      const { verified_count, episodes_count } = titleCheck[0];
      const verifiedN = Number(verified_count);
      const totalN = episodes_count ?? 0;

      if (totalN > 0 && verifiedN >= Math.ceil(totalN * 0.85)) {
        // Check if bonus already given in last 30 days
        const alreadyGiven = await this.prisma.$queryRaw<{ count: bigint }[]>`
          SELECT COUNT(*) AS count FROM xp_logs
          WHERE user_id = ${userId}::uuid
            AND reason = 'title_completed'
            AND ref_id = ${animeId}::uuid
            AND created_at > now() - INTERVAL '30 days'
        `;
        if (Number(alreadyGiven[0].count) === 0) {
          await this.prisma.$executeRaw`
            INSERT INTO xp_logs (user_id, amount, reason, ref_id)
            VALUES (${userId}::uuid, ${XP_PER_TITLE}, 'title_completed', ${animeId}::uuid)
          `;
          // Update user_levels + daily stats with title bonus
          await this.prisma.$executeRaw`
            INSERT INTO user_levels (user_id, total_xp, level, updated_at)
            VALUES (${userId}::uuid, ${XP_PER_TITLE}, 1, now())
            ON CONFLICT (user_id) DO UPDATE SET
              total_xp   = user_levels.total_xp + ${XP_PER_TITLE},
              updated_at = now()
          `;
          const lvlRows2 = await this.prisma.$queryRaw<{ total_xp: number }[]>`
            SELECT total_xp FROM user_levels WHERE user_id = ${userId}::uuid
          `;
          if (lvlRows2.length) {
            const { level } = computeLevel(lvlRows2[0].total_xp);
            await this.prisma.$executeRaw`
              UPDATE user_levels SET level = ${level} WHERE user_id = ${userId}::uuid
            `;
          }
          await this.prisma.$executeRaw`
            UPDATE user_stats_daily SET xp_earned = xp_earned + ${XP_PER_TITLE}
            WHERE user_id = ${userId}::uuid AND date = ${today}::date
          `;
          this.logger.log(`Title completed bonus: ${XP_PER_TITLE} XP for ${userId}, anime ${animeId}`);
        }
      }
    }

    // Invalidate stats cache
    await this.redis.del(`stats:me:${userId}`);

    const finalDailyXp = dailyXp + baseXp;
    this.logger.log(JSON.stringify({
      job: 'sessions:finalize',
      sessionId,
      userId,
      xp_given: baseXp,
      status: s.watch_status,
      daily_xp_total: finalDailyXp,
    }));

    return { xp_given: baseXp, status: s.watch_status, daily_xp_total: finalDailyXp };
  }
}
