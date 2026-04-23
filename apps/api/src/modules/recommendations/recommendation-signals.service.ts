import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { SignalType } from '@prisma/client';

@Injectable()
export class RecommendationSignalsService {
  private readonly logger = new Logger(RecommendationSignalsService.name);

  constructor(private prisma: PrismaService) {}

  capture(userId: string, animeId: string, signalType: SignalType, value: number): void {
    // Fire-and-forget via setImmediate — does not block main flow
    setImmediate(() => {
      this.prisma.recommendationSignal
        .create({
          data: { userId, animeId, signalType, value },
        })
        .catch((err) => {
          this.logger.error(`Failed to capture signal ${signalType} for ${userId}/${animeId}: ${err.message}`);
        });
    });
  }
}
