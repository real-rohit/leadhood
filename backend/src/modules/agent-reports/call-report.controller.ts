import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { OrgAuthenticatedRequest } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { CallReportService } from './call-report.service.js';
import { CallRecordingsReportService } from './call-recordings-report.service.js';

@Controller('call-report')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@RequireRole('owner', 'admin', 'manager', 'agent')
export class CallReportController {
  constructor(
    private readonly callReport: CallReportService,
    private readonly recordingsReport: CallRecordingsReportService,
  ) {}

  /** All call recordings — phone imports + WhatsApp group recordings — with totals per agent / day. */
  @Get('recordings')
  recordings(
    @Req() req: OrgAuthenticatedRequest,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('source') source?: string,
    @Query('agent') agent?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.recordingsReport.report(
      req.organizationId,
      { userId: req.user!.id, role: req.membership?.role || req.user?.role || 'agent' },
      { from, to, source, agent, search, page: page ? Number(page) : undefined, limit: limit ? Number(limit) : undefined },
    );
  }

  @Get('leads')
  listLeads(
    @Req() req: OrgAuthenticatedRequest,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.callReport.listLeads(req.organizationId, {
      search,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
  }

  @Get('leads/:leadId/calls')
  listCalls(
    @Req() req: OrgAuthenticatedRequest,
    @Param('leadId') leadId: string,
    @Query('conversationId') conversationId?: string,
  ) {
    return this.callReport.listCallsForLead(
      req.organizationId,
      leadId,
      conversationId,
    );
  }

  @Patch('recordings/:noteId/transcript')
  saveTranscript(
    @Req() req: OrgAuthenticatedRequest,
    @Param('noteId') noteId: string,
    @Body() body: { transcript?: string },
  ) {
    return this.callReport.saveRecordingTranscript(
      req.organizationId,
      noteId,
      body?.transcript ?? '',
      { source: 'human' },
    );
  }
}
