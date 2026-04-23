import {
  Controller,
  Post,
  Delete,
  Get,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { ModerationService } from './moderation.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ModerationActionDto } from './dto/moderation-action.dto';

@ApiTags('Moderation')
@ApiBearerAuth('access-token')
@Controller('moderation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('moderator', 'admin')
export class ModerationController {
  constructor(private moderationService: ModerationService) {}

  @ApiOperation({ summary: 'Заблокировать пользователя (moderator/admin)' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 200, description: 'Пользователь заблокирован' })
  @Post('ban/:userId')
  banUser(
    @CurrentUser() user: any,
    @Param('userId') userId: string,
    @Body() dto: ModerationActionDto,
  ) {
    return this.moderationService.banUser(user.sub, userId, dto.reason);
  }

  @ApiOperation({ summary: 'Разблокировать пользователя' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 200, description: 'Пользователь разблокирован' })
  @Post('unban/:userId')
  unbanUser(
    @CurrentUser() user: any,
    @Param('userId') userId: string,
    @Body() dto: ModerationActionDto,
  ) {
    return this.moderationService.unbanUser(user.sub, userId, dto.reason);
  }

  @ApiOperation({ summary: 'Удалить комментарий' })
  @ApiParam({ name: 'id', description: 'UUID комментария' })
  @ApiResponse({ status: 200, description: 'Комментарий удалён' })
  @Delete('comments/:id')
  deleteComment(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: ModerationActionDto,
  ) {
    return this.moderationService.deleteComment(user.sub, id, dto.reason);
  }

  @ApiOperation({ summary: 'Принудительно закрыть комнату просмотра' })
  @ApiParam({ name: 'id', description: 'UUID комнаты' })
  @ApiResponse({ status: 200, description: 'Комната закрыта' })
  @Post('rooms/:id/close')
  closeRoom(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() dto: ModerationActionDto,
  ) {
    return this.moderationService.closeRoom(user.sub, id, dto.reason);
  }

  @ApiOperation({ summary: 'Журнал действий модераторов' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'target_type', required: false })
  @ApiQuery({ name: 'moderator_id', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiResponse({ status: 200, description: 'Журнал модерации' })
  @Get('logs')
  getLogs(
    @CurrentUser() user: any,
    @Query('cursor') cursor?: string,
    @Query('target_type') targetType?: string,
    @Query('moderator_id') moderatorId?: string,
    @Query('action') action?: string,
  ) {
    return this.moderationService.getLogs(
      user.sub,
      user.role,
      cursor,
      targetType,
      moderatorId,
      action,
    );
  }
}
