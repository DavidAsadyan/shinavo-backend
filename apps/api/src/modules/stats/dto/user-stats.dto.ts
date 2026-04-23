import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LibraryStatsDto {
  @ApiProperty() watching: number;
  @ApiProperty() planned: number;
  @ApiProperty() completed: number;
  @ApiProperty() on_hold: number;
  @ApiProperty() dropped: number;
  @ApiProperty() total: number;
}

export class ProgressStatsDto {
  @ApiProperty() episodes_verified: number;
  @ApiProperty() episodes_manual: number;
  @ApiProperty() episodes_total: number;
  @ApiProperty() hours_verified: number;
  @ApiProperty() hours_manual: number;
  @ApiProperty() titles_completed: number;
}

export class XpStatsDto {
  @ApiProperty() total: number;
  @ApiProperty() level: number;
  @ApiProperty() xp_to_next_level: number;
  @ApiProperty() xp_for_next_level: number;
}

export class TodayStatsDto {
  @ApiProperty() episodes_verified: number;
  @ApiProperty() minutes_verified: number;
  @ApiProperty() xp_earned: number;
  @ApiProperty() xp_daily_limit: number;
  @ApiProperty() xp_remaining_today: number;
}

export class StreakDto {
  @ApiProperty() current_days: number;
  @ApiProperty() longest_days: number;
}

export class UserStatsDto {
  @ApiProperty({ type: LibraryStatsDto })   library: LibraryStatsDto;
  @ApiProperty({ type: ProgressStatsDto })  progress: ProgressStatsDto;
  @ApiProperty({ type: XpStatsDto })        xp: XpStatsDto;
  @ApiProperty({ type: TodayStatsDto })     today: TodayStatsDto;
  @ApiProperty({ type: StreakDto })         streak: StreakDto;
}

export class DailyHistoryItemDto {
  @ApiProperty() date: string;
  @ApiProperty() episodes_verified: number;
  @ApiProperty() episodes_manual: number;
  @ApiProperty() minutes_verified: number;
  @ApiProperty() xp_earned: number;
}

export class XpLogItemDto {
  @ApiProperty() amount: number;
  @ApiProperty() reason: string;
  @ApiPropertyOptional() ref_id: string | null;
  @ApiProperty() created_at: Date;
}

export class PublicProfileStatsDto {
  @ApiProperty({ type: LibraryStatsDto }) library: Omit<LibraryStatsDto, never>;
  @ApiProperty() episodes_verified: number;
  @ApiProperty() hours_verified: number;
  @ApiProperty() titles_completed: number;
  @ApiProperty() level: number;
}
