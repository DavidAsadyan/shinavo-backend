import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class FriendsService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  async sendRequest(requesterId: string, addresseeId: string) {
    if (requesterId === addresseeId) {
      throw new BadRequestException('Нельзя добавить себя в друзья');
    }

    const addressee = await this.prisma.user.findUnique({
      where: { id: addresseeId },
      select: { id: true, username: true },
    });
    if (!addressee) throw new NotFoundException('Пользователь не найден');

    // Check for block in either direction
    const blocked = await this.prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId, addresseeId, status: 'blocked' },
          { requesterId: addresseeId, addresseeId: requesterId, status: 'blocked' },
        ],
      },
    });
    if (blocked) throw new ForbiddenException('Действие недоступно');

    // Check for existing pending/accepted
    const existing = await this.prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId, addresseeId },
          { requesterId: addresseeId, addresseeId: requesterId },
        ],
        status: { in: ['pending', 'accepted'] },
      },
    });
    if (existing) {
      throw new ConflictException('Запрос уже существует или пользователь уже в друзьях');
    }

    const requester = await this.prisma.user.findUnique({
      where: { id: requesterId },
      select: { username: true },
    });

    await this.prisma.friendship.create({
      data: { requesterId, addresseeId, status: 'pending' },
    });

    // Notify addressee
    await this.notifications.send(addresseeId, 'friend_request', {
      requester_id: requesterId,
      username: requester?.username,
    });

    return { success: true };
  }

  async acceptRequest(addresseeId: string, requesterId: string) {
    const friendship = await this.prisma.friendship.findFirst({
      where: { requesterId, addresseeId, status: 'pending' },
    });
    if (!friendship) throw new NotFoundException('Запрос в друзья не найден');

    await this.prisma.friendship.update({
      where: { id: friendship.id },
      data: { status: 'accepted' },
    });

    const accepter = await this.prisma.user.findUnique({
      where: { id: addresseeId },
      select: { username: true },
    });

    await this.notifications.send(requesterId, 'friend_accepted', {
      accepter_id: addresseeId,
      username: accepter?.username,
    });

    return { success: true };
  }

  async declineRequest(addresseeId: string, requesterId: string) {
    const friendship = await this.prisma.friendship.findFirst({
      where: { requesterId, addresseeId, status: 'pending' },
    });
    if (!friendship) throw new NotFoundException('Запрос в друзья не найден');

    await this.prisma.friendship.update({
      where: { id: friendship.id },
      data: { status: 'declined' },
    });

    return { success: true };
  }

  async removeFriend(userId: string, targetId: string) {
    await this.prisma.friendship.deleteMany({
      where: {
        OR: [
          { requesterId: userId, addresseeId: targetId },
          { requesterId: targetId, addresseeId: userId },
        ],
        status: { in: ['accepted', 'pending'] },
      },
    });
    return { success: true };
  }

  async blockUser(blockerId: string, targetId: string) {
    if (blockerId === targetId) throw new BadRequestException('Нельзя заблокировать себя');

    // Remove any existing friendship first
    await this.prisma.friendship.deleteMany({
      where: {
        OR: [
          { requesterId: blockerId, addresseeId: targetId },
          { requesterId: targetId, addresseeId: blockerId },
        ],
      },
    });

    await this.prisma.friendship.create({
      data: { requesterId: blockerId, addresseeId: targetId, status: 'blocked' },
    });

    return { success: true };
  }

  async unblockUser(blockerId: string, targetId: string) {
    await this.prisma.friendship.deleteMany({
      where: { requesterId: blockerId, addresseeId: targetId, status: 'blocked' },
    });
    return { success: true };
  }

  async getFriends(
    userId: string,
    status: 'accepted' | 'pending_incoming' | 'pending_outgoing',
    cursor?: string,
    limit = 20,
  ) {
    const take = Math.min(limit, 50);

    let where: any;
    if (status === 'accepted') {
      where = {
        OR: [{ requesterId: userId }, { addresseeId: userId }],
        status: 'accepted',
        ...(cursor ? { updatedAt: { lt: new Date(cursor) } } : {}),
      };
    } else if (status === 'pending_incoming') {
      where = {
        addresseeId: userId,
        status: 'pending',
        ...(cursor ? { updatedAt: { lt: new Date(cursor) } } : {}),
      };
    } else {
      where = {
        requesterId: userId,
        status: 'pending',
        ...(cursor ? { updatedAt: { lt: new Date(cursor) } } : {}),
      };
    }

    const friendships = await this.prisma.friendship.findMany({
      where,
      take: take + 1,
      orderBy: { updatedAt: 'desc' },
      include: {
        requester: {
          select: {
            id: true,
            username: true,
            profile: { select: { avatarUrl: true, displayName: true } },
          },
        },
        addressee: {
          select: {
            id: true,
            username: true,
            profile: { select: { avatarUrl: true, displayName: true } },
          },
        },
      },
    });

    const hasMore = friendships.length > take;
    const items = hasMore ? friendships.slice(0, take) : friendships;

    const mapped = items.map((f) => {
      const friend = f.requesterId === userId ? f.addressee : f.requester;
      return {
        user: {
          id: friend.id,
          username: friend.username,
          display_name: friend.profile?.displayName ?? null,
          avatar_url: friend.profile?.avatarUrl ?? null,
        },
        friendship: { created_at: f.createdAt, updated_at: f.updatedAt },
      };
    });

    return {
      items: mapped,
      cursor: hasMore ? items[items.length - 1].updatedAt.toISOString() : null,
      hasMore,
    };
  }

  async getFriendsCount(userId: string) {
    const [accepted, pendingIncoming] = await Promise.all([
      this.prisma.friendship.count({
        where: {
          OR: [{ requesterId: userId }, { addresseeId: userId }],
          status: 'accepted',
        },
      }),
      this.prisma.friendship.count({
        where: { addresseeId: userId, status: 'pending' },
      }),
    ]);
    return { accepted, pending_incoming: pendingIncoming };
  }

  async isBlocked(userId: string, targetId: string): Promise<boolean> {
    const block = await this.prisma.friendship.findFirst({
      where: {
        requesterId: targetId,
        addresseeId: userId,
        status: 'blocked',
      },
    });
    return !!block;
  }
}
