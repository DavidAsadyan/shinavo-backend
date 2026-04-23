import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { createHash } from 'crypto';
import type WebSocket from 'ws';
import type { IncomingMessage } from 'http';
import { BaseWsGateway } from '../../common/ws/base-ws.gateway';
import { WsAuthGuard } from '../../common/ws/ws-auth.guard';
import {
  ConnectionRegistry,
  AuthenticatedSocket,
} from '../../common/ws/connection-registry';
import { RedisPubSubService } from '../../common/ws/redis-pub-sub.service';
import { WsBootstrapService } from '../../common/ws/ws-bootstrap.service';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';

/**
 * Drift correction (client-side):
 * Each wp:sync event includes server_ts (Date.now()) for RTT compensation.
 * - drift > 2 sec → client seeks to server_position
 * - drift 0.5–2 sec → client adjusts playback rate: behind → 1.03x, ahead → 0.97x
 * - drift < 0.5 sec → normal playback (1.0x)
 */

interface WpSocket extends AuthenticatedSocket {
  roomId?: string;
  memberRole?: string;
}

interface RoomState {
  status: string;
  position_sec: number;
  host_id: string;
  episode_id: string;
  playing_since_ts: number | null;
}

const NAMESPACE = '/ws/watch-party';
const CHAT_RATE_LIMIT = 20; // per minute
const CHAT_FLOOD_THRESHOLD = 5;
const CHAT_MUTE_TTL = 300; // 5 min

@Injectable()
export class WatchPartyGateway
  extends BaseWsGateway
  implements OnModuleInit, OnModuleDestroy
{
  protected readonly namespace = NAMESPACE;
  protected readonly logger = new Logger(WatchPartyGateway.name);

  // roomId -> Set<WpSocket>
  private rooms = new Map<string, Set<WpSocket>>();

  constructor(
    wsAuth: WsAuthGuard,
    registry: ConnectionRegistry,
    private redisPubSub: RedisPubSubService,
    private wsBootstrap: WsBootstrapService,
    private prisma: PrismaService,
    private redis: RedisService,
  ) {
    super(wsAuth, registry);
  }

  onModuleInit() {
    this.wsBootstrap.registerGateway(NAMESPACE, (socket, request) =>
      this.onConnection(socket, request),
    );

    // Subscribe to Redis pub/sub for cross-instance broadcast
    this.redisPubSub.subscribe(`ws:${NAMESPACE}`, (msg) => {
      try {
        const { roomId, event, data, excludeUserId } = JSON.parse(msg);
        this.broadcastToRoom(roomId, event, data, excludeUserId);
      } catch {}
    });

    this.startHeartbeat();
    this.logger.log('Watch Party WS Gateway initialized');
  }

  onModuleDestroy() {
    this.stopHeartbeat();
  }

  private async onConnection(socket: WebSocket, request: IncomingMessage) {
    const ws = (await this.handleConnection(socket, request)) as WpSocket | null;
    if (!ws) return;

    ws.on('message', (raw) => {
      if (!this.checkPayloadSize(raw)) {
        this.sendError(ws, 'PAYLOAD_TOO_LARGE');
        return;
      }
      if (!this.checkRateLimit(ws)) {
        this.sendError(ws, 'RATE_LIMIT', 'Too many messages');
        return;
      }
      const msg = this.parseMessage(raw);
      if (!msg) return;
      this.handleEvent(ws, msg.event, msg.data);
    });
  }

  private async handleEvent(ws: WpSocket, event: string, data: any) {
    switch (event) {
      case 'wp:join':
        return this.onJoin(ws, data);
      case 'wp:play':
        return this.onPlay(ws, data);
      case 'wp:pause':
        return this.onPause(ws, data);
      case 'wp:seek':
        return this.onSeek(ws, data);
      case 'wp:chat':
        return this.onChat(ws, data);
      case 'wp:kick':
        return this.onKick(ws, data);
      case 'wp:promote':
        return this.onPromote(ws, data);
      default:
        this.sendError(ws, 'UNKNOWN_EVENT', `Unknown event: ${event}`);
    }
  }

  private async onJoin(ws: WpSocket, data: { room_id: string }) {
    const roomId = data.room_id;
    if (!roomId) {
      this.sendError(ws, 'INVALID_DATA', 'room_id required');
      return;
    }

    // Verify membership
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: ws.userId! } },
      include: { user: { select: { username: true } } },
    });
    if (!member || member.leftAt) {
      this.sendError(ws, 'NOT_A_MEMBER');
      return;
    }

    ws.roomId = roomId;
    ws.memberRole = member.role;

    // Add to local room set
    if (!this.rooms.has(roomId)) this.rooms.set(roomId, new Set());
    this.rooms.get(roomId)!.add(ws);

    // Get current state from Redis
    const stateJson = await this.redis.get(`wp:${roomId}:state`);
    if (!stateJson) {
      this.sendError(ws, 'ROOM_NOT_FOUND');
      return;
    }
    const state: RoomState = JSON.parse(stateJson);

    // Calculate current position
    let currentPosition = state.position_sec;
    if (state.status === 'playing' && state.playing_since_ts) {
      currentPosition += (Date.now() - state.playing_since_ts) / 1000;
    }

    const onlineMembers = await this.redis.smembers(`wp:${roomId}:members`);

    this.sendEvent(ws, 'wp:state', {
      status: state.status,
      position_sec: currentPosition,
      members_online: onlineMembers,
      role: member.role,
    });

    // Broadcast member join
    this.publishToRoom(roomId, 'wp:member_join', {
      user_id: ws.userId,
      username: member.user.username,
    }, ws.userId);
  }

  private async onPlay(ws: WpSocket, data: { position_sec: number }) {
    if (!ws.roomId) return;
    if (!this.hasPlaybackControl(ws)) {
      this.sendError(ws, 'FORBIDDEN', 'No playback control');
      return;
    }

    // Check pause cooldown (host exempt)
    if (ws.memberRole !== 'host') {
      const cooldownKey = `wp:${ws.roomId}:pause_cooldown:${ws.userId}`;
      const hasCooldown = await this.redis.exists(cooldownKey);
      if (hasCooldown) {
        this.sendError(ws, 'PAUSE_COOLDOWN');
        return;
      }
    }

    const state: RoomState = {
      status: 'playing',
      position_sec: data.position_sec || 0,
      host_id: '',
      episode_id: '',
      playing_since_ts: Date.now(),
    };

    // Merge with existing state (preserve host_id, episode_id)
    const existing = await this.redis.get(`wp:${ws.roomId}:state`);
    if (existing) {
      const prev = JSON.parse(existing);
      state.host_id = prev.host_id;
      state.episode_id = prev.episode_id;
    }

    await this.redis.set(`wp:${ws.roomId}:state`, JSON.stringify(state));

    // Set cooldown for co_host
    if (ws.memberRole === 'co_host') {
      await this.redis.set(
        `wp:${ws.roomId}:pause_cooldown:${ws.userId}`,
        '1',
        'EX',
        5,
      );
    }

    this.publishToRoom(ws.roomId, 'wp:sync', {
      status: 'playing',
      position_sec: data.position_sec || 0,
      updated_by: ws.userId,
      server_ts: Date.now(),
    });
  }

  private async onPause(ws: WpSocket, data: { position_sec: number }) {
    if (!ws.roomId) return;
    if (!this.hasPlaybackControl(ws)) {
      this.sendError(ws, 'FORBIDDEN', 'No playback control');
      return;
    }

    // Check pause cooldown (host exempt)
    if (ws.memberRole !== 'host') {
      const cooldownKey = `wp:${ws.roomId}:pause_cooldown:${ws.userId}`;
      const hasCooldown = await this.redis.exists(cooldownKey);
      if (hasCooldown) {
        this.sendError(ws, 'PAUSE_COOLDOWN');
        return;
      }
    }

    // Calculate real position
    const existing = await this.redis.get(`wp:${ws.roomId}:state`);
    let realPosition = data.position_sec || 0;
    let hostId = '';
    let episodeId = '';
    if (existing) {
      const prev: RoomState = JSON.parse(existing);
      hostId = prev.host_id;
      episodeId = prev.episode_id;
      if (prev.status === 'playing' && prev.playing_since_ts) {
        realPosition =
          prev.position_sec + (Date.now() - prev.playing_since_ts) / 1000;
      }
    }

    const state: RoomState = {
      status: 'paused',
      position_sec: realPosition,
      host_id: hostId,
      episode_id: episodeId,
      playing_since_ts: null,
    };
    await this.redis.set(`wp:${ws.roomId}:state`, JSON.stringify(state));

    // Set cooldown
    if (ws.memberRole !== 'host') {
      const ttl = ws.memberRole === 'co_host' ? 5 : 10;
      await this.redis.set(
        `wp:${ws.roomId}:pause_cooldown:${ws.userId}`,
        '1',
        'EX',
        ttl,
      );
    }

    this.publishToRoom(ws.roomId, 'wp:sync', {
      status: 'paused',
      position_sec: realPosition,
      updated_by: ws.userId,
      server_ts: Date.now(),
    });
  }

  private async onSeek(ws: WpSocket, data: { position_sec: number }) {
    if (!ws.roomId) return;
    if (!this.hasPlaybackControl(ws)) {
      this.sendError(ws, 'FORBIDDEN', 'No playback control');
      return;
    }

    const existing = await this.redis.get(`wp:${ws.roomId}:state`);
    if (!existing) return;
    const prev: RoomState = JSON.parse(existing);

    const state: RoomState = {
      ...prev,
      position_sec: data.position_sec || 0,
      playing_since_ts: prev.status === 'playing' ? Date.now() : null,
    };
    await this.redis.set(`wp:${ws.roomId}:state`, JSON.stringify(state));

    this.publishToRoom(ws.roomId, 'wp:sync', {
      status: prev.status,
      position_sec: data.position_sec || 0,
      updated_by: ws.userId,
      server_ts: Date.now(),
    });
  }

  private async onChat(ws: WpSocket, data: { body: string }) {
    if (!ws.roomId || !data.body) return;
    const body = String(data.body).slice(0, 500);

    // Check mute
    const muteKey = `chat:mute:${ws.roomId}:${ws.userId}`;
    const isMuted = await this.redis.exists(muteKey);
    if (isMuted) {
      this.sendError(ws, 'MUTED');
      return;
    }

    // Chat rate limit: 20/min
    const rateKey = `chat:rate:${ws.roomId}:${ws.userId}`;
    const rateCount = await this.redis.incr(rateKey);
    if (rateCount === 1) await this.redis.expire(rateKey, 60);
    if (rateCount > CHAT_RATE_LIMIT) {
      this.sendError(ws, 'CHAT_RATE_LIMIT');
      return;
    }

    // Flood detection: same message hash
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 16);
    const floodKey = `chat:flood:${ws.roomId}:${ws.userId}:${hash}`;
    const floodCount = await this.redis.incr(floodKey);
    if (floodCount === 1) await this.redis.expire(floodKey, 60);
    if (floodCount >= CHAT_FLOOD_THRESHOLD) {
      // Mute for 5 min
      await this.redis.set(muteKey, '1', 'EX', CHAT_MUTE_TTL);
      this.sendError(ws, 'FLOOD_DETECTED');
      return;
    }

    // Get username for broadcast
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId: ws.roomId, userId: ws.userId! } },
      include: { user: { select: { username: true } } },
    });

    this.publishToRoom(ws.roomId, 'wp:chat:new', {
      user_id: ws.userId,
      username: member?.user.username,
      body,
      ts: Date.now(),
    });
  }

  private async onKick(ws: WpSocket, data: { user_id: string }) {
    if (!ws.roomId || !data.user_id) return;

    // Only host or co_host can kick
    if (ws.memberRole !== 'host' && ws.memberRole !== 'co_host') {
      this.sendError(ws, 'FORBIDDEN');
      return;
    }

    // co_host cannot kick host or co_host
    if (ws.memberRole === 'co_host') {
      const target = await this.prisma.roomMember.findUnique({
        where: {
          roomId_userId: { roomId: ws.roomId, userId: data.user_id },
        },
      });
      if (
        target &&
        (target.role === 'host' || target.role === 'co_host')
      ) {
        this.sendError(ws, 'FORBIDDEN', 'Cannot kick host or co_host');
        return;
      }
    }

    // Update DB
    await this.prisma.roomMember.update({
      where: {
        roomId_userId: { roomId: ws.roomId, userId: data.user_id },
      },
      data: { leftAt: new Date() },
    });
    await this.redis.srem(`wp:${ws.roomId}:members`, data.user_id);

    // Find and disconnect kicked user's socket
    const roomSockets = this.rooms.get(ws.roomId);
    if (roomSockets) {
      for (const s of roomSockets) {
        if (s.userId === data.user_id) {
          this.sendError(s, 'KICKED');
          roomSockets.delete(s);
          s.close(4003, 'Kicked');
        }
      }
    }

    this.publishToRoom(ws.roomId, 'wp:member_leave', {
      user_id: data.user_id,
    });
  }

  private async onPromote(
    ws: WpSocket,
    data: { user_id: string; role: string },
  ) {
    if (!ws.roomId) return;
    if (ws.memberRole !== 'host') {
      this.sendError(ws, 'FORBIDDEN', 'Only host can promote');
      return;
    }
    if (data.role !== 'co_host' && data.role !== 'viewer') {
      this.sendError(ws, 'INVALID_DATA', 'Invalid role');
      return;
    }

    await this.prisma.roomMember.update({
      where: {
        roomId_userId: { roomId: ws.roomId, userId: data.user_id },
      },
      data: { role: data.role },
    });

    // Update the target user's socket role
    const roomSockets = this.rooms.get(ws.roomId);
    if (roomSockets) {
      for (const s of roomSockets) {
        if (s.userId === data.user_id) {
          s.memberRole = data.role;
          this.sendEvent(s, 'wp:state', { role: data.role });
        }
      }
    }

    this.publishToRoom(ws.roomId, 'wp:role_changed', {
      user_id: data.user_id,
      role: data.role,
    });
  }

  private hasPlaybackControl(ws: WpSocket): boolean {
    return ws.memberRole === 'host' || ws.memberRole === 'co_host';
  }

  private publishToRoom(
    roomId: string,
    event: string,
    data: unknown,
    excludeUserId?: string,
  ) {
    // Broadcast locally
    this.broadcastToRoom(roomId, event, data, excludeUserId);
    // Publish to Redis for other instances
    this.redisPubSub.publish(
      `ws:${NAMESPACE}`,
      JSON.stringify({ roomId, event, data, excludeUserId }),
    );
  }

  private broadcastToRoom(
    roomId: string,
    event: string,
    data: unknown,
    excludeUserId?: string,
  ) {
    const sockets = this.rooms.get(roomId);
    if (!sockets) return;
    const message = JSON.stringify({ event, data });
    for (const s of sockets) {
      if (excludeUserId && s.userId === excludeUserId) continue;
      if (s.readyState === 1) {
        s.send(message);
      }
    }
  }

  protected override onDisconnect(socket: AuthenticatedSocket) {
    const ws = socket as WpSocket;
    if (ws.roomId) {
      const roomSockets = this.rooms.get(ws.roomId);
      if (roomSockets) {
        roomSockets.delete(ws);
        if (roomSockets.size === 0) this.rooms.delete(ws.roomId);
      }
      this.publishToRoom(ws.roomId, 'wp:member_leave', {
        user_id: ws.userId,
      });
    }
  }
}
