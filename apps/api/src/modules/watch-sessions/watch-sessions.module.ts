import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { WatchSessionsController } from './watch-sessions.controller';
import { WatchSessionsService } from './watch-sessions.service';
import { FinalizeSessionProcessor } from './jobs/finalize-session.processor';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    BullModule.registerQueue({ name: 'sessions-finalize' }),
  ],
  controllers: [WatchSessionsController],
  providers: [WatchSessionsService, FinalizeSessionProcessor],
  exports: [WatchSessionsService],
})
export class WatchSessionsModule {}
