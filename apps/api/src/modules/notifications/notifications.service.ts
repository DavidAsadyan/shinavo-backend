import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisPubSubService } from '../../common/ws/redis-pub-sub.service';

const READ_TTL_DAYS = 30;
const UNREAD_TTL_DAYS = 90;

@Injectable()
export class NotificationsService {
  constructor(
    private prisma: PrismaService,
    private redisPubSub: RedisPubSubService,
  ) {}

  async getNotifications(
    userId: string,
    cursor?: string,
    limit = 20,
    filter: 'all' | 'unread' = 'all',
  ) {
    const where: any = {
      userId,
      ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      ...(filter === 'unread' ? { isRead: false } : {}),
    };

    const notifications = await this.prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
    });

    const hasMore = notifications.length > limit;
    const items = hasMore ? notifications.slice(0, limit) : notifications;
    const nextCursor =
      hasMore && items.length > 0
        ? items[items.length - 1].createdAt.toISOString()
        : null;

    return { items, cursor: nextCursor, hasMore };
  }

  async markAsRead(userId: string, ids: string[]) {
    const expiresAt = new Date(Date.now() + READ_TTL_DAYS * 86400 * 1000);
    await this.prisma.$executeRaw`
      UPDATE notifications
      SET is_read = true, expires_at = ${expiresAt}::timestamptz
      WHERE id = ANY(${ids}::uuid[]) AND user_id = ${userId}::uuid
    `;
    return { updated: ids.length };
  }

  async getUnreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, isRead: false },
    });
  }

  async send(userId: string, type: string, payload: Record<string, any>) {
    const expiresAt = new Date(Date.now() + UNREAD_TTL_DAYS * 86400 * 1000);

    const notification = await this.prisma.$queryRaw<any[]>`
      INSERT INTO notifications (id, user_id, type, payload, is_read, created_at, expires_at)
      VALUES (gen_random_uuid(), ${userId}::uuid, ${type}, ${JSON.stringify(payload)}::jsonb, false, now(), ${expiresAt}::timestamptz)
      RETURNING *
    `;

    const notif = notification[0];

    // Publish to Redis → WS Gateway picks it up
    this.redisPubSub.publish(
      `notif:${userId}`,
      JSON.stringify({ notification: notif }),
    );

    return notif;
  }
}
