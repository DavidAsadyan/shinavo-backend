import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { WatchPartyService } from './watch-party.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CreateRoomDto } from './dto/create-room.dto';
import { JoinRoomDto } from './dto/join-room.dto';
import { ChangeRoleDto } from './dto/change-role.dto';

@ApiTags('Watch Party')
@ApiBearerAuth('access-token')
@Controller('watch-party')
@UseGuards(JwtAuthGuard)
export class WatchPartyController {
  constructor(private watchPartyService: WatchPartyService) {}

  @ApiOperation({ summary: 'Создать комнату совместного просмотра' })
  @ApiResponse({ status: 201, description: 'Комната создана' })
  @Post()
  create(@CurrentUser('sub') userId: string, @Body() dto: CreateRoomDto) {
    return this.watchPartyService.createRoom(userId, dto);
  }

  @ApiOperation({ summary: 'Список публичных комнат' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiResponse({ status: 200, description: 'Список публичных комнат' })
  @Get('public')
  listPublic(@Query('cursor') cursor?: string) {
    return this.watchPartyService.listPublicRooms(cursor);
  }

  @ApiOperation({ summary: 'Получить детали комнаты' })
  @ApiParam({ name: 'id', description: 'UUID комнаты' })
  @ApiResponse({ status: 200, description: 'Детали комнаты' })
  @ApiResponse({ status: 404, description: 'Комната не найдена' })
  @Get(':id')
  getRoom(@Param('id') id: string) {
    return this.watchPartyService.getRoom(id);
  }

  @ApiOperation({ summary: 'Войти в комнату (с invite кодом для приватных)' })
  @ApiParam({ name: 'id', description: 'UUID комнаты' })
  @ApiResponse({ status: 200, description: 'Успешно вошёл' })
  @ApiResponse({ status: 403, description: 'Неверный invite код' })
  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  join(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: JoinRoomDto,
  ) {
    return this.watchPartyService.joinRoom(id, userId, dto.inviteCode);
  }

  @ApiOperation({ summary: 'Выйти из комнаты' })
  @ApiParam({ name: 'id', description: 'UUID комнаты' })
  @ApiResponse({ status: 200, description: 'Покинул комнату' })
  @Post(':id/leave')
  @HttpCode(HttpStatus.OK)
  leave(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.watchPartyService.leaveRoom(id, userId);
  }

  @ApiOperation({ summary: 'Изменить роль участника (host only)' })
  @ApiParam({ name: 'id', description: 'UUID комнаты' })
  @ApiParam({ name: 'userId', description: 'UUID пользователя' })
  @ApiResponse({ status: 200, description: 'Роль изменена' })
  @Patch(':id/roles/:userId')
  changeRole(
    @Param('id') id: string,
    @Param('userId') targetUserId: string,
    @CurrentUser('sub') requesterId: string,
    @Body() dto: ChangeRoleDto,
  ) {
    return this.watchPartyService.changeRole(
      id,
      targetUserId,
      dto.role,
      requesterId,
    );
  }

  @ApiOperation({ summary: 'Удалить комнату (host only)' })
  @ApiParam({ name: 'id', description: 'UUID комнаты' })
  @ApiResponse({ status: 204, description: 'Комната удалена' })
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  delete(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.watchPartyService.deleteRoom(id, userId);
  }
}
