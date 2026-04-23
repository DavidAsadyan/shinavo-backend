import { IsUUID, IsString, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class StartSessionDto {
  @ApiProperty({ description: 'UUID эпизода', example: 'uuid-v4' })
  @IsUUID()
  episode_id: string;

  @ApiPropertyOptional({ description: 'Провайдер видео', example: 'kodik', enum: ['kodik', 'anilibria', 'aloha'] })
  @IsOptional()
  @IsString()
  source_provider?: string;
}
