export interface WsWatchPartySync {
  status: 'playing' | 'paused';
  position_sec: number;
  updated_by: string;
  server_ts: number;
  playback_rate: number;
}

export interface WsDmMessage {
  message_id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  type: 'text' | 'image' | 'system';
  created_at: string;
}

export interface WsNotification {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  created_at: string;
}
