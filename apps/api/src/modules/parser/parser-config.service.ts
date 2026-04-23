import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AniLibriaAdapter } from './adapters/anilibria.adapter';
import { KodikAdapter } from './adapters/kodik.adapter';
import type { ProviderAdapter } from './adapters/provider-adapter.interface';

@Injectable()
export class ParserConfigService {
  private adapters: Map<string, ProviderAdapter>;

  constructor(
    private config: ConfigService,
    private anilibria: AniLibriaAdapter,
    private kodik: KodikAdapter,
  ) {
    const allAdapters: ProviderAdapter[] = [anilibria, kodik];
    const active = (this.config.get<string>('PARSER_PROVIDERS') ?? 'anilibria,kodik')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    this.adapters = new Map();
    for (const adapter of allAdapters) {
      if (active.includes(adapter.providerId)) {
        this.adapters.set(adapter.providerId, adapter);
      }
    }
  }

  getAdapter(providerId: string): ProviderAdapter | undefined {
    return this.adapters.get(providerId);
  }

  getActiveAdapters(): ProviderAdapter[] {
    return Array.from(this.adapters.values());
  }

  getActiveProviderIds(): string[] {
    return Array.from(this.adapters.keys());
  }
}
