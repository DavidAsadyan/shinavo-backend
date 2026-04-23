import { IsUUID, IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ManualMarkDto {
  @ApiProperty({ description: 'UUID эпизода' })
  @IsUUID()
  episode_id: string;

  @ApiProperty({ description: 'Источник отметки', enum: ['manual', 'import'] })
  @IsIn(['manual', 'import'])
  source: 'manual' | 'import';
}
