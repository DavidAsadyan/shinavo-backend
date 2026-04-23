import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import {
  LoginRateLimit,
  RegisterRateLimit,
  RefreshRateLimit,
} from './rate-limit.middleware';

@Module({})
export class RateLimitModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoginRateLimit).forRoutes('auth/login');
    consumer.apply(RegisterRateLimit).forRoutes('auth/register');
    consumer.apply(RefreshRateLimit).forRoutes('auth/refresh');
  }
}
