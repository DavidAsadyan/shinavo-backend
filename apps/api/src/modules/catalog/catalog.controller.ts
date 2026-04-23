import { Controller, Get, Param, Query, Request, UseGuards, DefaultValuePipe, ParseIntPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse } from '@nestjs/swagger';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';
import { OptionalJwtGuard } from '../../common/guards/optional-jwt.guard';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CatalogService } from './catalog.service';
import { AnimeFilterDto, SearchDto } from './dto/anime-filter.dto';

@ApiTags('Catalog')
@SkipEmailVerification()
@Controller()
export class CatalogController {
  constructor(
    private catalogService: CatalogService,
    private eventEmitter: EventEmitter2,
  ) {}

  @ApiOperation({ summary: 'Список аниме с фильтрацией и пагинацией' })
  @ApiResponse({ status: 200, description: 'Список аниме с пагинацией' })
  @Get('anime')
  listAnime(@Query() filter: AnimeFilterDto) {
    return this.catalogService.listAnime(filter);
  }

  @ApiOperation({
    summary: 'Случайное аниме с данными для автозапуска плеера',
    description: 'Возвращает случайную карточку аниме + primary релиз + первый эпизод. stream_url генерируется только для аутентифицированных пользователей.',
  })
  @ApiQuery({ name: 'type', required: false, description: 'Тип аниме', example: 'tv', enum: ['tv', 'movie', 'ova', 'ona', 'special'] })
  @ApiQuery({ name: 'status', required: false, description: 'Статус аниме', example: 'released', enum: ['released', 'ongoing', 'announced'] })
  @ApiQuery({ name: 'year', required: false, description: 'Год выпуска', example: 2023 })
  @ApiQuery({ name: 'genre', required: false, description: 'Slug жанра', example: 'action' })
  @ApiQuery({ name: 'min_rating', required: false, description: 'Минимальный рейтинг', example: 7.0 })
  @ApiResponse({ status: 200, description: 'Случайное аниме с autoplay-данными' })
  @ApiResponse({ status: 404, description: 'Нет аниме по заданным фильтрам' })
  @UseGuards(OptionalJwtGuard)
  @Get('anime/random')
  findRandom(
    @Request() req: any,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('year') year?: string,
    @Query('genre') genre?: string,
    @Query('min_rating') minRating?: string,
  ) {
    return this.catalogService.findRandom(
      {
        type,
        status,
        year: year ? parseInt(year, 10) : undefined,
        genre,
        minRating: minRating ? parseFloat(minRating) : undefined,
      },
      req.user?.sub,
    );
  }

  @ApiOperation({ summary: 'Метаданные для фильтров (годы, статусы, типы, сезоны и т.д.)' })
  @ApiResponse({ status: 200, description: 'Словари для построения фильтров' })
  @Get('anime/filters/meta')
  getFiltersMeta() {
    return this.catalogService.getFiltersMeta();
  }

  @ApiOperation({ summary: 'Получить детали аниме по slug' })
  @ApiParam({ name: 'slug', description: 'URL-slug аниме', example: 'naruto-123' })
  @ApiResponse({ status: 200, description: 'Детали аниме' })
  @ApiResponse({ status: 404, description: 'Аниме не найдено' })
  @Get('anime/:slug')
  getAnime(@Param('slug') slug: string) {
    return this.catalogService.getAnimeBySlug(slug);
  }

  @ApiOperation({ summary: 'Релизы (озвучки/субтитры) для аниме' })
  @ApiParam({ name: 'slug', description: 'URL-slug аниме' })
  @ApiResponse({ status: 200, description: 'Список релизов' })
  @Get('anime/:slug/releases')
  getReleases(@Param('slug') slug: string) {
    return this.catalogService.getReleases(slug);
  }

  @ApiOperation({ summary: 'Эпизоды конкретного релиза' })
  @ApiParam({ name: 'slug', description: 'URL-slug аниме' })
  @ApiParam({ name: 'releaseId', description: 'UUID релиза' })
  @ApiResponse({ status: 200, description: 'Список эпизодов' })
  @Get('anime/:slug/releases/:releaseId/episodes')
  getEpisodes(
    @Param('slug') slug: string,
    @Param('releaseId') releaseId: string,
  ) {
    return this.catalogService.getEpisodes(slug, releaseId);
  }

  @ApiOperation({ summary: 'Список всех жанров с количеством аниме' })
  @ApiResponse({ status: 200, description: 'Жанры' })
  @Get('genres')
  listGenres() {
    return this.catalogService.listGenres();
  }

  @ApiOperation({ summary: 'Список аниме по жанру' })
  @ApiParam({ name: 'slug', description: 'Slug жанра', example: 'action' })
  @ApiQuery({ name: 'page', required: false, example: 1 })
  @ApiQuery({ name: 'limit', required: false, example: 20 })
  @ApiResponse({ status: 200, description: 'Аниме по жанру с пагинацией' })
  @ApiResponse({ status: 404, description: 'Жанр не найден' })
  @Get('genres/:slug/anime')
  getGenreAnime(
    @Param('slug') slug: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
  ) {
    return this.catalogService.getGenreAnime(slug, page, Math.min(limit, 100));
  }

  @ApiOperation({ summary: 'Полнотекстовый поиск аниме через Typesense' })
  @ApiResponse({ status: 200, description: 'Результаты поиска' })
  @Get('search')
  async search(@Query() dto: SearchDto, @Request() req: any) {
    const result = await this.catalogService.search(dto);

    const userId: string | undefined = req.user?.sub;
    if (userId && result.items?.length > 0) {
      setImmediate(() => {
        for (const item of result.items.slice(0, 5)) {
          if (item.id) {
            this.eventEmitter.emit('search.clicked', { userId, animeId: item.id });
          }
        }
      });
    }

    return result;
  }
}
