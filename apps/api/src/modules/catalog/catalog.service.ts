import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { TypesenseService } from './typesense.service';
import { StreamService } from './stream.service';
import { AnimeFilterDto, SearchDto } from './dto/anime-filter.dto';

const ALLOWED_SORT_FIELDS: Record<string, string> = {
  rating_score: 'rating_score',
  rating_votes: 'rating_votes',
  year: 'year',
  created_at: 'created_at',
  title_ru: 'title_ru',
};

@Injectable()
export class CatalogService {
  constructor(
    private prisma: PrismaService,
    private typesense: TypesenseService,
    private stream: StreamService,
  ) {}

  async listAnime(filter: AnimeFilterDto) {
    const limit = Math.min(filter.limit ?? 20, 100);
    const page = Math.max(filter.page ?? 1, 1);
    const offset = (page - 1) * limit;

    const sortField = ALLOWED_SORT_FIELDS[filter.sort ?? ''] ?? 'rating_score';
    const sortOrder = filter.order === 'asc' ? 'ASC' : 'DESC';

    // If text search — use Typesense
    if (filter.q && filter.q.trim()) {
      return this.searchWithTypesense(filter, page, limit);
    }

    // Build WHERE clauses and params for raw SQL
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    let pi = 1;

    if (filter.status) {
      conditions.push(`a.status = $${pi++}::"AnimeStatus"`);
      params.push(filter.status);
    }
    if (filter.type) {
      conditions.push(`a.type = $${pi++}::"AnimeType"`);
      params.push(filter.type);
    }
    if (filter.year) {
      conditions.push(`a.year = $${pi++}`);
      params.push(filter.year);
    } else {
      if (filter.year_from) {
        conditions.push(`a.year >= $${pi++}`);
        params.push(filter.year_from);
      }
      if (filter.year_to) {
        conditions.push(`a.year <= $${pi++}`);
        params.push(filter.year_to);
      }
    }
    if (filter.season) {
      conditions.push(`a.season = $${pi++}::"AnimeSeason"`);
      params.push(filter.season);
    }
    if (filter.country) {
      conditions.push(`a.country ILIKE $${pi++}`);
      params.push(filter.country);
    }
    if (filter.source) {
      conditions.push(`a.source ILIKE $${pi++}`);
      params.push(filter.source);
    }
    if (filter.studio) {
      conditions.push(`a.studio ILIKE $${pi++}`);
      params.push(filter.studio);
    }

    // Genre filter — collect slugs
    const genreSlugs: string[] = [];
    if (filter.genre) genreSlugs.push(filter.genre.trim());
    if (filter.genres) {
      filter.genres
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((s) => genreSlugs.push(s));
    }
    const uniqueGenreSlugs = [...new Set(genreSlugs)];

    let genreJoin = '';
    if (uniqueGenreSlugs.length > 0) {
      const slugList = uniqueGenreSlugs.map((_, i) => `$${pi + i}`).join(', ');
      params.push(...uniqueGenreSlugs);
      genreJoin = `
        JOIN anime_genres ag ON ag.anime_id = a.id
        JOIN genres g ON g.id = ag.genre_id AND g.slug IN (${slugList})
      `;
      pi += uniqueGenreSlugs.length;
      // Ensure all requested genres match (HAVING COUNT = n)
      conditions.push(`TRUE`); // placeholder, handled by HAVING below
    }

    const whereClause = conditions.join(' AND ');

    const havingClause =
      uniqueGenreSlugs.length > 1
        ? `HAVING COUNT(DISTINCT g.id) = ${uniqueGenreSlugs.length}`
        : '';

    const groupBy = uniqueGenreSlugs.length > 0 ? 'GROUP BY a.id' : '';

    const countSql = `
      SELECT COUNT(DISTINCT a.id) AS total
      FROM anime a
      ${genreJoin}
      WHERE ${whereClause}
    `;

    const itemsSql = `
      SELECT
        a.id, a.title_ru, a.title_en, a.slug, a.type, a.status,
        a.year, a.season, a.poster_url, a.rating_score, a.rating_votes, a.rating_count,
        a.episodes_count, a.duration_min
      FROM anime a
      ${genreJoin}
      WHERE ${whereClause}
      ${groupBy}
      ${havingClause}
      ORDER BY a.${sortField} ${sortOrder} NULLS LAST
      LIMIT $${pi++} OFFSET $${pi++}
    `;
    params.push(limit, offset);

    const [countRows, items] = await Promise.all([
      this.prisma.$queryRawUnsafe<{ total: bigint }[]>(countSql, ...params.slice(0, params.length - 2)),
      this.prisma.$queryRawUnsafe<any[]>(itemsSql, ...params),
    ]);

    const total = Number(countRows[0]?.total ?? 0);

    return {
      items,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
      hasMore: page * limit < total,
    };
  }

  private async searchWithTypesense(filter: AnimeFilterDto, page: number, limit: number) {
    const filterParts: string[] = [];
    if (filter.status) filterParts.push(`status:=${filter.status}`);
    if (filter.type) filterParts.push(`type:=${filter.type}`);
    if (filter.year) filterParts.push(`year:=${filter.year}`);
    if (filter.year_from && filter.year_to) filterParts.push(`year:[${filter.year_from}..${filter.year_to}]`);
    else if (filter.year_from) filterParts.push(`year:>=${filter.year_from}`);
    else if (filter.year_to) filterParts.push(`year:<=${filter.year_to}`);
    if (filter.season) filterParts.push(`season:=${filter.season}`);
    if (filter.country) filterParts.push(`country:=${filter.country}`);
    if (filter.source) filterParts.push(`source:=${filter.source}`);
    if (filter.studio) filterParts.push(`studio:=${filter.studio}`);

    const genreSlugs: string[] = [];
    if (filter.genre) genreSlugs.push(filter.genre.trim());
    if (filter.genres) {
      filter.genres.split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => genreSlugs.push(s));
    }
    if (genreSlugs.length > 0) {
      filterParts.push(`genres:=[${genreSlugs.join(',')}]`);
    }

    try {
      const result = await this.typesense.search(
        filter.q!,
        filterParts.join(' && ') || undefined,
        page,
        limit,
      );
      return {
        items: result.hits?.map((hit: any) => hit.document) || [],
        total: result.found ?? 0,
        page,
        limit,
        pages: Math.ceil((result.found ?? 0) / limit),
        hasMore: page * limit < (result.found ?? 0),
      };
    } catch {
      // Fallback to Postgres ILIKE
      const items = await this.prisma.$queryRaw<any[]>`
        SELECT id, title_ru, title_en, slug, type, status, year, season,
               poster_url, rating_score, rating_votes, rating_count, episodes_count, duration_min
        FROM anime
        WHERE title_ru ILIKE ${`%${filter.q}%`}
           OR title_en ILIKE ${`%${filter.q}%`}
           OR title_original ILIKE ${`%${filter.q}%`}
        ORDER BY rating_score DESC NULLS LAST
        LIMIT ${limit} OFFSET ${(page - 1) * limit}
      `;
      return { items, total: items.length, page, limit, pages: 1, hasMore: false };
    }
  }

  async getAnimeBySlug(slug: string) {
    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT
        a.*,
        COALESCE(
          json_agg(json_build_object('id', g.id, 'name', g.name, 'slug', g.slug))
          FILTER (WHERE g.id IS NOT NULL),
          '[]'
        ) AS genre_list
      FROM anime a
      LEFT JOIN anime_genres ag ON ag.anime_id = a.id
      LEFT JOIN genres g ON g.id = ag.genre_id
      WHERE a.slug = ${slug}
      GROUP BY a.id
    `;

    if (!rows.length) throw new NotFoundException('Anime not found');
    return rows[0];
  }

  async getReleases(slug: string) {
    const anime = await this.prisma.anime.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (!anime) throw new NotFoundException('Anime not found');

    return this.prisma.release.findMany({
      where: { animeId: anime.id },
      orderBy: { isPrimary: 'desc' },
    });
  }

  async getEpisodes(slug: string, releaseId: string) {
    const anime = await this.prisma.anime.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (!anime) throw new NotFoundException('Anime not found');

    const release = await this.prisma.release.findFirst({
      where: { id: releaseId, animeId: anime.id },
    });

    if (!release) throw new NotFoundException('Release not found');

    return this.prisma.episode.findMany({
      where: { releaseId },
      orderBy: { number: 'asc' },
      select: {
        id: true,
        number: true,
        title: true,
        durationSec: true,
        thumbnailUrl: true,
        isAvailable: true,
        createdAt: true,
      },
    });
  }

  async findRandom(
    filters: {
      type?: string;
      status?: string;
      year?: number;
      genre?: string;
      minRating?: number;
    },
    userId?: string,
  ) {
    const conditions: string[] = ['1=1'];
    const params: any[] = [];
    let pi = 1;

    if (filters.type) {
      conditions.push(`a.type = $${pi++}::"AnimeType"`);
      params.push(filters.type);
    }
    if (filters.status) {
      conditions.push(`a.status = $${pi++}::"AnimeStatus"`);
      params.push(filters.status);
    }
    if (filters.year) {
      conditions.push(`a.year = $${pi++}`);
      params.push(filters.year);
    }
    if (filters.minRating != null) {
      conditions.push(`a.rating_score >= $${pi++}`);
      params.push(filters.minRating);
    }

    const genreJoin = filters.genre
      ? `JOIN anime_genres ag ON ag.anime_id = a.id
         JOIN genres g ON g.id = ag.genre_id AND g.slug = $${pi++}`
      : '';
    if (filters.genre) params.push(filters.genre);

    const sql = `
      SELECT
        a.id, a.slug, a.external_json_id AS external_id,
        a.title_ru, a.title_en, a.title_original, a.title_romanji,
        a.poster_url, a.type, a.status, a.year, a.season,
        a.description, a.rating_score, a.rating_votes,
        a.studio, a.country, a.episodes_count, a.duration_min,
        a.screenshots,
        COALESCE(
          json_agg(json_build_object('id', g2.id, 'name', g2.name, 'slug', g2.slug))
          FILTER (WHERE g2.id IS NOT NULL),
          '[]'
        ) AS genre_list
      FROM anime a
      ${genreJoin}
      LEFT JOIN anime_genres ag2 ON ag2.anime_id = a.id
      LEFT JOIN genres g2 ON g2.id = ag2.genre_id
      WHERE ${conditions.join(' AND ')}
      GROUP BY a.id
      ORDER BY RANDOM()
      LIMIT 1
    `;

    const rows = await this.prisma.$queryRawUnsafe<any[]>(sql, ...params);

    if (!rows.length) {
      throw new NotFoundException({ code: 'NO_ANIME_FOUND', message: 'Не найдено аниме по заданным фильтрам' });
    }

    const anime = rows[0];

    // Step 1: find primary release
    const releases = await this.prisma.$queryRaw<any[]>`
      SELECT id, quality::text, audio_lang, team_name, is_primary, created_at
      FROM releases
      WHERE anime_id = ${anime.id}::uuid
      ORDER BY is_primary DESC, created_at ASC
      LIMIT 1
    `;

    if (!releases.length) {
      return { ...anime, autoplay: null };
    }

    const release = releases[0];

    // Step 2: find first available episode
    const episodes = await this.prisma.$queryRaw<any[]>`
      SELECT id, number, title, duration_sec, thumbnail_url
      FROM episodes
      WHERE release_id = ${release.id}::uuid
        AND is_available = true
      ORDER BY number ASC
      LIMIT 1
    `;

    if (!episodes.length) {
      return {
        ...anime,
        autoplay: {
          release: { id: release.id, quality: release.quality, audio_lang: release.audio_lang, team_name: release.team_name, is_primary: release.is_primary },
          episode: null,
          stream_url: null,
          stream_expires_at: null,
        },
      };
    }

    const episode = episodes[0];

    // Step 3: generate stream URL for authenticated users only
    let streamUrl: string | null = null;
    let streamExpiresAt: string | null = null;

    if (userId) {
      try {
        const result = await this.stream.getSignedUrl(episode.id, userId);
        streamUrl = result.url;
        // Extract expires from URL if present (dedicated/s3 URLs embed it)
        const expiresMatch = result.url.match(/[?&]expires=(\d+)/);
        if (expiresMatch) {
          streamExpiresAt = new Date(parseInt(expiresMatch[1], 10) * 1000).toISOString();
        }
      } catch {
        // Non-fatal — anonymous-style response
      }
    }

    return {
      ...anime,
      autoplay: {
        release: {
          id: release.id,
          quality: release.quality,
          audio_lang: release.audio_lang,
          team_name: release.team_name ?? null,
          is_primary: release.is_primary,
        },
        episode: {
          id: episode.id,
          number: episode.number,
          title: episode.title ?? null,
          duration_sec: episode.duration_sec ?? null,
          thumbnail_url: episode.thumbnail_url ?? null,
        },
        stream_url: streamUrl,
        stream_expires_at: streamExpiresAt,
      },
    };
  }

  async listGenres() {
    return this.prisma.$queryRaw<any[]>`
      SELECT id, name, slug, count
      FROM genres
      WHERE count > 0
      ORDER BY count DESC, name ASC
    `;
  }

  async getGenreAnime(genreSlug: string, page: number, limit: number) {
    const genreRows = await this.prisma.$queryRaw<{ id: number; name: string; slug: string; count: number }[]>`
      SELECT id, name, slug, count FROM genres WHERE slug = ${genreSlug}
    `;
    if (!genreRows.length) throw new NotFoundException('Genre not found');
    const genre = genreRows[0];

    const offset = (page - 1) * limit;
    const items = await this.prisma.$queryRaw<any[]>`
      SELECT a.id, a.title_ru, a.title_en, a.slug, a.type, a.status,
             a.year, a.season, a.poster_url, a.rating_score, a.rating_votes, a.rating_count,
             a.episodes_count, a.duration_min
      FROM anime a
      JOIN anime_genres ag ON ag.anime_id = a.id
      JOIN genres g ON g.id = ag.genre_id
      WHERE g.slug = ${genreSlug}
      ORDER BY a.rating_score DESC NULLS LAST
      LIMIT ${limit} OFFSET ${offset}
    `;

    return {
      genre,
      items,
      total: genre.count,
      page,
      limit,
      pages: Math.ceil(genre.count / limit),
      hasMore: page * limit < genre.count,
    };
  }

  async getFiltersMeta() {
    const [years, statuses, types, seasons, countries, sources] = await Promise.all([
      this.prisma.$queryRaw<{ year: number; count: bigint }[]>`
        SELECT year, COUNT(*) as count FROM anime WHERE year IS NOT NULL GROUP BY year ORDER BY year DESC
      `,
      this.prisma.$queryRaw<{ status: string; count: bigint }[]>`
        SELECT status::text, COUNT(*) as count FROM anime GROUP BY status ORDER BY count DESC
      `,
      this.prisma.$queryRaw<{ type: string; count: bigint }[]>`
        SELECT type::text, COUNT(*) as count FROM anime GROUP BY type ORDER BY count DESC
      `,
      this.prisma.$queryRaw<{ season: string; count: bigint }[]>`
        SELECT season::text, COUNT(*) as count FROM anime WHERE season IS NOT NULL GROUP BY season ORDER BY count DESC
      `,
      this.prisma.$queryRaw<{ country: string; count: bigint }[]>`
        SELECT country, COUNT(*) as count FROM anime WHERE country IS NOT NULL GROUP BY country ORDER BY count DESC LIMIT 20
      `,
      this.prisma.$queryRaw<{ source: string; count: bigint }[]>`
        SELECT source, COUNT(*) as count FROM anime WHERE source IS NOT NULL GROUP BY source ORDER BY count DESC
      `,
    ]);

    return {
      years: years.map((r) => ({ year: r.year, count: Number(r.count) })),
      statuses: statuses.map((r) => ({ status: r.status, count: Number(r.count) })),
      types: types.map((r) => ({ type: r.type, count: Number(r.count) })),
      seasons: seasons.map((r) => ({ season: r.season, count: Number(r.count) })),
      countries: countries.map((r) => ({ country: r.country, count: Number(r.count) })),
      sources: sources.map((r) => ({ source: r.source, count: Number(r.count) })),
    };
  }

  async search(dto: SearchDto) {
    try {
      const result = await this.typesense.search(dto.q, undefined, dto.page, dto.limit);
      return {
        items: result.hits?.map((hit: any) => hit.document) || [],
        total: result.found,
        page: dto.page,
      };
    } catch {
      const items = await this.prisma.$queryRaw<any[]>`
        SELECT id, title_ru, title_en, slug, type, status, year, season,
               poster_url, rating_score, rating_votes, rating_count
        FROM anime
        WHERE title_ru ILIKE ${`%${dto.q}%`}
           OR title_en ILIKE ${`%${dto.q}%`}
           OR title_original ILIKE ${`%${dto.q}%`}
        ORDER BY rating_count DESC
        LIMIT ${dto.limit ?? 20}
      `;
      return { items, total: items.length, page: 1 };
    }
  }
}
