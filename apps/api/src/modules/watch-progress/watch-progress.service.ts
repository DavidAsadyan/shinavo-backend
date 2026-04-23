import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { UpdateProgressDto } from './dto/update-progress.dto';

export const PROGRESS_BUFFER_PREFIX = 'progress:buffer:';
export const PROGRESS_BUFFER_TTL = 3600; // 1 hour

@Injectable()
export class WatchProgressService {
  private readonly logger = new Logger(WatchProgressService.name);

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
    private eventEmitter: EventEmitter2,
  ) {}

  async upsert(userId: string, episodeId: string, dto: UpdateProgressDto) {
    // Validate episode exists
    const episode = await this.prisma.episode.findUnique({
      where: { id: episodeId },
      select: { id: true },
    });
    if (!episode) throw new NotFoundException('Episode not found');

    const completed = dto.positionSec / dto.durationSec > 0.9;
    const payload = JSON.stringify({
      position_sec: dto.positionSec,
      duration_sec: dto.durationSec,
      completed,
      updated_at: Date.now(),
    });

    try {
      // Step A: write to Redis buffer (< 1ms)
      const key = `${PROGRESS_BUFFER_PREFIX}${userId}:${episodeId}`;
      await this.redis.set(key, payload, 'EX', PROGRESS_BUFFER_TTL);
    } catch (err: any) {
      // Fallback: write directly to Postgres if Redis is unavailable
      this.logger.warn(`Redis unavailable, falling back to Postgres: ${err.message}`);
      await this.upsertToPostgres(userId, episodeId, dto.positionSec, dto.durationSec, completed);
    }

    this.eventEmitter.emit('watch.progress.updated', {
      userId,
      episodeId,
      positionSec: dto.positionSec,
      durationSec: dto.durationSec,
      completed,
    });

    return {
      userId,
      episodeId,
      positionSec: dto.positionSec,
      durationSec: dto.durationSec,
      completed,
      buffered: true,
    };
  }

  async getProgress(userId: string, episodeId: string) {
    // Step B: check Redis buffer first (most recent data)
    try {
      const key = `${PROGRESS_BUFFER_PREFIX}${userId}:${episodeId}`;
      const cached = await this.redis.get(key);
      if (cached) {
        const parsed = JSON.parse(cached);
        return {
          userId,
          episodeId,
          positionSec: parsed.position_sec,
          durationSec: parsed.duration_sec,
          completed: parsed.completed,
          updatedAt: new Date(parsed.updated_at),
          source: 'buffer',
        };
      }
    } catch (err: any) {
      this.logger.warn(`Redis read failed, falling back to Postgres: ${err.message}`);
    }

    // Fallback: read from Postgres
    const progress = await this.prisma.watchProgress.findUnique({
      where: { userId_episodeId: { userId, episodeId } },
    });
    if (!progress) throw new NotFoundException('No progress found for this episode');
    return progress;
  }

  async getHistory(userId: string, cursor?: string, limit = 20) {
    const take = Math.min(limit, 50);
    const cursorObj = cursor ? { id: cursor } : undefined;

    const items = await this.prisma.watchProgress.findMany({
      where: { userId },
      take: take + 1,
      ...(cursorObj && { skip: 1, cursor: cursorObj }),
      orderBy: { updatedAt: 'desc' },
      include: {
        episode: {
          select: {
            id: true,
            number: true,
            title: true,
            thumbnailUrl: true,
            release: {
              select: {
                id: true,
                quality: true,
                anime: {
                  select: {
                    id: true,
                    titleRu: true,
                    slug: true,
                    posterUrl: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    const hasMore = items.length > take;
    if (hasMore) items.pop();

    return {
      items,
      cursor: hasMore ? items[items.length - 1].id : null,
      hasMore,
    };
  }

  async upsertToPostgres(
    userId: string,
    episodeId: string,
    positionSec: number,
    durationSec: number,
    completed: boolean,
    updatedAt?: Date,
  ) {
    const ts = updatedAt ?? new Date();
    await this.prisma.$executeRaw`
      INSERT INTO watch_progress (id, user_id, episode_id, position_sec, duration_sec, completed, updated_at)
      VALUES (gen_random_uuid(), ${userId}::uuid, ${episodeId}::uuid, ${positionSec}, ${durationSec}, ${completed}, ${ts}::timestamptz)
      ON CONFLICT (user_id, episode_id)
      DO UPDATE SET
        position_sec = EXCLUDED.position_sec,
        duration_sec = EXCLUDED.duration_sec,
        completed    = EXCLUDED.completed,
        updated_at   = EXCLUDED.updated_at
      WHERE EXCLUDED.updated_at > watch_progress.updated_at
    `;
  }
}
