import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { createHash } from 'crypto';
import type WebSocket from 'ws';
import type { IncomingMessage } from 'http';
import { BaseWsGateway } from '../../common/ws/base-ws.gateway';
import { WsAuthGuard } from '../../common/ws/ws-auth.guard';
import { ConnectionRegistry, AuthenticatedSocket } from '../../common/ws/connection-registry';
import { RedisPubSubService } from '../../common/ws/redis-pub-sub.service';
import { WsBootstrapService } from '../../common/ws/ws-bootstrap.service';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { DmService } from './dm.service';

const NAMESPACE = '/ws/dm';
const DM_RATE_LIMIT = 30; // per minute
const TYPING_COOLDOWN_SEC = 3;
const DEDUP_TTL_SEC = 300;

@Injectable()
export class DmGateway
  extends BaseWsGateway
  implements OnModuleInit, OnModuleDestroy
{
  protected readonly namespace = NAMESPACE;
  protected readonly logger = new Logger(DmGateway.name);

  constructor(
    wsAuth: WsAuthGuard,
    registry: ConnectionRegistry,
    private redisPubSub: RedisPubSubService,
    private wsBootstrap: WsBootstrapService,
    private prisma: PrismaService,
    private redis: RedisService,
    private dmService: DmService,
  ) {
    super(wsAuth, registry);
  }

  onModuleInit() {
    this.wsBootstrap.registerGateway(NAMESPACE, (socket, request) =>
      this.onConnection(socket, request),
    );

    // Cross-instance message relay
    this.redisPubSub.subscribe(`ws:${NAMESPACE}`, (msg) => {
      try {
        const { targetUserId, event, data } = JSON.parse(msg);
        const socket = this.registry.getSocket(targetUserId, NAMESPACE);
        if (socket && socket.readyState === 1) {
          socket.send(JSON.stringify({ event, data }));
        }
      } catch {}
    });

    this.startHeartbeat();
    this.logger.log('DM WS Gateway initialized');
  }

  onModuleDestroy() {
    this.stopHeartbeat();
  }

  private async onConnection(socket: WebSocket, request: IncomingMessage) {
    const ws = await this.handleConnection(socket, request);
    if (!ws) return;

    ws.on('message', (raw) => {
      if (!this.checkPayloadSize(raw)) {
        this.sendError(ws, 'PAYLOAD_TOO_LARGE');
        return;
      }
      if (!this.checkRateLimit(ws)) {
        this.sendError(ws, 'RATE_LIMIT');
        return;
      }
      const msg = this.parseMessage(raw);
      if (!msg) return;
      this.handleEvent(ws, msg.event, msg.data);
    });
  }

  private async handleEvent(ws: AuthenticatedSocket, event: string, data: any) {
    switch (event) {
      case 'dm:send':
        return this.onSend(ws, data);
      case 'dm:read':
        return this.onRead(ws, data);
      case 'dm:typing':
        return this.onTyping(ws, data);
      default:
        this.sendError(ws, 'UNKNOWN_EVENT');
    }
  }

  private async onSend(
    ws: AuthenticatedSocket,
    data: { conversation_id: string; body: string; type?: string },
  ) {
    const { conversation_id, body, type } = data;
    if (!conversation_id || !body) {
      this.sendError(ws, 'INVALID_DATA');
      return;
    }

    // Verify participant
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversation_id },
    });
    if (!conv) {
      this.sendError(ws, 'CONVERSATION_NOT_FOUND');
      return;
    }
    if (conv.participant1 !== ws.userId && conv.participant2 !== ws.userId) {
      this.sendError(ws, 'FORBIDDEN');
      return;
    }

    const recipientId = this.dmService.getRecipientId(conv, ws.userId!);

    // TODO: Check user_blocks when table is added

    // Rate limit
    const rateKey = `dm:rate:${ws.userId}`;
    const rateCount = await this.redis.incr(rateKey);
    if (rateCount === 1) await this.redis.expire(rateKey, 60);
    if (rateCount > DM_RATE_LIMIT) {
      this.sendError(ws, 'DM_RATE_LIMIT');
      return;
    }

    // Deduplication
    const dedupHash = createHash('sha256')
      .update(`${ws.userId}${conversation_id}${body}`)
      .digest('hex')
      .slice(0, 16);
    const dedupKey = `dm:dedup:${dedupHash}`;
    const isDup = await this.redis.set(dedupKey, '1', 'EX', DEDUP_TTL_SEC, 'NX');
    if (!isDup) {
      this.sendError(ws, 'DUPLICATE_MESSAGE');
      return;
    }

    const msgType = type === 'image' ? 'image' : 'text';
    const message = await this.dmService.createMessage(
      conversation_id,
      ws.userId!,
      recipientId,
      String(body).slice(0, 2000),
      msgType as 'text' | 'image',
    );

    // Send to recipient if online
    const recipientSocket = this.registry.getSocket(recipientId, NAMESPACE);
    if (recipientSocket) {
      this.sendEvent(recipientSocket, 'dm:new', {
        id: message.id,
        conversation_id,
        sender: message.sender,
        body: message.body,
        type: message.type,
        created_at: message.createdAt,
      });
    } else {
      // Publish to Redis for other instances
      this.redisPubSub.publish(
        `ws:${NAMESPACE}`,
        JSON.stringify({
          targetUserId: recipientId,
          event: 'dm:new',
          data: {
            id: message.id,
            conversation_id,
            sender: message.sender,
            body: message.body,
            type: message.type,
            created_at: message.createdAt,
          },
        }),
      );
    }

    // Confirm delivery to sender
    if (message.delivered) {
      this.sendEvent(ws, 'dm:delivered', {
        message_id: message.id,
        conversation_id,
      });
    }
  }

  private async onRead(
    ws: AuthenticatedSocket,
    data: { conversation_id: string; last_read_message_id: string },
  ) {
    const { conversation_id, last_read_message_id } = data;
    if (!conversation_id || !last_read_message_id) {
      this.sendError(ws, 'INVALID_DATA');
      return;
    }

    const now = new Date();

    // Mark messages as read
    await this.prisma.$executeRawUnsafe(
      `UPDATE message_status ms
       SET read_at = $1
       FROM messages m
       WHERE ms.message_id = m.id
         AND m.conversation_id = $2
         AND ms.user_id = $3
         AND ms.read_at IS NULL
         AND m.created_at <= (SELECT created_at FROM messages WHERE id = $4)`,
      now,
      conversation_id,
      ws.userId,
      last_read_message_id,
    );

    // Find the sender of the last read message to notify them
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversation_id },
    });
    if (!conv) return;
    const senderId = this.dmService.getRecipientId(conv, ws.userId!);

    const ackData = {
      conversation_id,
      last_read_message_id,
      read_at: now.toISOString(),
    };

    const senderSocket = this.registry.getSocket(senderId, NAMESPACE);
    if (senderSocket) {
      this.sendEvent(senderSocket, 'dm:read:ack', ackData);
    } else {
      this.redisPubSub.publish(
        `ws:${NAMESPACE}`,
        JSON.stringify({
          targetUserId: senderId,
          event: 'dm:read:ack',
          data: ackData,
        }),
      );
    }
  }

  private async onTyping(
    ws: AuthenticatedSocket,
    data: { conversation_id: string },
  ) {
    const { conversation_id } = data;
    if (!conversation_id) return;

    // Rate limit: 1 typing event per 3 sec per conversation
    const typingKey = `dm:typing:${ws.userId}:${conversation_id}`;
    const set = await this.redis.set(typingKey, '1', 'EX', TYPING_COOLDOWN_SEC, 'NX');
    if (!set) return; // Throttled

    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversation_id },
    });
    if (!conv) return;
    const recipientId = this.dmService.getRecipientId(conv, ws.userId!);

    const typingData = { conversation_id, user_id: ws.userId };
    const recipientSocket = this.registry.getSocket(recipientId, NAMESPACE);
    if (recipientSocket) {
      this.sendEvent(recipientSocket, 'dm:typing:show', typingData);
    } else {
      this.redisPubSub.publish(
        `ws:${NAMESPACE}`,
        JSON.stringify({
          targetUserId: recipientId,
          event: 'dm:typing:show',
          data: typingData,
        }),
      );
    }
  }
}
