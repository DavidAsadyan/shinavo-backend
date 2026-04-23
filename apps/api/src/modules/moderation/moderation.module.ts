import { Module } from '@nestjs/common';
import { ModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';
import { ContentFilterService } from './content-filter.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [ModerationController],
  providers: [ModerationService, ContentFilterService],
  exports: [ModerationService, ContentFilterService],
})
export class ModerationModule {}
