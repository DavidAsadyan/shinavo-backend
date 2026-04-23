import {
  Controller,
  Post,
  Delete,
  Get,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { FriendsService } from './friends.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Friends')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('friends')
export class FriendsController {
  constructor(private friendsService: FriendsService) {}

  @ApiOperation({ summary: 'Список друзей / входящих / исходящих запросов' })
  @ApiQuery({ name: 'status', enum: ['accepted', 'pending_incoming', 'pending_outgoing'], required: false })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiResponse({ status: 200, description: 'Список с курсором' })
  @Get()
  getFriends(
    @CurrentUser() user: { sub: string },
    @Query('status') status: 'accepted' | 'pending_incoming' | 'pending_outgoing' = 'accepted',
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.friendsService.getFriends(user.sub, status, cursor, limit ? parseInt(limit, 10) : 20);
  }

  @ApiOperation({ summary: 'Количество друзей и входящих запросов' })
  @ApiResponse({ status: 200, schema: { properties: { accepted: { type: 'number' }, pending_incoming: { type: 'number' } } } })
  @Get('count')
  getCount(@CurrentUser() user: { sub: string }) {
    return this.friendsService.getFriendsCount(user.sub);
  }

  @ApiOperation({ summary: 'Отправить запрос в друзья' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 201, description: 'Запрос отправлен' })
  @ApiResponse({ status: 409, description: 'Запрос уже существует' })
  @ApiResponse({ status: 403, description: 'Пользователь заблокирован' })
  @Post('request/:userId')
  sendRequest(
    @CurrentUser() user: { sub: string },
    @Param('userId') userId: string,
  ) {
    return this.friendsService.sendRequest(user.sub, userId);
  }

  @ApiOperation({ summary: 'Принять запрос в друзья' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя (который отправил запрос)' })
  @ApiResponse({ status: 200, description: 'Запрос принят' })
  @ApiResponse({ status: 404, description: 'Запрос не найден' })
  @Post('accept/:userId')
  @HttpCode(HttpStatus.OK)
  acceptRequest(
    @CurrentUser() user: { sub: string },
    @Param('userId') userId: string,
  ) {
    return this.friendsService.acceptRequest(user.sub, userId);
  }

  @ApiOperation({ summary: 'Отклонить запрос в друзья' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя (который отправил запрос)' })
  @ApiResponse({ status: 200, description: 'Запрос отклонён' })
  @Post('decline/:userId')
  @HttpCode(HttpStatus.OK)
  declineRequest(
    @CurrentUser() user: { sub: string },
    @Param('userId') userId: string,
  ) {
    return this.friendsService.declineRequest(user.sub, userId);
  }

  @ApiOperation({ summary: 'Заблокировать пользователя' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 201, description: 'Пользователь заблокирован' })
  @Post('block/:userId')
  blockUser(
    @CurrentUser() user: { sub: string },
    @Param('userId') userId: string,
  ) {
    return this.friendsService.blockUser(user.sub, userId);
  }

  @ApiOperation({ summary: 'Разблокировать пользователя' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 200, description: 'Пользователь разблокирован' })
  @Post('unblock/:userId')
  @HttpCode(HttpStatus.OK)
  unblockUser(
    @CurrentUser() user: { sub: string },
    @Param('userId') userId: string,
  ) {
    return this.friendsService.unblockUser(user.sub, userId);
  }

  @ApiOperation({ summary: 'Удалить из друзей / отозвать запрос' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 200, description: 'Удалено' })
  @Delete(':userId')
  @HttpCode(HttpStatus.OK)
  removeFriend(
    @CurrentUser() user: { sub: string },
    @Param('userId') userId: string,
  ) {
    return this.friendsService.removeFriend(user.sub, userId);
  }
}
