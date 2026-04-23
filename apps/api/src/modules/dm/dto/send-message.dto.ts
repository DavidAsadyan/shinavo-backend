import { IsString, IsUUID, IsOptional, IsEnum, MaxLength } from 'class-validator';

enum MessageTypeDto {
  text = 'text',
  image = 'image',
}

export class SendMessageDto {
  @IsString()
  @MaxLength(2000)
  body: string;

  @IsOptional()
  @IsEnum(MessageTypeDto)
  type?: 'text' | 'image' = 'text';
}

export class StartConversationDto {
  @IsString()
  @MaxLength(2000)
  body: string;
}

export class ReadMessagesDto {
  @IsUUID()
  lastReadMessageId: string;
}
