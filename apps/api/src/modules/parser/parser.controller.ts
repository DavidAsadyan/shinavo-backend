import { Controller, Post, Get, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ParserService } from './parser.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Admin')
@ApiBearerAuth('access-token')
@Controller('admin/parser')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ParserController {
  constructor(private parserService: ParserService) {}

  @ApiOperation({ summary: 'Запустить ручной fetch для провайдера (admin)' })
  @ApiParam({ name: 'providerId', description: 'ID провайдера', example: 'anilibria' })
  @ApiResponse({ status: 201, description: 'Задача поставлена в очередь' })
  @Post('trigger/:providerId')
  trigger(@Param('providerId') providerId: string) {
    return this.parserService.triggerFetch(providerId);
  }

  @ApiOperation({ summary: 'Статус парсера: очереди, circuit breakers, кэш (admin)' })
  @ApiResponse({ status: 200, description: 'Статус парсера' })
  @Get('status')
  status() {
    return this.parserService.getStatus();
  }

  @ApiOperation({ summary: 'Список задач в dead letter queue (admin)' })
  @ApiResponse({ status: 200, description: 'Dead letter jobs' })
  @Get('dead-jobs')
  deadJobs() {
    return this.parserService.getDeadJobs();
  }

  @ApiOperation({ summary: 'Перезапустить задачу из dead letter queue (admin)' })
  @ApiParam({ name: 'jobId', description: 'ID задачи' })
  @ApiResponse({ status: 201, description: 'Задача поставлена на повтор' })
  @Post('retry/:jobId')
  retryJob(@Param('jobId') jobId: string) {
    return this.parserService.retryDeadJob(jobId);
  }
}
