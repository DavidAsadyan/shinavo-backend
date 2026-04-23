import { IsOptional, IsString, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';

const ANIME_SORT_FIELDS = ['rating_score', 'rating_votes', 'year', 'created_at', 'title_ru'] as const;
const SORT_ORDERS = ['asc', 'desc'] as const;

export class AnimeFilterDto {
  @ApiPropertyOptional({ description: 'Номер страницы', default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Результатов на страницу', default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ description: 'Статус аниме', example: 'released', enum: ['released', 'ongoing', 'announced'] })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Тип аниме', example: 'tv', enum: ['tv', 'movie', 'ova', 'special'] })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional({ description: 'Точный год выпуска', example: 2023 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year?: number;

  @ApiPropertyOptional({ description: 'Год выпуска от (включительно)', example: 2020 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year_from?: number;

  @ApiPropertyOptional({ description: 'Год выпуска до (включительно)', example: 2024 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  year_to?: number;

  @ApiPropertyOptional({ description: 'Сезон', example: 'spring', enum: ['spring', 'summer', 'fall', 'winter'] })
  @IsOptional()
  @IsString()
  season?: string;

  @ApiPropertyOptional({ description: 'Фильтр по одному жанру (slug)', example: 'action' })
  @IsOptional()
  @IsString()
  genre?: string;

  @ApiPropertyOptional({ description: 'Фильтр по нескольким жанрам через запятую (slug)', example: 'action,romance' })
  @IsOptional()
  @IsString()
  genres?: string;

  @ApiPropertyOptional({ description: 'Страна производства', example: 'Japan' })
  @IsOptional()
  @IsString()
  country?: string;

  @ApiPropertyOptional({ description: 'Источник (manga, game и т.д.)', example: 'manga' })
  @IsOptional()
  @IsString()
  source?: string;

  @ApiPropertyOptional({ description: 'Студия', example: 'Madhouse' })
  @IsOptional()
  @IsString()
  studio?: string;

  @ApiPropertyOptional({ description: 'Поле сортировки', enum: ANIME_SORT_FIELDS, default: 'rating_score' })
  @IsOptional()
  @IsString()
  sort?: string = 'rating_score';

  @ApiPropertyOptional({ description: 'Направление сортировки', enum: SORT_ORDERS, default: 'desc' })
  @IsOptional()
  @IsString()
  order?: 'asc' | 'desc' = 'desc';

  @ApiPropertyOptional({ description: 'Текстовый поиск через Typesense', example: 'Naruto' })
  @IsOptional()
  @IsString()
  q?: string;
}

export class SearchDto {
  @ApiProperty({ description: 'Поисковый запрос', example: 'Naruto' })
  @IsString()
  q: string;

  @ApiPropertyOptional({ description: 'Номер страницы', default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Результатов на страницу', default: 20, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 20;
}
