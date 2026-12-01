import { createHash } from 'crypto';
import { canReviewNonCrmRecordings } from '../../shared/policies/non-crm-recordings.policy.js';
import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Param,
  Req,
  UseGuards,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  HttpCode,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../shared/auth/guards/jwt-auth.guard.js';
import { OrganizationRoleGuard } from '../../shared/auth/guards/organization-role.guard.js';
import type { OrgAuthenticatedRequest } from '../../shared/auth/guards/organization-role.guard.js';
import { RequireRole } from '../../shared/auth/decorators/require-role.decorator.js';
import { canAccessAssignedUser, isAgent, resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import { minSecondsForDurationBucket } from './agent-reports-advanced.metrics.js';
import { AgentReportsService } from './agent-reports.service.js';
import { AgentReportsDetailsService } from './agent-reports-details.service.js';
import { LeadAssignmentReportService } from './lead-assignment-report.service.js';
import { PhoneCallEventsService } from './phone-call-events.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  AgentSummaryDto,
  AgentLogsDto,
  AgentActivityDto,
  CallsSummaryDto,
  CallsListDto,
  PulseListDto,
  ActivityDetailsDto,
  CallReportsQueryDto,
  ReportCallJournalDto,
  ResolveCallReportDto,
  UpsertCallJournalDto,
  UpsertPhoneCallEventDto,
} from './dto/agent-reports.dto.js';
import { CallReportAlertsService } from './call-report-alerts.service.js';
import { CallReconciliationService } from './call-reconciliation.service.js';
import {
  addDaysToKey,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';

@Controller('agent-reports')
@UseGuards(JwtAuthGuard, OrganizationRoleGuard)
@RequireRole('owner', 'admin', 'manager', 'agent')
export class AgentReportsController {
  private readonly logger = new Logger(AgentReportsController.name);

  constructor(
    private readonly agentReportsService: AgentReportsService,
    private readonly detailsService: AgentReportsDetailsService,
    private readonly phoneCallEvents: PhoneCallEventsService,
    private readonly databaseService: DatabaseService,
    private readonly callReportAlerts: CallReportAlertsService,
    private readonly reconciliation: CallReconciliationService,
    private readonly leadAssignmentReport: LeadAssignmentReportService,
  ) {}

  private validateDateRange(
    fromStr: string,
    toStr: string,
  ): { fromDate: Date; toDate: Date } {
    const fromDate = new Date(fromStr);
    const toDate = new Date(toStr);

    if (isNaN(fromDate.getTime())) {
      throw new BadRequestException('Invalid "from" date string');
    }
    if (isNaN(toDate.getTime())) {
      throw new BadRequestException('Invalid "to" date string');
    }

    if (fromDate > toDate) {
      throw new BadRequestException(
        '"from" date must be before or equal to "to" date',
      );
    }

    const rangeMs = toDate.getTime() - fromDate.getTime();
    const rangeDays = rangeMs / (1000 * 60 * 60 * 24);
    if (rangeDays > 90) {
      throw new BadRequestException('Date range cannot exceed 90 days');
    }

    return { fromDate, toDate };
  }

  @Get('summary')
  async getSummary(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: AgentSummaryDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own report summary',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }

    return this.agentReportsService.getSummary(
      orgId,
      fromDate,
      toDate,
      agentId,
      allowedUserIds,
    );
  }

  @Get('leads/assignments')
  async getLeadAssignments(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: AgentSummaryDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own assignment report',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }

    return this.leadAssignmentReport.getLeadAssignments(orgId, fromDate, toDate, {
      assignedUserId: agentId || null,
      allowedUserIds,
    });
  }

  @Get('team-pulse')
  async getTeamPulse(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: AgentSummaryDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own report summary',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }

    return this.agentReportsService.getTeamPulse(
      orgId,
      fromDate,
      toDate,
      agentId,
      allowedUserIds,
    );
  }

  @Get('activity')
  async getActivity(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: AgentActivityDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own report summary',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }

    return this.agentReportsService.getActivityDashboard(
      orgId,
      fromDate,
      toDate,
      {
        agentId,
        allowedUserIds,
        granularity: query.granularity,
        minDurationSeconds: minSecondsForDurationBucket(query.durationBucket),
      },
    );
  }

  @Get('activity/details')
  async getActivityDetails(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: ActivityDetailsDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own report details',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }

    return this.detailsService.getActivityDetails(orgId, fromDate, toDate, {
      metric: query.metric,
      agentId,
      allowedUserIds,
      bucket: query.bucket,
      granularity: query.granularity,
      hour: query.hour,
      day: query.day,
      page: query.page,
      limit: query.limit,
      minDurationSeconds: minSecondsForDurationBucket(query.durationBucket),
    });
  }

  private async resolvePulseListScope(
    req: OrgAuthenticatedRequest,
    queryAgentId?: string,
  ): Promise<{ agentId?: string; allowedUserIds?: string[] }> {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    let agentId = queryAgentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own report summary',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }
    return { agentId, allowedUserIds };
  }

  private pulseListOptions(
    query: PulseListDto,
    scope: { agentId?: string; allowedUserIds?: string[] },
  ) {
    return {
      agentId: scope.agentId,
      allowedUserIds: scope.allowedUserIds,
      page: Math.max(1, Math.min(Number(query.page) || 1, 500)),
      limit: Math.max(1, Math.min(Number(query.limit) || 40, 100)),
      search: query.search,
    };
  }

  @Get('team-pulse/stage-changes')
  async getPulseStageChanges(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: PulseListDto,
  ) {
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const scope = await this.resolvePulseListScope(req, query.agentId);
    return this.agentReportsService.getPulseStageChanges(
      req.organizationId,
      fromDate,
      toDate,
      this.pulseListOptions(query, scope),
    );
  }

  @Get('team-pulse/photos-sent')
  async getPulsePhotosSent(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: PulseListDto,
  ) {
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const scope = await this.resolvePulseListScope(req, query.agentId);
    return this.agentReportsService.getPulsePhotosSent(
      req.organizationId,
      fromDate,
      toDate,
      this.pulseListOptions(query, scope),
    );
  }

  @Get('team-pulse/tag-updates')
  async getPulseTagUpdates(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: PulseListDto,
  ) {
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const scope = await this.resolvePulseListScope(req, query.agentId);
    return this.agentReportsService.getPulseTagUpdates(
      req.organizationId,
      fromDate,
      toDate,
      this.pulseListOptions(query, scope),
    );
  }

  @Get('team-pulse/lead-type-changes')
  async getPulseLeadTypeChanges(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: PulseListDto,
  ) {
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const scope = await this.resolvePulseListScope(req, query.agentId);
    return this.agentReportsService.getPulseLeadTypeChanges(
      req.organizationId,
      fromDate,
      toDate,
      this.pulseListOptions(query, scope),
    );
  }

  @Get('team-pulse/leads-touched')
  async getPulseLeadsTouched(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: PulseListDto,
  ) {
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const scope = await this.resolvePulseListScope(req, query.agentId);
    return this.agentReportsService.getPulseLeadsTouched(
      req.organizationId,
      fromDate,
      toDate,
      this.pulseListOptions(query, scope),
    );
  }

  /**
   * Upsert CRM or non-CRM phone-call metadata (mobile).
   * Agents may only write their own userId.
   */
  @Post('phone-call-events')
  @HttpCode(HttpStatus.OK)
  async upsertPhoneCallEvent(
    @Req() req: OrgAuthenticatedRequest,
    @Body() body: UpsertPhoneCallEventDto,
  ) {
    const orgId = req.organizationId;
    const userId = req.user!.id;
    const fingerprint = (body.sourceFingerprint || '').trim();
    if (!fingerprint) {
      throw new BadRequestException('sourceFingerprint is required');
    }
    const deviceFloor = await this.phoneCallEvents.deviceCallFloor(
      orgId,
      userId,
      req.headers['x-device-id'] as string | undefined,
    );
    if (
      PhoneCallEventsService.beforeDeviceFloor(
        deviceFloor,
        body.startedAt || body.calledAt,
      )
    ) {
      return { skipped: true, reason: 'before_account_switch' };
    }

    return this.phoneCallEvents.enqueue({
      organizationId: orgId,
      userId,
      sourceFingerprint: fingerprint,
      phone: body.phone,
      direction: body.direction,
      isCrm: body.isCrm === true,
      leadId: body.leadId,
      conversationId: body.conversationId,
      calledAt: body.calledAt,
      startedAt: body.startedAt,
      endedAt: body.endedAt,
      durationSeconds: body.durationSeconds,
      fileName: body.fileName,
      hasRecording: body.hasRecording === true,
      recordingStatus: body.recordingStatus,
      activityId: body.activityId,
      noteId: body.noteId,
      source: body.source,
      reasonCode: body.reasonCode,
      fileFingerprint: body.fileFingerprint,
      agentReason: body.agentReason,
      correctedLeadId: body.correctedLeadId,
      correctedPhone: body.correctedPhone,
    });
  }

  /** Metadata-only CallLog spine sync. Agents write their own rows. */
  @Post('phone-call-events/journal')
  @HttpCode(HttpStatus.OK)
  async upsertCallJournal(
    @Req() req: OrgAuthenticatedRequest,
    @Body() body: UpsertCallJournalDto,
  ) {
    const orgId = req.organizationId;
    const userId = req.user!.id;
    // Accepted but not stored: the phone must not retry (call-sync.policy).
    if (!(await this.phoneCallEvents.isCallSyncEnabled(orgId, userId))) {
      return { saved: 0, callSync: false };
    }
    const rows = Array.isArray(body.rows) ? body.rows : [];
    // Builds before 32 send no X-App-Build and may stamp a live row with the
    // previous call's number. Their CallLog rows are the truth when present.
    const legacyApp = !req.headers['x-app-build'];
    let dropLegacyLive: boolean | null = null;
    // Calls this phone made before this account signed in on it belong to
    // whoever used it then (phones get passed between agents).
    const deviceFloor = await this.phoneCallEvents.deviceCallFloor(
      orgId,
      userId,
      req.headers['x-device-id'] as string | undefined,
    );
    let saved = 0;
    for (const row of rows) {
      const fingerprint = (row.sourceFingerprint || '').trim();
      if (!fingerprint) continue;
      if (
        PhoneCallEventsService.beforeDeviceFloor(
          deviceFloor,
          row.startedAt || row.calledAt,
        )
      ) {
        continue;
      }
      // The phone resends its recent journal on every sync; skip rows saved unchanged.
      const rowHash = createHash('sha1')
        .update(JSON.stringify([legacyApp, row]))
        .digest('hex');
      if (this.phoneCallEvents.journalRowUnchanged(orgId, userId, fingerprint, rowHash)) {
        saved += 1;
        continue;
      }
      if (legacyApp && fingerprint.startsWith('calllog:live:')) {
        dropLegacyLive ??= await this.phoneCallEvents.syncsCallLog(
          orgId,
          userId,
        );
        if (dropLegacyLive) continue;
      }
      await this.phoneCallEvents.upsert({
        organizationId: orgId,
        userId,
        sourceFingerprint: fingerprint,
        phone: row.phone,
        direction: row.direction,
        isCrm: row.isCrm === true,
        calledAt: row.calledAt,
        startedAt: row.startedAt,
        endedAt: row.endedAt,
        durationSeconds: row.durationSeconds,
        fileName: row.fileName,
        hasRecording: row.hasRecording === true,
        recordingStatus: row.recordingStatus,
        source: 'call_log',
        reasonCode: row.reasonCode,
        fileFingerprint: row.fileFingerprint,
        liveFingerprint: row.liveFingerprint,
      });
      this.phoneCallEvents.markJournalRowSaved(orgId, userId, fingerprint, rowHash);
      saved += 1;
    }
    // New rows were linked in upsert. This sweep only catches leads/recordings
    // that arrived later, so it shares the dashboard throttle (once per 2 min
    // per user). Phones sync every few seconds; a full 14-day re-match per sync
    // saturated the DB once leads grew to 75k. The response never depended on
    // it, so the phone does not wait for it (it was most of this route's p95).
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    void this.phoneCallEvents
      .linkCallLogsForDashboard(
        {
          organizationId: orgId,
          userId,
          from: new Date(day.getTime() - 14 * 24 * 60 * 60 * 1000),
          to: new Date(day.getTime() + 2 * 24 * 60 * 60 * 1000),
        },
        0,
      )
      .catch((err: any) =>
        this.logger.warn(`journal link sweep failed: ${err?.message || err}`),
      );
    return { saved };
  }

  /** Agent confirms why a call-log row did not match. */
  @Post('phone-call-events/report')
  @HttpCode(HttpStatus.OK)
  async reportCallJournal(
    @Req() req: OrgAuthenticatedRequest,
    @Body() body: ReportCallJournalDto,
  ) {
    const row = await this.phoneCallEvents.reportJournalIssue({
      organizationId: req.organizationId,
      userId: req.user!.id,
      sourceFingerprint: body.sourceFingerprint,
      agentReason: body.agentReason,
      correctedLeadId: body.correctedLeadId,
      correctedPhone: body.correctedPhone,
      reportNote: body.reportNote,
    });
    if (!row) {
      throw new NotFoundException(
        'Call log row not synced yet. Refresh call recordings and try again.',
      );
    }
    await this.callReportAlerts.notifyNewReport({
      organizationId: req.organizationId,
      reporterId: req.user!.id,
      agentReason: row.agentReason || body.agentReason,
      phone: row.phone,
      calledAt: row.calledAt,
      reportNote: row.reportNote,
      eventId: row.id,
    });
    return row;
  }

  /** Owner / manager queue of agent-reported call problems. */
  @Get('phone-call-events/reports')
  async listCallReports(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: CallReportsQueryDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;

    // Agents see only what they themselves reported.
    if (isAgent(role)) {
      return this.phoneCallEvents.listReports({
        organizationId: orgId,
        status: query.status,
        userId,
        limit: query.limit,
      });
    }

    const scope = await this.reportScope(orgId, userId, role, query.agentId);
    return this.phoneCallEvents.listReports({
      organizationId: orgId,
      status: query.status,
      userId: query.agentId,
      allowedUserIds: scope.allowedUserIds,
      limit: query.limit,
    });
  }

  /** Close, dismiss, or reopen an agent report. Managers and above. */
  @Post('phone-call-events/reports/:id/resolve')
  @RequireRole('owner', 'admin', 'manager')
  @HttpCode(HttpStatus.OK)
  async resolveCallReport(
    @Req() req: OrgAuthenticatedRequest,
    @Param('id') id: string,
    @Body() body: ResolveCallReportDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const scope = await this.reportScope(orgId, userId, role);

    const row = await this.phoneCallEvents.resolveReport({
      organizationId: orgId,
      id,
      resolvedBy: userId,
      status: body.status,
      resolutionNote: body.resolutionNote,
      allowedUserIds: scope.allowedUserIds,
    });
    if (!row) {
      throw new NotFoundException('Call report not found');
    }
    return row;
  }

  /**
   * Per-agent drift for one IST day: dialled on the phone vs calls in CRM.
   * `run=true` also fires the owner alert, for verifying the nightly job.
   */
  @Get('calls/reconciliation')
  @RequireRole('owner', 'admin', 'manager')
  async getCallReconciliation(
    @Req() req: OrgAuthenticatedRequest,
    @Query('date') date?: string,
    @Query('run') run?: string,
  ) {
    const dayKey = (date || '').trim() || this.yesterdayIstKey();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      throw new BadRequestException('date must be YYYY-MM-DD');
    }
    const rows = await this.reconciliation.computeDrift(
      req.organizationId,
      dayKey,
    );
    if (run === 'true') {
      const role = req.membership?.role || req.user?.role || 'agent';
      if (role !== 'owner' && role !== 'admin') {
        throw new ForbiddenException('Only an owner can trigger the alert');
      }
      await this.reconciliation.runForDay(dayKey, { force: true });
    }
    return { date: dayKey, agents: rows };
  }

  /** Yesterday in the org's timezone (request context). */
  private yesterdayIstKey(): string {
    return addDaysToKey(zonedDateKey(new Date(), currentOrgTimezone()), -1);
  }

  /** Team restriction for managers; owners/admins see the whole org. */
  private async reportScope(
    orgId: string,
    userId: string,
    role: string,
    agentId?: string,
  ): Promise<{ allowedUserIds?: string[] }> {
    const teamScope = await resolveTeamDataScope(this.databaseService.db, orgId, {
      userId,
      role,
    });
    if (teamScope.unrestricted) return {};
    if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
      throw new ForbiddenException('You may only view reports for your team');
    }
    return { allowedUserIds: teamScope.assignedUserIds };
  }

  /** Calls dashboard — agent-wise call / recording counts (self-scoped for agents). */
  @Get('calls/summary')
  async getCallsSummary(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: CallsSummaryDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own call summary',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view call reports for your team',
          );
        }
        if (!agentId) allowedUserIds = teamScope.assignedUserIds;
      }
    }

    await this.phoneCallEvents.linkCallLogsForDashboard({
      organizationId: orgId,
      from: fromDate,
      to: toDate,
      userId: agentId,
      userIds: agentId ? undefined : allowedUserIds,
    });

    return this.agentReportsService.getCallsSummary(
      orgId,
      fromDate,
      toDate,
      agentId,
      allowedUserIds,
      minSecondsForDurationBucket(query.durationBucket),
    );
  }

  /** Calls dashboard — paginated call feed with recording URLs (self-scoped for agents). */
  @Get('calls')
  async getCallsList(
    @Req() req: OrgAuthenticatedRequest,
    @Query() query: CallsListDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const page = Math.max(1, Math.min(Number(query.page) || 1, 500));
    const limit = Math.max(1, Math.min(Number(query.limit) || 25, 100));

    const parseFlag = (raw?: string) => {
      if (raw === 'true' || raw === '1') return true;
      if (raw === 'false' || raw === '0') return false;
      return undefined;
    };
    const hasRecording = parseFlag(query.hasRecording);
    const isCrm = parseFlag(query.isCrm);
    const connected = parseFlag(query.connected);
    const uniqueOnly = parseFlag(query.unique);

    let agentId = query.agentId;
    let allowedUserIds: string[] | undefined;

    if (isAgent(role)) {
      if (agentId && agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own call feed',
        );
      }
      agentId = userId;
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!teamScope.unrestricted) {
        if (agentId && !canAccessAssignedUser(teamScope, agentId)) {
          throw new ForbiddenException(
            'You may only view call reports for your team',
          );
        }
        allowedUserIds = teamScope.assignedUserIds;
      }
    }

    // A single chat's calls (polled by open chats) are linked when the phone
    // syncs its journal; skip the org-wide link and cluster passes there.
    const chatScoped = !!(query.leadId || query.conversationId);
    if (page === 1 && !chatScoped) {
      await this.phoneCallEvents.linkCallLogsForDashboard({
        organizationId: orgId,
        from: fromDate,
        to: toDate,
        userId: agentId,
        userIds: agentId ? undefined : allowedUserIds,
      });
      // The summary hides OEM restamp dumps; flag them here too so the list never shows rows
      // the totals leave out (the list no longer waits behind the slow link pass).
      await this.phoneCallEvents.flagImpossibleTimestampClustersForDashboard(
        orgId,
        fromDate,
        toDate,
        { agentId, allowedUserIds: agentId ? undefined : allowedUserIds },
      );
    }

    return this.agentReportsService.getCallsList(orgId, fromDate, toDate, {
      agentId,
      page,
      limit,
      hasRecording,
      search: query.search,
      leadId: query.leadId,
      conversationId: query.conversationId,
      allowedUserIds,
      minDurationSeconds: minSecondsForDurationBucket(query.durationBucket),
      direction: query.direction,
      isCrm,
      connected,
      uniqueOnly,
      revealNonCrmRecordings: canReviewNonCrmRecordings(role),
    });
  }

  @Get(':agentId/logs')
  async getAgentLogs(
    @Req() req: OrgAuthenticatedRequest,
    @Param('agentId') agentId: string,
    @Query() query: AgentLogsDto,
  ) {
    const orgId = req.organizationId;
    const role = req.membership?.role || req.user?.role || 'agent';
    const userId = req.user!.id;
    const { fromDate, toDate } = this.validateDateRange(query.from, query.to);
    const page = Math.max(1, Math.min(Number(query.page) || 1, 500));
    const limit = Math.max(1, Math.min(Number(query.limit) || 25, 100));

    if (
      agentId !== this.agentReportsService.SYSTEM_AGENT_ID &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        agentId,
      )
    ) {
      throw new BadRequestException('Invalid agent id');
    }

    if (agentId === this.agentReportsService.SYSTEM_AGENT_ID) {
      if (isAgent(role)) {
        throw new ForbiddenException(
          'Agents may only view their own activity logs',
        );
      }
    } else if (isAgent(role)) {
      if (agentId !== userId) {
        throw new ForbiddenException(
          'Agents may only view their own activity logs',
        );
      }
    } else {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        orgId,
        { userId, role },
      );
      if (!canAccessAssignedUser(teamScope, agentId)) {
        throw new ForbiddenException(
          'You may only view logs for your team',
        );
      }
    }

    return this.agentReportsService.getAgentLogs(
      orgId,
      agentId,
      fromDate,
      toDate,
      page,
      limit,
      query.eventType,
    );
  }
}
