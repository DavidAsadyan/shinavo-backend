import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  Request,
  DefaultValuePipe,
  ParseIntPipe,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiOkResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import { StatsService } from './stats.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OptionalJwtGuard } from '../../common/guards/optional-jwt.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';
import { UserStatsDto, DailyHistoryItemDto, XpLogItemDto, PublicProfileStatsDto } from './dto/user-stats.dto';

@ApiTags('Stats')
@Controller()
export class StatsController {
  constructor(private statsService: StatsService) {}

  @ApiOperation({ summary: 'Полная статистика текущего пользователя (кэш 5 мин)' })
  @ApiOkResponse({ type: UserStatsDto })
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Get('stats/me')
  getMe(@CurrentUser('sub') userId: string) {
    return this.statsService.getMe(userId);
  }

  @ApiOperation({ summary: 'Статистика по дням' })
  @ApiQuery({ name: 'days', required: false, description: 'Кол-во дней (макс. 365)', example: 30 })
  @ApiOkResponse({ type: [DailyHistoryItemDto] })
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Get('stats/me/history')
  getHistory(
    @CurrentUser('sub') userId: string,
    @Query('days', new DefaultValuePipe(30), ParseIntPipe) days: number,
  ) {
    return this.statsService.getHistory(userId, days);
  }

  @ApiOperation({ summary: 'Лог начислений XP с cursor-пагинацией' })
  @ApiQuery({ name: 'cursor', required: false, description: 'ISO timestamp последней записи' })
  @ApiOkResponse({ type: [XpLogItemDto] })
  @ApiBearerAuth('access-token')
  @UseGuards(JwtAuthGuard)
  @Get('stats/me/xp-log')
  getXpLog(
    @CurrentUser('sub') userId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.statsService.getXpLog(userId, cursor);
  }

  @ApiOperation({ summary: 'Публичная статистика профиля (только для открытых профилей)' })
  @ApiParam({ name: 'username', description: 'Username пользователя' })
  @ApiOkResponse({ type: PublicProfileStatsDto })
  @ApiForbiddenResponse({ description: 'Профиль приватный' })
  @ApiNotFoundResponse({ description: 'Пользователь не найден' })
  @SkipEmailVerification()
  @UseGuards(OptionalJwtGuard)
  @Get('profiles/:username/stats')
  getPublicStats(
    @Param('username') username: string,
    @Request() req: any,
  ) {
    return this.statsService.getPublicStats(username, req.user?.sub);
  }
}
