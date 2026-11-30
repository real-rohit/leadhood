import { Injectable, Logger } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { CALL_AGENT_REASON_LABELS } from './agent-reports-advanced.metrics.js';
import {
  loadOrgTimezone,
} from '../../shared/utils/org-timezone.util.js';

/**
 * A call-gap report is only useful if a human sees it, so tell the reporting
 * agent's manager plus the owners/admins as soon as one lands.
 */
@Injectable()
export class CallReportAlertsService {
  private readonly logger = new Logger(CallReportAlertsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly notifications: NotificationsService,
  ) {}

  async notifyNewReport(input: {
    organizationId: string;
    reporterId: string;
    agentReason: string;
    phone?: string | null;
    calledAt?: Date | null;
    reportNote?: string | null;
    eventId: string;
  }) {
    try {
      const { recipients, reporterName } = await this.recipients(
        input.organizationId,
        input.reporterId,
      );
      if (recipients.length === 0) return;

      const label =
        CALL_AGENT_REASON_LABELS[input.agentReason] || input.agentReason;
      const when = input.calledAt
        ? new Date(input.calledAt).toLocaleString('en-IN', {
            timeZone: await loadOrgTimezone(this.db.db, input.organizationId),
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })
        : null;
      const parts = [
        `${reporterName} reported: ${label}`,
        input.phone ? `Number ${input.phone}` : null,
        when ? `Call at ${when}` : null,
        input.reportNote?.trim() ? `"${input.reportNote.trim()}"` : null,
      ].filter(Boolean);

      await Promise.all(
        recipients.map((userId) =>
          this.notifications.createNotification(
            input.organizationId,
            userId,
            'Call recording problem reported',
            parts.join(' · '),
            'workflow_alert',
            {
              event: 'call_gap_report',
              callEventId: input.eventId,
              reporterId: input.reporterId,
              agentReason: input.agentReason,
            },
          ),
        ),
      );
    } catch (err) {
      // Never fail the agent's report because the alert could not be sent.
      this.logger.warn(`Call gap report alert failed: ${String(err)}`);
    }
  }

  /** The agent's own manager, plus every owner/admin/manager in the org. */
  private async recipients(orgId: string, reporterId: string) {
    const rows = await this.db.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        reportsToUserId: organizationMemberships.reportsToUserId,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          isNull(users.deletedAt),
        ),
      );

    const reporter = rows.find((r) => r.userId === reporterId);
    const ids = new Set<string>();
    if (reporter?.reportsToUserId) ids.add(reporter.reportsToUserId);
    for (const row of rows) {
      if (['owner', 'admin', 'manager'].includes(row.role)) {
        ids.add(row.userId);
      }
    }
    ids.delete(reporterId);
    return {
      recipients: [...ids],
      reporterName: reporter?.name?.trim() || 'An agent',
    };
  }
}
