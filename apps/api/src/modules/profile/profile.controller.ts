import {
  Controller,
  Get,
  Patch,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { ProfileService } from './profile.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { OptionalJwtGuard } from '../../common/guards/optional-jwt.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';

@ApiTags('Profile')
@Controller('profiles')
export class ProfileController {
  constructor(private profileService: ProfileService) {}

  @ApiOperation({ summary: 'Получить публичный профиль пользователя' })
  @ApiParam({ name: 'username', description: 'Username пользователя' })
  @ApiResponse({ status: 200, description: 'Профиль пользователя' })
  @ApiResponse({ status: 404, description: 'Профиль не найден' })
  @SkipEmailVerification()
  @UseGuards(OptionalJwtGuard)
  @Get(':username')
  getProfile(
    @Param('username') username: string,
    @Request() req: any,
  ) {
    const viewerId: string | undefined = req.user?.sub;
    return this.profileService.getProfile(username, viewerId);
  }

  @ApiOperation({ summary: 'Обновить свой профиль' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Профиль обновлён' })
  @UseGuards(JwtAuthGuard)
  @Patch('me')
  updateProfile(
    @CurrentUser() user: { sub: string },
    @Body() dto: UpdateProfileDto,
  ) {
    return this.profileService.updateProfile(user.sub, dto);
  }

  @ApiOperation({ summary: 'Загрузить аватар (multipart/form-data, поле: file, макс 5 MB)' })
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Аватар загружен', schema: { properties: { avatar_url: { type: 'string' } } } })
  @ApiResponse({ status: 400, description: 'Неверный формат или превышен размер файла' })
  @UseGuards(JwtAuthGuard)
  @Post('me/avatar')
  async uploadAvatar(
    @CurrentUser() user: { sub: string },
    @Request() req: any,
  ) {
    const data = await req.file();
    if (!data) throw new BadRequestException('Файл не найден в запросе');
    const buffer = await data.toBuffer();
    return this.profileService.uploadAvatar(user.sub, buffer, data.mimetype);
  }

  @ApiOperation({ summary: 'Удалить аватар' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Аватар удалён' })
  @UseGuards(JwtAuthGuard)
  @Delete('me/avatar')
  deleteAvatar(@CurrentUser() user: { sub: string }) {
    return this.profileService.deleteAvatar(user.sub);
  }

  @ApiOperation({ summary: 'Загрузить баннер профиля (multipart/form-data, поле: file, макс 10 MB)' })
  @ApiBearerAuth('access-token')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Баннер загружен', schema: { properties: { banner_url: { type: 'string' } } } })
  @ApiResponse({ status: 400, description: 'Неверный формат или превышен размер файла' })
  @UseGuards(JwtAuthGuard)
  @Post('me/banner')
  async uploadBanner(
    @CurrentUser() user: { sub: string },
    @Request() req: any,
  ) {
    const data = await req.file();
    if (!data) throw new BadRequestException('Файл не найден в запросе');
    const buffer = await data.toBuffer();
    return this.profileService.uploadBanner(user.sub, buffer, data.mimetype);
  }

  @ApiOperation({ summary: 'Удалить баннер профиля' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Баннер удалён' })
  @UseGuards(JwtAuthGuard)
  @Delete('me/banner')
  deleteBanner(@CurrentUser() user: { sub: string }) {
    return this.profileService.deleteBanner(user.sub);
  }

  @ApiOperation({ summary: 'Публичная статистика профиля (только если профиль открытый)' })
  @ApiParam({ name: 'username' })
  @ApiResponse({ status: 200, description: 'Статистика просмотра' })
  @ApiResponse({ status: 403, description: 'Профиль приватный' })
  @UseGuards(OptionalJwtGuard)
  @Get(':username/stats')
  async getProfileStats(
    @Param('username') username: string,
    @Request() req: any,
  ) {
    const viewerId: string | undefined = req.user?.sub;
    const user = await this.profileService.getProfile(username, viewerId);
    if (!user.stats) {
      const { ForbiddenException } = await import('@nestjs/common');
      throw new ForbiddenException('Профиль приватный');
    }
    return user.stats;
  }

  @ApiOperation({ summary: 'Список друзей публичного профиля' })
  @ApiParam({ name: 'username' })
  @ApiResponse({ status: 200, description: 'Список друзей' })
  @ApiResponse({ status: 403, description: 'Профиль приватный' })
  @Get(':username/friends')
  getProfileFriends(@Param('username') username: string) {
    return this.profileService.getPublicFriendsList(username);
  }
}
