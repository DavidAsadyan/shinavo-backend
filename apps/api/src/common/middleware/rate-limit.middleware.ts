import { Injectable, NestMiddleware, HttpStatus } from '@nestjs/common';
import { RedisService } from '../redis.service';

interface RateLimitConfig {
  max: number;
  windowSec: number;
  keyPrefix: string;
  keyExtractor: (req: any) => string;
}

async function checkRateLimit(
  redis: RedisService,
  config: RateLimitConfig,
  req: any,
  res: any,
  next: () => void,
) {
  const key = `rl:${config.keyPrefix}:${config.keyExtractor(req)}`;
  const now = Date.now();
  const windowStart = now - config.windowSec * 1000;

  const pipeline = redis.pipeline();
  pipeline.zremrangebyscore(key, 0, windowStart);
  pipeline.zadd(key, now, `${now}:${Math.random()}`);
  pipeline.zcard(key);
  pipeline.expire(key, config.windowSec);
  const results = await pipeline.exec();

  const count = results![2][1] as number;
  const remaining = Math.max(0, config.max - count);
  const resetAt = Math.ceil((now + config.windowSec * 1000) / 1000);

  // Fastify raw reply
  const reply = res.raw ? res : res;
  if (typeof res.header === 'function') {
    res.header('X-RateLimit-Limit', String(config.max));
    res.header('X-RateLimit-Remaining', String(remaining));
    res.header('X-RateLimit-Reset', String(resetAt));
  } else if (typeof res.setHeader === 'function') {
    res.setHeader('X-RateLimit-Limit', String(config.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetAt));
  }

  if (count > config.max) {
    if (typeof res.header === 'function') {
      res.header('Retry-After', String(config.windowSec));
      res.status(HttpStatus.TOO_MANY_REQUESTS).send({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Too many requests',
        retryAfter: config.windowSec,
      });
    } else {
      res.statusCode = HttpStatus.TOO_MANY_REQUESTS;
      res.setHeader('Retry-After', String(config.windowSec));
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many requests',
          retryAfter: config.windowSec,
        }),
      );
    }
    return;
  }

  next();
}

@Injectable()
export class LoginRateLimit implements NestMiddleware {
  constructor(private redis: RedisService) {}
  async use(req: any, res: any, next: () => void) {
    await checkRateLimit(
      this.redis,
      { max: 5, windowSec: 60, keyPrefix: 'login', keyExtractor: (r) => r.ip || r.socket?.remoteAddress || 'unknown' },
      req, res, next,
    );
  }
}

@Injectable()
export class RegisterRateLimit implements NestMiddleware {
  constructor(private redis: RedisService) {}
  async use(req: any, res: any, next: () => void) {
    await checkRateLimit(
      this.redis,
      { max: 3, windowSec: 3600, keyPrefix: 'register', keyExtractor: (r) => r.ip || r.socket?.remoteAddress || 'unknown' },
      req, res, next,
    );
  }
}

@Injectable()
export class RefreshRateLimit implements NestMiddleware {
  constructor(private redis: RedisService) {}
  async use(req: any, res: any, next: () => void) {
    await checkRateLimit(
      this.redis,
      {
        max: 10,
        windowSec: 60,
        keyPrefix: 'refresh',
        keyExtractor: (r) => r.cookies?.refresh_token?.slice(0, 8) || r.ip || r.socket?.remoteAddress || 'unknown',
      },
      req, res, next,
    );
  }
}
