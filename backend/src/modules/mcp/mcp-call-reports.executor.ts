import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  canAccessAssignedUser,
  isAgent,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  addDaysToKey,
  zonedDateKey,
} from '../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';
import { CallReconciliationService } from '../agent-reports/call-reconciliation.service.js';
import { LeadAssignmentReportService } from '../agent-reports/lead-assignment-report.service.js';
import { PhoneCallEventsService } from '../agent-reports/phone-call-events.service.js';
import { MCP_CALL_REPORTS_TOOLS } from './mcp-call-reports.tools.js';
import type { McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_CALL_REPORTS_TOOLS.map((t) => t.name));
const MANAGERS = new Set(['owner', 'admin', 'manager', 'super_admin']);
const REPORT_STATUSES = ['open', 'resolved', 'dismissed', 'all'] as const;
const RESOLVE_STATUSES = ['resolved', 'dismissed', 'open'] as const;

/** Agent reports / call sync over MCP: the same services and team scoping as AgentReportsController. */
@Injectable()
export class McpCallReportsExecutor {
  constructor(
    private readonly database: DatabaseService,
    private readonly phoneCallEvents: PhoneCallEventsService,
    private readonly reconciliation: CallReconciliationService,
    private readonly leadAssignmentReport: LeadAssignmentReportService,
  ) {}

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const org = actor.organizationId;
    const userId = actor.userId;
    const role = (actor.role || 'agent').toLowerCase();
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    switch (name) {
      case 'get_lead_assignment_report': {
        const { fromDate, toDate } = this.range(str('from'), str('to'));
        let agentId = str('agentId') || undefined;
        let allowedUserIds: string[] | undefined;
        if (isAgent(role)) {
          if (agentId && agentId !== userId)
            throw new ForbiddenException(
              'Agents may only view their own assignment report',
            );
          agentId = userId;
        } else {
          const scope = await resolveTeamDataScope(this.database.db, org, {
            userId,
            role,
          });
          if (!scope.unrestricted) {
            if (agentId && !canAccessAssignedUser(scope, agentId))
              throw new ForbiddenException(
                'You may only view reports for your team',
              );
            if (!agentId) allowedUserIds = scope.assignedUserIds;
          }
        }
        return this.leadAssignmentReport.getLeadAssignments(
          org,
          fromDate,
          toDate,
          {
            assignedUserId: agentId || null,
            allowedUserIds,
          },
        );
      }
      case 'list_call_sync_reports': {
        const s = str('status');
        const status = (REPORT_STATUSES as readonly string[]).includes(s)
          ? (s as (typeof REPORT_STATUSES)[number])
          : undefined;
        const limit =
          typeof args.limit === 'number'
            ? Math.min(Math.max(Math.round(args.limit), 1), 300)
            : undefined;
        // Agents see only what they themselves reported.
        if (isAgent(role))
          return this.phoneCallEvents.listReports({
            organizationId: org,
            status,
            userId,
            limit,
          });
        const agentId = str('agentId') || undefined;
        const scope = await this.reportScope(org, userId, role, agentId);
        return this.phoneCallEvents.listReports({
          organizationId: org,
          status,
          userId: agentId,
          allowedUserIds: scope.allowedUserIds,
          limit,
        });
      }
      case 'resolve_call_sync_report': {
        if (!MANAGERS.has(role))
          throw new ForbiddenException(
            'Only an owner, admin or manager can resolve call reports',
          );
        const status = str('status');
        if (!(RESOLVE_STATUSES as readonly string[]).includes(status))
          throw new BadRequestException(
            'status must be resolved, dismissed or open',
          );
        const id = str('reportId');
        if (!id) throw new BadRequestException('reportId is required');
        const scope = await this.reportScope(org, userId, role);
        const row = await this.phoneCallEvents.resolveReport({
          organizationId: org,
          id,
          resolvedBy: userId,
          status: status as (typeof RESOLVE_STATUSES)[number],
          resolutionNote: str('resolutionNote').slice(0, 500) || undefined,
          allowedUserIds: scope.allowedUserIds,
        });
        if (!row) throw new NotFoundException('Call report not found');
        return row;
      }
      case 'get_call_reconciliation': {
        if (!MANAGERS.has(role))
          throw new ForbiddenException(
            'Only an owner, admin or manager can see call reconciliation',
          );
        const dayKey =
          str('date') ||
          addDaysToKey(zonedDateKey(new Date(), currentOrgTimezone()), -1);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey))
          throw new BadRequestException('date must be YYYY-MM-DD');
        return {
          date: dayKey,
          agents: await this.reconciliation.computeDrift(org, dayKey),
        };
      }
      default:
        throw new BadRequestException(`Unknown tool ${name}`);
    }
  }

  /** Same rule as AgentReportsController.validateDateRange (max 90 days). */
  private range(fromStr: string, toStr: string) {
    const fromDate = new Date(fromStr);
    const toDate = new Date(toStr);
    if (isNaN(fromDate.getTime()))
      throw new BadRequestException('Invalid "from" date string');
    if (isNaN(toDate.getTime()))
      throw new BadRequestException('Invalid "to" date string');
    if (fromDate > toDate)
      throw new BadRequestException(
        '"from" date must be before or equal to "to" date',
      );
    if ((toDate.getTime() - fromDate.getTime()) / 86_400_000 > 90)
      throw new BadRequestException('Date range cannot exceed 90 days');
    return { fromDate, toDate };
  }

  /** Team restriction for managers; owners/admins see the whole org. */
  private async reportScope(
    org: string,
    userId: string,
    role: string,
    agentId?: string,
  ): Promise<{ allowedUserIds?: string[] }> {
    const scope = await resolveTeamDataScope(this.database.db, org, {
      userId,
      role,
    });
    if (scope.unrestricted) return {};
    if (agentId && !canAccessAssignedUser(scope, agentId))
      throw new ForbiddenException('You may only view reports for your team');
    return { allowedUserIds: scope.assignedUserIds };
  }
}
