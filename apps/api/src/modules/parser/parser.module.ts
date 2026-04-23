import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AniLibriaAdapter } from './adapters/anilibria.adapter';
import { KodikAdapter } from './adapters/kodik.adapter';
import { CircuitBreakerService } from './circuit-breaker.service';
import { ParserConfigService } from './parser-config.service';
import { ProviderCacheService } from './provider-cache.service';
import { FetchUpdatesProcessor } from './jobs/fetch-updates.processor';
import { ProcessAnimeProcessor } from './jobs/process-anime.processor';
import { ParserService } from './parser.service';
import { ParserController } from './parser.controller';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    BullModule.registerQueue(
      { name: 'parser-fetch' },
      { name: 'parser-process' },
      { name: 'parser-dead' },
    ),
  ],
  controllers: [ParserController],
  providers: [
    AniLibriaAdapter,
    KodikAdapter,
    CircuitBreakerService,
    ParserConfigService,
    ProviderCacheService,
    FetchUpdatesProcessor,
    ProcessAnimeProcessor,
    ParserService,
  ],
  exports: [ParserService, ParserConfigService, ProviderCacheService],
})
export class ParserModule {}
