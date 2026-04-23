import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { DmService } from './dm.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StartConversationDto } from './dto/send-message.dto';

@ApiTags('Direct Messages')
@ApiBearerAuth('access-token')
@Controller('dm')
@UseGuards(JwtAuthGuard)
export class DmController {
  constructor(private dmService: DmService) {}

  @ApiOperation({ summary: 'Список диалогов пользователя' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiResponse({ status: 200, description: 'Список диалогов' })
  @Get('conversations')
  getConversations(
    @CurrentUser('sub') userId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.dmService.getConversations(userId, cursor);
  }

  @ApiOperation({ summary: 'Сообщения в диалоге' })
  @ApiParam({ name: 'id', description: 'UUID диалога' })
  @ApiQuery({ name: 'cursor', required: false })
  @ApiResponse({ status: 200, description: 'Сообщения диалога' })
  @Get('conversations/:id/messages')
  getMessages(
    @Param('id') conversationId: string,
    @CurrentUser('sub') userId: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.dmService.getMessages(conversationId, userId, cursor);
  }

  @ApiOperation({ summary: 'Начать диалог с пользователем или отправить сообщение' })
  @ApiParam({ name: 'userId', description: 'UUID получателя' })
  @ApiResponse({ status: 201, description: 'Диалог создан / сообщение отправлено' })
  @Post(':userId')
  startConversation(
    @Param('userId') targetUserId: string,
    @CurrentUser('sub') senderId: string,
    @Body() dto: StartConversationDto,
  ) {
    return this.dmService.startConversation(senderId, targetUserId, dto.body);
  }
}
