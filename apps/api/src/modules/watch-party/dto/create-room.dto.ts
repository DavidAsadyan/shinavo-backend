import { IsString, IsUUID, IsBoolean, IsOptional, IsInt, Min, Max, MaxLength } from 'class-validator';

export class CreateRoomDto {
  @IsUUID()
  episodeId: string;

  @IsString()
  @MaxLength(128)
  title: string;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean = true;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(50)
  maxMembers?: number = 20;
}
