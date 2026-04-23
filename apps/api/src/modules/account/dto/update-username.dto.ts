import { IsString, Matches } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class UpdateUsernameDto {
  @ApiProperty({ example: 'new_username', description: '3-32 символа: a-z, 0-9, _, -' })
  @IsString()
  @Matches(/^[a-z0-9_-]{3,32}$/, {
    message: 'username должен содержать только строчные буквы, цифры, _, - (3-32 символа)',
  })
  username: string;
}
