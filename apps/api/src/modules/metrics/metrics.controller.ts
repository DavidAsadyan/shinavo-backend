import { Controller, Get, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';
import { MetricsService } from '../../common/services/metrics.service';

type FastifyReply = any;

@ApiExcludeController()
@SkipEmailVerification()
@Controller('metrics')
export class MetricsController {
  constructor(private metrics: MetricsService) {}

  @Get()
  async getMetrics(@Res({ passthrough: true }) res: FastifyReply) {
    res.header('Content-Type', this.metrics.getContentType());
    return this.metrics.getMetrics();
  }
}
