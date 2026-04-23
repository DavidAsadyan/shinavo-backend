import { Controller, Get, Patch, Body, UseGuards } from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { AccountService } from './account.service';
import { ProfileService } from '../profile/profile.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UpdateUsernameDto } from './dto/update-username.dto';
import { UpdateEmailDto } from './dto/update-email.dto';
import { UpdatePhoneDto } from './dto/update-phone.dto';
import { UpdateTelegramDto } from './dto/update-telegram.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';

@ApiTags('Account')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('account')
export class AccountController {
  constructor(
    private accountService: AccountService,
    private profileService: ProfileService,
  ) {}

  @ApiOperation({ summary: 'Получить полные данные текущего пользователя' })
  @ApiResponse({ status: 200, description: 'Данные пользователя с профилем и контактами' })
  @Get('me')
  getMe(@CurrentUser() user: { sub: string }) {
    return this.accountService.getMe(user.sub);
  }

  @ApiOperation({ summary: 'Статистика просмотра текущего пользователя' })
  @ApiResponse({ status: 200, description: 'Статистика просмотра' })
  @Get('stats')
  getStats(@CurrentUser() user: { sub: string }) {
    return this.profileService.computeStats(user.sub);
  }

  @ApiOperation({ summary: 'Изменить никнейм' })
  @ApiResponse({ status: 200, description: 'Никнейм изменён' })
  @ApiResponse({ status: 409, description: 'Никнейм уже занят', schema: { properties: { code: { type: 'string', example: 'USERNAME_TAKEN' } } } })
  @Patch('username')
  updateUsername(
    @CurrentUser() user: { sub: string },
    @Body() dto: UpdateUsernameDto,
  ) {
    return this.accountService.updateUsername(user.sub, dto);
  }

  @ApiOperation({ summary: 'Изменить email (требует текущий пароль, завершает другие сессии)' })
  @ApiResponse({ status: 200, description: 'Email обновлён' })
  @ApiResponse({ status: 401, description: 'Неверный пароль' })
  @ApiResponse({ status: 409, description: 'Email уже занят', schema: { properties: { code: { type: 'string', example: 'EMAIL_TAKEN' } } } })
  @Patch('email')
  updateEmail(
    @CurrentUser() user: { sub: string; sid: string },
    @Body() dto: UpdateEmailDto,
  ) {
    return this.accountService.updateEmail(user.sub, dto, user.sid);
  }

  @ApiOperation({ summary: 'Обновить номер телефона (null — удалить)' })
  @ApiResponse({ status: 200, description: 'Телефон обновлён' })
  @ApiResponse({ status: 409, description: 'Номер уже занят', schema: { properties: { code: { type: 'string', example: 'PHONE_TAKEN' } } } })
  @Patch('phone')
  updatePhone(
    @CurrentUser() user: { sub: string },
    @Body() dto: UpdatePhoneDto,
  ) {
    return this.accountService.updatePhone(user.sub, dto);
  }

  @ApiOperation({ summary: 'Обновить Telegram username (null — удалить, без @)' })
  @ApiResponse({ status: 200, description: 'Telegram обновлён' })
  @ApiResponse({ status: 409, description: 'Telegram уже занят', schema: { properties: { code: { type: 'string', example: 'TELEGRAM_TAKEN' } } } })
  @Patch('telegram')
  updateTelegram(
    @CurrentUser() user: { sub: string },
    @Body() dto: UpdateTelegramDto,
  ) {
    return this.accountService.updateTelegram(user.sub, dto);
  }

  @ApiOperation({ summary: 'Изменить пароль (завершает другие сессии)' })
  @ApiResponse({ status: 200, description: 'Пароль изменён' })
  @ApiResponse({ status: 401, description: 'Неверный текущий пароль' })
  @Patch('password')
  updatePassword(
    @CurrentUser() user: { sub: string; sid: string },
    @Body() dto: UpdatePasswordDto,
  ) {
    return this.accountService.updatePassword(user.sub, dto, user.sid);
  }
}
