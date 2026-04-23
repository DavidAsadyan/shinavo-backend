import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../../common/prisma.service';
import { RecommendationSignalsService } from './recommendation-signals.service';

@Injectable()
export class RecommendationsListener {
  constructor(
    private signals: RecommendationSignalsService,
    private prisma: PrismaService,
  ) {}

  @OnEvent('watch.progress.updated', { async: true })
  async onWatchProgress(payload: {
    userId: string;
    episodeId: string;
    positionSec: number;
    durationSec: number;
    completed: boolean;
  }) {
    if (!payload.durationSec) return;
    const completionRatio = payload.positionSec / payload.durationSec;

    // Resolve anime_id via episode → release → anime
    const episode = await this.prisma.episode.findUnique({
      where: { id: payload.episodeId },
      select: { release: { select: { animeId: true } } },
    });
    if (!episode?.release?.animeId) return;

    const { animeId } = episode.release;

    if (completionRatio > 0.75) {
      this.signals.capture(payload.userId, animeId, 'watch', 1.0);
    }
    if (completionRatio >= 0.95) {
      this.signals.capture(payload.userId, animeId, 'complete', 3.0);
    }
  }

  @OnEvent('user.list.updated', { async: true })
  async onListUpdated(payload: {
    userId: string;
    animeId: string;
    status: string;
    score: number | null;
  }) {
    if (payload.status === 'watching' || payload.status === 'completed') {
      this.signals.capture(
        payload.userId,
        payload.animeId,
        'list_add',
        payload.status === 'watching' ? 1.0 : 0.5,
      );
    }
    if (payload.score !== null && payload.score !== undefined) {
      this.signals.capture(
        payload.userId,
        payload.animeId,
        'rate',
        (payload.score / 10) * 2,
      );
    }
  }

  @OnEvent('search.clicked', { async: true })
  onSearchClicked(payload: { userId: string; animeId: string }) {
    this.signals.capture(payload.userId, payload.animeId, 'search', 0.3);
  }
}
