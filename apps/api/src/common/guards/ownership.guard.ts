import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';

@Injectable()
export abstract class OwnershipGuard implements CanActivate {
  constructor(protected prisma: PrismaService) {}

  abstract getResource(
    resourceId: string,
  ): Promise<{ userId: string } | null>;

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (['admin', 'moderator'].includes(user.role)) {
      return true;
    }

    const resourceId = request.params.id;
    const resource = await this.getResource(resourceId);

    if (!resource) {
      return true; // let controller handle 404
    }

    if (resource.userId !== user.sub) {
      throw new ForbiddenException('You do not own this resource');
    }

    return true;
  }
}
