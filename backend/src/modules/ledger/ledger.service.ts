import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  conversationEvents,
  conversationEventTypeEnum,
  ledgerActorKinds,
  type LedgerActorKind,
} from '../../core/database/schema/orchestration_events.js';
import { leads } from '../../core/database/schema/leads.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import {
  canAccessAssignedUser,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import type {
  LedgerEventInput,
  LedgerTimelineFilters,
  LedgerTimelineItem,
  LedgerViewer,
} from './contracts.js';
import {
  deliverLedgerOutbox,
  drainLedgerOutbox,
  enqueueLedgerEvent,
  ledgerEnabled,
} from './ledger-outbox.util.js';
import { ledgerHashOk } from './ledger-row.util.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DRAIN_EVERY_MS = 15_000;
const ROLE_TTL_MS = 10 * 60_000;

/**
 * The experience ledger (chat brain v3 P1; docs/ai/continuous-learning-memory-architecture-2026-11.md
 * §2.1). `append()` is the one writer: outbox first, then conversation_events, idempotent by dedupe key,
 * never throws into the caller. `timeline()` is the org-scoped read side (REST + MCP).
 */
@Injectable()
export class LedgerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LedgerService.name);
  private timer: NodeJS.Timeout | null = null;
  private draining = false;
  private readonly roles = new Map<
    string,
    { role: string | null; at: number }
  >();

  constructor(private readonly database: DatabaseService) {}

  onModuleInit() {
    // Local runs (DISABLE_BACKGROUND_WORKERS) keep rows in the outbox until something drains them;
    // the fast path in append() still delivers right away.
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.timer = setInterval(() => void this.drain(), DRAIN_EVERY_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Is the org's ledger on (settings.ledger.enabled)? */
  enabled(organizationId: string): Promise<boolean> {
    return ledgerEnabled(this.database.db, organizationId);
  }

  /**
   * Append one event. New event types are written only while the org's ledger is on; the pre-P1 types
   * (inbound / outbound message, classification, gate decision…) always are. Never throws.
   * Pass `tx` to queue inside the caller's transaction: the event then commits (or rolls back) with
   * the canonical row, and the drain job delivers it.
   */
  async append(
    event: LedgerEventInput,
    opts: { tx?: any } = {},
  ): Promise<void> {
    try {
      const id = await enqueueLedgerEvent(opts.tx ?? this.database.db, event);
      if (id && !opts.tx) await deliverLedgerOutbox(this.database.db, [id]);
    } catch (err) {
      this.logger.warn(
        `ledger ${event?.type} not appended: ${String((err as Error)?.message || err)}`,
      );
    }
  }

  /** One drain pass (the 15 s job; also callable from tests and the archive job). */
  async drain(): Promise<{ delivered: number; failed: number }> {
    if (this.draining) return { delivered: 0, failed: 0 };
    this.draining = true;
    try {
      const r = await drainLedgerOutbox(this.database.db);
      if (r.failed)
        this.logger.warn(
          `ledger outbox: ${r.failed} event(s) failed, will retry`,
        );
      return r;
    } catch (err) {
      this.logger.warn(
        `ledger outbox drain failed: ${String((err as Error)?.message || err)}`,
      );
      return { delivered: 0, failed: 0 };
    } finally {
      this.draining = false;
    }
  }

  /** owner for the org's owner / admin, staff for everyone else; null when not a member. Cached 10 min. */
  async actorKindForUser(
    organizationId: string,
    userId: string | null | undefined,
  ): Promise<LedgerActorKind> {
    if (!userId || !UUID_RE.test(userId)) return 'staff';
    const key = `${organizationId}:${userId}`;
    const hit = this.roles.get(key);
    let role = hit && Date.now() - hit.at < ROLE_TTL_MS ? hit.role : undefined;
    if (role === undefined) {
      try {
        const [m] = await this.database.db
          .select({ role: organizationMemberships.role })
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              eq(organizationMemberships.userId, userId),
            ),
          )
          .limit(1);
        role = m?.role ?? null;
      } catch {
        role = null;
      }
      this.roles.set(key, { role, at: Date.now() });
    }
    return role === 'owner' || role === 'admin' ? 'owner' : 'staff';
  }

  // ───────────────────────────── Read side ─────────────────────────────

  /** The lead, if this member may see it (the lead page's rule: own team's leads). */
  private async visibleLead(v: LedgerViewer, leadId: string) {
    if (!UUID_RE.test(leadId)) throw new NotFoundException('Lead not found');
    const [lead] = await this.database.db
      .select({
        id: leads.id,
        assigned: leads.assignedUserId,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, v.organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    const team = await resolveTeamDataScope(
      this.database.db,
      v.organizationId,
      {
        userId: v.userId,
        role: v.role,
      },
    );
    if (!canAccessAssignedUser(team, lead.assigned)) {
      throw new ForbiddenException('You do not have access to this lead');
    }
    return lead;
  }

  /**
   * A lead's ledger, newest first: events on the lead, plus events on its chat that carry no lead
   * (the inbound turn event). Filters: event types, actor kinds, time range, `before` cursor.
   */
  async timeline(
    v: LedgerViewer,
    leadId: string,
    f: LedgerTimelineFilters = {},
  ): Promise<{
    leadId: string;
    items: LedgerTimelineItem[];
    nextBefore: string | null;
    ledgerOn: boolean;
  }> {
    const lead = await this.visibleLead(v, leadId);
    const limit = Math.min(200, Math.max(1, Math.round(Number(f.limit) || 50)));
    const types = (f.types ?? []).filter((t) =>
      (conversationEventTypeEnum as readonly string[]).includes(t),
    );
    const actors = (f.actorKinds ?? []).filter((a) =>
      (ledgerActorKinds as readonly string[]).includes(a),
    );
    const date = (s?: string) =>
      s && !Number.isNaN(Date.parse(s)) ? new Date(s) : null;

    const onLead = lead.conversationId
      ? or(
          eq(conversationEvents.leadId, lead.id),
          and(
            isNull(conversationEvents.leadId),
            eq(conversationEvents.conversationId, lead.conversationId),
          ),
        )!
      : eq(conversationEvents.leadId, lead.id);
    const where: SQL[] = [
      eq(conversationEvents.organizationId, v.organizationId),
      onLead,
    ];
    if (types.length)
      where.push(inArray(conversationEvents.eventType, types as any));
    if (actors.length)
      where.push(inArray(conversationEvents.actorKind, actors as any));
    const since = date(f.since);
    const until = date(f.until);
    const before = date(f.before);
    if (since) where.push(gte(conversationEvents.createdAt, since));
    if (until) where.push(lte(conversationEvents.createdAt, until));
    if (before) where.push(lt(conversationEvents.createdAt, before));

    const rows = await this.database.db
      .select()
      .from(conversationEvents)
      .where(and(...where))
      .orderBy(desc(conversationEvents.createdAt))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const items: LedgerTimelineItem[] = page.map((r: any) => ({
      id: r.id,
      at: new Date(r.createdAt).toISOString(),
      type: r.eventType,
      actorKind: r.actorKind ?? null,
      actorId: r.actorId ?? null,
      channel: r.channel ?? null,
      sourceRef: r.sourceRef ?? null,
      turnId: r.turnId ?? null,
      agentVersionId: r.agentVersionId ?? null,
      conversationId: r.conversationId ?? null,
      payload: redactLegacyPayload(r.eventType, r.payload ?? {}),
      hashOk: ledgerHashOk(r),
    }));
    return {
      leadId: lead.id,
      items,
      nextBefore:
        rows.length > limit && page.length ? items[items.length - 1].at : null,
      ledgerOn: await this.enabled(v.organizationId),
    };
  }

  /** Event counts per type for an org (the settings card shows them). */
  async counts(
    organizationId: string,
    sinceDays = 30,
  ): Promise<Record<string, number>> {
    const since = new Date(Date.now() - sinceDays * 86_400_000);
    const rows = await this.database.db
      .select({
        type: conversationEvents.eventType,
        n: sql<number>`count(*)::int`,
      })
      .from(conversationEvents)
      .where(
        and(
          eq(conversationEvents.organizationId, organizationId),
          gte(conversationEvents.createdAt, since),
        ),
      )
      .groupBy(conversationEvents.eventType);
    return Object.fromEntries(rows.map((r: any) => [r.type, Number(r.n)]));
  }
}

/**
 * Rows from before P1 copied the whole message into the payload. The read side shows a preview only:
 * the canonical text is in `messages`, and a timeline is not the place to re-publish it.
 */
export function redactLegacyPayload(
  type: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (
    (type === 'inbound_message' || type === 'outbound_message') &&
    typeof payload.content === 'string'
  ) {
    const text = payload.content;
    return {
      ...payload,
      content: text.length > 120 ? `${text.slice(0, 119)}…` : text,
      contentChars: text.length,
    };
  }
  return payload;
}
