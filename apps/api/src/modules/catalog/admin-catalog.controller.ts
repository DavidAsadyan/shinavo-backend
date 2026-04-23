import {
  Controller,
  Post,
  Get,
  Param,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ApiTags, ApiOperation, ApiParam, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Admin — Catalog')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
@Controller('admin/catalog')
export class AdminCatalogController {
  constructor(
    @InjectQueue('catalog-seed') private seedQueue: Queue,
  ) {}

  @ApiOperation({ summary: 'Запустить импорт каталога из JSON' })
  @ApiResponse({ status: 201, description: 'Задача импорта поставлена в очередь' })
  @Post('seed')
  async startSeed() {
    const job = await this.seedQueue.add(
      'import-json',
      {},
      { removeOnComplete: 5, removeOnFail: 10 },
    );
    return { jobId: job.id, status: 'queued' };
  }

  @ApiOperation({ summary: 'Статус задачи импорта по jobId' })
  @ApiParam({ name: 'jobId', description: 'ID задачи BullMQ', example: '1' })
  @ApiResponse({ status: 200, description: 'Состояние задачи' })
  @ApiResponse({ status: 404, description: 'Задача не найдена' })
  @Get('seed/status/:jobId')
  async getSeedStatus(@Param('jobId') jobId: string) {
    const job = await this.seedQueue.getJob(jobId);
    if (!job) throw new NotFoundException(`Job ${jobId} not found`);

    const state = await job.getState();
    const progress = job.progress;
    const result = job.returnvalue;
    const failedReason = job.failedReason;

    return { jobId, state, progress, result, failedReason };
  }
}
