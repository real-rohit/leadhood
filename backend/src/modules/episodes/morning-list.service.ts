import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { assignedUserSqlAnd } from '../../core/auth/rbac/scope.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { morningActions } from '../../core/database/schema/index.js';
import type { MorningReason } from '../../core/database/schema/episodes.js';
import { orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import { resolveOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import {
  CALLBACK_OVERDUE_DAYS,
  NEW_LOT_DAYS,
  VALIDITY_WINDOW_DAYS,
  type EpisodeViewer,
} from './contracts.js';
import {
  EpisodeSettingsService,
  assertCanManageEpisodes,
} from './episode-settings.service.js';
import { UUID_RE, dateKeyIn, withOrg } from './episodes-db.util.js';
import { teamScopeOf, visibleLead } from './lead-access.util.js';
import {
  endOfLocalDay,
  groupReasons,
  type ReasonRow,
} from './morning-list.util.js';

const rows = <T = any>(r: unknown): T[] =>
  Array.isArray(r) ? (r as T[]) : (((r as any)?.rows ?? []) as T[]);

export type MorningItem = {
  id: string;
  leadId: string;
  leadName: string;
  phone: string | null;
  stageName: string | null;
  conversationId: string | null;
  assignedUserId: string | null;
  assignedName: string | null;
  reasons: MorningReason[];
  priority: number;
  status: 'open' | 'done' | 'dismissed';
  nextMove: string | null;
};

/**
 * Morning next-best-action list (top-seller deep dive §4.6). A daily job (org-local morning hour)
 * writes one row per open lead that has a real reason today: a promised call-back due, a promise from
 * deal memory due, a proforma validity ending, a newly listed product matching the product family of the
 * lead's last episode, or the follow-up time the quiet-chat job prepared. Read with the lead list's
 * visibility rule (owner / admin all, manager own team, agent own leads). Never sends anything.
 */
@Injectable()
export class MorningListService {
  constructor(
    private readonly database: DatabaseService,
    private readonly settings: EpisodeSettingsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Reason rows for one org and day (pure SQL reads). */
  async reasons(
    organizationId: string,
    now: Date,
    tz: string,
  ): Promise<ReasonRow[]> {
    const end = endOfLocalDay(now, tz).toISOString();
    const overdue = new Date(
      now.getTime() - CALLBACK_OVERDUE_DAYS * 86_400_000,
    ).toISOString();
    const today = dateKeyIn(now, tz);
    const lotSince = new Date(
      now.getTime() - NEW_LOT_DAYS * 86_400_000,
    ).toISOString();
    return withOrg(this.db, organizationId, async (tx) => {
      const r = await tx.execute(sql`
        WITH open_leads AS (
          SELECT l.id, l.conversation_id, l.assigned_user_id
            FROM leads l LEFT JOIN lead_stages s ON s.id = l.stage_id
           WHERE l.organization_id = ${organizationId} AND l.deleted_at IS NULL AND l.is_open = true
             AND coalesce(s.kind::text, 'open') NOT IN ('won', 'lost')
        )
        SELECT ol.id AS lead_id, ol.conversation_id, ol.assigned_user_id, x.kind, x.ref, x.at, x.detail
          FROM open_leads ol
          JOIN LATERAL (
            SELECT 'callback_due' AS kind, 'lead_followups:' || f.id AS ref,
                   coalesce(f.snoozed_until, f.due_at) AS at, left(f.subject, 140) AS detail
              FROM lead_followups f
             WHERE f.organization_id = ${organizationId} AND f.lead_id = ol.id
               AND ((f.status = 'scheduled' AND f.due_at BETWEEN ${overdue}::timestamptz AND ${end}::timestamptz)
                 OR (f.status = 'snoozed' AND f.snoozed_until BETWEEN ${overdue}::timestamptz AND ${end}::timestamptz))
            UNION ALL
            SELECT 'promise_due', 'conversation_events:' || ce.id, (ce.payload->>'dueAt')::timestamptz, left(ce.payload->>'note', 140)
              FROM conversation_events ce
             WHERE ce.organization_id = ${organizationId} AND ce.lead_id = ol.id
               AND ce.payload->>'dealKind' = 'promise' AND coalesce(ce.payload->>'status', 'open') = 'open'
               AND ce.payload->>'dueAt' ~ '^\\d{4}-\\d{2}-\\d{2}'
               AND (ce.payload->>'dueAt')::timestamptz BETWEEN ${overdue}::timestamptz AND ${end}::timestamptz
            UNION ALL
            SELECT 'validity_ending', 'proforma_invoices:' || p.id, p.valid_until::timestamptz, p.number
              FROM proforma_invoices p
             WHERE p.organization_id = ${organizationId} AND p.lead_id = ol.id AND p.deleted_at IS NULL
               AND p.kind = 'proforma' AND p.status IN ('sent', 'viewed')
               AND p.valid_until BETWEEN ${today}::date AND (${today}::date + ${VALIDITY_WINDOW_DAYS}::int)
            UNION ALL
            SELECT 'prepared_followup', 'lead_quiet_preps:' || q.id, q.followup_at, left(q.followup_why, 140)
              FROM lead_quiet_preps q
             WHERE q.organization_id = ${organizationId} AND q.lead_id = ol.id AND q.status = 'ready'
               AND q.followup_at BETWEEN ${overdue}::timestamptz AND ${end}::timestamptz
            UNION ALL
            SELECT * FROM (
              SELECT 'matching_lot', 'products:' || pr.id, pr.created_at, left(pr.name, 140)
                FROM episodes e
                JOIN episode_links el ON el.episode_id = e.id AND el.organization_id = e.organization_id AND el.kind = 'product_family'
                JOIN products pr ON pr.organization_id = e.organization_id AND pr.is_active = true AND pr.deleted_at IS NULL
                                AND pr.created_at >= ${lotSince}::timestamptz
                LEFT JOIN product_categories pc ON pc.id = pr.category_id
               WHERE e.organization_id = ${organizationId} AND e.lead_id = ol.id AND length(el.value) >= 3
                 AND (pr.name ILIKE '%' || el.value || '%' OR pc.name ILIKE '%' || el.value || '%')
                 AND e.ended_at = (SELECT max(e2.ended_at) FROM episodes e2 WHERE e2.organization_id = e.organization_id AND e2.lead_id = ol.id)
               ORDER BY pr.created_at DESC LIMIT 2
            ) lots
          ) x ON true
         LIMIT 5000`);
      return rows(r).map((x: any) => ({
        leadId: x.lead_id,
        conversationId: x.conversation_id ?? null,
        assignedUserId: x.assigned_user_id ?? null,
        kind: x.kind,
        ref: x.ref,
        at: x.at,
        detail: x.detail ?? null,
      }));
    });
  }

  /** Build today's list for one org. Rows already marked done / dismissed keep their status. */
  async build(
    organizationId: string,
    now = new Date(),
  ): Promise<{ date: string; leads: number }> {
    const s = await this.settings.get(organizationId);
    if (!s.moduleOn || !s.morningListEnabled) return { date: '', leads: 0 };
    const tz = resolveOrgTimezone(
      (await orgSettingsCached(this.db, organizationId)) as any,
    );
    const date = dateKeyIn(now, tz);
    const grouped = groupReasons(await this.reasons(organizationId, now, tz));
    await withOrg(this.db, organizationId, async (tx) => {
      for (let i = 0; i < grouped.length; i += 200) {
        const chunk = grouped.slice(i, i + 200);
        await tx
          .insert(morningActions)
          .values(
            chunk.map((g) => ({
              organizationId,
              leadId: g.leadId,
              conversationId: g.conversationId,
              assignedUserId: g.assignedUserId,
              actionDate: date,
              reasons: g.reasons,
              priority: g.priority,
            })),
          )
          .onConflictDoUpdate({
            target: [
              morningActions.organizationId,
              morningActions.leadId,
              morningActions.actionDate,
            ],
            set: {
              reasons: sql`excluded.reasons`,
              priority: sql`excluded.priority`,
              assignedUserId: sql`excluded.assigned_user_id`,
              conversationId: sql`excluded.conversation_id`,
              updatedAt: new Date(),
            },
          });
      }
    });
    return { date, leads: grouped.length };
  }

  /** Owner / admin "build it again now". */
  async rebuild(v: EpisodeViewer) {
    assertCanManageEpisodes(v.role);
    return this.build(v.organizationId);
  }

  /** The list for one day, scoped to what this member may see. */
  async list(
    v: EpisodeViewer,
    opts: { date?: string; status?: 'open' | 'all'; assignedTo?: string } = {},
  ): Promise<{
    date: string;
    items: MorningItem[];
    counts: { open: number; done: number; dismissed: number };
  }> {
    const tz = resolveOrgTimezone(
      (await orgSettingsCached(this.db, v.organizationId)) as any,
    );
    const date =
      opts.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date)
        ? opts.date
        : dateKeyIn(new Date(), tz);
    if (opts.assignedTo && !UUID_RE.test(opts.assignedTo))
      throw new BadRequestException('assignedTo must be a member id');
    const scope = await teamScopeOf(this.db, v);
    const r = await withOrg(this.db, v.organizationId, (tx) =>
      tx.execute(sql`
        SELECT m.id, m.lead_id, m.conversation_id, m.reasons, m.priority, m.status,
               l.name AS lead_name, l.phone, l.assigned_user_id, s.name AS stage_name,
               u.name AS assigned_name, q.next_move->>'move' AS next_move
          FROM morning_actions m
          JOIN leads l ON l.id = m.lead_id AND l.organization_id = m.organization_id AND l.deleted_at IS NULL
          LEFT JOIN lead_stages s ON s.id = l.stage_id
          LEFT JOIN users u ON u.id = l.assigned_user_id
          LEFT JOIN lead_quiet_preps q ON q.organization_id = m.organization_id AND q.lead_id = m.lead_id AND q.status = 'ready'
         WHERE m.organization_id = ${v.organizationId} AND m.action_date = ${date}::date
           ${assignedUserSqlAnd(sql`l.assigned_user_id`, scope)}
           ${opts.assignedTo ? sql`AND l.assigned_user_id = ${opts.assignedTo}::uuid` : sql``}
         ORDER BY (m.status = 'open') DESC, m.priority DESC, l.name ASC
         LIMIT 500`),
    ).then(rows);
    const items: MorningItem[] = r.map((x: any) => ({
      id: x.id,
      leadId: x.lead_id,
      leadName: x.lead_name,
      phone: x.phone ?? null,
      stageName: x.stage_name ?? null,
      conversationId: x.conversation_id ?? null,
      assignedUserId: x.assigned_user_id ?? null,
      assignedName: x.assigned_name ?? null,
      reasons: x.reasons ?? [],
      priority: x.priority,
      status: x.status,
      nextMove: x.next_move ?? null,
    }));
    const counts = { open: 0, done: 0, dismissed: 0 };
    for (const i of items) counts[i.status]++;
    return {
      date,
      items:
        opts.status === 'all'
          ? items
          : items.filter((i) => i.status === 'open'),
      counts,
    };
  }

  /** Mark one entry done or dismissed (or open again). Same visibility rule as the lead. */
  async mark(
    v: EpisodeViewer,
    id: string,
    status: 'open' | 'done' | 'dismissed',
  ) {
    if (!UUID_RE.test(String(id || '')))
      throw new NotFoundException('Entry not found');
    if (!['open', 'done', 'dismissed'].includes(status))
      throw new BadRequestException('Status must be open, done or dismissed');
    const [m] = await withOrg(this.db, v.organizationId, (tx) =>
      tx.execute(
        sql`SELECT id, lead_id FROM morning_actions WHERE organization_id = ${v.organizationId} AND id = ${id}::uuid LIMIT 1`,
      ),
    ).then(rows);
    if (!m) throw new NotFoundException('Entry not found');
    await visibleLead(this.db, v, m.lead_id);
    await withOrg(this.db, v.organizationId, (tx) =>
      tx.execute(sql`
        UPDATE morning_actions SET status = ${status},
               done_by = ${status === 'open' ? null : v.userId}::uuid,
               done_at = ${status === 'open' ? null : new Date().toISOString()}::timestamptz,
               updated_at = now()
         WHERE organization_id = ${v.organizationId} AND id = ${id}::uuid`),
    );
    return { id, status };
  }
}
