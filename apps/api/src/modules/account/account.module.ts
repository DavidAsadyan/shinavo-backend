import { Module } from '@nestjs/common';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { ProfileModule } from '../profile/profile.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule, ProfileModule],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
