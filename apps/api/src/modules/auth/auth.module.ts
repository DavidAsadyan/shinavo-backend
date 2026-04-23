import { Module, OnModuleInit } from '@nestjs/common';
import { InjectQueue, BullModule } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { EmailVerifiedGuard } from '../../common/guards/email-verified.guard';
import { MailerService } from '../../common/services/mailer.service';
import { CleanupUnverifiedProcessor } from './jobs/cleanup-unverified.processor';
import { RedisModule } from '../../common/redis.module';

const CLEANUP_CRON = '0 * * * *'; // every hour

@Module({
  imports: [
    RedisModule,
    BullModule.registerQueue({ name: 'auth-cleanup' }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    JwtAuthGuard,
    RolesGuard,
    EmailVerifiedGuard,
    MailerService,
    CleanupUnverifiedProcessor,
  ],
  exports: [TokenService, JwtAuthGuard, RolesGuard, EmailVerifiedGuard, MailerService],
})
export class AuthModule implements OnModuleInit {
  constructor(
    @InjectQueue('auth-cleanup') private cleanupQueue: Queue,
  ) {}

  async onModuleInit() {
    await this.cleanupQueue.add(
      'cleanup-unverified',
      {},
      {
        repeat: { pattern: CLEANUP_CRON },
        jobId: 'cleanup-unverified-accounts',
        removeOnComplete: 10,
        removeOnFail: 5,
      },
    );
  }
}
