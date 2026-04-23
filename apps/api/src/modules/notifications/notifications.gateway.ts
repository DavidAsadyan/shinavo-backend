import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import type WebSocket from 'ws';
import type { IncomingMessage } from 'http';
import { BaseWsGateway } from '../../common/ws/base-ws.gateway';
import { WsAuthGuard } from '../../common/ws/ws-auth.guard';
import { ConnectionRegistry, AuthenticatedSocket } from '../../common/ws/connection-registry';
import { RedisPubSubService } from '../../common/ws/redis-pub-sub.service';
import { WsBootstrapService } from '../../common/ws/ws-bootstrap.service';
import { NotificationsService } from './notifications.service';

const NAMESPACE = '/ws/notifications';

@Injectable()
export class NotificationsGateway
  extends BaseWsGateway
  implements OnModuleInit, OnModuleDestroy
{
  protected readonly namespace = NAMESPACE;
  protected readonly logger = new Logger(NotificationsGateway.name);

  // Track per-user subscriptions so we can unsubscribe on disconnect
  private userSubscriptions = new Map<string, (msg: string) => void>();

  constructor(
    wsAuth: WsAuthGuard,
    registry: ConnectionRegistry,
    private redisPubSub: RedisPubSubService,
    private wsBootstrap: WsBootstrapService,
    private notificationsService: NotificationsService,
  ) {
    super(wsAuth, registry);
  }

  onModuleInit() {
    this.wsBootstrap.registerGateway(NAMESPACE, (socket, request) =>
      this.onConnection(socket, request),
    );
    this.startHeartbeat();
    this.logger.log('Notifications WS Gateway initialized');
  }

  onModuleDestroy() {
    this.stopHeartbeat();
    // Unsubscribe all
    for (const [channel, handler] of this.userSubscriptions) {
      this.redisPubSub.unsubscribe(channel, handler);
    }
    this.userSubscriptions.clear();
  }

  private async onConnection(socket: WebSocket, request: IncomingMessage) {
    const ws = await this.handleConnection(socket, request);
    if (!ws) return;

    // Send current unread count on connect
    const count = await this.notificationsService.getUnreadCount(ws.userId!);
    this.sendEvent(ws, 'notif:count', { unread_count: count });

    // Subscribe to Redis channel for this user's notifications
    const channel = `notif:${ws.userId}`;
    const handler = (msg: string) => {
      try {
        const { notification } = JSON.parse(msg);
        // Send to all sockets of this user in this namespace
        const sockets = this.registry.getSockets(ws.userId!, NAMESPACE);
        if (!sockets) return;
        for (const s of sockets) {
          if (s.readyState === 1) {
            this.sendEvent(s, 'notif:new', notification);
          }
        }
        // Also send updated count
        this.notificationsService
          .getUnreadCount(ws.userId!)
          .then((c) => {
            for (const s of sockets) {
              if (s.readyState === 1) {
                this.sendEvent(s, 'notif:count', { unread_count: c });
              }
            }
          })
          .catch(() => {});
      } catch {}
    };

    this.redisPubSub.subscribe(channel, handler);
    this.userSubscriptions.set(`${channel}:${(ws as any).__connId}`, handler);

    // Store connId for cleanup
    (ws as any).__connId = `${ws.userId}:${Date.now()}`;
    (ws as any).__notifChannel = channel;
    (ws as any).__notifHandler = handler;

    ws.on('message', (raw) => {
      if (!this.checkPayloadSize(raw)) {
        this.sendError(ws, 'PAYLOAD_TOO_LARGE');
        return;
      }
      // Notifications namespace is mostly server→client, no client events needed
    });
  }

  protected override onDisconnect(socket: AuthenticatedSocket) {
    const channel = (socket as any).__notifChannel as string | undefined;
    const handler = (socket as any).__notifHandler as
      | ((msg: string) => void)
      | undefined;
    if (channel && handler) {
      this.redisPubSub.unsubscribe(channel, handler);
    }
  }
}
