import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue, Job } from 'bullmq';
import { PrismaService } from '../../../common/prisma.service';
import { RedisService } from '../../../common/redis.service';
import { ParserConfigService } from '../parser-config.service';
import { CircuitBreakerService } from '../circuit-breaker.service';
import { ProviderUnavailableError } from '../adapters/provider-adapter.interface';

export interface ProcessAnimeJobData {
  providerId: string;
  externalId: string;
  changeType: 'new' | 'updated' | 'episode_added';
}

@Processor('parser-process', { concurrency: 5 })
export class ProcessAnimeProcessor extends WorkerHost {
  private readonly logger = new Logger(ProcessAnimeProcessor.name);

  constructor(
    @InjectQueue('parser-dead') private deadQueue: Queue,
    private parserConfig: ParserConfigService,
    private circuitBreaker: CircuitBreakerService,
    private prisma: PrismaService,
    private redis: RedisService,
  ) {
    super();
  }

  async process(job: Job<ProcessAnimeJobData>): Promise<void> {
    const { providerId, externalId, changeType } = job.data;

    const adapter = this.parserConfig.getAdapter(providerId);
    if (!adapter) return;

    if (await this.circuitBreaker.isOpen(providerId)) {
      this.logger.log(`Circuit open for ${providerId}, skipping process`);
      return;
    }

    // Idempotency check
    const idempotencyKey = `parser:processing:${providerId}:${externalId}`;
    const alreadyProcessing = await this.redis.set(idempotencyKey, '1', 'EX', 300, 'NX');
    if (alreadyProcessing === null) {
      this.logger.debug(`Already processing ${providerId}:${externalId}, skipping`);
      return;
    }

    try {
      let details;
      try {
        details = await adapter.fetchAnimeDetails(externalId);
      } catch (err) {
        if (err instanceof ProviderUnavailableError) {
          await this.handleUnavailableDetails(providerId, externalId, err, job);
          return;
        }
        throw err;
      }

      // Match existing anime by external_ids JSONB
      const existing = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM anime
        WHERE external_ids @> jsonb_build_object(${`${providerId}_id`}::text, ${externalId}::text)
        LIMIT 1
      `;

      let animeId: string;

      if (existing.length > 0) {
        animeId = existing[0].id;
        await this.prisma.anime.update({
          where: { id: animeId },
          data: {
            titleRu: details.title,
            status: details.status as any,
            updatedAt: new Date(),
          },
        });
      } else {
        // Insert new anime
        const slug = `${details.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 80)}-${providerId}-${externalId.slice(0, 8)}`;
        const newAnime = await this.prisma.anime.create({
          data: {
            titleRu: details.title,
            titleEn: details.titleEn,
            slug,
            type: 'tv',
            status: details.status as any,
            genres: details.genres,
            year: details.year,
            description: details.description,
            posterUrl: details.posterUrl,
            externalIds: { [`${providerId}_id`]: externalId },
          },
        });
        animeId = newAnime.id;
      }

      if (changeType === 'episode_added' || changeType === 'new') {
        await this.upsertEpisodes(animeId, providerId, externalId, adapter);
      }

      await this.circuitBreaker.recordSuccess(providerId);
      await this.redis.del(idempotencyKey);
      this.logger.log(`Processed ${providerId}:${externalId} (${changeType})`);
    } catch (err: any) {
      await this.redis.del(idempotencyKey);
      this.logger.error(
        `ProcessAnimeJob failed for ${providerId}:${externalId}: ${err.message}`,
      );
      await this.circuitBreaker.recordFailure(providerId);

      if (job.attemptsMade >= (job.opts.attempts ?? 3) - 1) {
        await this.deadQueue.add('dead', {
          ...job.data,
          error: err.message,
          failedAt: new Date(),
        });
        this.logger.error(`Job moved to dead letter: ${providerId}:${externalId}`);
      }

      throw err;
    }
  }

  /** Handle provider unavailable during fetchAnimeDetails */
  private async handleUnavailableDetails(
    providerId: string,
    externalId: string,
    err: ProviderUnavailableError,
    job: Job<ProcessAnimeJobData>,
  ): Promise<void> {
    const existing = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM anime
      WHERE external_ids @> jsonb_build_object(${`${providerId}_id`}::text, ${externalId}::text)
      LIMIT 1
    `;

    if (existing.length > 0) {
      // Anime exists — skip silently, keep existing data
      this.logger.warn(
        `Provider ${providerId} unavailable for ${externalId}, existing anime retained`,
      );
      return;
    }

    // Anime doesn't exist — send to dead letter as non-retryable
    this.logger.warn(
      `Provider ${providerId} unavailable for new anime ${externalId}, parking in dead letter`,
    );
    await this.deadQueue.add('dead', {
      ...job.data,
      error: err.message,
      reason: 'provider_unavailable',
      failedAt: new Date(),
    });
  }

  private async upsertEpisodes(
    animeId: string,
    providerId: string,
    externalId: string,
    adapter: any,
  ) {
    let episodes;
    try {
      episodes = await adapter.fetchEpisodes(externalId);
    } catch (err) {
      if (err instanceof ProviderUnavailableError) {
        this.logger.warn(
          `Provider ${providerId} unavailable for episodes ${externalId}, skipping episode upsert`,
        );
        return;
      }
      throw err;
    }

    let release = await this.prisma.release.findFirst({
      where: { animeId, providerId },
    });

    if (!release) {
      release = await this.prisma.release.create({
        data: {
          animeId,
          providerId,
          quality: 'q720p',
          audioLang: 'ru',
          isPrimary: true,
        },
      });
    }

    for (const ep of episodes) {
      await this.prisma.$executeRaw`
        INSERT INTO episodes (id, release_id, number, title, duration_sec, media_source, media_path)
        VALUES (
          gen_random_uuid(),
          ${release.id}::uuid,
          ${ep.number}::smallint,
          ${ep.title ?? null},
          ${ep.durationSec ?? null},
          'external',
          ${'external:' + ep.externalId}
        )
        ON CONFLICT (release_id, number) DO UPDATE
          SET title = EXCLUDED.title,
              duration_sec = EXCLUDED.duration_sec,
              media_path = EXCLUDED.media_path
      `;
    }
  }
}
