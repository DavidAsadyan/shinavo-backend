import {
  IsEnum,
  IsOptional,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { ListStatus } from '@prisma/client';

export class UpdateListDto {
  @IsEnum(ListStatus)
  status: ListStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  score?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  episodesWatched?: number;
}
