import { Module, OnModuleInit } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { WatchProgressController } from './watch-progress.controller';
import { WatchProgressService } from './watch-progress.service';
import { FlushProgressProcessor } from './jobs/flush-progress.processor';
import { AuthModule } from '../auth/auth.module';

const FLUSH_INTERVAL_SEC = 30;

@Module({
  imports: [
    AuthModule,
    BullModule.registerQueue({ name: 'progress-flush' }),
  ],
  controllers: [WatchProgressController],
  providers: [WatchProgressService, FlushProgressProcessor],
  exports: [WatchProgressService],
})
export class WatchProgressModule implements OnModuleInit {
  constructor(
    @InjectQueue('progress-flush') private flushQueue: Queue,
  ) {}

  async onModuleInit() {
    await this.flushQueue.add(
      'flush',
      {},
      {
        repeat: { every: FLUSH_INTERVAL_SEC * 1000 },
        jobId: 'progress-flush-repeatable',
        removeOnComplete: 5,
        removeOnFail: 10,
      },
    );
  }
}
