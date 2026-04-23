import {
  Controller,
  Put,
  Get,
  Param,
  Query,
  Body,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { WatchProgressService } from './watch-progress.service';
import { UpdateProgressDto } from './dto/update-progress.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Watch Progress')
@ApiBearerAuth('access-token')
@Controller('progress')
@UseGuards(JwtAuthGuard)
export class WatchProgressController {
  constructor(private progressService: WatchProgressService) {}

  @ApiOperation({ summary: 'Сохранить/обновить прогресс просмотра эпизода' })
  @ApiParam({ name: 'episodeId', description: 'UUID эпизода' })
  @ApiResponse({ status: 200, description: 'Прогресс сохранён' })
  @Put(':episodeId')
  upsert(
    @CurrentUser() user: { sub: string },
    @Param('episodeId') episodeId: string,
    @Body() dto: UpdateProgressDto,
  ) {
    return this.progressService.upsert(user.sub, episodeId, dto);
  }

  @ApiOperation({ summary: 'История просмотра пользователя' })
  @ApiQuery({ name: 'cursor', required: false, description: 'Курсор пагинации' })
  @ApiQuery({ name: 'limit', required: false, description: 'Лимит результатов' })
  @ApiResponse({ status: 200, description: 'История просмотра' })
  @Get('history')
  getHistory(
    @CurrentUser() user: { sub: string },
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.progressService.getHistory(
      user.sub,
      cursor,
      limit ? parseInt(limit, 10) : 20,
    );
  }

  @ApiOperation({ summary: 'Получить прогресс по конкретному эпизоду' })
  @ApiParam({ name: 'episodeId', description: 'UUID эпизода' })
  @ApiResponse({ status: 200, description: 'Прогресс просмотра' })
  @Get(':episodeId')
  getProgress(
    @CurrentUser() user: { sub: string },
    @Param('episodeId') episodeId: string,
  ) {
    return this.progressService.getProgress(user.sub, episodeId);
  }
}
