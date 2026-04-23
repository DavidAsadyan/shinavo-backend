import { Injectable, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { computeLevel, XP_DAILY_LIMIT } from '../watch-sessions/utils/xp.util';

const STATS_CACHE_TTL = 300; // 5 minutes

@Injectable()
export class StatsService {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {}

  async getMe(userId: string) {
    const cacheKey = `stats:me:${userId}`;
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch {}

    const [library, progress, xpData, today, streak] = await Promise.all([
      this.getLibraryStats(userId),
      this.getProgressStats(userId),
      this.getXpStats(userId),
      this.getTodayStats(userId),
      this.computeStreak(userId),
    ]);

    const result = { library, progress, xp: xpData, today, streak };

    try {
      await this.redis.set(cacheKey, JSON.stringify(result), 'EX', STATS_CACHE_TTL);
    } catch {}

    return result;
  }

  private async getLibraryStats(userId: string) {
    const rows = await this.prisma.$queryRaw<{ status: string; count: bigint }[]>`
      SELECT status::text, COUNT(*) AS count
      FROM user_lists
      WHERE user_id = ${userId}::uuid
      GROUP BY status
    `;
    const map: Record<string, number> = {};
    for (const r of rows) map[r.status] = Number(r.count);
    const watching   = map['watching']   ?? 0;
    const planned    = map['planned']    ?? 0;
    const completed  = map['completed']  ?? 0;
    const on_hold    = map['on_hold']    ?? 0;
    const dropped    = map['dropped']    ?? 0;
    return { watching, planned, completed, on_hold, dropped, total: watching + planned + completed + on_hold + dropped };
  }

  private async getProgressStats(userId: string) {
    const [episodeRows, titleRows] = await Promise.all([
      this.prisma.$queryRaw<{ status: string; count: bigint; total_min: bigint }[]>`
        SELECT ews.status,
               COUNT(*) AS count,
               COALESCE(SUM(e.duration_sec), 0) / 60 AS total_min
        FROM episode_watch_status ews
        JOIN episodes e ON e.id = ews.episode_id
        WHERE ews.user_id = ${userId}::uuid
        GROUP BY ews.status
      `,
      this.prisma.$queryRaw<{ count: bigint }[]>`
        SELECT COUNT(DISTINCT ref_id) AS count
        FROM xp_logs
        WHERE user_id = ${userId}::uuid AND reason = 'title_completed'
      `,
    ]);

    let eps_verified = 0, eps_manual = 0, min_verified = 0;
    for (const r of episodeRows) {
      if (r.status === 'verified') { eps_verified = Number(r.count); min_verified = Number(r.total_min); }
      if (r.status === 'manual')   { eps_manual   = Number(r.count); }
    }

    return {
      episodes_verified: eps_verified,
      episodes_manual:   eps_manual,
      episodes_total:    eps_verified + eps_manual,
      hours_verified:    Math.round((min_verified / 60) * 10) / 10,
      hours_manual:      0,
      titles_completed:  Number(titleRows[0]?.count ?? 0),
    };
  }

  private async getXpStats(userId: string) {
    const rows = await this.prisma.$queryRaw<{ total_xp: number; level: number }[]>`
      SELECT total_xp, level FROM user_levels WHERE user_id = ${userId}::uuid
    `;
    const totalXp = rows[0]?.total_xp ?? 0;
    const { level, nextThreshold } = computeLevel(totalXp);
    return {
      total:              totalXp,
      level,
      xp_to_next_level:  nextThreshold - totalXp,
      xp_for_next_level: nextThreshold,
    };
  }

  private async getTodayStats(userId: string) {
    const today = new Date().toISOString().slice(0, 10);
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT episodes_verified, minutes_verified, xp_earned
      FROM user_stats_daily
      WHERE user_id = ${userId}::uuid AND date = ${today}::date
    `;
    const r = rows[0];
    const xp_earned = Number(r?.xp_earned ?? 0);
    return {
      episodes_verified:   Number(r?.episodes_verified ?? 0),
      minutes_verified:    Number(r?.minutes_verified  ?? 0),
      xp_earned,
      xp_daily_limit:      XP_DAILY_LIMIT,
      xp_remaining_today:  Math.max(0, XP_DAILY_LIMIT - xp_earned),
    };
  }

  async computeStreak(userId: string) {
    const rows = await this.prisma.$queryRaw<{ date: Date }[]>`
      SELECT date FROM user_stats_daily
      WHERE user_id = ${userId}::uuid AND episodes_verified > 0
      ORDER BY date DESC LIMIT 365
    `;
    if (!rows.length) return { current_days: 0, longest_days: 0 };

    const today = new Date(); today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);

    const dates = rows.map((r) => { const d = new Date(r.date); d.setHours(0, 0, 0, 0); return d; });

    // Current streak
    let currentDays = 0;
    const anchor = dates[0].getTime();
    if (anchor === today.getTime() || anchor === yesterday.getTime()) {
      currentDays = 1;
      for (let i = 1; i < dates.length; i++) {
        const expected = new Date(dates[0].getTime() - i * 86400000);
        if (dates[i].getTime() === expected.getTime()) currentDays++;
        else break;
      }
    }

    // Longest streak
    let longest = 1, run = 1;
    for (let i = 1; i < dates.length; i++) {
      const diff = (dates[i - 1].getTime() - dates[i].getTime()) / 86400000;
      if (diff === 1) { run++; longest = Math.max(longest, run); }
      else run = 1;
    }
    longest = Math.max(longest, currentDays);

    return { current_days: currentDays, longest_days: longest };
  }

  async getHistory(userId: string, days: number) {
    const cappedDays = Math.min(days, 365);
    return this.prisma.$queryRaw<any[]>`
      SELECT date, episodes_verified, episodes_manual, minutes_verified, xp_earned
      FROM user_stats_daily
      WHERE user_id = ${userId}::uuid
        AND date >= CURRENT_DATE - ${cappedDays}::int
      ORDER BY date ASC
    `;
  }

  async getXpLog(userId: string, cursor?: string, limit = 20) {
    const take = Math.min(limit, 50);
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT id, amount, reason, ref_id, created_at
      FROM xp_logs
      WHERE user_id = ${userId}::uuid
        ${cursor ? this.prisma.$queryRaw`AND created_at < ${new Date(cursor)}::timestamptz` : this.prisma.$queryRaw``}
      ORDER BY created_at DESC
      LIMIT ${take + 1}
    `;
    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    return {
      items,
      cursor: hasMore ? items[items.length - 1].created_at.toISOString() : null,
      hasMore,
    };
  }

  async getPublicStats(username: string, viewerId?: string) {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true, profile: { select: { isPublic: true } } },
    });
    if (!user || !user.profile) throw new NotFoundException('Пользователь не найден');

    const isOwner = viewerId === user.id;
    if (!user.profile.isPublic && !isOwner) {
      throw new ForbiddenException('Профиль приватный');
    }

    const [library, progress, xpData] = await Promise.all([
      this.getLibraryStats(user.id),
      this.getProgressStats(user.id),
      this.getXpStats(user.id),
    ]);

    return {
      library,
      episodes_verified: progress.episodes_verified,
      hours_verified:    progress.hours_verified,
      titles_completed:  progress.titles_completed,
      level:             xpData.level,
    };
  }
}
