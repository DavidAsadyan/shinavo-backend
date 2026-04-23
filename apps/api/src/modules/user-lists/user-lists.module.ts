import { Module } from '@nestjs/common';
import { UserListsController } from './user-lists.controller';
import { UserListsService } from './user-lists.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [AuthModule],
  controllers: [UserListsController],
  providers: [UserListsService],
  exports: [UserListsService],
})
export class UserListsModule {}
