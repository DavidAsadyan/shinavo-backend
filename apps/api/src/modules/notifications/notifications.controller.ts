import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { NotificationsService } from './notifications.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ReadNotificationsDto } from './dto/read-notifications.dto';

@ApiTags('Notifications')
@ApiBearerAuth('access-token')
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private notificationsService: NotificationsService) {}

  @ApiOperation({ summary: 'Список уведомлений пользователя' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'filter', required: false, enum: ['all', 'unread'], description: 'Фильтр по статусу прочтения' })
  @ApiResponse({ status: 200, description: 'Список уведомлений' })
  @Get()
  getNotifications(
    @CurrentUser('sub') userId: string,
    @Query('cursor') cursor?: string,
    @Query('filter') filter: 'all' | 'unread' = 'all',
  ) {
    return this.notificationsService.getNotifications(userId, cursor, 20, filter);
  }

  @ApiOperation({ summary: 'Отметить уведомления как прочитанные' })
  @ApiResponse({ status: 200, description: 'Уведомления отмечены' })
  @Post('read')
  markAsRead(
    @CurrentUser('sub') userId: string,
    @Body() dto: ReadNotificationsDto,
  ) {
    return this.notificationsService.markAsRead(userId, dto.ids);
  }

  @ApiOperation({ summary: 'Количество непрочитанных уведомлений' })
  @ApiResponse({ status: 200, schema: { properties: { count: { type: 'number' } } } })
  @Get('unread-count')
  async getUnreadCount(@CurrentUser('sub') userId: string) {
    const count = await this.notificationsService.getUnreadCount(userId);
    return { count };
  }
}
