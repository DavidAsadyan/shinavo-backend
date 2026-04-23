import {
  Controller,
  Get,
  Param,
  UseGuards,
  Res,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiBearerAuth,
  ApiHeader,
} from '@nestjs/swagger';
import { StreamService } from './stream.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Episodes')
@ApiBearerAuth('access-token')
@Controller('episodes')
@UseGuards(JwtAuthGuard)
export class StreamController {
  constructor(private streamService: StreamService) {}

  @ApiOperation({ summary: 'Получить signed URL для стриминга эпизода' })
  @ApiParam({ name: 'id', description: 'UUID эпизода' })
  @ApiResponse({
    status: 200,
    description: 'Signed stream URL. Заголовок X-Media-Source: stale означает устаревший кэш.',
    schema: {
      properties: {
        url: { type: 'string', example: 'https://media.example.com/episode.m3u8?token=abc' },
        warning: { type: 'string', nullable: true, example: 'Using cached URL from provider' },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Не авторизован' })
  @ApiResponse({ status: 404, description: 'Эпизод не найден' })
  @ApiResponse({ status: 503, description: 'Медиапровайдер недоступен' })
  @ApiHeader({ name: 'X-Media-Source', description: 'stale — если URL взят из устаревшего кэша', required: false })
  @Get(':id/stream')
  async getStreamUrl(
    @Param('id') id: string,
    @CurrentUser() user: { sub: string },
    @Res({ passthrough: true }) res: any,
  ) {
    const result = await this.streamService.getSignedUrl(id, user.sub);

    if (result.stale) {
      res.header('X-Media-Source', 'stale');
    }

    const { stale: _s, ...response } = result;
    return response;
  }
}
