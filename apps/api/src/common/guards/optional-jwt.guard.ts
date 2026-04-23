import { Injectable, CanActivate, ExecutionContext } from '@nestjs/common';
import { TokenService } from '../../modules/auth/token.service';

@Injectable()
export class OptionalJwtGuard implements CanActivate {
  constructor(private tokenService: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers.authorization;

    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      try {
        request.user = await this.tokenService.verifyAccessToken(token);
      } catch {
        // Invalid token — treat as anonymous
      }
    }

    return true;
  }
}
