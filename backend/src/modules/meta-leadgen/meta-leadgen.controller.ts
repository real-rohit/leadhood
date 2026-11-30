import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { MetaLeadgenSettingsService } from './meta-leadgen-settings.service.js';
import { MetaLeadgenService } from './meta-leadgen.service.js';
import type { LeadFormSettingsPatch } from './meta-leadgen.util.js';

/** Meta Ads settings → Lead forms: create leads from form submissions + the first WhatsApp message. */
@Controller('organizations/:organizationId/meta-ads/lead-form-settings')
@UseGuards(JwtAuthGuard)
export class MetaLeadgenController {
  constructor(
    private readonly settings: MetaLeadgenSettingsService,
    private readonly leadgen: MetaLeadgenService,
  ) {}

  @Get()
  async get(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.settings.get(organizationId);
  }

  @Patch()
  async update(@Param('organizationId') organizationId: string, @Body() body: LeadFormSettingsPatch, @Request() req: any) {
    this.assertOwner(req, organizationId);
    return this.settings.update(organizationId, {
      createLeads: body?.createLeads,
      autoReply: body?.autoReply,
    });
  }

  @Get('templates')
  async templates(@Param('organizationId') organizationId: string, @Query('instanceId') instanceId: string, @Request() req: any) {
    this.assertOrg(req, organizationId);
    return this.settings.templatesFor(organizationId, String(instanceId || ''));
  }

  @Post('subscribe')
  async subscribe(@Param('organizationId') organizationId: string, @Request() req: any) {
    this.assertOwner(req, organizationId);
    await this.settings.subscribePage(organizationId);
    return this.settings.get(organizationId);
  }

  @Post('import')
  async importLeads(
    @Param('organizationId') organizationId: string,
    @Body() body: { days?: number; dryRun?: boolean; limit?: number },
    @Request() req: any,
  ) {
    this.assertOwner(req, organizationId);
    return this.leadgen.importFormLeads(organizationId, {
      days: body?.days,
      dryRun: body?.dryRun !== false,
      limit: body?.limit,
    });
  }

  /** Same rule as the Meta Ads page: owner / admin / manager data, agents do not see it. */
  private assertOrg(req: any, organizationId: string) {
    if (req.user.organizationId !== organizationId) throw new ForbiddenException('Unauthorized');
    if (req.user.role === 'agent') throw new ForbiddenException('Meta Ads is available to managers and owners');
  }

  private assertOwner(req: any, organizationId: string) {
    this.assertOrg(req, organizationId);
    if (!['owner', 'admin', 'super_admin'].includes(req.user.role)) throw new ForbiddenException('Only an owner or admin can change Meta lead form settings');
  }
}
