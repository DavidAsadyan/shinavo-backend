import { Module, OnModuleInit } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { RecommendationsController } from './recommendations.controller';
import { RecommendationsService } from './recommendations.service';
import { RecommendationSignalsService } from './recommendation-signals.service';
import { RecommendationsListener } from './recommendations.listener';
import { RecsComputeProcessor } from './jobs/compute-similarity.processor';
import { AuthModule } from '../auth/auth.module';

const COMPUTE_CRON = '0 */6 * * *'; // every 6 hours

@Module({
  imports: [
    AuthModule,
    BullModule.registerQueue({ name: 'recs-compute' }),
  ],
  controllers: [RecommendationsController],
  providers: [
    RecommendationsService,
    RecommendationSignalsService,
    RecommendationsListener,
    RecsComputeProcessor,
  ],
  exports: [RecommendationSignalsService],
})
export class RecommendationsModule implements OnModuleInit {
  constructor(
    @InjectQueue('recs-compute') private computeQueue: Queue,
  ) {}

  async onModuleInit() {
    await this.computeQueue.add(
      'compute-similarity',
      {},
      {
        repeat: { pattern: COMPUTE_CRON },
        jobId: 'compute-similarity-cron',
        removeOnComplete: { count: 5 },
      },
    );
  }
}
