import { Injectable } from '@nestjs/common';
import { and, eq, gte, inArray, isNull, lt } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leadActivities,
  leads,
  users,
} from '../../core/database/schema/index.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';
import { zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import { foldLeadAssignmentReport } from './lead-assignment-report.util.js';

function metaString(
  meta: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const value = meta?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

@Injectable()
export class LeadAssignmentReportService {
  constructor(private readonly databaseService: DatabaseService) {}

  async getLeadAssignments(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: {
      assignedUserId?: string | null;
      allowedUserIds?: string[];
    },
  ) {
    const timezone = currentOrgTimezone();
    const agentFilter = opts?.assignedUserId || null;
    const allowedUserIds = opts?.allowedUserIds;

    const assignRows = await this.databaseService.db
      .select({
        leadId: leadActivities.leadId,
        createdAt: leadActivities.createdAt,
        metadata: leadActivities.metadata,
        performedById: leadActivities.performedById,
      })
      .from(leadActivities)
      .innerJoin(leads, eq(leads.id, leadActivities.leadId))
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          inArray(leadActivities.type, ['assignment', 'lead_assigned']),
          isNull(leads.deletedAt),
        ),
      );

    const createdRows = await this.databaseService.db
      .select({
        leadId: leadActivities.leadId,
        createdAt: leadActivities.createdAt,
        metadata: leadActivities.metadata,
      })
      .from(leadActivities)
      .innerJoin(leads, eq(leads.id, leadActivities.leadId))
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          eq(leadActivities.type, 'lead_created'),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          isNull(leads.deletedAt),
        ),
      );

    const assignments = assignRows.map((row) => {
      const meta = row.metadata || {};
      const hasAssigneeKey = Object.prototype.hasOwnProperty.call(
        meta,
        'assignedUserId',
      );
      return {
        leadId: row.leadId,
        createdAt: row.createdAt,
        assignedUserId: hasAssigneeKey
          ? metaString(meta, 'assignedUserId')
          : row.performedById || null,
        source: metaString(meta, 'source'),
        assignmentMode: metaString(meta, 'assignmentMode'),
      };
    });

    const created = createdRows.map((row) => ({
      leadId: row.leadId,
      createdAt: row.createdAt,
      source: metaString(row.metadata || {}, 'source'),
    }));

    const userIds = [
      ...new Set(
        assignments
          .map((a) => a.assignedUserId)
          .filter((id): id is string => !!id),
      ),
    ];
    const names = new Map<string, string>();
    if (userIds.length > 0) {
      const nameRows = await this.databaseService.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const row of nameRows) names.set(row.id, row.name || 'Agent');
    }

    const folded = foldLeadAssignmentReport({
      timezone,
      from,
      to,
      names,
      assignments,
      created,
      agentFilter,
      allowedUserIds,
      includeUnassignedCreated: !agentFilter && !allowedUserIds,
    });

    return {
      timezone,
      from: zonedDateKey(from, timezone),
      to: zonedDateKey(new Date(to.getTime() - 1), timezone),
      totals: folded.totals,
      byDate: folded.byDate,
      agents: folded.agents,
    };
  }
}
