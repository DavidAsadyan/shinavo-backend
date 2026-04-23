import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { HeartbeatDto } from './dto/heartbeat.dto';
import { StartSessionDto } from './dto/start-session.dto';
import { ManualMarkDto } from './dto/manual-mark.dto';
import {
  computeConfidence,
  computeLevel,
  confidenceToStatus,
} from './utils/xp.util';

const VALID_RATES = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];
const MANUAL_DAILY_LIMIT = 20;
const IMPORT_DAILY_LIMIT = 50;

@Injectable()
export class WatchSessionsService {

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
    @InjectQueue('sessions-finalize') private finalizeQueue: Queue,
  ) {}

  async startSession(userId: string, dto: StartSessionDto) {
    // Validate episode exists, get anime_id
    const episode = await this.prisma.$queryRaw<{ id: string; anime_id: string; duration_sec: number | null }[]>`
      SELECT e.id, r.anime_id, e.duration_sec
      FROM episodes e
      JOIN releases r ON r.id = e.release_id
      WHERE e.id = ${dto.episode_id}::uuid
    `;
    if (!episode.length) throw new NotFoundException('Episode not found');
    const ep = episode[0];

    // Close any existing in_progress session for this user+episode
    await this.prisma.$executeRaw`
      UPDATE watch_sessions
      SET ended_at = now(), watch_status = 'tracked'
      WHERE user_id = ${userId}::uuid
        AND episode_id = ${dto.episode_id}::uuid
        AND watch_status = 'in_progress'
    `;

    // Create new session
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO watch_sessions (user_id, anime_id, episode_id, duration_sec, source_provider)
      VALUES (
        ${userId}::uuid,
        ${ep.anime_id}::uuid,
        ${dto.episode_id}::uuid,
        ${ep.duration_sec ?? null},
        ${dto.source_provider ?? null}
      )
      RETURNING id
    `;

    return { session_id: rows[0].id };
  }

  async heartbeat(sessionId: string, userId: string, dto: HeartbeatDto) {
    // Validate playback_rate
    const nearestRate = VALID_RATES.reduce((prev, curr) =>
      Math.abs(curr - dto.playback_rate) < Math.abs(prev - dto.playback_rate) ? curr : prev,
    );
    if (Math.abs(nearestRate - dto.playback_rate) > 0.05) {
      throw new BadRequestException('Invalid playback_rate');
    }

    // Cap interval
    const intervalSec = Math.min(dto.interval_sec, 30);

    // Validate current_time_sec
    if (dto.current_time_sec > dto.duration_sec) {
      // ignore invalid position — just use duration as max
      dto.current_time_sec = dto.duration_sec;
    }

    // Fetch current session
    const sessions = await this.prisma.$queryRaw<any[]>`
      SELECT * FROM watch_sessions
      WHERE id = ${sessionId}::uuid
        AND user_id = ${userId}::uuid
        AND watch_status = 'in_progress'
    `;
    if (!sessions.length) throw new NotFoundException('Session not found or already ended');
    const s = sessions[0];

    // Compute new values
    const newMaxPos = Math.max(s.max_position_sec, dto.current_time_sec);
    const durSec = s.duration_sec ?? dto.duration_sec;

    const shouldCount = !dto.paused && dto.tab_visible && dto.playback_rate <= 2.0;
    const newWatched = Math.min(
      s.watched_sec_estimate + (shouldCount ? intervalSec : 0),
      durSec ?? Number.MAX_SAFE_INTEGER,
    );

    const hbCount = s.heartbeat_count;
    const newTabRatio = (parseFloat(s.tab_active_ratio) * hbCount + (dto.tab_visible ? 1 : 0)) / (hbCount + 1);

    // Compute confidence
    const snap = {
      max_position_sec: newMaxPos,
      duration_sec: durSec,
      watched_sec_estimate: newWatched,
      ended_normally: s.ended_normally || dto.ended,
      tab_active_ratio: newTabRatio,
      playback_rate: nearestRate,
      seek_forward_sec: s.seek_forward_sec,
      started_at: new Date(s.started_at),
    };
    const confidence = computeConfidence(snap);
    const newStatus = confidenceToStatus(confidence);
    const wasVerified = s.watch_status === 'verified';

    // Update session
    await this.prisma.$executeRaw`
      UPDATE watch_sessions SET
        max_position_sec    = ${newMaxPos},
        watched_sec_estimate = ${newWatched},
        heartbeat_count     = heartbeat_count + 1,
        tab_active_ratio    = ${newTabRatio},
        ended_normally      = ${s.ended_normally || dto.ended},
        playback_rate       = ${nearestRate},
        duration_sec        = COALESCE(duration_sec, ${dto.duration_sec}),
        confidence_score    = ${confidence},
        watch_status        = ${newStatus},
        ended_at            = CASE WHEN ${dto.ended} THEN now() ELSE ended_at END
      WHERE id = ${sessionId}::uuid
    `;

    // Update watch_progress (Redis buffered)
    const completed = dto.current_time_sec >= dto.duration_sec * 0.95;
    try {
      const key = `progress:buffer:${userId}:${s.episode_id}`;
      await this.redis.set(key, JSON.stringify({
        position_sec: dto.current_time_sec,
        duration_sec: dto.duration_sec,
        completed,
        updated_at: Date.now(),
      }), 'EX', 3600);
    } catch {
      await this.prisma.$executeRaw`
        INSERT INTO watch_progress (id, user_id, episode_id, position_sec, duration_sec, completed, updated_at)
        VALUES (gen_random_uuid(), ${userId}::uuid, ${s.episode_id}::uuid, ${dto.current_time_sec}, ${dto.duration_sec}, ${completed}, now())
        ON CONFLICT (user_id, episode_id) DO UPDATE SET
          position_sec = EXCLUDED.position_sec,
          duration_sec = EXCLUDED.duration_sec,
          completed    = EXCLUDED.completed,
          updated_at   = now()
        WHERE EXCLUDED.updated_at > watch_progress.updated_at
      `;
    }

    // Enqueue finalize if newly verified
    if (newStatus === 'verified' && !wasVerified) {
      await this.finalizeQueue.add('finalize', { sessionId }, {
        removeOnComplete: 10,
        removeOnFail: 20,
      });
    }

    return { confidence_score: confidence, watch_status: newStatus, position_sec: dto.current_time_sec };
  }

  async endSession(sessionId: string, userId: string) {
    const sessions = await this.prisma.$queryRaw<any[]>`
      SELECT * FROM watch_sessions
      WHERE id = ${sessionId}::uuid AND user_id = ${userId}::uuid
        AND watch_status IN ('in_progress', 'tracked', 'verified')
    `;
    if (!sessions.length) throw new NotFoundException('Session not found');
    const s = sessions[0];

    const snap = {
      max_position_sec: s.max_position_sec,
      duration_sec: s.duration_sec,
      watched_sec_estimate: s.watched_sec_estimate,
      ended_normally: true,
      tab_active_ratio: parseFloat(s.tab_active_ratio),
      playback_rate: parseFloat(s.playback_rate),
      seek_forward_sec: s.seek_forward_sec,
      started_at: new Date(s.started_at),
    };

    const confidence = computeConfidence(snap);
    const finalStatus = s.watch_status === 'verified'
      ? 'verified'
      : confidenceToStatus(confidence);

    await this.prisma.$executeRaw`
      UPDATE watch_sessions SET
        ended_at         = now(),
        ended_normally   = true,
        confidence_score = ${confidence},
        watch_status     = ${finalStatus}
      WHERE id = ${sessionId}::uuid
    `;

    if (finalStatus === 'verified' && s.watch_status !== 'verified') {
      await this.finalizeQueue.add('finalize', { sessionId }, {
        removeOnComplete: 10,
        removeOnFail: 20,
      });
    }

    return {
      watch_status: finalStatus,
      confidence_score: confidence,
      xp_given: finalStatus === 'verified' ? 5 : 0,
    };
  }

  async manualMark(userId: string, dto: ManualMarkDto) {
    // Rate limit check
    const limitKey = `manual:${dto.source}:${userId}`;
    const dailyLimit = dto.source === 'import' ? IMPORT_DAILY_LIMIT : MANUAL_DAILY_LIMIT;

    const current = await this.redis.get(limitKey);
    const count = current ? parseInt(current, 10) : 0;
    if (count >= dailyLimit) {
      throw new HttpException(
        { code: 'DAILY_MANUAL_LIMIT', message: 'Превышен дневной лимит ручных отметок' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // Check for existing status
    const existing = await this.prisma.$queryRaw<any[]>`
      SELECT status FROM episode_watch_status
      WHERE user_id = ${userId}::uuid AND episode_id = ${dto.episode_id}::uuid
    `;
    if (existing.length) {
      throw new ConflictException({
        code: 'ALREADY_WATCHED',
        current_status: existing[0].status,
      });
    }

    // Validate episode exists, get anime_id
    const episode = await this.prisma.$queryRaw<{ anime_id: string }[]>`
      SELECT r.anime_id FROM episodes e
      JOIN releases r ON r.id = e.release_id
      WHERE e.id = ${dto.episode_id}::uuid
    `;
    if (!episode.length) throw new NotFoundException('Episode not found');

    // Create session record
    const sessionRows = await this.prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO watch_sessions (user_id, anime_id, episode_id, source_provider, watch_status, confidence_score, ended_at)
      VALUES (
        ${userId}::uuid,
        ${episode[0].anime_id}::uuid,
        ${dto.episode_id}::uuid,
        ${dto.source},
        'manual',
        0,
        now()
      )
      RETURNING id
    `;
    const sessionId = sessionRows[0].id;

    // Insert episode_watch_status
    await this.prisma.$executeRaw`
      INSERT INTO episode_watch_status (user_id, episode_id, status, xp_given, session_id)
      VALUES (${userId}::uuid, ${dto.episode_id}::uuid, 'manual', 0, ${sessionId}::uuid)
    `;

    // Update watch_progress as completed
    await this.prisma.$executeRaw`
      INSERT INTO watch_progress (id, user_id, episode_id, position_sec, duration_sec, completed, updated_at)
      SELECT gen_random_uuid(), ${userId}::uuid, e.id, COALESCE(e.duration_sec, 0), COALESCE(e.duration_sec, 0), true, now()
      FROM episodes e WHERE e.id = ${dto.episode_id}::uuid
      ON CONFLICT (user_id, episode_id) DO UPDATE SET
        completed  = true,
        updated_at = now()
    `;

    // Upsert daily stats
    const today = new Date().toISOString().slice(0, 10);
    await this.prisma.$executeRaw`
      INSERT INTO user_stats_daily (user_id, date, episodes_manual)
      VALUES (${userId}::uuid, ${today}::date, 1)
      ON CONFLICT (user_id, date) DO UPDATE SET
        episodes_manual = user_stats_daily.episodes_manual + 1
    `;

    // Increment rate limit counter
    const pipe = this.redis.pipeline();
    pipe.incr(limitKey);
    pipe.expire(limitKey, 86400);
    await pipe.exec();

    // Invalidate stats cache
    await this.redis.del(`stats:me:${userId}`);

    return {
      status: 'manual',
      xp_given: 0,
      message: 'Серия отмечена. XP начисляется только за просмотр через плеер.',
    };
  }

  async deleteManualMark(userId: string, episodeId: string) {
    const existing = await this.prisma.$queryRaw<{ xp_given: number }[]>`
      SELECT xp_given FROM episode_watch_status
      WHERE user_id = ${userId}::uuid AND episode_id = ${episodeId}::uuid
    `;
    if (!existing.length) throw new NotFoundException('Watch status not found');

    const xpGiven = existing[0].xp_given;

    await this.prisma.$executeRaw`
      DELETE FROM episode_watch_status
      WHERE user_id = ${userId}::uuid AND episode_id = ${episodeId}::uuid
    `;

    if (xpGiven > 0) {
      await this.prisma.$executeRaw`
        INSERT INTO xp_logs (user_id, amount, reason, ref_id)
        VALUES (${userId}::uuid, ${-xpGiven}, 'unmark_episode', ${episodeId}::uuid)
      `;
      // Update user level
      const levelRows = await this.prisma.$queryRaw<{ total_xp: number }[]>`
        UPDATE user_levels SET
          total_xp   = GREATEST(0, total_xp - ${xpGiven}),
          updated_at = now()
        WHERE user_id = ${userId}::uuid
        RETURNING total_xp
      `;
      if (levelRows.length) {
        const { level } = computeLevel(levelRows[0].total_xp);
        await this.prisma.$executeRaw`
          UPDATE user_levels SET level = ${level} WHERE user_id = ${userId}::uuid
        `;
      }
    }

    await this.redis.del(`stats:me:${userId}`);
    return { success: true };
  }
}
