import { Module } from '@nestjs/common';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';
import { StatsInvalidationListener } from './stats-invalidation.listener';
import { S3UploadService } from '../../common/services/s3-upload.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [ProfileController],
  providers: [ProfileService, S3UploadService, StatsInvalidationListener],
  exports: [ProfileService, S3UploadService],
})
export class ProfileModule {}
