import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import * as argon2 from 'argon2';
import { UpdateUsernameDto } from './dto/update-username.dto';
import { UpdateEmailDto } from './dto/update-email.dto';
import { UpdatePhoneDto } from './dto/update-phone.dto';
import { UpdateTelegramDto } from './dto/update-telegram.dto';
import { UpdatePasswordDto } from './dto/update-password.dto';

@Injectable()
export class AccountService {
  constructor(private prisma: PrismaService) {}

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        createdAt: true,
        profile: {
          select: {
            displayName: true,
            avatarUrl: true,
            bannerUrl: true,
            bio: true,
            isPublic: true,
          },
        },
        contacts: {
          select: { phone: true, telegram: true },
        },
      },
    });

    if (!user) throw new NotFoundException('Пользователь не найден');

    return {
      id: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      created_at: user.createdAt,
      profile: {
        display_name: user.profile?.displayName ?? null,
        avatar_url: user.profile?.avatarUrl ?? null,
        banner_url: user.profile?.bannerUrl ?? null,
        bio: user.profile?.bio ?? null,
        is_public: user.profile?.isPublic ?? true,
      },
      contacts: {
        phone: user.contacts?.phone ?? null,
        telegram: user.contacts?.telegram ?? null,
      },
    };
  }

  async updateUsername(userId: string, dto: UpdateUsernameDto) {
    const existing = await this.prisma.user.findFirst({
      where: { username: dto.username, id: { not: userId } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({ code: 'USERNAME_TAKEN', message: 'Этот никнейм уже занят' });
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { username: dto.username },
      select: { id: true, email: true, username: true, role: true, createdAt: true },
    });
    return user;
  }

  async updateEmail(userId: string, dto: UpdateEmailDto, currentSessionId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    if (!user) throw new NotFoundException('Пользователь не найден');

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) throw new UnauthorizedException('Неверный текущий пароль');

    const newEmail = dto.email.toLowerCase();
    const existing = await this.prisma.user.findFirst({
      where: { email: newEmail, id: { not: userId } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Этот email уже используется' });
    }

    await this.prisma.user.update({ where: { id: userId }, data: { email: newEmail } });

    // Revoke all sessions except current
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, id: { not: currentSessionId } },
      data: { revokedAt: new Date() },
    });

    return { success: true, message: 'Email обновлён. Другие сессии завершены.' };
  }

  async updatePhone(userId: string, dto: UpdatePhoneDto) {
    const phone = dto.phone ?? null;

    try {
      await this.prisma.userContact.upsert({
        where: { userId },
        update: { phone },
        create: { userId, phone },
      });
    } catch (e: any) {
      if (e.code === 'P2002') {
        throw new ConflictException({ code: 'PHONE_TAKEN', message: 'Этот номер телефона уже занят' });
      }
      throw e;
    }

    return { success: true };
  }

  async updateTelegram(userId: string, dto: UpdateTelegramDto) {
    const telegram = dto.telegram ?? null;

    try {
      await this.prisma.userContact.upsert({
        where: { userId },
        update: { telegram },
        create: { userId, telegram },
      });
    } catch (e: any) {
      if (e.code === 'P2002') {
        throw new ConflictException({ code: 'TELEGRAM_TAKEN', message: 'Этот Telegram username уже занят' });
      }
      throw e;
    }

    return { success: true };
  }

  async updatePassword(userId: string, dto: UpdatePasswordDto, currentSessionId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true },
    });
    if (!user) throw new NotFoundException('Пользователь не найден');

    const valid = await argon2.verify(user.passwordHash, dto.current_password);
    if (!valid) throw new UnauthorizedException('Неверный текущий пароль');

    const newHash = await argon2.hash(dto.new_password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });

    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: newHash } });

    // Revoke all sessions except current
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null, id: { not: currentSessionId } },
      data: { revokedAt: new Date() },
    });

    return { success: true };
  }
}
