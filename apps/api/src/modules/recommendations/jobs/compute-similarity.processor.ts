import { Processor, WorkerHost, InjectQueue } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Queue, Job } from 'bullmq';
import { PrismaService } from '../../../common/prisma.service';
import { RedisService } from '../../../common/redis.service';

const MIN_COMMON_USERS = 3;
const TOP_SIMILAR = 50;
const UPSERT_BATCH_SIZE = 500;
const PAGE_SIZE_USER_BATCH = 100;
const RECS_TTL = 6 * 3600;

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

/** Handles both 'compute-similarity' and 'compute-user-recs' jobs for recommendations:compute queue */
@Processor('recs-compute', { concurrency: 1 })
export class RecsComputeProcessor extends WorkerHost {
  private readonly logger = new Logger(RecsComputeProcessor.name);

  constructor(
    @InjectQueue('recs-compute') private recsQueue: Queue,
    private prisma: PrismaService,
    private redis: RedisService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'compute-similarity') {
      await this.computeSimilarity();
      // Trigger user recs computation immediately after
      await this.recsQueue.add('compute-user-recs', {}, { removeOnComplete: true });
    } else if (job.name === 'compute-user-recs') {
      await this.computeUserRecs();
    }
  }

  // ─── Cosine Similarity Computation ──────────────────────────────────────

  private async computeSimilarity() {
    const startedAt = Date.now();
    this.logger.log('Starting cosine similarity computation');

    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const rows = await this.prisma.$queryRaw<{ user_id: string; anime_id: string; weight: number }[]>`
      SELECT user_id, anime_id, SUM(value)::float AS weight
      FROM recommendation_signals
      WHERE created_at > ${cutoff}
      GROUP BY user_id, anime_id
    `;

    // Build Map<animeId, Map<userId, weight>>
    const animeVectors = new Map<string, Map<string, number>>();
    for (const row of rows) {
      if (!animeVectors.has(row.anime_id)) {
        animeVectors.set(row.anime_id, new Map());
      }
      animeVectors.get(row.anime_id)!.set(row.user_id, row.weight);
    }

    const animeIds = Array.from(animeVectors.keys());
    this.logger.log(`Computing similarities for ${animeIds.length} anime`);

    // Precompute norms
    const norms = new Map<string, number>();
    for (const [animeId, vec] of animeVectors) {
      let norm = 0;
      for (const w of vec.values()) norm += w * w;
      norms.set(animeId, Math.sqrt(norm));
    }

    const topSimilar = new Map<string, Array<{ animeId2: string; score: number }>>();
    const total = animeIds.length;
    let processed = 0;

    for (let i = 0; i < total; i++) {
      const aId = animeIds[i];
      const vecA = animeVectors.get(aId)!;
      const normA = norms.get(aId)!;
      if (normA === 0) continue;

      for (let j = i + 1; j < total; j++) {
        const bId = animeIds[j];
        const vecB = animeVectors.get(bId)!;
        const normB = norms.get(bId)!;
        if (normB === 0) continue;

        let dot = 0;
        let commonUsers = 0;
        for (const [userId, wA] of vecA) {
          const wB = vecB.get(userId);
          if (wB !== undefined) {
            dot += wA * wB;
            commonUsers++;
          }
        }

        if (commonUsers < MIN_COMMON_USERS) continue;

        const score = dot / (normA * normB);

        if (!topSimilar.has(aId)) topSimilar.set(aId, []);
        topSimilar.get(aId)!.push({ animeId2: bId, score });

        if (!topSimilar.has(bId)) topSimilar.set(bId, []);
        topSimilar.get(bId)!.push({ animeId2: aId, score });
      }

      processed++;
      if (processed % 100 === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    // Flatten to top-50 and UPSERT in batches
    const pairs: Array<{ animeId1: string; animeId2: string; score: number }> = [];
    for (const [animeId1, similars] of topSimilar) {
      similars.sort((a, b) => b.score - a.score);
      for (const { animeId2, score } of similars.slice(0, TOP_SIMILAR)) {
        pairs.push({ animeId1, animeId2, score });
      }
    }

    for (let start = 0; start < pairs.length; start += UPSERT_BATCH_SIZE) {
      const batch = pairs.slice(start, start + UPSERT_BATCH_SIZE);
      for (const pair of batch) {
        await this.prisma.$executeRaw`
          INSERT INTO anime_similarity (anime_id_1, anime_id_2, score)
          VALUES (${pair.animeId1}::uuid, ${pair.animeId2}::uuid, ${pair.score})
          ON CONFLICT (anime_id_1, anime_id_2) DO UPDATE SET score = EXCLUDED.score
        `;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }

    const elapsed = Date.now() - startedAt;
    this.logger.log(
      `Similarity done: ${animeIds.length} anime, ${pairs.length} pairs, ${elapsed}ms`,
    );
  }

  // ─── User Recommendations Computation ───────────────────────────────────

  private async computeUserRecs() {
    const startedAt = Date.now();
    this.logger.log('Starting user recommendations computation');

    const cutoff30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const cutoff90 = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

    const activeUsers = await this.prisma.$queryRaw<{ user_id: string }[]>`
      SELECT DISTINCT user_id FROM recommendation_signals WHERE created_at > ${cutoff30}
    `;

    const maxRatingResult = await this.prisma.$queryRaw<{ max_count: number }[]>`
      SELECT COALESCE(MAX(rating_count), 1) AS max_count FROM anime
    `;
    const maxRatingCount = Number(maxRatingResult[0]?.max_count ?? 1);
    const currentYear = new Date().getFullYear();

    this.logger.log(`Computing recs for ${activeUsers.length} active users`);

    for (let start = 0; start < activeUsers.length; start += PAGE_SIZE_USER_BATCH) {
      const batch = activeUsers.slice(start, start + PAGE_SIZE_USER_BATCH);
      await Promise.all(
        batch.map((u) =>
          this.computeForUser(u.user_id, cutoff90, maxRatingCount, currentYear).catch((err) =>
            this.logger.error(`Failed recs for ${u.user_id}: ${err.message}`),
          ),
        ),
      );
      await new Promise((resolve) => setImmediate(resolve));
    }

    const elapsed = Date.now() - startedAt;
    this.logger.log(`User recs done for ${activeUsers.length} users, ${elapsed}ms`);
  }

  private async computeForUser(
    userId: string,
    cutoff90: Date,
    maxRatingCount: number,
    currentYear: number,
  ) {
    const topAnime = await this.prisma.$queryRaw<{ anime_id: string; total_weight: number }[]>`
      SELECT anime_id, SUM(value)::float AS total_weight
      FROM recommendation_signals
      WHERE user_id = ${userId}::uuid AND created_at > ${cutoff90}
      GROUP BY anime_id
      ORDER BY total_weight DESC
      LIMIT 20
    `;

    if (topAnime.length === 0) return;

    const userAnimeIds = topAnime.map((r) => r.anime_id);

    const similarRows = await this.prisma.$queryRaw<
      { anime_id_1: string; anime_id_2: string; score: number }[]
    >`
      SELECT anime_id_1, anime_id_2, score::float
      FROM anime_similarity
      WHERE anime_id_1 = ANY(${userAnimeIds}::uuid[])
      ORDER BY score DESC
    `;

    const completedSet = new Set<string>(
      (
        await this.prisma.$queryRaw<{ anime_id: string }[]>`
          SELECT DISTINCT r.anime_id
          FROM watch_progress wp
          JOIN episodes e ON e.id = wp.episode_id
          JOIN releases r ON r.id = e.release_id
          WHERE wp.user_id = ${userId}::uuid AND wp.completed = true
        `
      ).map((r) => r.anime_id),
    );

    const candidateScores = new Map<string, number>();
    for (const row of similarRows) {
      if (userAnimeIds.includes(row.anime_id_2)) continue;
      if (completedSet.has(row.anime_id_2)) continue;
      const existing = candidateScores.get(row.anime_id_2) ?? 0;
      candidateScores.set(row.anime_id_2, existing + Number(row.score));
    }

    if (candidateScores.size === 0) return;

    const candidateIds = Array.from(candidateScores.keys());

    const animeDetails = await this.prisma.$queryRaw<{
      id: string;
      title_ru: string;
      slug: string;
      poster_url: string | null;
      genres: number[];
      year: number | null;
      rating_score: string | null;
      rating_count: number;
    }[]>`
      SELECT id, title_ru, slug, poster_url, genres, year, rating_score::text, rating_count
      FROM anime
      WHERE id = ANY(${candidateIds}::uuid[])
    `;

    const profile = await this.prisma.profile.findUnique({
      where: { userId },
      select: { preferredGenres: true },
    });
    const preferredGenres = new Set(profile?.preferredGenres ?? []);

    const scored: RecItem[] = animeDetails.map((anime) => {
      const simScore = candidateScores.get(anime.id) ?? 0;

      const animeGenres = new Set(anime.genres ?? []);
      const intersection = [...animeGenres].filter((g) => preferredGenres.has(g)).length;
      const union = new Set([...animeGenres, ...preferredGenres]).size;
      const genreOverlap = union > 0 ? intersection / union : 0;

      const year = anime.year ?? currentYear;
      const recency = Math.pow(0.95, currentYear - year);

      const popularity =
        maxRatingCount > 1
          ? Math.log(anime.rating_count + 1) / Math.log(maxRatingCount)
          : 0;

      const finalScore =
        0.4 * Math.min(simScore, 1) +
        0.2 * genreOverlap +
        0.15 * recency +
        0.15 * popularity +
        0.1 * 0.5;

      return {
        anime_id: anime.id,
        slug: anime.slug,
        title_ru: anime.title_ru,
        poster_url: anime.poster_url,
        score: Math.round(finalScore * 10000) / 10000,
        reason: 'similar_to_watched',
        genres: anime.genres ?? [],
        rating_score: anime.rating_score ? parseFloat(anime.rating_score) : null,
        rating_count: anime.rating_count,
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const top100 = scored.slice(0, 100);

    await this.redis.set(
      `recs:${userId}`,
      JSON.stringify({ items: top100 }),
      'EX',
      RECS_TTL,
    );
  }
}
