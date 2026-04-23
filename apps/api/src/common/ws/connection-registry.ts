import { Injectable } from '@nestjs/common';
import type WebSocket from 'ws';

const MAX_CONNECTIONS_PER_NAMESPACE = 3;

export interface AuthenticatedSocket extends WebSocket {
  userId?: string;
  userRole?: string;
  sessionId?: string;
  namespace?: string;
  msgCount?: number;
  msgWindowStart?: number;
}

@Injectable()
export class ConnectionRegistry {
  // userId -> namespace -> Set<socket>
  private connections = new Map<string, Map<string, Set<AuthenticatedSocket>>>();

  register(
    userId: string,
    namespace: string,
    socket: AuthenticatedSocket,
  ): void {
    if (!this.connections.has(userId)) {
      this.connections.set(userId, new Map());
    }
    const userMap = this.connections.get(userId)!;
    if (!userMap.has(namespace)) {
      userMap.set(namespace, new Set());
    }
    const sockets = userMap.get(namespace)!;

    // Enforce max connections per namespace — disconnect oldest
    if (sockets.size >= MAX_CONNECTIONS_PER_NAMESPACE) {
      const oldest = sockets.values().next().value!;
      oldest.close(4008, 'Too many connections');
      sockets.delete(oldest);
    }

    sockets.add(socket);
  }

  unregister(
    userId: string,
    namespace: string,
    socket: AuthenticatedSocket,
  ): void {
    const userMap = this.connections.get(userId);
    if (!userMap) return;
    const sockets = userMap.get(namespace);
    if (!sockets) return;
    sockets.delete(socket);
    if (sockets.size === 0) userMap.delete(namespace);
    if (userMap.size === 0) this.connections.delete(userId);
  }

  getSockets(
    userId: string,
    namespace: string,
  ): Set<AuthenticatedSocket> | undefined {
    return this.connections.get(userId)?.get(namespace);
  }

  getSocket(
    userId: string,
    namespace: string,
  ): AuthenticatedSocket | undefined {
    const sockets = this.getSockets(userId, namespace);
    if (!sockets || sockets.size === 0) return undefined;
    // Return the most recently added (last in Set iteration)
    let last: AuthenticatedSocket | undefined;
    for (const s of sockets) last = s;
    return last;
  }

  isOnline(userId: string, namespace: string): boolean {
    const sockets = this.getSockets(userId, namespace);
    return !!sockets && sockets.size > 0;
  }

  broadcastToNamespace(
    namespace: string,
    event: string,
    data: unknown,
    excludeUserId?: string,
  ): void {
    const message = JSON.stringify({ event, data });
    for (const [userId, userMap] of this.connections) {
      if (excludeUserId && userId === excludeUserId) continue;
      const sockets = userMap.get(namespace);
      if (!sockets) continue;
      for (const socket of sockets) {
        if (socket.readyState === 1) {
          socket.send(message);
        }
      }
    }
  }

  forEachInNamespace(
    namespace: string,
    fn: (socket: AuthenticatedSocket, userId: string) => void,
  ): void {
    for (const [userId, userMap] of this.connections) {
      const sockets = userMap.get(namespace);
      if (!sockets) continue;
      for (const socket of sockets) fn(socket, userId);
    }
  }
}
