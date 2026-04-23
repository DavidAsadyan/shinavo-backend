import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';

const PAGE_SIZE = 20;
const COLD_START_TTL = 3600; // 1 hour
const POPULAR_TTL = 3600;
const SIMILAR_TTL = 6 * 3600;
const MIN_EPISODES_FOR_PERSONALIZED = 5;

interface RecItem {
  anime_id: string;
  slug: string;
  title_ru: string;
  poster_url: string | null;
  score: number;
  reason: string;
  genres: number[];
  rating_score: number | null;
  rating_count: number;
}

@Injectable()
export class RecommendationsService {
  private readonly logger = new Logger(RecommendationsService.name);

  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
  ) {}

  async getFeed(userId?: string, cursorB64?: string) {
    const offset = cursorB64 ? parseInt(Buffer.from(cursorB64, 'base64').toString('utf8'), 10) || 0 : 0;

    if (!userId) {
      return this.getPopularFeed(offset);
    }

    // Try personalized cache
    const cached = await this.redis.get(`recs:${userId}`);
    if (cached) {
      const { items } = JSON.parse(cached) as { items: RecItem[] };
      return this.paginateItems(items, offset, false);
    }

    // Cold start
    return this.coldStart(userId, offset);
  }

  private async coldStart(userId: string, offset: number) {
    // Check if user has enough watch history
    const watchCount = await this.prisma.$queryRaw<{ count: string }[]>`
      SELECT COUNT(DISTINCT episode_id)::text AS count
      FROM watch_progress
      WHERE user_id = ${userId}::uuid
    `;
    const episodesWatched = parseInt(watchCount[0]?.count ?? '0', 10);

    // Get preferred genres
    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { preferredGenres: true },
    });
    const preferredGenres = profile?.preferredGenres ?? [];

    if (episodesWatched >= MIN_EPISODES_FOR_PERSONALIZED || preferredGenres.length === 0) {
      return this.getPopularFeed(offset, true);
    }

    // Genre-based cold start
    const cacheKey = `recs:${userId}`;
    const animeRows = await this.prisma.$queryRaw<{
      id: string;
      title_ru: string;
      slug: string;
      poster_url: string | null;
      genres: number[];
      rating_score: string | null;
      rating_count: number;
    }[]>`
      SELECT id, title_ru, slug, poster_url, genres, rating_score::text, rating_count
      FROM anime
      WHERE genres && ${preferredGenres}::smallint[]
      ORDER BY rating_score DESC NULLS LAST, rating_count DESC
      LIMIT 100
    `;

    const items: RecItem[] = animeRows.map((a) => ({
      anime_id: a.id,
      slug: a.slug,
      title_ru: a.title_ru,
      poster_url: a.poster_url,
      score: a.rating_score ? parseFloat(a.rating_score) / 10 : 0,
      reason: 'genre_match',
      genres: a.genres ?? [],
      rating_score: a.rating_score ? parseFloat(a.rating_score) : null,
      rating_count: a.rating_count,
    }));

    await this.redis.set(cacheKey, JSON.stringify({ items }), 'EX', COLD_START_TTL);
    return this.paginateItems(items, offset, true);
  }

  private async getPopularFeed(offset: number, coldStart = false) {
    const cacheKey = 'popular:global';
    let items: RecItem[];

    const cached = await this.redis.get(cacheKey);
    if (cached) {
      items = JSON.parse(cached) as RecItem[];
    } else {
      const rows = await this.prisma.$queryRaw<{
        id: string;
        title_ru: string;
        slug: string;
        poster_url: string | null;
        genres: number[];
        rating_score: string | null;
        rating_count: number;
      }[]>`
        SELECT id, title_ru, slug, poster_url, genres, rating_score::text, rating_count
        FROM anime
        ORDER BY rating_count DESC, rating_score DESC NULLS LAST
        LIMIT 100
      `;

      items = rows.map((a) => ({
        anime_id: a.id,
        slug: a.slug,
        title_ru: a.title_ru,
        poster_url: a.poster_url,
        score: a.rating_score ? parseFloat(a.rating_score) / 10 : 0,
        reason: 'popular',
        genres: a.genres ?? [],
        rating_score: a.rating_score ? parseFloat(a.rating_score) : null,
        rating_count: a.rating_count,
      }));

      await this.redis.set(cacheKey, JSON.stringify(items), 'EX', POPULAR_TTL);
    }

    return this.paginateItems(items, offset, coldStart);
  }

  private paginateItems(items: RecItem[], offset: number, coldStart: boolean) {
    const page = items.slice(offset, offset + PAGE_SIZE);
    const hasMore = offset + PAGE_SIZE < items.length;
    const nextOffset = hasMore ? offset + PAGE_SIZE : null;
    const cursor = nextOffset !== null ? Buffer.from(String(nextOffset)).toString('base64') : null;

    return {
      items: page,
      cursor,
      cold_start: coldStart,
    };
  }

  async getSimilar(animeId: string) {
    const cacheKey = `similar:${animeId}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }

    const rows = await this.prisma.$queryRaw<{
      id: string;
      title_ru: string;
      slug: string;
      poster_url: string | null;
      genres: number[];
      rating_score: string | null;
      rating_count: number;
      sim_score: number;
    }[]>`
      SELECT a.id, a.title_ru, a.slug, a.poster_url, a.genres,
             a.rating_score::text, a.rating_count, s.score::float AS sim_score
      FROM anime_similarity s
      JOIN anime a ON a.id = s.anime_id_2
      WHERE s.anime_id_1 = ${animeId}::uuid
      ORDER BY s.score DESC
      LIMIT 20
    `;

    const items = rows.map((a) => ({
      anime_id: a.id,
      slug: a.slug,
      title_ru: a.title_ru,
      poster_url: a.poster_url,
      score: a.sim_score,
      genres: a.genres ?? [],
      rating_score: a.rating_score ? parseFloat(a.rating_score) : null,
      rating_count: a.rating_count,
    }));

    await this.redis.set(cacheKey, JSON.stringify(items), 'EX', SIMILAR_TTL);
    return items;
  }
}
