import { IsString, IsOptional, Matches } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdatePhoneDto {
  @ApiPropertyOptional({ example: '+79991234567', nullable: true, description: 'Формат E.164 или null для удаления' })
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{7,14}$/, { message: 'Неверный формат телефона (E.164)' })
  phone: string | null;
}
