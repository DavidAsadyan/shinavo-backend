/**
 * Fake controller for WebSocket event documentation only.
 * Not registered in the main routing — included via SwaggerModule.createDocument extra include.
 */
import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiProperty } from '@nestjs/swagger';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';

// ─── Payload classes (for schema generation) ────────────────────────────────

class WsPlaybackSyncPayload {
  @ApiProperty({ example: 'room-uuid-123' })
  roomId: string;

  @ApiProperty({ enum: ['play', 'pause', 'seek'], example: 'play' })
  action: string;

  @ApiProperty({ example: 142.5, description: 'Позиция в секундах' })
  position: number;

  @ApiProperty({ example: 'user-uuid-456' })
  userId: string;
}

class WsChatMessagePayload {
  @ApiProperty({ example: 'room-uuid-123' })
  roomId: string;

  @ApiProperty({ example: 'Это было эпично!' })
  text: string;

  @ApiProperty({ example: 'user-uuid-456' })
  userId: string;

  @ApiProperty({ example: '2026-03-31T12:00:00.000Z' })
  timestamp: string;
}

class WsUserJoinedPayload {
  @ApiProperty({ example: 'room-uuid-123' })
  roomId: string;

  @ApiProperty({ example: 'user-uuid-456' })
  userId: string;

  @ApiProperty({ example: 'john_doe' })
  username: string;
}

class WsDmMessagePayload {
  @ApiProperty({ example: 'conv-uuid-789' })
  conversationId: string;

  @ApiProperty({ example: 'Привет!' })
  text: string;

  @ApiProperty({ example: 'user-uuid-456' })
  senderId: string;

  @ApiProperty({ example: '2026-03-31T12:00:00.000Z' })
  timestamp: string;
}

class WsNotificationPayload {
  @ApiProperty({ example: 'notif-uuid-001' })
  id: string;

  @ApiProperty({ enum: ['new_episode', 'friend_request', 'system'], example: 'new_episode' })
  type: string;

  @ApiProperty({ example: 'Вышел новый эпизод Naruto!' })
  body: string;

  @ApiProperty({ example: '2026-03-31T12:00:00.000Z' })
  createdAt: string;
}

class WsProgressPayload {
  @ApiProperty({ example: 'episode-uuid-111' })
  episodeId: string;

  @ApiProperty({ example: 142, description: 'Позиция в секундах' })
  position: number;

  @ApiProperty({ example: false })
  completed: boolean;
}

// ─── Fake controller ─────────────────────────────────────────────────────────

@ApiTags('WebSocket Events')
@SkipEmailVerification()
@Controller('_ws-docs')
export class WebSocketDocsController {
  /**
   * Watch Party namespace: wss://<host>/watch-party
   * Authenticate via handshake query: ?token=<access_token>
   */

  @ApiOperation({
    summary: '[WS] watch-party → playback:sync',
    description:
      'Событие синхронизации воспроизведения. Отправляется хостом, рассылается всем участникам комнаты.\n\n' +
      '**Namespace:** `/watch-party`\n' +
      '**Event (emit):** `playback:sync`\n' +
      '**Event (receive):** `playback:sync`',
  })
  @ApiResponse({ status: 200, type: WsPlaybackSyncPayload })
  @Get('watch-party/playback-sync')
  wsPlaybackSync(): WsPlaybackSyncPayload {
    return {} as any;
  }

  @ApiOperation({
    summary: '[WS] watch-party → chat:message',
    description:
      'Сообщение в чате комнаты просмотра.\n\n' +
      '**Namespace:** `/watch-party`\n' +
      '**Event (emit):** `chat:message`\n' +
      '**Event (receive):** `chat:message`',
  })
  @ApiResponse({ status: 200, type: WsChatMessagePayload })
  @Get('watch-party/chat-message')
  wsChatMessage(): WsChatMessagePayload {
    return {} as any;
  }

  @ApiOperation({
    summary: '[WS] watch-party → user:joined / user:left',
    description:
      'Уведомление о входе/выходе участника.\n\n' +
      '**Namespace:** `/watch-party`\n' +
      '**Event (receive):** `user:joined` | `user:left`',
  })
  @ApiResponse({ status: 200, type: WsUserJoinedPayload })
  @Get('watch-party/user-joined')
  wsUserJoined(): WsUserJoinedPayload {
    return {} as any;
  }

  /**
   * DM namespace: wss://<host>/dm
   */

  @ApiOperation({
    summary: '[WS] dm → message:new',
    description:
      'Новое личное сообщение.\n\n' +
      '**Namespace:** `/dm`\n' +
      '**Event (emit):** `message:send` `{ conversationId, text }`\n' +
      '**Event (receive):** `message:new`',
  })
  @ApiResponse({ status: 200, type: WsDmMessagePayload })
  @Get('dm/message-new')
  wsDmMessage(): WsDmMessagePayload {
    return {} as any;
  }

  /**
   * Notifications namespace: wss://<host>/notifications
   */

  @ApiOperation({
    summary: '[WS] notifications → notification:new',
    description:
      'Push-уведомление в реальном времени.\n\n' +
      '**Namespace:** `/notifications`\n' +
      '**Event (receive):** `notification:new`',
  })
  @ApiResponse({ status: 200, type: WsNotificationPayload })
  @Get('notifications/new')
  wsNotification(): WsNotificationPayload {
    return {} as any;
  }

  /**
   * Watch Progress namespace: wss://<host>/progress
   */

  @ApiOperation({
    summary: '[WS] progress → progress:update',
    description:
      'Обновление прогресса просмотра (debounced, каждые 5 сек).\n\n' +
      '**Namespace:** `/progress`\n' +
      '**Event (emit):** `progress:update`\n' +
      '**Event (receive):** `progress:saved` | `progress:error`',
  })
  @ApiResponse({ status: 200, type: WsProgressPayload })
  @Get('progress/update')
  wsProgress(): WsProgressPayload {
    return {} as any;
  }
}
