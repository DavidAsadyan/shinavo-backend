import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiBody,
  ApiBearerAuth,
  ApiCookieAuth,
} from '@nestjs/swagger';
import { IsEmail } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
type FastifyRequest = any;
type FastifyReply = any;
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';
import { ConfigService } from '@nestjs/config';
import { ErrorResponse } from '../../common/swagger/responses';

class ResendVerificationDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  email: string;
}

@ApiTags('Auth')
@SkipEmailVerification()
@Controller('auth')
export class AuthController {
  private refreshTokenTtl: number;
  private isProduction: boolean;

  constructor(
    private authService: AuthService,
    private config: ConfigService,
  ) {
    this.refreshTokenTtl = this.config.get<number>('auth.refreshTokenTtl')!;
    this.isProduction = this.config.get<string>('NODE_ENV') === 'production';
  }

  @ApiOperation({ summary: 'Регистрация нового пользователя. После регистрации требуется подтверждение email. Аккаунт удаляется через 24 часа если email не подтверждён.' })
  @ApiResponse({ status: 201, description: 'Аккаунт создан, письмо отправлено', schema: { properties: { message: { type: 'string' }, email: { type: 'string', example: 'u***@example.com' } } } })
  @ApiResponse({ status: 400, type: ErrorResponse, description: 'Ошибка валидации' })
  @ApiResponse({ status: 409, description: 'Email или username уже используется' })
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @ApiOperation({ summary: 'Подтвердить email по токену из письма' })
  @ApiQuery({ name: 'token', description: 'Токен из письма', example: 'a1b2c3...' })
  @ApiResponse({ status: 200, description: 'Email подтверждён, возвращает access_token' })
  @ApiResponse({ status: 400, description: 'Токен недействителен или истёк', schema: { properties: { code: { type: 'string', example: 'TOKEN_INVALID' } } } })
  @Get('verify')
  async verifyEmail(
    @Query('token') token: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    // Use device info from headers if available, else fallback defaults
    const deviceName = (req.headers['x-device-name'] as string) || 'Web Browser';
    const deviceType = (req.headers['x-device-type'] as string) || 'web';
    const fingerprint = (req.headers['x-fingerprint'] as string) || token.slice(0, 32);

    const result = await this.authService.verifyEmail(
      token,
      deviceName,
      deviceType,
      fingerprint,
      req.ip,
    );

    this.setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _r, ...response } = result;
    return response;
  }

  @ApiOperation({ summary: 'Повторно отправить письмо с подтверждением' })
  @ApiBody({ type: ResendVerificationDto })
  @ApiResponse({ status: 200, description: 'Письмо отправлено (если аккаунт существует)' })
  @ApiResponse({ status: 429, description: 'Повторная отправка раз в 60 секунд' })
  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  resendVerification(@Body() dto: ResendVerificationDto) {
    return this.authService.resendVerification(dto.email);
  }

  @ApiOperation({ summary: 'Вход в аккаунт' })
  @ApiResponse({ status: 200, description: 'Успешный вход', schema: { properties: { accessToken: { type: 'string' }, userId: { type: 'string' } } } })
  @ApiResponse({ status: 401, description: 'Неверные учётные данные' })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const ip = req.ip;
    const result = await this.authService.login(dto, ip);
    this.setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, userId: result.userId };
  }

  @ApiOperation({ summary: 'Обновление access token через refresh cookie' })
  @ApiCookieAuth('refresh_token')
  @ApiResponse({ status: 200, description: 'Токен обновлён', schema: { properties: { accessToken: { type: 'string' }, userId: { type: 'string' } } } })
  @ApiResponse({ status: 401, description: 'Refresh token отсутствует или недействителен' })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) {
      throw new UnauthorizedException('No refresh token');
    }
    const result = await this.authService.refresh(refreshToken, req.ip);
    this.setRefreshCookie(res, result.refreshToken);
    return { accessToken: result.accessToken, userId: result.userId };
  }

  @ApiOperation({ summary: 'Выход из текущей сессии' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 204, description: 'Сессия завершена' })
  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @CurrentUser() user: { sub: string; sid: string },
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    await this.authService.logout(user.sid);
    this.clearRefreshCookie(res);
  }

  @ApiOperation({ summary: 'Выход из всех сессий кроме текущей' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 204, description: 'Все сессии завершены' })
  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutAll(
    @CurrentUser() user: { sub: string; sid: string },
  ) {
    await this.authService.logoutAll(user.sub, user.sid);
  }

  @ApiOperation({ summary: 'Список активных сессий пользователя' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 200, description: 'Список сессий' })
  @Get('sessions')
  @UseGuards(JwtAuthGuard)
  async getSessions(@CurrentUser() user: { sub: string; sid: string }) {
    return this.authService.getSessions(user.sub, user.sid);
  }

  @ApiOperation({ summary: 'Отозвать конкретную сессию' })
  @ApiBearerAuth('access-token')
  @ApiResponse({ status: 204, description: 'Сессия отозвана' })
  @ApiResponse({ status: 404, description: 'Сессия не найдена' })
  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(
    @Param('id') sessionId: string,
    @CurrentUser() user: { sub: string },
  ) {
    await this.authService.revokeSession(sessionId, user.sub);
  }

  private setRefreshCookie(res: FastifyReply, token: string) {
    res.setCookie('refresh_token', token, {
      httpOnly: true,
      secure: this.isProduction,
      sameSite: 'strict',
      path: '/api/auth',
      maxAge: this.refreshTokenTtl,
    });
  }

  private clearRefreshCookie(res: FastifyReply) {
    res.clearCookie('refresh_token', {
      path: '/api/auth',
    });
  }
}
