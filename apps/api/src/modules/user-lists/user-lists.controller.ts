import {
  Controller,
  Put,
  Get,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { UserListsService } from './user-lists.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UpdateListDto } from './dto/update-list.dto';

@ApiTags('User Lists')
@ApiBearerAuth('access-token')
@Controller('lists')
@UseGuards(JwtAuthGuard)
export class UserListsController {
  constructor(private userListsService: UserListsService) {}

  @ApiOperation({ summary: 'Получить список аниме пользователя' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiResponse({ status: 200, description: 'Список аниме пользователя' })
  @Get()
  getList(@CurrentUser() user: any, @Query('cursor') cursor?: string) {
    return this.userListsService.getUserList(user.sub, cursor);
  }

  @ApiOperation({ summary: 'Добавить/обновить аниме в списке (watching/planned/completed/dropped/on_hold)' })
  @ApiParam({ name: 'animeId', description: 'UUID аниме' })
  @ApiResponse({ status: 200, description: 'Запись обновлена' })
  @Put(':animeId')
  upsert(
    @CurrentUser() user: any,
    @Param('animeId') animeId: string,
    @Body() dto: UpdateListDto,
  ) {
    return this.userListsService.upsert(user.sub, animeId, dto);
  }

  @ApiOperation({ summary: 'Удалить аниме из списка' })
  @ApiParam({ name: 'animeId', description: 'UUID аниме' })
  @ApiResponse({ status: 200, description: 'Запись удалена' })
  @Delete(':animeId')
  remove(@CurrentUser() user: any, @Param('animeId') animeId: string) {
    return this.userListsService.deleteEntry(user.sub, animeId);
  }
}
