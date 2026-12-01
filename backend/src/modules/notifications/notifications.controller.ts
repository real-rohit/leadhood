import { Controller, Get, Put, Param, UseGuards, Query } from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../shared/auth/decorators/current-user.decorator.js';
import { NotificationsService } from './notifications.service.js';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  async getUnread(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Query('all') all?: string,
  ) {
    if (all === 'true') {
      return this.notificationsService.getAll(orgId, userId);
    }
    return this.notificationsService.getUnread(orgId, userId);
  }

  @Put('read-all')
  async markAllAsRead(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
  ) {
    return this.notificationsService.markAllAsRead(orgId, userId);
  }

  @Put(':id/read')
  async markAsRead(
    @CurrentUser('organizationId') orgId: string,
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.notificationsService.markAsRead(orgId, userId, id);
  }
}
