import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { CreateRoomDto } from './dto/create-room.dto';
import { nanoid } from 'nanoid';

@Injectable()
export class WatchPartyService {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {}

  async createRoom(userId: string, dto: CreateRoomDto) {
    const episode = await this.prisma.episode.findUnique({
      where: { id: dto.episodeId },
    });
    if (!episode) throw new NotFoundException('Episode not found');

    const inviteCode = dto.isPublic === false ? nanoid(8) : null;

    const room = await this.prisma.watchPartyRoom.create({
      data: {
        hostId: userId,
        episodeId: dto.episodeId,
        title: dto.title,
        isPublic: dto.isPublic ?? true,
        inviteCode,
        maxMembers: dto.maxMembers ?? 20,
        status: 'waiting',
      },
    });

    // Add host as first member
    await this.prisma.roomMember.create({
      data: { roomId: room.id, userId, role: 'host' },
    });

    // Init Redis state
    const stateKey = `wp:${room.id}:state`;
    await this.redis.set(
      stateKey,
      JSON.stringify({
        status: 'waiting',
        position_sec: 0,
        host_id: userId,
        episode_id: dto.episodeId,
        playing_since_ts: null,
      }),
    );
    await this.redis.sadd(`wp:${room.id}:members`, userId);

    return room;
  }

  async listPublicRooms(cursor?: string, limit = 20) {
    const rooms = await this.prisma.watchPartyRoom.findMany({
      where: {
        isPublic: true,
        status: { not: 'ended' },
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      include: {
        host: { select: { id: true, username: true } },
        episode: {
          select: {
            id: true,
            number: true,
            title: true,
            release: { select: { anime: { select: { id: true, titleRu: true, posterUrl: true } } } },
          },
        },
        _count: { select: { members: { where: { leftAt: null } } } },
      },
    });

    const hasMore = rooms.length > limit;
    const items = hasMore ? rooms.slice(0, limit) : rooms;
    const nextCursor = hasMore
      ? items[items.length - 1].createdAt.toISOString()
      : null;

    return { items, cursor: nextCursor, hasMore };
  }

  async getRoom(roomId: string) {
    const room = await this.prisma.watchPartyRoom.findUnique({
      where: { id: roomId },
      include: {
        host: { select: { id: true, username: true } },
        episode: {
          select: {
            id: true,
            number: true,
            title: true,
            release: { select: { anime: { select: { id: true, titleRu: true, posterUrl: true } } } },
          },
        },
        members: {
          where: { leftAt: null },
          include: {
            user: { select: { id: true, username: true } },
          },
        },
      },
    });
    if (!room) throw new NotFoundException('Room not found');
    return room;
  }

  async joinRoom(roomId: string, userId: string, inviteCode?: string) {
    const room = await this.prisma.watchPartyRoom.findUnique({
      where: { id: roomId },
      include: { _count: { select: { members: { where: { leftAt: null } } } } },
    });
    if (!room) throw new NotFoundException('Room not found');
    if (room.status === 'ended')
      throw new BadRequestException('Room has ended');

    if (!room.isPublic && room.inviteCode !== inviteCode) {
      throw new ForbiddenException('Invalid invite code');
    }

    const activeMembers = room._count.members;
    if (activeMembers >= room.maxMembers) {
      throw new BadRequestException('Room is full');
    }

    // Upsert: user might have left and rejoined
    await this.prisma.roomMember.upsert({
      where: { roomId_userId: { roomId, userId } },
      create: { roomId, userId, role: 'viewer' },
      update: { leftAt: null, role: 'viewer' },
    });

    await this.redis.sadd(`wp:${roomId}:members`, userId);
    return this.getRoom(roomId);
  }

  async leaveRoom(roomId: string, userId: string) {
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
    });
    if (!member || member.leftAt) {
      throw new NotFoundException('Not a member of this room');
    }

    await this.prisma.roomMember.update({
      where: { roomId_userId: { roomId, userId } },
      data: { leftAt: new Date() },
    });

    await this.redis.srem(`wp:${roomId}:members`, userId);

    // Check if last member
    const remaining = await this.prisma.roomMember.count({
      where: { roomId, leftAt: null },
    });
    if (remaining === 0) {
      await this.endRoom(roomId);
    }
  }

  async changeRole(
    roomId: string,
    targetUserId: string,
    role: 'co_host' | 'viewer',
    requesterId: string,
  ) {
    const room = await this.prisma.watchPartyRoom.findUnique({
      where: { id: roomId },
    });
    if (!room) throw new NotFoundException('Room not found');
    if (room.hostId !== requesterId) {
      throw new ForbiddenException('Only the host can change roles');
    }
    if (targetUserId === requesterId) {
      throw new BadRequestException('Cannot change own role');
    }

    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: targetUserId } },
    });
    if (!member || member.leftAt) {
      throw new NotFoundException('Target user is not a member');
    }

    return this.prisma.roomMember.update({
      where: { roomId_userId: { roomId, userId: targetUserId } },
      data: { role },
    });
  }

  async deleteRoom(roomId: string, userId: string) {
    const room = await this.prisma.watchPartyRoom.findUnique({
      where: { id: roomId },
    });
    if (!room) throw new NotFoundException('Room not found');
    if (room.hostId !== userId) {
      throw new ForbiddenException('Only the host can delete the room');
    }

    await this.endRoom(roomId);
  }

  private async endRoom(roomId: string) {
    await this.prisma.watchPartyRoom.update({
      where: { id: roomId },
      data: { status: 'ended', endedAt: new Date() },
    });

    // Clean up Redis keys
    const keys = await this.redis.keys(`wp:${roomId}:*`);
    if (keys.length > 0) {
      await this.redis.del(...keys);
    }
  }
}
