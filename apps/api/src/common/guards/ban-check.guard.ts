import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { RedisService } from '../redis.service';

@Injectable()
export class BanCheckGuard implements CanActivate {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    // Only check for authenticated users
    if (!user?.sub) return true;

    const userId = user.sub;
    const cacheKey = `banned:${userId}`;

    // Check Redis cache first
    const cached = await this.redis.get(cacheKey);
    if (cached === '1') {
      throw new ForbiddenException({ code: 'ACCOUNT_BANNED' });
    }
    if (cached === '0') {
      return true;
    }

    // Cache miss — query DB
    const dbUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isBanned: true },
    });

    if (!dbUser) return true;

    if (dbUser.isBanned) {
      await this.redis.set(cacheKey, '1', 'EX', 86400);
      throw new ForbiddenException({ code: 'ACCOUNT_BANNED' });
    }

    await this.redis.set(cacheKey, '0', 'EX', 86400);
    return true;
  }
}
