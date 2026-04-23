import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationsListener {
  constructor(private notificationsService: NotificationsService) {}

  @OnEvent('watch.party.invite')
  async handleWatchPartyInvite(payload: {
    userId: string;
    room_id: string;
    title: string;
    inviter: string;
  }) {
    await this.notificationsService.send(payload.userId, 'watch_party_invite', {
      room_id: payload.room_id,
      title: payload.title,
      inviter: payload.inviter,
    });
  }

  @OnEvent('comment.reply')
  async handleCommentReply(payload: {
    userId: string;
    comment_id: string;
    anime_id: string;
    replier: string;
  }) {
    await this.notificationsService.send(payload.userId, 'comment_reply', {
      comment_id: payload.comment_id,
      anime_id: payload.anime_id,
      replier: payload.replier,
    });
  }
}
