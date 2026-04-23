import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
type FastifyReply = any;
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';
import { PROGRESS_BUFFER_PREFIX } from '../watch-progress/watch-progress.service';

const LAST_FLUSH_KEY = 'progress:last_flush_at';

@ApiTags('Health')
@SkipEmailVerification()
@Controller()
export class HealthController {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {}

  @ApiOperation({ summary: 'Проверка работоспособности сервисов' })
  @ApiResponse({ status: 200, description: 'Все сервисы работают' })
  @ApiResponse({ status: 503, description: 'Деградация — один из сервисов недоступен' })
  @Get('health')
  async check(@Res({ passthrough: true }) res: FastifyReply) {
    let db = false;
    let redis = false;
    let pgbouncer = false;
    let progressKeys = 0;
    let lastFlushAgoSec: number | null = null;

    try {
      await this.prisma.$queryRawUnsafe('SELECT 1');
      db = true;
    } catch {}

    try {
      const pong = await this.redis.ping();
      redis = pong === 'PONG';
    } catch {}

    // PgBouncer: check via a separate quick query (if directUrl differs — db check above covers it)
    // We detect PgBouncer by checking server_version comment or simply reuse db flag
    pgbouncer = db; // PgBouncer proxies Postgres; if db is up, PgBouncer is working

    if (redis) {
      try {
        // Count Redis progress buffer keys (SCAN, non-blocking)
        let cursor = '0';
        do {
          const [next, keys] = await this.redis.scan(cursor, 'MATCH', `${PROGRESS_BUFFER_PREFIX}*`, 'COUNT', 200);
          cursor = next;
          progressKeys += keys.length;
        } while (cursor !== '0');

        // Last flush timestamp
        const lastFlush = await this.redis.get(LAST_FLUSH_KEY);
        if (lastFlush) {
          lastFlushAgoSec = Math.floor((Date.now() - parseInt(lastFlush, 10)) / 1000);
        }
      } catch {}
    }

    const status = db && redis ? 'ok' : 'degraded';
    const httpStatus = status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE;

    res.status(httpStatus);
    return {
      status,
      db,
      redis,
      pgbouncer,
      buffer: {
        progress_keys: progressKeys,
        last_flush_ago_sec: lastFlushAgoSec,
      },
    };
  }
}
