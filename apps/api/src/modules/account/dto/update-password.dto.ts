import { IsString, MaxLength, Matches, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdatePasswordDto {
  @ApiProperty({ example: 'currentPassword123' })
  @IsString()
  @MaxLength(128)
  current_password: string;

  @ApiProperty({ example: 'newPassword456', minLength: 8, description: 'Минимум 8 символов, хотя бы 1 цифра' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/\d/, { message: 'Новый пароль должен содержать хотя бы одну цифру' })
  new_password: string;
}
