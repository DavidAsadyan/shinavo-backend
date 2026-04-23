import { Module } from '@nestjs/common';
import { WebSocketDocsController } from './websocket-docs.controller';

@Module({
  controllers: [WebSocketDocsController],
})
export class DocsModule {}
