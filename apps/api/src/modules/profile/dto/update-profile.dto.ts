import { IsOptional, IsString, IsBoolean, IsArray, IsInt, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: 'Аниме Фан', maxLength: 64 })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  display_name?: string;

  @ApiPropertyOptional({ example: 'Смотрю аниме с 2010 года', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  is_public?: boolean;

  @ApiPropertyOptional({ example: [1, 4, 7], type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  preferred_genres?: number[];
}
