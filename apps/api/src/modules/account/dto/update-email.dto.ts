import { IsEmail, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateEmailDto {
  @ApiProperty({ example: 'new@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'myCurrentPassword' })
  @IsString()
  @MaxLength(128)
  password: string;
}
