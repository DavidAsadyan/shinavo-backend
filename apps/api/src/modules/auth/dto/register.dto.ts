import { IsEmail, IsString, MinLength, MaxLength, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RegisterDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'john_doe', minLength: 3, maxLength: 32 })
  @IsString()
  @MinLength(3)
  @MaxLength(32)
  @Matches(/^[a-zA-Z0-9_-]+$/, {
    message: 'username must contain only letters, numbers, underscores and hyphens',
  })
  username: string;

  @ApiProperty({ example: 'securePassword123', minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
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
