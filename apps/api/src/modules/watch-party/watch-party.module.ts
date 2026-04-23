import { Module } from '@nestjs/common';
import { WatchPartyController } from './watch-party.controller';
import { WatchPartyService } from './watch-party.service';
import { WatchPartyGateway } from './watch-party.gateway';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [WatchPartyController],
  providers: [WatchPartyService, WatchPartyGateway],
  exports: [WatchPartyService],
})
export class WatchPartyModule {}
