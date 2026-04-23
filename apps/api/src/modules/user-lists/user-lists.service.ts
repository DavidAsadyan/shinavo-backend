import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../common/prisma.service';
import { UpdateListDto } from './dto/update-list.dto';

@Injectable()
export class UserListsService {
  constructor(
    private prisma: PrismaService,
    private eventEmitter: EventEmitter2,
  ) {}

  async upsert(userId: string, animeId: string, dto: UpdateListDto) {
    const anime = await this.prisma.anime.findUnique({ where: { id: animeId }, select: { id: true } });
    if (!anime) throw new NotFoundException('Anime not found');

    const entry = await this.prisma.userList.upsert({
      where: { userId_animeId: { userId, animeId } },
      update: {
        status: dto.status,
        ...(dto.score !== undefined && { score: dto.score }),
        ...(dto.episodesWatched !== undefined && { episodesWatched: dto.episodesWatched }),
      },
      create: {
        userId,
        animeId,
        status: dto.status,
        score: dto.score,
        episodesWatched: dto.episodesWatched ?? 0,
      },
    });

    // Emit for recommendation signals
    this.eventEmitter.emit('user.list.updated', {
      userId,
      animeId,
      status: dto.status,
      score: dto.score ?? null,
    });

    return entry;
  }

  async getUserList(userId: string, cursor?: string, limit = 20) {
    const take = Math.min(limit, 50);
    const cursorObj = cursor ? { id: cursor } : undefined;

    const items = await this.prisma.userList.findMany({
      where: { userId },
      take: take + 1,
      ...(cursorObj && { skip: 1, cursor: cursorObj }),
      orderBy: { updatedAt: 'desc' },
      include: {
        anime: {
          select: {
            id: true,
            titleRu: true,
            slug: true,
            posterUrl: true,
            type: true,
            status: true,
          },
        },
      },
    });

    const hasMore = items.length > take;
    if (hasMore) items.pop();

    return { items, cursor: hasMore ? items[items.length - 1].id : null, hasMore };
  }

  async deleteEntry(userId: string, animeId: string) {
    await this.prisma.userList.delete({
      where: { userId_animeId: { userId, animeId } },
    });
    return { success: true };
  }
}
