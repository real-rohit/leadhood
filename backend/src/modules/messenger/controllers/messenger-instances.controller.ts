import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  Request,
  ForbiddenException,
} from '@nestjs/common';
import { isAgent } from '../../../core/auth/rbac/scope.util.js';
import { MessengerInstancesService } from '../services/messenger-instances.service.js';
import { JwtAuthGuard } from '../../../shared/auth/guards/jwt-auth.guard.js';

@Controller('organizations/:organizationId/messenger-instances')
@UseGuards(JwtAuthGuard)
export class MessengerInstancesController {
  constructor(private readonly instancesService: MessengerInstancesService) {}

  @Post()
  async createOrUpdateInstance(
    @Param('organizationId') organizationId: string,
    @Body('name') name: string,
    @Body('appId') appId: string,
    @Body('appSecret') appSecret: string,
    @Body('pageId') pageId: string,
    @Body('pageAccessToken') pageAccessToken: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    // Keys and webhook tokens are admin work (agents were let through before).
    if (isAgent(req.user?.role)) {
      throw new ForbiddenException(
        'Only admins can manage the Messenger connection',
      );
    }
    return this.instancesService.createOrUpdateInstance(
      organizationId,
      name || 'Facebook Messenger',
      appId,
      appSecret,
      pageId,
      pageAccessToken,
    );
  }

  @Get()
  async getInstances(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.getInstances(organizationId);
  }

  @Patch(':id/ai-mode')
  async updateAiMode(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body('aiMode') aiMode: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.updateAiMode(organizationId, id, aiMode);
  }

  @Patch(':id/followups')
  async updateFollowupSettings(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Body()
    body: {
      followupsEnabled?: boolean;
      followupMaxPerHour?: number | null;
      followupMinGapSeconds?: number | null;
      followupMaxPerDay?: number | null;
      followupStartTime?: string | null;
      followupEndTime?: string | null;
      followupTimezone?: string | null;
    },
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    return this.instancesService.updateFollowupSettings(
      organizationId,
      id,
      body,
    );
  }

  @Delete(':id')
  async deleteInstance(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    // Keys and webhook tokens are admin work (agents were let through before).
    if (isAgent(req.user?.role)) {
      throw new ForbiddenException(
        'Only admins can manage the Messenger connection',
      );
    }
    return this.instancesService.deleteInstance(organizationId, id);
  }

  @Post(':id/generate-verify-token')
  async generateVerifyToken(
    @Param('organizationId') organizationId: string,
    @Param('id') id: string,
    @Request() req: any,
  ) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
    // Keys and webhook tokens are admin work (agents were let through before).
    if (isAgent(req.user?.role)) {
      throw new ForbiddenException(
        'Only admins can manage the Messenger connection',
      );
    }
    return this.instancesService.generateVerifyToken(organizationId, id);
  }
}
