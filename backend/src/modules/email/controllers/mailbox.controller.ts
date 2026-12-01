import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../../shared/auth/decorators/current-user.decorator.js';
import { MailboxService } from '../services/mailbox.service.js';
import type { EmailActor } from '../services/email-admin.service.js';

function actorOf(user: any): EmailActor {
  return {
    userId: user.id,
    organizationId: user.organizationId || null,
    role: user.role || null,
    isSuperAdmin: !!user.isSuperAdmin,
  };
}

/** The Mail page (personal + shared mailboxes). */
@Controller('mailboxes')
@UseGuards(JwtAuthGuard)
export class MailboxController {
  constructor(private readonly mailbox: MailboxService) {}

  @Get()
  list(@CurrentUser() user: any) {
    return this.mailbox.listMailboxes(actorOf(user));
  }

  @Get(':addressId/messages')
  messages(
    @CurrentUser() user: any,
    @Param('addressId') addressId: string,
    @Query('folder') folder?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.mailbox.listMessages(actorOf(user), addressId, {
      folder,
      search,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post(':addressId/send')
  send(
    @CurrentUser() user: any,
    @Param('addressId') addressId: string,
    @Body() body: any,
  ) {
    return this.mailbox.send(actorOf(user), addressId, body || {});
  }

  @Get('messages/:id')
  get(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mailbox.getMessage(actorOf(user), id);
  }

  @Patch('messages/:id')
  update(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: { folder?: string; read?: boolean },
  ) {
    return this.mailbox.updateMessage(actorOf(user), id, body || {});
  }

  @Delete('messages/:id')
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    return this.mailbox.deleteMessage(actorOf(user), id);
  }
}
