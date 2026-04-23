import { IsNumber, IsBoolean, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class HeartbeatDto {
  @ApiProperty({ description: 'Текущая позиция плеера (сек)', example: 300 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  current_time_sec: number;

  @ApiProperty({ description: 'Длительность эпизода (сек)', example: 1440 })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  duration_sec: number;

  @ApiProperty({ description: 'Видео на паузе', example: false })
  @IsBoolean()
  paused: boolean;

  @ApiProperty({ description: 'Скорость воспроизведения', example: 1.0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0.25)
  @Max(4.0)
  playback_rate: number;

  @ApiProperty({ description: 'Вкладка активна (не свёрнута)', example: true })
  @IsBoolean()
  tab_visible: boolean;

  @ApiProperty({ description: 'Эпизод завершился', example: false })
  @IsBoolean()
  ended: boolean;

  @ApiProperty({ description: 'Секунд прошло с предыдущего heartbeat', example: 10 })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  interval_sec: number;
}

export class HeartbeatResponseDto {
  @ApiProperty({ example: 75 })
  confidence_score: number;

  @ApiProperty({ example: 'verified', enum: ['in_progress', 'tracked', 'verified', 'suspicious'] })
  watch_status: string;

  @ApiProperty({ example: 300 })
  position_sec: number;
}
