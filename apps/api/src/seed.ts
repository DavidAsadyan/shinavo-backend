import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ImportService } from './modules/catalog/services/import.service';
import * as path from 'path';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['log', 'warn', 'error'],
  });

  const importer = app.get(ImportService);
  const jsonPath = path.resolve(__dirname, '../src/modules/catalog/data/anime-base.json');

  console.log(`Seeding from: ${jsonPath}`);
  const result = await importer.importFromJson(jsonPath);

  console.log('\n=== Seed Result ===');
  console.log(`Total:    ${result.total}`);
  console.log(`Imported: ${result.imported}`);
  console.log(`Updated:  ${result.updated}`);
  console.log(`Errors:   ${result.errors.length}`);
  console.log(`Duration: ${result.duration_ms}ms`);

  if (result.errors.length > 0) {
    console.log('\nFirst 10 errors:');
    result.errors.slice(0, 10).forEach((e) => console.log(' -', e));
  }

  await app.close();
  process.exit(result.errors.length > 0 ? 1 : 0);
}

bootstrap().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
