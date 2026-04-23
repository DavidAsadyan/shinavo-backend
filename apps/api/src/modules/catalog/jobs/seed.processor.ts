import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ImportService } from '../services/import.service';
import * as path from 'path';

@Processor('catalog-seed')
export class SeedProcessor extends WorkerHost {
  private readonly logger = new Logger(SeedProcessor.name);

  constructor(private importer: ImportService) {
    super();
  }

  async process(job: Job): Promise<any> {
    this.logger.log(`Starting catalog seed job ${job.id}`);
    await job.updateProgress(0);

    const jsonPath =
      job.data?.filePath ??
      path.resolve(__dirname, '../../../../../../src/modules/catalog/data/anime-base.json');

    const result = await this.importer.importFromJson(jsonPath);
    await job.updateProgress(100);

    this.logger.log(
      `Seed job ${job.id} done: imported=${result.imported}, updated=${result.updated}, errors=${result.errors.length}`,
    );
    return result;
  }
}
