import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { ConnectionRegistry } from '../../common/ws/connection-registry';

@Injectable()
export class ModerationService {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
    private registry: ConnectionRegistry,
  ) {}

  private async logAction(
    moderatorId: string,
    action: string,
    targetType: string,
    targetId: string,
    reason?: string,
  ) {
    await this.prisma.moderationLog.create({
      data: { moderatorId, action, targetType, targetId, reason },
    });
  }

  async banUser(moderatorId: string, userId: string, reason?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    await this.prisma.user.update({
      where: { id: userId },
      data: { isBanned: true },
    });

    // Revoke all sessions
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    // Cache ban in Redis for BanCheckGuard
    await this.redis.set(`banned:${userId}`, '1', 'EX', 86400);

    // Disconnect all WS connections
    for (const ns of [
      '/ws/notifications',
      '/ws/watch-party',
      '/ws/dm',
      '/ws/voice',
    ]) {
      this.registry.forEachInNamespace(ns, (socket, uid) => {
        if (uid === userId) {
          socket.close(4003, 'Account banned');
        }
      });
    }

    await this.logAction(moderatorId, 'ban', 'user', userId, reason);
    return { success: true };
  }

  async unbanUser(moderatorId: string, userId: string, reason?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    await this.prisma.user.update({
      where: { id: userId },
      data: { isBanned: false },
    });

    await this.redis.del(`banned:${userId}`);
    await this.logAction(moderatorId, 'unban', 'user', userId, reason);
    return { success: true };
  }

  async deleteComment(
    moderatorId: string,
    commentId: string,
    reason?: string,
  ) {
    const comment = await this.prisma.comment.findUnique({
      where: { id: commentId },
    });
    if (!comment) throw new NotFoundException('Comment not found');

    await this.prisma.comment.update({
      where: { id: commentId },
      data: { isDeleted: true },
    });

    await this.logAction(
      moderatorId,
      'delete_comment',
      'comment',
      commentId,
      reason,
    );
    return { success: true };
  }

  async closeRoom(moderatorId: string, roomId: string, reason?: string) {
    const room = await this.prisma.watchPartyRoom.findUnique({
      where: { id: roomId },
    });
    if (!room) throw new NotFoundException('Room not found');

    await this.prisma.watchPartyRoom.update({
      where: { id: roomId },
      data: { status: 'ended', endedAt: new Date() },
    });

    // Delete Redis state
    const keys = await this.redis.keys(`wp:${roomId}:*`);
    if (keys.length > 0) await this.redis.del(...keys);

    // Broadcast wp:ended to all connected members in /ws/watch-party
    const message = JSON.stringify({
      event: 'wp:ended',
      data: { room_id: roomId, reason: 'closed_by_moderator' },
    });
    this.registry.forEachInNamespace('/ws/watch-party', (socket, _uid) => {
      if ((socket as any).roomId === roomId && socket.readyState === 1) {
        socket.send(message);
        socket.close(1000, 'Room closed');
      }
    });

    await this.logAction(moderatorId, 'close_room', 'room', roomId, reason);
    return { success: true };
  }

  async getLogs(
    moderatorId: string,
    moderatorRole: string,
    cursor?: string,
    targetType?: string,
    filterModeratorId?: string,
    action?: string,
  ) {
    const limit = 20;
    const where: any = {};

    // Moderators only see their own logs; admins see all
    if (moderatorRole !== 'admin') {
      where.moderatorId = moderatorId;
    } else if (filterModeratorId) {
      where.moderatorId = filterModeratorId;
    }

    if (targetType) where.targetType = targetType;
    if (action) where.action = action;

    const cursorObj = cursor ? { id: cursor } : undefined;

    const items = await this.prisma.moderationLog.findMany({
      where,
      take: limit + 1,
      ...(cursorObj && { skip: 1, cursor: cursorObj }),
      orderBy: { createdAt: 'desc' },
      include: {
        moderator: {
          select: { id: true, username: true, role: true },
        },
      },
    });

    const hasMore = items.length > limit;
    if (hasMore) items.pop();

    return {
      items,
      cursor: hasMore ? items[items.length - 1].id : null,
      hasMore,
    };
  }
}
