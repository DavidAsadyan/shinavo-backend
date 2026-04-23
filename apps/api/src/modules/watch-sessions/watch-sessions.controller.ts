import {
  Controller,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiBody,
  ApiOkResponse,
  ApiCreatedResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { WatchSessionsService } from './watch-sessions.service';
import { StartSessionDto } from './dto/start-session.dto';
import { HeartbeatDto, HeartbeatResponseDto } from './dto/heartbeat.dto';
import { ManualMarkDto } from './dto/manual-mark.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Watch Sessions')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('watch-sessions')
export class WatchSessionsController {
  constructor(private sessionsService: WatchSessionsService) {}

  @ApiOperation({ summary: 'Начать сессию просмотра эпизода' })
  @ApiCreatedResponse({ schema: { properties: { session_id: { type: 'string' } } } })
  @ApiNotFoundResponse({ description: 'Эпизод не найден' })
  @Post('start')
  startSession(
    @CurrentUser() user: { sub: string },
    @Body() dto: StartSessionDto,
  ) {
    return this.sessionsService.startSession(user.sub, dto);
  }

  @ApiOperation({ summary: 'Ручная отметка эпизода как просмотренного (XP не начисляется)' })
  @ApiCreatedResponse({ schema: { properties: { status: { type: 'string' }, xp_given: { type: 'number' }, message: { type: 'string' } } } })
  @ApiConflictResponse({ description: 'Эпизод уже отмечен' })
  @ApiTooManyRequestsResponse({ description: 'Превышен дневной лимит ручных отметок' })
  @Post('manual')
  manualMark(
    @CurrentUser() user: { sub: string },
    @Body() dto: ManualMarkDto,
  ) {
    return this.sessionsService.manualMark(user.sub, dto);
  }

  @ApiOperation({ summary: 'Heartbeat плеера — обновляет прогресс и пересчитывает confidence' })
  @ApiParam({ name: 'sessionId', description: 'UUID сессии просмотра' })
  @ApiOkResponse({ type: HeartbeatResponseDto })
  @ApiNotFoundResponse({ description: 'Сессия не найдена или уже завершена' })
  @ApiBadRequestResponse({ description: 'Невалидный playback_rate' })
  @HttpCode(HttpStatus.OK)
  @Post(':sessionId/heartbeat')
  heartbeat(
    @CurrentUser() user: { sub: string },
    @Param('sessionId') sessionId: string,
    @Body() dto: HeartbeatDto,
  ) {
    return this.sessionsService.heartbeat(sessionId, user.sub, dto);
  }

  @ApiOperation({ summary: 'Завершить сессию просмотра и получить итоговый статус + XP' })
  @ApiParam({ name: 'sessionId', description: 'UUID сессии' })
  @ApiOkResponse({ schema: { properties: { watch_status: { type: 'string' }, confidence_score: { type: 'number' }, xp_given: { type: 'number' } } } })
  @HttpCode(HttpStatus.OK)
  @Post(':sessionId/end')
  endSession(
    @CurrentUser() user: { sub: string },
    @Param('sessionId') sessionId: string,
  ) {
    return this.sessionsService.endSession(sessionId, user.sub);
  }

  @ApiOperation({ summary: 'Удалить ручную отметку эпизода' })
  @ApiParam({ name: 'episodeId', description: 'UUID эпизода' })
  @ApiOkResponse({ schema: { properties: { success: { type: 'boolean' } } } })
  @Delete('manual/:episodeId')
  deleteManualMark(
    @CurrentUser() user: { sub: string },
    @Param('episodeId') episodeId: string,
  ) {
    return this.sessionsService.deleteManualMark(user.sub, episodeId);
  }
}
