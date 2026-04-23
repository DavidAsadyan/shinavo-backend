import { Global, Module } from '@nestjs/common';
import { WsAuthGuard } from './ws-auth.guard';
import { ConnectionRegistry } from './connection-registry';
import { RedisPubSubService } from './redis-pub-sub.service';
import { WsBootstrapService } from './ws-bootstrap.service';
import { TokenService } from '../../modules/auth/token.service';

@Global()
@Module({
  providers: [
    WsAuthGuard,
    ConnectionRegistry,
    RedisPubSubService,
    WsBootstrapService,
    TokenService,
  ],
  exports: [
    WsAuthGuard,
    ConnectionRegistry,
    RedisPubSubService,
    WsBootstrapService,
  ],
})
export class WsModule {}
