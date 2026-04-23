import { Logger } from '@nestjs/common';
import type { IncomingMessage } from 'http';
import type WebSocket from 'ws';
import { WsAuthGuard } from './ws-auth.guard';
import { ConnectionRegistry, AuthenticatedSocket } from './connection-registry';

const MAX_PAYLOAD_BYTES = 4096;
const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 90_000;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;

export abstract class BaseWsGateway {
  protected abstract readonly namespace: string;
  protected abstract readonly logger: Logger;

  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;

  constructor(
    protected readonly wsAuth: WsAuthGuard,
    protected readonly registry: ConnectionRegistry,
  ) {}

  protected startHeartbeat(): void {
    this.heartbeatInterval = setInterval(() => {
      const now = Date.now();
      this.registry.forEachInNamespace(this.namespace, (socket) => {
        const lastPong = (socket as any).__lastPong as number | undefined;
        if (lastPong && now - lastPong > HEARTBEAT_TIMEOUT_MS) {
          socket.close(4009, 'Heartbeat timeout');
          return;
        }
        if (socket.readyState === 1) {
          socket.ping();
        }
      });
    }, HEARTBEAT_INTERVAL_MS);
  }

  protected stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  protected async handleConnection(
    socket: WebSocket,
    request: IncomingMessage,
  ): Promise<AuthenticatedSocket | null> {
    const user = await this.wsAuth.authenticate(socket, request);
    if (!user) {
      socket.close(4001, 'Unauthorized');
      return null;
    }

    const ws = socket as AuthenticatedSocket;
    ws.userId = user.sub;
    ws.userRole = user.role;
    ws.sessionId = user.sid;
    ws.namespace = this.namespace;
    ws.msgCount = 0;
    ws.msgWindowStart = Date.now();

    (ws as any).__lastPong = Date.now();
    ws.on('pong', () => {
      (ws as any).__lastPong = Date.now();
    });

    this.registry.register(user.sub, this.namespace, ws);

    ws.on('close', () => {
      this.registry.unregister(user.sub, this.namespace, ws);
      this.onDisconnect(ws);
    });

    return ws;
  }

  protected checkPayloadSize(data: WebSocket.RawData): boolean {
    const size =
      data instanceof Buffer
        ? data.length
        : typeof data === 'string'
          ? Buffer.byteLength(data)
          : 0;
    return size <= MAX_PAYLOAD_BYTES;
  }

  protected checkRateLimit(socket: AuthenticatedSocket): boolean {
    const now = Date.now();
    if (now - (socket.msgWindowStart || 0) > RATE_LIMIT_WINDOW_MS) {
      socket.msgCount = 0;
      socket.msgWindowStart = now;
    }
    socket.msgCount = (socket.msgCount || 0) + 1;
    return socket.msgCount <= RATE_LIMIT_MAX;
  }

  protected sendError(
    socket: AuthenticatedSocket,
    code: string,
    message?: string,
  ): void {
    if (socket.readyState === 1) {
      socket.send(
        JSON.stringify({ event: 'ws:error', data: { code, message } }),
      );
    }
  }

  protected sendEvent(
    socket: AuthenticatedSocket,
    event: string,
    data: unknown,
  ): void {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify({ event, data }));
    }
  }

  protected parseMessage(
    data: WebSocket.RawData,
  ): { event: string; data: any } | null {
    try {
      const str = typeof data === 'string' ? data : data.toString();
      const parsed = JSON.parse(str);
      if (typeof parsed.event !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  protected onDisconnect(_socket: AuthenticatedSocket): void {
    // Override in subclasses
  }
}
