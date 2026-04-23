import { IsEmail, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'securePassword123', maxLength: 128 })
  @IsString()
  @MaxLength(128)
  password: string;

  @ApiProperty({ example: 'Chrome on Windows', maxLength: 128 })
  @IsString()
  @MaxLength(128)
  deviceName: string;

  @ApiProperty({ enum: ['web', 'ios', 'android', 'tv'], example: 'web' })
  @IsString()
  deviceType: 'web' | 'ios' | 'android' | 'tv';

  @ApiProperty({ example: 'abc123fingerprint', maxLength: 255 })
  @IsString()
  @MaxLength(255)
  fingerprint: string;
}
