import { Module, OnModuleInit } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ArchiveSignalsProcessor } from './jobs/archive-signals.processor';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'maintenance' }),
  ],
  providers: [ArchiveSignalsProcessor],
})
export class MaintenanceModule implements OnModuleInit {
  constructor(
    @InjectQueue('maintenance') private maintenanceQueue: Queue,
  ) {}

  async onModuleInit() {
    // signals:archive — every day at 03:00
    await this.maintenanceQueue.add(
      'signals:archive',
      {},
      {
        repeat: { pattern: '0 3 * * *' },
        jobId: 'signals-archive',
        removeOnComplete: 5,
        removeOnFail: 10,
      },
    );

    // signals:create_partitions — 1st of every month at 00:00
    await this.maintenanceQueue.add(
      'signals:create_partitions',
      {},
      {
        repeat: { pattern: '0 0 1 * *' },
        jobId: 'signals-create-partitions',
        removeOnComplete: 5,
        removeOnFail: 10,
      },
    );

    // messages:archive — every day at 04:00
    await this.maintenanceQueue.add(
      'messages:archive',
      {},
      {
        repeat: { pattern: '0 4 * * *' },
        jobId: 'messages-archive',
        removeOnComplete: 5,
        removeOnFail: 10,
      },
    );

    // notifications:cleanup — every day at 02:00
    await this.maintenanceQueue.add(
      'notifications:cleanup',
      {},
      {
        repeat: { pattern: '0 2 * * *' },
        jobId: 'notifications-cleanup',
        removeOnComplete: 5,
        removeOnFail: 10,
      },
    );

    // stats:streak-check — every day at 00:05
    await this.maintenanceQueue.add(
      'stats:streak-check',
      {},
      {
        repeat: { pattern: '5 0 * * *' },
        jobId: 'stats-streak-check',
        removeOnComplete: 5,
        removeOnFail: 10,
      },
    );
  }
}
