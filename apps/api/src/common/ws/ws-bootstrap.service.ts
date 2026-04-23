import { Injectable, Logger } from '@nestjs/common';
import { WebSocketServer as WsServer } from 'ws';
import type { Server as HttpServer } from 'http';
import type { IncomingMessage } from 'http';
import type { Duplex } from 'stream';

export type WsConnectionHandler = (
  socket: import('ws').WebSocket,
  request: IncomingMessage,
) => void;

@Injectable()
export class WsBootstrapService {
  private readonly logger = new Logger(WsBootstrapService.name);
  private readonly gateways = new Map<
    string,
    { server: WsServer; handler: WsConnectionHandler }
  >();

  registerGateway(path: string, handler: WsConnectionHandler): WsServer {
    const wss = new WsServer({ noServer: true });
    this.gateways.set(path, { server: wss, handler });
    this.logger.log(`Registered WS gateway: ${path}`);
    return wss;
  }

  attach(httpServer: HttpServer): void {
    httpServer.on(
      'upgrade',
      (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        const pathname = new URL(
          request.url || '/',
          'http://localhost',
        ).pathname;

        const entry = this.gateways.get(pathname);
        if (!entry) {
          socket.destroy();
          return;
        }

        entry.server.handleUpgrade(request, socket, head, (ws) => {
          entry.handler(ws, request);
        });
      },
    );

    this.logger.log(
      `WS upgrade handler attached for paths: ${[...this.gateways.keys()].join(', ')}`,
    );
  }
}
