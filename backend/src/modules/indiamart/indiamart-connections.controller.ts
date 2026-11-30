import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { IndiamartConnectionsService } from './indiamart-connections.service.js';
import type { UpdateIndiamartConnectionDto } from './indiamart-connections.service.js';

@Controller('organizations/:organizationId/indiamart')
@UseGuards(JwtAuthGuard)
export class IndiamartConnectionsController {
  constructor(private readonly connectionsService: IndiamartConnectionsService) {}

  private assertOrg(req: any, organizationId: string) {
    if (req.user.organizationId !== organizationId) {
      throw new Error('Unauthorized');
    }
  }

  @Get()
  async getConnection(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.getOrCreate(organizationId);
  }

  @Patch()
  async updateConnection(
    @Param('organizationId') organizationId: string,
    @Body() body: UpdateIndiamartConnectionDto,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.update(organizationId, body);
  }

  @Post('rotate-webhook-token')
  async rotateWebhookToken(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.rotateWebhookToken(organizationId);
  }

  @Post('pull')
  async pullNow(
    @Param('organizationId') organizationId: string,
    @Body()
    body: { startTime?: string; endTime?: string; force?: boolean } = {},
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.pullNow(organizationId, {
      startTime: body?.startTime,
      endTime: body?.endTime,
      force: body?.force,
    });
  }

  @Get('pull-details')
  async getPullDetails(
    @Param('organizationId') organizationId: string,
    @Request() req: any,
  ) {
    this.assertOrg(req, organizationId);
    return this.connectionsService.getPullDetails(organizationId);
  }
}
