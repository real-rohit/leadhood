import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { mobileDiagnostics } from '../../core/database/schema/index.js';
import { resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import { canReviewNonCrmRecordings } from '../../shared/policies/non-crm-recordings.policy.js';

const MAX_PAYLOAD_CHARS = 64 * 1024;
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_BATCH_EVENTS = 100;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Agent-app diagnostics: the phone explains its own decisions (e.g. why the
 * call-log reconcile skipped a recording) so we can debug without the device.
 */
@Injectable()
export class AgentDiagnosticsService {
  private readonly logger = new Logger(AgentDiagnosticsService.name);
  private readonly lastPruneAt = new Map<string, number>();

  constructor(private readonly db: DatabaseService) {}

  async save(input: {
    organizationId: string;
    userId: string;
    kind: string;
    appBuild?: number | null;
    deviceLabel?: string | null;
    payload: Record<string, unknown>;
  }) {
    const raw = JSON.stringify(input.payload ?? {});
    if (raw.length > MAX_PAYLOAD_CHARS) {
      throw new BadRequestException(
        `Diagnostics payload too large (${raw.length} > ${MAX_PAYLOAD_CHARS})`,
      );
    }
    const appBuild =
      typeof input.appBuild === 'number' && Number.isFinite(input.appBuild)
        ? Math.floor(input.appBuild)
        : null;
    const deviceLabel = input.deviceLabel?.slice(0, 120) || null;
    // Phones batch their buffered events; store each under its own kind so
    // reports stay filterable (e.g. kind=reconcile).
    const batch =
      input.kind === 'events' && Array.isArray(input.payload?.events)
        ? (input.payload.events as unknown[])
            .filter(
              (e): e is Record<string, unknown> =>
                !!e && typeof e === 'object' && !Array.isArray(e),
            )
            .slice(0, MAX_BATCH_EVENTS)
        : null;
    const values = (batch ?? [input.payload]).map((payload) => {
      const kind = batch
        ? String(payload.kind || 'event')
        : input.kind;
      const at = batch && typeof payload.at === 'string' ? new Date(payload.at) : null;
      return {
        organizationId: input.organizationId,
        userId: input.userId,
        kind: kind.slice(0, 32),
        appBuild,
        deviceLabel,
        payload,
        // A buffered event keeps the phone's time; clamp bad clocks to now.
        ...(at && !Number.isNaN(at.getTime()) && at.getTime() <= Date.now()
          ? { createdAt: at }
          : {}),
      };
    });
    if (values.length === 0) return { id: null, saved: 0 };
    const [row] = await this.db.db
      .insert(mobileDiagnostics)
      .values(values)
      .returning({ id: mobileDiagnostics.id });
    this.pruneInBackground(input.organizationId);
    return { id: row?.id ?? null, saved: values.length };
  }

  /**
   * Retention prune off the request path, at most once per org per interval:
   * the delete scans the org's whole 14-day window, and phones post often.
   */
  private pruneInBackground(organizationId: string) {
    const now = Date.now();
    const last = this.lastPruneAt.get(organizationId) ?? 0;
    if (now - last < PRUNE_INTERVAL_MS) return;
    this.lastPruneAt.set(organizationId, now);
    void Promise.resolve()
      .then(() =>
        this.db.db
          .delete(mobileDiagnostics)
          .where(
            and(
              eq(mobileDiagnostics.organizationId, organizationId),
              lt(mobileDiagnostics.createdAt, new Date(now - RETENTION_MS)),
            ),
          ),
      )
      .catch((err: any) => {
        this.logger.warn(`diagnostics prune failed: ${err?.message || err}`);
      });
  }

  async list(
    organizationId: string,
    requester: { userId: string; role: string },
    opts: { agentId?: string; kind?: string; limit?: number },
  ) {
    const limit = Math.min(Math.max(Number(opts.limit) || 20, 1), 100);
    const conds = [eq(mobileDiagnostics.organizationId, organizationId)];
    if (opts.kind) conds.push(eq(mobileDiagnostics.kind, opts.kind));
    // Non-CRM recordings are stored for the owner only (policy).
    if (!canReviewNonCrmRecordings(requester.role)) {
      conds.push(sql`${mobileDiagnostics.kind} NOT LIKE 'noncrm%'`);
    }
    const scope = await resolveTeamDataScope(this.db.db, organizationId, requester);
    if (opts.agentId) {
      if (!scope.unrestricted && !scope.assignedUserIds.includes(opts.agentId)) {
        return { items: [] };
      }
      conds.push(eq(mobileDiagnostics.userId, opts.agentId));
    } else if (!scope.unrestricted) {
      if (scope.assignedUserIds.length === 0) return { items: [] };
      conds.push(inArray(mobileDiagnostics.userId, scope.assignedUserIds));
    }
    const items = await this.db.db
      .select()
      .from(mobileDiagnostics)
      .where(and(...conds))
      .orderBy(desc(mobileDiagnostics.createdAt))
      .limit(limit);
    return { items };
  }
}
