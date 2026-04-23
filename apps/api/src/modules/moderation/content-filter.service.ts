import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { RedisService } from '../../common/redis.service';

export interface FilterResult {
  allowed: boolean;
  reason?: string;
}

@Injectable()
export class ContentFilterService {
  private blacklistPatterns: RegExp[];

  constructor(
    private redis: RedisService,
    private config: ConfigService,
  ) {
    const words = this.config.get<string>('CONTENT_FILTER_WORDS') ?? '';
    this.blacklistPatterns = words
      .split(',')
      .map((w) => w.trim())
      .filter(Boolean)
      .map((w) => new RegExp(`\\b${w}\\b`, 'i'));
  }

  async checkContent(
    text: string,
    userId: string,
    minLength = 2,
    maxLength = 2000,
  ): Promise<FilterResult> {
    if (!text || text.length < minLength) {
      return { allowed: false, reason: 'CONTENT_TOO_SHORT' };
    }
    if (text.length > maxLength) {
      return { allowed: false, reason: 'CONTENT_TOO_LONG' };
    }

    // Blacklist check
    for (const pattern of this.blacklistPatterns) {
      if (pattern.test(text)) {
        return { allowed: false, reason: 'CONTENT_FILTERED' };
      }
    }

    // Duplicate detection
    const hash = createHash('sha256').update(`${userId}:${text}`).digest('hex');
    const key = `content:dedup:${hash}`;
    const exists = await this.redis.exists(key);
    if (exists) {
      return { allowed: false, reason: 'DUPLICATE_CONTENT' };
    }

    await this.redis.set(key, '1', 'EX', 300);
    return { allowed: true };
  }
}
