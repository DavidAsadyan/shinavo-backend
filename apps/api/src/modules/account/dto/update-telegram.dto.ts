import { IsString, IsOptional, Matches } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateTelegramDto {
  @ApiPropertyOptional({ example: 'animefan42', nullable: true, description: 'Username без @, 5-32 символа: a-z, 0-9, _' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_]{5,32}$/, { message: 'Неверный формат Telegram username (5-32 символа, без @)' })
  telegram: string | null;
}
