import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { ProfileService } from './profile.service';

@Injectable()
export class StatsInvalidationListener {
  constructor(private profileService: ProfileService) {}

  @OnEvent('user.list.updated')
  async onListUpdated(payload: { userId: string }) {
    await this.profileService.invalidateStatsCache(payload.userId);
  }

  @OnEvent('watch.progress.updated')
  async onProgressUpdated(payload: { userId: string; completed: boolean }) {
    if (payload.completed) {
      await this.profileService.invalidateStatsCache(payload.userId);
    }
  }
}
