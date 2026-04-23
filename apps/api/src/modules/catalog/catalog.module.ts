import { Module, OnModuleInit } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { StreamController } from './stream.controller';
import { StreamService } from './stream.service';
import { TypesenseService } from './typesense.service';
import { ImportService } from './services/import.service';
import { AdminCatalogController } from './admin-catalog.controller';
import { SeedProcessor } from './jobs/seed.processor';
import { AuthModule } from '../auth/auth.module';
import { ParserModule } from '../parser/parser.module';

@Module({
  imports: [
    AuthModule,
    ParserModule,
    BullModule.registerQueue({ name: 'catalog-seed' }),
  ],
  controllers: [CatalogController, StreamController, AdminCatalogController],
  providers: [CatalogService, StreamService, TypesenseService, ImportService, SeedProcessor],
  exports: [CatalogService],
})
export class CatalogModule implements OnModuleInit {
  constructor(private typesense: TypesenseService) {}

  async onModuleInit() {
    await this.typesense.ensureCollection();
  }
}
