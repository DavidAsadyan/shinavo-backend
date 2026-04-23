import { IsInt, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class UpdateProgressDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  positionSec: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationSec: number;
}
