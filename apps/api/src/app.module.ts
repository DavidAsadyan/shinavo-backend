import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { BullModule } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { EmailVerifiedGuard } from './common/guards/email-verified.guard';
import { AppConfigModule } from './config/config.module';
import { PrismaModule } from './common/prisma.module';
import { RedisModule } from './common/redis.module';
import { WsModule } from './common/ws/ws.module';
import { RateLimitModule } from './common/middleware/rate-limit.module';
import { HealthModule } from './modules/health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { WatchProgressModule } from './modules/watch-progress/watch-progress.module';
import { WatchPartyModule } from './modules/watch-party/watch-party.module';
import { DmModule } from './modules/dm/dm.module';
import { VoiceModule } from './modules/voice/voice.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { ParserModule } from './modules/parser/parser.module';
import { UserListsModule } from './modules/user-lists/user-lists.module';
import { RecommendationsModule } from './modules/recommendations/recommendations.module';
import { ProfileModule } from './modules/profile/profile.module';
import { AccountModule } from './modules/account/account.module';
import { FriendsModule } from './modules/friends/friends.module';
import { DocsModule } from './modules/docs/docs.module';
import { MaintenanceModule } from './modules/maintenance/maintenance.module';
import { MetricsModule } from './modules/metrics/metrics.module';
import { WatchSessionsModule } from './modules/watch-sessions/watch-sessions.module';
import { StatsModule } from './modules/stats/stats.module';

@Module({
  imports: [
    AppConfigModule,
    EventEmitterModule.forRoot(),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          url: config.get<string>('REDIS_QUEUE_URL') ?? config.get<string>('REDIS_URL'),
        },
      }),
    }),
    PrismaModule,
    RedisModule,
    WsModule,
    RateLimitModule,
    HealthModule,
    AuthModule,
    CatalogModule,
    WatchProgressModule,
    WatchPartyModule,
    DmModule,
    VoiceModule,
    NotificationsModule,
    ModerationModule,
    ParserModule,
    UserListsModule,
    RecommendationsModule,
    ProfileModule,
    AccountModule,
    FriendsModule,
    DocsModule,
    MaintenanceModule,
    MetricsModule,
    WatchSessionsModule,
    StatsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: EmailVerifiedGuard },
  ],
})
export class AppModule {}
