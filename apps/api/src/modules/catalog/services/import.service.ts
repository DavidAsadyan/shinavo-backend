import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../common/prisma.service';
import { TypesenseService } from '../typesense.service';
import { readFileSync } from 'fs';
import { slugify } from 'transliteration';

export interface ImportResult {
  total: number;
  imported: number;
  updated: number;
  errors: string[];
  duration_ms: number;
}

// ─── Mappers ─────────────────────────────────────────────────────────────────

function mapType(categoryName: string | null | undefined): string {
  const map: Record<string, string> = {
    Сериал: 'tv',
    OVA: 'ova',
    Фильм: 'movie',
    Спешл: 'special',
  };
  return map[categoryName ?? ''] ?? 'tv';
}

function mapStatus(statusName: string | null | undefined): string {
  const map: Record<string, string> = {
    Вышел: 'released',
    'Не известно': 'announced',
  };
  return map[statusName ?? ''] ?? 'announced';
}

function mapSeason(seasonName: string | null | undefined): string | null {
  const map: Record<string, string> = {
    Весна: 'spring',
    Лето: 'summer',
    Осень: 'fall',
    Зима: 'winter',
  };
  return map[seasonName ?? ''] ?? null;
}

function makeSlug(titleRu: string, id: number): string {
  const base = slugify(titleRu, { lowercase: true, separator: '-', trim: true })
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (base || 'anime') + '-' + id;
}

function safeRating(grade: number | null | undefined): number | null {
  if (grade == null || isNaN(grade)) return null;
  return Math.min(parseFloat(grade.toFixed(2)), 9.99);
}

function genreSlug(name: string): string {
  return slugify(name, { lowercase: true, separator: '-', trim: true })
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

// ─── Service ──────────────────────────────────────────────────────────────────

@Injectable()
export class ImportService {
  private readonly logger = new Logger(ImportService.name);

  constructor(
    private prisma: PrismaService,
    private typesense: TypesenseService,
  ) {}

  async importFromJson(filePath: string): Promise<ImportResult> {
    const startMs = Date.now();
    const errors: string[] = [];
    let imported = 0;
    let updated = 0;

    this.logger.log(`Reading JSON: ${filePath}`);
    const raw = readFileSync(filePath, 'utf-8');
    const records: any[] = JSON.parse(raw);
    const total = records.length;
    this.logger.log(`Parsed ${total} records`);

    // ── 1. Collect all unique genres ─────────────────────────────────────
    const allGenreNames = new Set<string>();
    for (const r of records) {
      for (const g of r.genres ?? []) {
        if (typeof g === 'string' && g.trim()) allGenreNames.add(g.trim());
      }
    }

    // UPSERT genres
    for (const name of allGenreNames) {
      const slug = genreSlug(name);
      await this.prisma.$executeRaw`
        INSERT INTO genres (name, slug)
        VALUES (${name}, ${slug})
        ON CONFLICT (name) DO NOTHING
      `;
    }

    // Load genre map
    const genreRows = await this.prisma.$queryRaw<{ id: number; name: string }[]>`
      SELECT id, name FROM genres
    `;
    const genreMap = new Map<string, number>(genreRows.map((r) => [r.name, r.id]));
    this.logger.log(`Loaded ${genreMap.size} genres`);

    // ── 2. Process anime in batches of 100 ───────────────────────────────
    const BATCH = 100;
    const typesenseDocs: any[] = [];

    for (let i = 0; i < total; i += BATCH) {
      const batch = records.slice(i, i + BATCH);

      for (const r of batch) {
        try {
          const slug = makeSlug(r.titles?.ru ?? 'anime', r.id);
          const type = mapType(r.category?.name);
          const status = mapStatus(r.status?.name);
          const season = mapSeason(r.season?.name);
          const ratingScore = safeRating(r.rating?.grade);
          const ratingVotes = r.rating?.votes ?? 0;
          const year = r.year ? parseInt(String(r.year), 10) : null;
          const screenshots = JSON.stringify(
            (r.screenshots ?? []).filter((s: any) => typeof s === 'string'),
          );
          const relatedIds = (r.related_releases ?? [])
            .map((rr: any) => rr.id)
            .filter((id: any) => typeof id === 'number');
          const dubbingInfo = JSON.stringify(
            (r.dubbing ?? []).map((d: any) => ({ id: d.id, name: d.name })),
          );

          // Use raw SQL for UPSERT with RETURNING and xmax trick
          const rows = await this.prisma.$queryRaw<
            { id: string; is_insert: boolean }[]
          >`
            INSERT INTO anime (
              title_ru, title_en, title_original, title_romanji,
              slug, type, status, year,
              description, note, poster_url, screenshots,
              rating_score, rating_votes, rating_count,
              country, studio, director, author, source,
              episodes_count, duration_min, broadcast, air_day,
              franchise_id, franchise_name, dubbing_info, related_ids,
              external_json_id, external_ids, genres,
              season,
              created_at, updated_at
            ) VALUES (
              ${r.titles?.ru ?? ''},
              ${r.titles?.en ?? null},
              ${r.titles?.original ?? null},
              ${r.titles?.romanji ?? null},
              ${slug},
              ${type}::"AnimeType",
              ${status}::"AnimeStatus",
              ${year},
              ${r.description ?? null},
              ${r.note ?? null},
              ${r.poster ?? null},
              ${screenshots}::text[],
              ${ratingScore},
              ${ratingVotes},
              ${ratingVotes},
              ${r.country ?? null},
              ${r.studio ?? null},
              ${r.director ?? null},
              ${r.author ?? null},
              ${r.source ?? null},
              ${r.episodes?.count ?? null},
              ${r.episodes?.duration_min ?? null},
              ${r.broadcast ?? 0},
              ${r.air_day ?? null},
              ${r.franchise?.id ?? null},
              ${r.franchise?.name ?? null},
              ${dubbingInfo}::jsonb,
              ${relatedIds}::integer[],
              ${r.id},
              '{}'::jsonb,
              '{}'::smallint[],
              ${season}::"AnimeSeason",
              now(),
              now()
            )
            ON CONFLICT (external_json_id) DO UPDATE SET
              title_ru      = EXCLUDED.title_ru,
              status        = EXCLUDED.status,
              rating_score  = EXCLUDED.rating_score,
              rating_votes  = EXCLUDED.rating_votes,
              rating_count  = EXCLUDED.rating_count,
              screenshots   = EXCLUDED.screenshots,
              dubbing_info  = EXCLUDED.dubbing_info,
              updated_at    = now()
            RETURNING id, (xmax = 0) AS is_insert
          `;

          const animeId = rows[0].id;
          if (rows[0].is_insert) imported++; else updated++;

          // Genres
          const recordGenreIds = (r.genres ?? [])
            .filter((g: string) => genreMap.has(g))
            .map((g: string) => genreMap.get(g)!);

          await this.prisma.$executeRaw`
            DELETE FROM anime_genres WHERE anime_id = ${animeId}::uuid
          `;

          for (const gid of recordGenreIds) {
            await this.prisma.$executeRaw`
              INSERT INTO anime_genres (anime_id, genre_id)
              VALUES (${animeId}::uuid, ${gid})
              ON CONFLICT DO NOTHING
            `;
          }

          // Typesense doc
          typesenseDocs.push({
            id: animeId,
            title_ru: r.titles?.ru ?? '',
            title_en: r.titles?.en ?? null,
            title_original: r.titles?.original ?? null,
            slug,
            external_id: r.id,
            type,
            status,
            year: year ?? undefined,
            season: season ?? undefined,
            genres: (r.genres ?? []).filter((g: any) => typeof g === 'string'),
            country: r.country ?? undefined,
            source: r.source ?? undefined,
            studio: r.studio ?? undefined,
            rating_score: ratingScore ?? undefined,
            rating_votes: ratingVotes,
            poster_url: r.poster ?? undefined,
          });
        } catch (err: any) {
          errors.push(`id=${r.id}: ${err.message?.slice(0, 200)}`);
          this.logger.warn(`Error id=${r.id}: ${err.message?.slice(0, 120)}`);
        }
      }

      if ((i / BATCH + 1) % 10 === 0 || i + BATCH >= total) {
        this.logger.log(`Processed ${Math.min(i + BATCH, total)}/${total}`);
      }
    }

    // ── 3. Update genre counts ────────────────────────────────────────────
    await this.prisma.$executeRaw`
      UPDATE genres
      SET count = (SELECT COUNT(*) FROM anime_genres WHERE genre_id = genres.id)
    `;

    // ── 4. Typesense import in batches ────────────────────────────────────
    const TS_BATCH = 100;
    for (let i = 0; i < typesenseDocs.length; i += TS_BATCH) {
      const tsBatch = typesenseDocs.slice(i, i + TS_BATCH);
      try {
        await this.typesense.importDocuments(tsBatch);
      } catch (e: any) {
        this.logger.warn(`Typesense batch ${i}–${i + TS_BATCH} failed: ${e.message}`);
      }
    }

    const duration_ms = Date.now() - startMs;
    const result: ImportResult = { total, imported, updated, errors, duration_ms };
    this.logger.log(
      `Import done: imported=${imported}, updated=${updated}, errors=${errors.length}, time=${duration_ms}ms`,
    );
    return result;
  }
}
