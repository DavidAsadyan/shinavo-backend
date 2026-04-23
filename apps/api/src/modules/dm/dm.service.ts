import {
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { ConnectionRegistry } from '../../common/ws/connection-registry';

const DM_NAMESPACE = '/ws/dm';

@Injectable()
export class DmService {
  constructor(
    private prisma: PrismaService,
    private registry: ConnectionRegistry,
  ) {}

  async getConversations(userId: string, cursor?: string, limit = 20) {
    const conversations = await this.prisma.conversation.findMany({
      where: {
        OR: [{ participant1: userId }, { participant2: userId }],
        ...(cursor
          ? { lastMessageAt: { lt: new Date(cursor) } }
          : {}),
      },
      orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
      take: limit + 1,
      include: {
        user1: { select: { id: true, username: true } },
        user2: { select: { id: true, username: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, body: true, senderId: true, createdAt: true },
        },
      },
    });

    // Count unread per conversation
    const items = await Promise.all(
      (conversations.length > limit
        ? conversations.slice(0, limit)
        : conversations
      ).map(async (conv) => {
        const unreadCount = await this.prisma.messageStatus.count({
          where: {
            userId,
            readAt: null,
            message: { conversationId: conv.id },
          },
        });
        const otherUser =
          conv.participant1 === userId ? conv.user2 : conv.user1;
        return {
          id: conv.id,
          otherUser,
          lastMessage: conv.messages[0] || null,
          unreadCount,
          lastMessageAt: conv.lastMessageAt,
        };
      }),
    );

    const hasMore = conversations.length > limit;
    const nextCursor = hasMore && items.length > 0
      ? items[items.length - 1].lastMessageAt?.toISOString() ?? null
      : null;

    return { items, cursor: nextCursor, hasMore };
  }

  async getMessages(
    conversationId: string,
    userId: string,
    cursor?: string,
    limit = 50,
  ) {
    // Verify user is participant
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conv) throw new NotFoundException('Conversation not found');
    if (conv.participant1 !== userId && conv.participant2 !== userId) {
      throw new ForbiddenException('Not a participant');
    }

    const messages = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      include: {
        sender: { select: { id: true, username: true } },
        statuses: {
          where: { userId },
          select: { deliveredAt: true, readAt: true },
        },
      },
    });

    const hasMore = messages.length > limit;
    const items = hasMore ? messages.slice(0, limit) : messages;
    const nextCursor =
      hasMore && items.length > 0
        ? items[items.length - 1].createdAt.toISOString()
        : null;

    return { items, cursor: nextCursor, hasMore };
  }

  async startConversation(senderId: string, targetUserId: string, body: string) {
    // Check if sender is blocked by target (via friendships table)
    const block = await this.prisma.friendship.findFirst({
      where: { requesterId: targetUserId, addresseeId: senderId, status: 'blocked' },
    });
    if (block) throw new ForbiddenException('Вы заблокированы этим пользователем');

    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    });
    if (!target) throw new NotFoundException('User not found');
    if (senderId === targetUserId) {
      throw new ForbiddenException('Cannot message yourself');
    }

    // participant_1 = min(uuid), participant_2 = max(uuid) for unique constraint
    const [p1, p2] =
      senderId < targetUserId
        ? [senderId, targetUserId]
        : [targetUserId, senderId];

    let conversation = await this.prisma.conversation.findUnique({
      where: { participant1_participant2: { participant1: p1, participant2: p2 } },
    });

    if (!conversation) {
      conversation = await this.prisma.conversation.create({
        data: { participant1: p1, participant2: p2 },
      });
    }

    const message = await this.createMessage(
      conversation.id,
      senderId,
      targetUserId,
      body,
    );

    return { conversation, message };
  }

  async createMessage(
    conversationId: string,
    senderId: string,
    recipientId: string,
    body: string,
    type: 'text' | 'image' = 'text',
  ) {
    const now = new Date();

    const message = await this.prisma.message.create({
      data: {
        conversationId,
        senderId,
        body,
        type,
      },
      include: {
        sender: { select: { id: true, username: true } },
      },
    });

    // Update conversation last_message_at
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { lastMessageAt: now },
    });

    // Check if recipient is online
    const recipientOnline = this.registry.isOnline(recipientId, DM_NAMESPACE);

    // Create message status
    await this.prisma.messageStatus.create({
      data: {
        messageId: message.id,
        userId: recipientId,
        deliveredAt: recipientOnline ? now : null,
      },
    });

    return {
      ...message,
      delivered: recipientOnline,
      recipientId,
    };
  }

  getRecipientId(conversation: { participant1: string; participant2: string }, senderId: string): string {
    return conversation.participant1 === senderId
      ? conversation.participant2
      : conversation.participant1;
  }
}
