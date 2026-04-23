import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import type WebSocket from 'ws';
import type { IncomingMessage } from 'http';
import { BaseWsGateway } from '../../common/ws/base-ws.gateway';
import { WsAuthGuard } from '../../common/ws/ws-auth.guard';
import { ConnectionRegistry, AuthenticatedSocket } from '../../common/ws/connection-registry';
import { RedisPubSubService } from '../../common/ws/redis-pub-sub.service';
import { WsBootstrapService } from '../../common/ws/ws-bootstrap.service';
import { RedisService } from '../../common/redis.service';
import { PrismaService } from '../../common/prisma.service';

const NAMESPACE = '/ws/voice';
const CALL_TTL_SEC = 120;
const RING_TIMEOUT_MS = 30_000;
const MISSED_CALL_LIMIT = 5;
const MISSED_CALL_WINDOW_SEC = 600;

interface CallState {
  status: string;
  caller_id: string;
  callee_id: string;
  created_at: number;
}

@Injectable()
export class VoiceGateway
  extends BaseWsGateway
  implements OnModuleInit, OnModuleDestroy
{
  protected readonly namespace = NAMESPACE;
  protected readonly logger = new Logger(VoiceGateway.name);

  // call_id -> ring timeout handle
  private ringTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    wsAuth: WsAuthGuard,
    registry: ConnectionRegistry,
    private redisPubSub: RedisPubSubService,
    private wsBootstrap: WsBootstrapService,
    private redis: RedisService,
    private prisma: PrismaService,
  ) {
    super(wsAuth, registry);
  }

  onModuleInit() {
    this.wsBootstrap.registerGateway(NAMESPACE, (socket, request) =>
      this.onConnection(socket, request),
    );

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
    this.logger.log('Voice Signaling Gateway initialized');
  }

  onModuleDestroy() {
    this.stopHeartbeat();
    for (const timeout of this.ringTimeouts.values()) clearTimeout(timeout);
    this.ringTimeouts.clear();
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
      case 'voice:call':
        return this.onCall(ws, data);
      case 'voice:accept':
        return this.onAccept(ws, data);
      case 'voice:decline':
        return this.onDecline(ws, data);
      case 'voice:offer':
        return this.onOffer(ws, data);
      case 'voice:answer':
        return this.onAnswer(ws, data);
      case 'voice:ice':
        return this.onIce(ws, data);
      case 'voice:hangup':
        return this.onHangup(ws, data);
      default:
        this.sendError(ws, 'UNKNOWN_EVENT');
    }
  }

  private async onCall(ws: AuthenticatedSocket, data: { target_user_id: string }) {
    const { target_user_id } = data;
    if (!target_user_id) {
      this.sendError(ws, 'INVALID_DATA');
      return;
    }

    // TODO: Check user_blocks when table is added

    // Check callee is online
    if (!this.registry.isOnline(target_user_id, NAMESPACE)) {
      this.sendError(ws, 'USER_OFFLINE');
      return;
    }

    // Anti-abuse: missed call rate limit
    const missedKey = `voice:missed:${ws.userId}:${target_user_id}`;
    const missedCount = await this.redis.get(missedKey);
    if (missedCount && parseInt(missedCount) >= MISSED_CALL_LIMIT) {
      this.sendError(ws, 'CALL_RATE_LIMIT');
      return;
    }

    // Generate call_id (UUIDv7-like: timestamp-based)
    const callId = crypto.randomUUID();

    const callState: CallState = {
      status: 'ringing',
      caller_id: ws.userId!,
      callee_id: target_user_id,
      created_at: Date.now(),
    };

    await this.redis.set(
      `voice:call:${callId}`,
      JSON.stringify(callState),
      'EX',
      CALL_TTL_SEC,
    );

    // Get caller info
    const caller = await this.prisma.user.findUnique({
      where: { id: ws.userId! },
      select: { username: true },
    });

    // Send incoming call to callee
    this.sendToUser(target_user_id, 'voice:incoming', {
      call_id: callId,
      caller_id: ws.userId,
      caller_username: caller?.username,
    });

    // Send call_id back to caller
    this.sendEvent(ws, 'voice:call:ack', { call_id: callId });

    // Ring timeout: 30 sec
    const timeout = setTimeout(async () => {
      this.ringTimeouts.delete(callId);
      const stateJson = await this.redis.get(`voice:call:${callId}`);
      if (!stateJson) return;
      const state: CallState = JSON.parse(stateJson);
      if (state.status !== 'ringing') return;

      // Mark as missed
      await this.redis.set(
        `voice:call:${callId}`,
        JSON.stringify({ ...state, status: 'missed' }),
        'EX',
        10,
      );

      // Increment missed counter
      const mcKey = `voice:missed:${state.caller_id}:${state.callee_id}`;
      const cnt = await this.redis.incr(mcKey);
      if (cnt === 1) await this.redis.expire(mcKey, MISSED_CALL_WINDOW_SEC);

      this.sendToUser(state.caller_id, 'voice:missed', { call_id: callId });
      this.sendToUser(state.callee_id, 'voice:missed', { call_id: callId });
    }, RING_TIMEOUT_MS);

    this.ringTimeouts.set(callId, timeout);
  }

  private async onAccept(ws: AuthenticatedSocket, data: { call_id: string }) {
    const state = await this.getCallState(data.call_id);
    if (!state || state.callee_id !== ws.userId) {
      this.sendError(ws, 'INVALID_CALL');
      return;
    }

    state.status = 'connected';
    await this.redis.set(
      `voice:call:${data.call_id}`,
      JSON.stringify(state),
      'EX',
      CALL_TTL_SEC,
    );

    this.clearRingTimeout(data.call_id);
    this.sendToUser(state.caller_id, 'voice:accept:ack', {
      call_id: data.call_id,
    });
  }

  private async onDecline(ws: AuthenticatedSocket, data: { call_id: string }) {
    const state = await this.getCallState(data.call_id);
    if (!state) {
      this.sendError(ws, 'INVALID_CALL');
      return;
    }

    await this.redis.del(`voice:call:${data.call_id}`);
    this.clearRingTimeout(data.call_id);
    this.sendToUser(state.caller_id, 'voice:declined', {
      call_id: data.call_id,
    });
  }

  private async onOffer(
    ws: AuthenticatedSocket,
    data: { call_id: string; sdp: any },
  ) {
    const state = await this.getCallState(data.call_id);
    if (!state) return;
    // Relay to callee
    this.sendToUser(state.callee_id, 'voice:offer:relay', {
      call_id: data.call_id,
      sdp: data.sdp,
    });
  }

  private async onAnswer(
    ws: AuthenticatedSocket,
    data: { call_id: string; sdp: any },
  ) {
    const state = await this.getCallState(data.call_id);
    if (!state) return;
    // Relay to caller
    this.sendToUser(state.caller_id, 'voice:answer:relay', {
      call_id: data.call_id,
      sdp: data.sdp,
    });
  }

  private async onIce(
    ws: AuthenticatedSocket,
    data: { call_id: string; candidate: any },
  ) {
    const state = await this.getCallState(data.call_id);
    if (!state) return;
    // Relay to the other party
    const targetId =
      ws.userId === state.caller_id ? state.callee_id : state.caller_id;
    this.sendToUser(targetId, 'voice:ice:relay', {
      call_id: data.call_id,
      candidate: data.candidate,
    });
  }

  private async onHangup(ws: AuthenticatedSocket, data: { call_id: string }) {
    const state = await this.getCallState(data.call_id);
    if (!state) return;

    await this.redis.del(`voice:call:${data.call_id}`);
    this.clearRingTimeout(data.call_id);

    const targetId =
      ws.userId === state.caller_id ? state.callee_id : state.caller_id;
    this.sendToUser(targetId, 'voice:hangup', { call_id: data.call_id });
  }

  private async getCallState(callId: string): Promise<CallState | null> {
    if (!callId) return null;
    const json = await this.redis.get(`voice:call:${callId}`);
    return json ? JSON.parse(json) : null;
  }

  private clearRingTimeout(callId: string) {
    const timeout = this.ringTimeouts.get(callId);
    if (timeout) {
      clearTimeout(timeout);
      this.ringTimeouts.delete(callId);
    }
  }

  private sendToUser(userId: string, event: string, data: unknown) {
    const socket = this.registry.getSocket(userId, NAMESPACE);
    if (socket && socket.readyState === 1) {
      this.sendEvent(socket, event, data);
    } else {
      // Try cross-instance
      this.redisPubSub.publish(
        `ws:${NAMESPACE}`,
        JSON.stringify({ targetUserId: userId, event, data }),
      );
    }
  }
}
