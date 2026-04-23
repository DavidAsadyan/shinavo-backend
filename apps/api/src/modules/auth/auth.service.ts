import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { TokenService } from './token.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { MailerService } from '../../common/services/mailer.service';
import * as argon2 from 'argon2';
import { randomBytes, createHash } from 'crypto';
import { DeviceType } from '@prisma/client';

@Injectable()
export class AuthService {
  private refreshTokenTtl: number;
  private maxSessions: number;

  constructor(
    private prisma: PrismaService,
    private tokenService: TokenService,
    private config: ConfigService,
    private mailer: MailerService,
    private redis: RedisService,
  ) {
    this.refreshTokenTtl = this.config.get<number>('auth.refreshTokenTtl')!;
    this.maxSessions = this.config.get<number>('auth.maxSessionsPerUser')!;
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: dto.email.toLowerCase() },
          { username: dto.username },
        ],
      },
    });

    if (existing) {
      throw new ConflictException(
        existing.email === dto.email.toLowerCase()
          ? 'Email already registered'
          : 'Username already taken',
      );
    }

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    const email = dto.email.toLowerCase();

    const user = await this.prisma.user.create({
      data: {
        email,
        username: dto.username,
        passwordHash,
        isEmailVerified: false,
        profile: { create: {} },
      },
    });

    // Create verification token (24h TTL)
    const token = randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await this.prisma.emailVerificationToken.create({
      data: { userId: user.id, token, expiresAt },
    });

    // Fire-and-forget
    setImmediate(() => {
      this.mailer.sendVerificationEmail(email, dto.username, token);
    });

    return {
      message: 'Аккаунт создан. Проверьте почту и подтвердите email в течение 24 часов.',
      email: this.maskEmail(email),
    };
  }

  async verifyEmail(
    token: string,
    deviceName: string,
    deviceType: string,
    fingerprint: string,
    ip: string,
  ) {
    const record = await this.prisma.emailVerificationToken.findFirst({
      where: { token, expiresAt: { gt: new Date() } },
      include: { user: true },
    });

    if (!record) {
      throw new BadRequestException({
        code: 'TOKEN_INVALID',
        message: 'Ссылка недействительна или уже использована',
      });
    }

    const { user } = record;

    // Mark verified + delete token
    await this.prisma.user.update({
      where: { id: user.id },
      data: { isEmailVerified: true },
    });
    await this.prisma.emailVerificationToken.delete({ where: { id: record.id } });

    // Create first session
    const session = await this.createSession(
      user.id,
      user.role,
      { deviceName, deviceType, fingerprint },
      ip,
      true,
    );

    return {
      message: 'Email подтверждён. Добро пожаловать!',
      access_token: session.accessToken,
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: user.role,
      },
      refreshToken: session.refreshToken,
    };
  }

  async resendVerification(email: string) {
    const normalizedEmail = email.toLowerCase();
    const emailHash = createHash('sha256').update(normalizedEmail).digest('hex');
    const rateLimitKey = `resend:${emailHash}`;

    // Rate limit
    const limited = await this.redis.get(rateLimitKey);
    if (limited) {
      throw new HttpException(
        { message: 'Подождите 60 секунд перед повторной отправкой' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, username: true, isEmailVerified: true },
    });

    // Always set rate limit regardless of whether user exists (prevent enumeration)
    await this.redis.set(rateLimitKey, '1', 'EX', 60);

    // Silently ignore if user not found or already verified
    if (!user || user.isEmailVerified) {
      return { message: 'Если аккаунт существует и не подтверждён — письмо отправлено.' };
    }

    // Rotate token
    await this.prisma.emailVerificationToken.deleteMany({ where: { userId: user.id } });
    const token = randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await this.prisma.emailVerificationToken.create({
      data: { userId: user.id, token, expiresAt },
    });

    setImmediate(() => {
      this.mailer.sendVerificationEmail(normalizedEmail, user.username, token);
    });

    return { message: 'Если аккаунт существует и не подтверждён — письмо отправлено.' };
  }

  private maskEmail(email: string): string {
    const [local, domain] = email.split('@');
    return local[0] + '***@' + domain;
  }

  async login(dto: LoginDto, ip: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.toLowerCase() },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.isBanned) {
      throw new ForbiddenException('Account is banned');
    }

    if (!user.isEmailVerified) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Подтвердите email для входа.',
        action: 'resend_verification',
      });
    }

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.createSession(user.id, user.role, dto, ip, user.isEmailVerified);
  }

  async refresh(refreshToken: string, ip: string) {
    const hash = this.tokenService.hashRefreshToken(refreshToken);

    const session = await this.prisma.session.findFirst({
      where: {
        refreshTokenHash: hash,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      include: {
        user: {
          select: { id: true, email: true, username: true, role: true, isBanned: true, isEmailVerified: true },
        },
      },
    });

    if (!session) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (session.user.isBanned) {
      throw new ForbiddenException('Account is banned');
    }

    const newRefreshToken = this.tokenService.generateRefreshToken();
    const newHash = this.tokenService.hashRefreshToken(newRefreshToken);

    await this.prisma.session.update({
      where: { id: session.id },
      data: {
        refreshTokenHash: newHash,
        ipAddress: ip,
        expiresAt: new Date(Date.now() + this.refreshTokenTtl * 1000),
      },
    });

    const accessToken = await this.tokenService.signAccessToken(
      session.userId,
      session.user.role,
      session.id,
      session.user.isEmailVerified,
    );

    return { accessToken, refreshToken: newRefreshToken, userId: session.userId };
  }

  async logout(sessionId: string) {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }

  async logoutAll(userId: string, currentSessionId: string) {
    await this.prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null,
        id: { not: currentSessionId },
      },
      data: { revokedAt: new Date() },
    });
  }

  async getSessions(userId: string, currentSessionId: string) {
    const sessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { device: true },
      orderBy: { createdAt: 'desc' },
    });

    return sessions.map((s) => ({
      id: s.id,
      deviceName: s.device.deviceName,
      deviceType: s.device.deviceType,
      ipAddress: s.ipAddress,
      lastActiveAt: s.device.lastActiveAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
      isCurrent: s.id === currentSessionId,
    }));
  }

  async revokeSession(sessionId: string, userId: string) {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
    });

    if (!session) {
      throw new NotFoundException('Session not found');
    }

    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }

  private async createSession(
    userId: string,
    role: string,
    dto: { deviceName: string; deviceType: string; fingerprint: string },
    ip: string,
    isEmailVerified = false,
  ) {
    const device = await this.prisma.device.upsert({
      where: {
        userId_fingerprint: { userId, fingerprint: dto.fingerprint },
      },
      update: {
        deviceName: dto.deviceName,
        lastActiveAt: new Date(),
      },
      create: {
        userId,
        deviceName: dto.deviceName,
        deviceType: dto.deviceType as DeviceType,
        fingerprint: dto.fingerprint,
      },
    });

    await this.enforceSessionLimit(userId);

    const refreshToken = this.tokenService.generateRefreshToken();
    const refreshTokenHash = this.tokenService.hashRefreshToken(refreshToken);

    const session = await this.prisma.session.create({
      data: {
        userId,
        deviceId: device.id,
        refreshTokenHash,
        ipAddress: ip,
        expiresAt: new Date(Date.now() + this.refreshTokenTtl * 1000),
      },
    });

    const accessToken = await this.tokenService.signAccessToken(
      userId,
      role,
      session.id,
      isEmailVerified,
    );

    return { accessToken, refreshToken, userId };
  }

  private async enforceSessionLimit(userId: string) {
    const activeSessions = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'asc' },
    });

    if (activeSessions.length >= this.maxSessions) {
      const toRevoke = activeSessions.slice(
        0,
        activeSessions.length - this.maxSessions + 1,
      );
      await this.prisma.session.updateMany({
        where: { id: { in: toRevoke.map((s) => s.id) } },
        data: { revokedAt: new Date() },
      });
    }
  }
}
