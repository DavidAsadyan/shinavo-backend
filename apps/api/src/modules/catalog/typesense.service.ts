import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Typesense = require('typesense');

const ANIME_COLLECTION = 'anime';

const animeSchema = {
  name: ANIME_COLLECTION,
  fields: [
    { name: 'title_ru', type: 'string' },
    { name: 'title_en', type: 'string', optional: true },
    { name: 'title_original', type: 'string', optional: true },
    { name: 'slug', type: 'string' },
    { name: 'external_id', type: 'int32', optional: true },
    { name: 'genres', type: 'string[]', facet: true },
    { name: 'year', type: 'int32', facet: true, optional: true },
    { name: 'season', type: 'string', facet: true, optional: true },
    { name: 'type', type: 'string', facet: true },
    { name: 'status', type: 'string', facet: true },
    { name: 'country', type: 'string', facet: true, optional: true },
    { name: 'source', type: 'string', facet: true, optional: true },
    { name: 'studio', type: 'string', facet: true, optional: true },
    { name: 'rating_score', type: 'float', optional: true },
    { name: 'rating_votes', type: 'int32', optional: true },
    { name: 'poster_url', type: 'string', optional: true },
  ],
};

@Injectable()
export class TypesenseService {
  private client: any;
  private readonly logger = new Logger(TypesenseService.name);

  constructor(private config: ConfigService) {
    this.client = new (Typesense as any).Client({
      nodes: [
        {
          host: this.config.get<string>('typesense.host')!,
          port: this.config.get<number>('typesense.port')!,
          protocol: this.config.get<string>('typesense.protocol')!,
        },
      ],
      apiKey: this.config.get<string>('typesense.apiKey')!,
      connectionTimeoutSeconds: 5,
    });
  }

  async ensureCollection() {
    try {
      await this.client.collections(ANIME_COLLECTION).retrieve();
      this.logger.log('Typesense anime collection exists');
    } catch (e: any) {
      if (e.httpStatus === 404) {
        await this.client.collections().create(animeSchema);
        this.logger.log('Created Typesense anime collection');
      } else {
        this.logger.warn('Typesense unavailable, search will be degraded', e.message);
      }
    }
  }

  async search(query: string, filters?: string, page = 1, perPage = 20) {
    return this.client
      .collections(ANIME_COLLECTION)
      .documents()
      .search({
        q: query,
        query_by: 'title_ru,title_en,title_original',
        filter_by: filters || '',
        page,
        per_page: perPage,
        sort_by: '_text_match:desc,rating_score:desc',
      });
  }

  async upsertAnime(doc: Record<string, any>) {
    try {
      await this.client
        .collections(ANIME_COLLECTION)
        .documents()
        .upsert(doc);
    } catch (e: any) {
      this.logger.warn(`Failed to upsert anime in Typesense: ${e.message}`);
    }
  }

  async importDocuments(docs: any[]): Promise<void> {
    if (!docs.length) return;
    try {
      await this.client
        .collections(ANIME_COLLECTION)
        .documents()
        .import(docs, { action: 'upsert' });
    } catch (e: any) {
      this.logger.warn(`Typesense bulk import failed: ${e.message}`);
    }
  }

  async deleteAnime(id: string) {
    try {
      await this.client
        .collections(ANIME_COLLECTION)
        .documents(id)
        .delete();
    } catch (e: any) {
      this.logger.warn(`Failed to delete anime from Typesense: ${e.message}`);
    }
  }
}
