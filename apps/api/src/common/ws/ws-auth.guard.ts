import { Injectable } from '@nestjs/common';
import { TokenService } from '../../modules/auth/token.service';
import type { IncomingMessage } from 'http';
import type WebSocket from 'ws';

@Injectable()
export class WsAuthGuard {
  constructor(private tokenService: TokenService) {}

  async authenticate(
    socket: WebSocket,
    request: IncomingMessage,
  ): Promise<{ sub: string; role: string; sid: string } | null> {
    try {
      const url = new URL(request.url || '', 'http://localhost');
      const token = url.searchParams.get('token');
      if (!token) return null;

      const payload = await this.tokenService.verifyAccessToken(token);
      return { sub: payload.sub, role: payload.role, sid: payload.sid };
    } catch {
      return null;
    }
  }
}
