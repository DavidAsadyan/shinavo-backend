import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisPubSubService implements OnModuleDestroy {
  private subscriber: Redis;
  private publisher: Redis;
  private handlers = new Map<string, Set<(message: string) => void>>();

  constructor(private config: ConfigService) {
    const url = this.config.get<string>('REDIS_URL')!;
    this.subscriber = new Redis(url);
    this.publisher = new Redis(url);
  }

  subscribe(channel: string, handler: (message: string) => void): void {
    if (!this.handlers.has(channel)) {
      this.handlers.set(channel, new Set());
      this.subscriber.subscribe(channel);
    }
    this.handlers.get(channel)!.add(handler);

    // Ensure the message listener is set up once
    if (this.handlers.size === 1) {
      this.subscriber.on('message', (ch, msg) => {
        const fns = this.handlers.get(ch);
        if (fns) fns.forEach((fn) => fn(msg));
      });
    }
  }

  unsubscribe(channel: string, handler: (message: string) => void): void {
    const fns = this.handlers.get(channel);
    if (!fns) return;
    fns.delete(handler);
    if (fns.size === 0) {
      this.handlers.delete(channel);
      this.subscriber.unsubscribe(channel);
    }
  }

  publish(channel: string, message: string): void {
    this.publisher.publish(channel, message);
  }

  async onModuleDestroy() {
    await this.subscriber.quit();
    await this.publisher.quit();
  }
}
