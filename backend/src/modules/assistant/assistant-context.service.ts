import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  organizationMemberships,
  users,
  workTeams,
} from '../../core/database/schema/index.js';
import { isAiAgentOn, parseAppSettings } from '../../shared/policies/member-app-config.js';
import { parseMembershipSettings } from '../../shared/utils/membership-settings.util.js';
import { addDaysToKey, loadOrgTimezone, zonedKeyStart } from '../../shared/utils/org-timezone.util.js';
import { TaskEngineLanguageService } from '../task-engine/task-engine-language.service.js';
import type { AssistantLanguage, LeadCard, TaskCard } from './assistant.types.js';
import { leadDisplayName } from './assistant-contract.util.js';
import { buildLeadBackground } from '../ai/utils/lead-background-context.util.js';
import { collectInternalItems } from '../ai/services/orchestration-v2/lead-context-blocks.util.js';
import { buildOpenCommitmentsBlock, shortDate } from '../ai/services/orchestration-v2/open-commitments.util.js';
import { loadOpenCommitments } from '../ai/services/orchestration-v2/open-commitments.loader.js';
import { isAppLanguage } from '../../shared/i18n/app-languages.js';

export type AssistantMember = {
  userId: string;
  name: string;
  role: string;
  aiAgent: boolean;
  reportsToUserId: string | null;
  blocked: boolean;
};

/** Per-member touches on a directive's leads (addendum A1). */
export type TouchedByUser = { leads: Set<string>; calls: number; messages: number; stageMoves: number };

export type AssistantTeam = {
  id: string;
  name: string;
  memberUserIds: string[];
  leadUserId: string | null;
};

const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const OPEN_TASK = sql`t.status IN ('todo','in_progress') AND t.deleted_at IS NULL`;

const HOUR = 3_600_000;

const words = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );

/** Best-matching playbooks for what the customer said: shared words with the playbook's trigger text. */
export function rankPlaybooks<T extends { text: string }>(said: string, books: T[], top = 2): T[] {
  const s = words(said);
  return books
    .map((b) => ({ b, score: [...words(b.text)].filter((w) => s.has(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, z) => z.score - a.score)
    .slice(0, top)
    .map((x) => x.b);
}

/** Best two-hour window from message counts per hour; null under 4 messages. */
export function bestWindowLabel(rows: Array<{ h: number; n: number }>): string | null {
  const total = rows.reduce((a, r) => a + Number(r.n), 0);
  if (total < 4) return null;
  const by = new Map(rows.map((r) => [Number(r.h), Number(r.n)]));
  let best = 0;
  let bestN = -1;
  for (let h = 0; h < 24; h++) {
    const n = (by.get(h) ?? 0) + (by.get((h + 1) % 24) ?? 0);
    if (n > bestN) [best, bestN] = [h, n];
  }
  const label = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`;
  return `${label(best)}–${label((best + 2) % 24)}`;
}

/**
 * Hot / at risk / cold from simple signals (no AI): who spoke last and when, the follow-up date,
 * the stage. Won / lost leads get no tag.
 */
export function leadHealth(
  r: Record<string, unknown>,
  now = Date.now(),
): { health?: LeadCard['health']; healthWhy?: LeadCard['healthWhy'] } {
  const kind = String(r.stage_kind || '');
  if (kind === 'won' || kind === 'lost') return {};
  const at = (v: unknown) => (v ? new Date(String(v)).getTime() : null);
  const lastMsg = at(r.last_message_at);
  const nfd = at(r.nfd_due_at);
  const touched = at(r.updated_at) ?? 0;
  const customerLast = r.last_sender === 'customer';
  if (customerLast && lastMsg && now - lastMsg > 3 * HOUR) return { health: 'risk', healthWhy: 'unanswered' };
  if (nfd && nfd < now - 24 * HOUR) return { health: 'risk', healthWhy: 'followup_missed' };
  if (customerLast && lastMsg && now - lastMsg <= 24 * HOUR) return { health: 'hot', healthWhy: 'replied' };
  if (lastMsg && now - lastMsg <= 48 * HOUR && ['high', 'urgent'].includes(String(r.priority))) {
    return { health: 'hot', healthWhy: 'engaged' };
  }
  if (Math.max(lastMsg ?? 0, touched) < now - 14 * 24 * HOUR) return { health: 'cold', healthWhy: 'quiet' };
  return {};
}

/**
 * Shared reads for the AI Agent: members, teams, language, and the lead / task cards the
 * screens show. Plain DB reads (no LLM). Callers decide who may see what.
 */
@Injectable()
export class AssistantContextService {
  constructor(
    private readonly database: DatabaseService,
    private readonly language: TaskEngineLanguageService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Every live member of the org (name, role, AI Agent switch). */
  async members(orgId: string): Promise<AssistantMember[]> {
    const rows = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        settings: organizationMemberships.settings,
        reportsToUserId: organizationMemberships.reportsToUserId,
        blockedAt: organizationMemberships.blockedAt,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(and(eq(organizationMemberships.organizationId, orgId), isNull(users.deletedAt)));
    return rows.map((r) => ({
      userId: r.userId,
      name: r.name,
      role: String(r.role),
      aiAgent: isAiAgentOn(parseAppSettings(parseMembershipSettings(r.settings).app)),
      reportsToUserId: r.reportsToUserId ?? null,
      blocked: !!r.blockedAt,
    }));
  }

  /** True when at least one active member of the org has the AI Agent switched on. */
  async anyAgentOn(orgId: string): Promise<boolean> {
    const rows = await this.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          isNull(organizationMemberships.blockedAt),
          sql`coalesce(${organizationMemberships.settings} -> 'app' ->> 'aiAgent', 'true') <> 'false'`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  async member(orgId: string, userId: string): Promise<AssistantMember | null> {
    const rows = await this.db
      .select({
        userId: organizationMemberships.userId,
        role: organizationMemberships.role,
        settings: organizationMemberships.settings,
        reportsToUserId: organizationMemberships.reportsToUserId,
        blockedAt: organizationMemberships.blockedAt,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(
        and(
          eq(organizationMemberships.organizationId, orgId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    const r = rows[0];
    if (!r) return null;
    return {
      userId: r.userId,
      name: r.name,
      role: String(r.role),
      aiAgent: isAiAgentOn(parseAppSettings(parseMembershipSettings(r.settings).app)),
      reportsToUserId: r.reportsToUserId ?? null,
      blocked: !!r.blockedAt,
    };
  }

  async teams(orgId: string): Promise<AssistantTeam[]> {
    const rows = await this.db
      .select({
        id: workTeams.id,
        name: workTeams.name,
        memberUserIds: workTeams.memberUserIds,
        leadUserId: workTeams.leadUserId,
      })
      .from(workTeams)
      .where(eq(workTeams.organizationId, orgId));
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      memberUserIds: Array.isArray(t.memberUserIds) ? t.memberUserIds.map(String) : [],
      leadUserId: t.leadUserId ?? null,
    }));
  }

  /** The member's language (own Task Engine choice, else org default, else English). */
  async languageOf(orgId: string, userId: string): Promise<AssistantLanguage> {
    const lang = await this.language.forUser(orgId, userId).catch(() => 'english' as const);
    return isAppLanguage(lang) ? lang : 'english';
  }

  async userNames(ids: string[]): Promise<Map<string, string>> {
    const uniq = [...new Set(ids.filter(Boolean))];
    if (!uniq.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, uniq));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /**
   * Lead cards in the order of `ids` (unknown / deleted / other-org ids dropped).
   * `reasons` adds the "why this lead now" line per id.
   */
  async leadCards(
    orgId: string,
    ids: string[],
    reasons: Record<string, string> = {},
  ): Promise<LeadCard[]> {
    const uniq = [...new Set(ids.filter((x) => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 200);
    if (!uniq.length) return [];
    const idList = sql.join(uniq.map((id) => sql`${id}::uuid`), sql`, `);
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.name, l.phone, l.assigned_user_id, l.nfd_due_at, l.updated_at, l.priority, s.kind AS stage_kind,
             COALESCE(l.conversation_id, c2.id) AS conversation_id,
             s.name AS stage_name, s.color AS stage_color,
             COALESCE(l.customer_data->>'city', l.customer_data->>'location') AS city,
             l.customer_data->>'country' AS country,
             COALESCE(l.customer_data->>'productInterest', l.customer_data->>'product', l.customer_data->>'requirement') AS product_interest,
             u.name AS assigned_name,
             lm.content AS last_message, lm.created_at AS last_message_at, lm.provider_instance_id, lm.sender_type AS last_sender
      FROM leads l
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN users u ON u.id = l.assigned_user_id
      LEFT JOIN LATERAL (
        SELECT c.id FROM conversations c
        WHERE c.organization_id = l.organization_id AND c.active_lead_id = l.id AND c.deleted_at IS NULL
        ORDER BY c.last_message_at DESC NULLS LAST LIMIT 1
      ) c2 ON l.conversation_id IS NULL
      LEFT JOIN LATERAL (
        SELECT m.content, m.created_at, m.sender_type, m.metadata->>'providerInstanceId' AS provider_instance_id
        FROM messages m
        WHERE m.conversation_id = COALESCE(l.conversation_id, c2.id)
          AND m.deleted_at IS NULL AND COALESCE(m.is_internal, false) = false
        ORDER BY m.created_at DESC LIMIT 1
      ) lm ON true
      WHERE l.organization_id = ${orgId} AND l.deleted_at IS NULL AND l.id IN (${idList})
    `)) as unknown as Array<Record<string, unknown>>;
    const byId = new Map(rows.map((r) => [String(r.id), r]));
    return uniq
      .map((id) => byId.get(id))
      .filter((r): r is Record<string, unknown> => !!r)
      .map((r) => ({
        id: String(r.id),
        name: String(r.name || ''),
        displayName: leadDisplayName({ name: r.name as string | null, phone: r.phone as string | null }),
        phone: (r.phone as string) ?? null,
        conversationId: (r.conversation_id as string) ?? null,
        providerInstanceId: (r.provider_instance_id as string) ?? null,
        stage: (r.stage_name as string) ?? null,
        stageColor: (r.stage_color as string) ?? null,
        city: (r.city as string) ?? null,
        country: (r.country as string) ?? null,
        lastMessage: r.last_message ? String(r.last_message).slice(0, 160) : null,
        lastMessageAt: iso(r.last_message_at),
        nextFollowupAt: iso(r.nfd_due_at),
        reason: reasons[String(r.id)] ?? null,
        productInterest: (r.product_interest as string) ?? null,
        assignedToName: (r.assigned_name as string) ?? null,
        ...leadHealth(r),
      }));
  }

  /**
   * Leads someone worked on since `since`: a call, stage move, note, finished task or form, or a
   * WhatsApp message from the team. Used to track progress on boss instructions.
   */
  async touchedLeads(orgId: string, ids: string[], since: Date): Promise<Set<string>> {
    const uniq = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 200);
    if (!uniq.length) return new Set();
    const idList = sql.join(uniq.map((id) => sql`${id}::uuid`), sql`, `);
    const at = since.toISOString();
    const rows = (await this.db.execute(sql`
      SELECT DISTINCT lead_id FROM (
        SELECT a.lead_id FROM lead_activities a
        WHERE a.organization_id = ${orgId} AND a.lead_id IN (${idList}) AND a.created_at > ${at}::timestamptz
          AND a.type IN ('call', 'stage_change', 'note_added', 'task_completed', 'form_submitted')
        UNION ALL
        SELECT e.lead_id FROM agent_phone_call_events e
        WHERE e.organization_id = ${orgId} AND e.lead_id IN (${idList}) AND e.called_at > ${at}::timestamptz
        UNION ALL
        SELECT l.id FROM leads l
        JOIN messages m ON m.conversation_id = l.conversation_id
        WHERE l.organization_id = ${orgId} AND l.id IN (${idList}) AND m.sender_type = 'user'
          AND COALESCE(m.is_internal, false) = false AND m.deleted_at IS NULL AND m.created_at > ${at}::timestamptz
      ) x WHERE lead_id IS NOT NULL
    `)) as unknown as Array<{ lead_id: string }>;
    return new Set(rows.map((r) => String(r.lead_id)));
  }

  /**
   * Same touches as `touchedLeads`, attributed per member (addendum A1): lead_activities.performed_by_id,
   * agent_phone_call_events.user_id and outbound messages' metadata.sentBy. Two members touching the
   * same lead → two entries. Rule-only; feeds the directive tick's progress events and reports.
   */
  async touchedLeadsByUser(orgId: string, ids: string[], since: Date): Promise<Map<string, TouchedByUser>> {
    const uniq = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 200);
    const out = new Map<string, TouchedByUser>();
    if (!uniq.length) return out;
    const idList = sql.join(uniq.map((id) => sql`${id}::uuid`), sql`, `);
    const at = since.toISOString();
    const rows = (await this.db.execute(sql`
      SELECT user_id::text AS user_id, lead_id::text AS lead_id,
        count(*) FILTER (WHERE kind = 'call')::int AS calls,
        count(*) FILTER (WHERE kind = 'message')::int AS messages,
        count(*) FILTER (WHERE kind = 'stage')::int AS stage_moves
      FROM (
        SELECT a.performed_by_id AS user_id, a.lead_id,
          CASE a.type WHEN 'call' THEN 'call' WHEN 'stage_change' THEN 'stage' ELSE 'other' END AS kind
        FROM lead_activities a
        WHERE a.organization_id = ${orgId} AND a.lead_id IN (${idList}) AND a.created_at > ${at}::timestamptz
          AND a.performed_by_id IS NOT NULL
          AND a.type IN ('call', 'stage_change', 'note_added', 'task_completed', 'form_submitted')
        UNION ALL
        SELECT e.user_id, e.lead_id, 'call' AS kind FROM agent_phone_call_events e
        WHERE e.organization_id = ${orgId} AND e.lead_id IN (${idList}) AND e.called_at > ${at}::timestamptz AND e.user_id IS NOT NULL
        UNION ALL
        SELECT (m.metadata->>'sentBy')::uuid AS user_id, l.id AS lead_id, 'message' AS kind
        FROM leads l JOIN messages m ON m.conversation_id = l.conversation_id
        WHERE l.organization_id = ${orgId} AND l.id IN (${idList}) AND m.sender_type = 'user'
          AND COALESCE(m.is_internal, false) = false AND m.deleted_at IS NULL AND m.created_at > ${at}::timestamptz
          AND m.metadata->>'sentBy' ~* '^[0-9a-f-]{36}$'
      ) x WHERE x.lead_id IS NOT NULL AND x.user_id IS NOT NULL
      GROUP BY user_id, lead_id
    `)) as unknown as Array<{ user_id: string; lead_id: string; calls: number; messages: number; stage_moves: number }>;
    for (const r of rows) {
      const cur = out.get(r.user_id) || { leads: new Set<string>(), calls: 0, messages: 0, stageMoves: 0 };
      cur.leads.add(r.lead_id);
      cur.calls += Number(r.calls) || 0;
      cur.messages += Number(r.messages) || 0;
      cur.stageMoves += Number(r.stage_moves) || 0;
      out.set(r.user_id, cur);
    }
    return out;
  }

  /** Recent touch details for one member on these leads (the progress note: "Called Sharma ji · stage → Visit"). */
  async touchDetails(orgId: string, userId: string, ids: string[], since: Date, limit = 3): Promise<Array<{ leadId: string; leadName: string; kind: 'call' | 'stage' | 'message' | 'other'; stage: string | null }>> {
    const uniq = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 200);
    if (!uniq.length || !/^[0-9a-f-]{36}$/i.test(userId)) return [];
    const idList = sql.join(uniq.map((id) => sql`${id}::uuid`), sql`, `);
    const at = since.toISOString();
    const rows = (await this.db.execute(sql`
      SELECT x.lead_id::text AS lead_id, l.name AS lead_name, x.kind, x.stage, x.at FROM (
        SELECT a.lead_id, CASE a.type WHEN 'call' THEN 'call' WHEN 'stage_change' THEN 'stage' ELSE 'other' END AS kind,
          COALESCE(a.metadata->>'toStageName', a.metadata->>'stageName', a.metadata->>'newStage') AS stage, a.created_at AS at
        FROM lead_activities a
        WHERE a.organization_id = ${orgId} AND a.lead_id IN (${idList}) AND a.performed_by_id = ${userId} AND a.created_at > ${at}::timestamptz
          AND a.type IN ('call', 'stage_change', 'note_added', 'task_completed', 'form_submitted')
        UNION ALL
        SELECT e.lead_id, 'call', NULL, e.called_at FROM agent_phone_call_events e
        WHERE e.organization_id = ${orgId} AND e.lead_id IN (${idList}) AND e.user_id = ${userId} AND e.called_at > ${at}::timestamptz
        UNION ALL
        SELECT l2.id, 'message', NULL, m.created_at FROM leads l2 JOIN messages m ON m.conversation_id = l2.conversation_id
        WHERE l2.organization_id = ${orgId} AND l2.id IN (${idList}) AND m.sender_type = 'user' AND m.metadata->>'sentBy' = ${userId}
          AND COALESCE(m.is_internal, false) = false AND m.deleted_at IS NULL AND m.created_at > ${at}::timestamptz
      ) x JOIN leads l ON l.id = x.lead_id
      ORDER BY x.at DESC LIMIT ${limit}
    `)) as unknown as Array<{ lead_id: string; lead_name: string | null; kind: string; stage: string | null }>;
    return rows.map((r) => ({
      leadId: String(r.lead_id),
      leadName: r.lead_name || '',
      kind: (r.kind === 'call' || r.kind === 'stage' || r.kind === 'message' ? r.kind : 'other') as 'call' | 'stage' | 'message' | 'other',
      stage: r.stage || null,
    }));
  }

  /** One member's day (org time): calls, messages, tasks done, leads worked, overdue now. Owner view. */
  async memberDay(orgId: string, userId: string, day: string, tz: string) {
    const start = zonedKeyStart(day, tz).toISOString();
    const end = zonedKeyStart(addDaysToKey(day, 1), tz).toISOString();
    const [r] = (await this.db.execute(sql`
      SELECT
        (SELECT count(*)::int FROM agent_phone_call_events WHERE organization_id = ${orgId} AND user_id = ${userId}
          AND called_at >= ${start}::timestamptz AND called_at < ${end}::timestamptz) AS calls,
        (SELECT COALESCE(sum(duration_seconds), 0)::int FROM agent_phone_call_events WHERE organization_id = ${orgId} AND user_id = ${userId}
          AND called_at >= ${start}::timestamptz AND called_at < ${end}::timestamptz) AS call_seconds,
        (SELECT count(*)::int FROM messages m JOIN conversations c ON c.id = m.conversation_id
          WHERE c.organization_id = ${orgId} AND c.assigned_user_id = ${userId} AND m.sender_type = 'user'
            AND COALESCE(m.is_internal, false) = false AND m.created_at >= ${start}::timestamptz AND m.created_at < ${end}::timestamptz) AS messages,
        (SELECT count(*)::int FROM tasks WHERE organization_id = ${orgId} AND assigned_to_id = ${userId} AND deleted_at IS NULL
          AND status = 'done' AND completed_at >= ${start}::timestamptz AND completed_at < ${end}::timestamptz) AS tasks_done,
        (SELECT count(*)::int FROM tasks WHERE organization_id = ${orgId} AND assigned_to_id = ${userId} AND deleted_at IS NULL
          AND status IN ('todo', 'in_progress') AND due_at < now()) AS overdue
    `)) as unknown as Array<Record<string, number>>;
    const leadsWorked = (await this.db.execute(sql`
      SELECT DISTINCT l.name FROM lead_activities a JOIN leads l ON l.id = a.lead_id
      WHERE a.organization_id = ${orgId} AND a.performed_by_id = ${userId}
        AND a.created_at >= ${start}::timestamptz AND a.created_at < ${end}::timestamptz
        AND a.type IN ('call', 'stage_change', 'note_added', 'task_completed', 'form_submitted')
      LIMIT 12
    `)) as unknown as Array<{ name: string }>;
    return {
      day,
      calls: Number(r?.calls || 0),
      talkMinutes: Math.round(Number(r?.call_seconds || 0) / 60),
      messagesSent: Number(r?.messages || 0),
      tasksDone: Number(r?.tasks_done || 0),
      overdueNow: Number(r?.overdue || 0),
      leadsWorked: leadsWorked.map((x) => x.name).filter(Boolean),
    };
  }

  /** The business's own playbooks (and approved battlecards) for an objection a customer raised. */
  async objectionHelp(orgId: string, said: string) {
    const books = (await this.db.execute(sql`
      SELECT objection_type, response_framework, goal, instructions FROM objection_playbooks
      WHERE organization_id = ${orgId} AND is_active = true
    `)) as unknown as Array<Record<string, string>>;
    const cards = (await this.db.execute(sql`
      SELECT competitor_name, differentiators FROM competitor_battlecards
      WHERE organization_id = ${orgId} AND approved = true
    `)) as unknown as Array<{ competitor_name: string; differentiators: unknown }>;
    const picked = rankPlaybooks<Record<string, string> & { text: string }>(
      said,
      books.map((b) => ({ ...b, text: `${b.objection_type} ${b.instructions || ''} ${b.goal || ''}` })),
    );
    const lower = said.toLowerCase();
    const competitor = cards.find((c) => c.competitor_name && lower.includes(c.competitor_name.toLowerCase()));
    return {
      playbooks: picked.map((b) => ({
        type: b.objection_type,
        steps: b.response_framework,
        goal: (b.goal || '').slice(0, 240),
        how: (b.instructions || '').slice(0, 500),
      })),
      battlecard: competitor
        ? { competitor: competitor.competitor_name, differentiators: JSON.stringify(competitor.differentiators).slice(0, 500) }
        : null,
    };
  }

  /** assigned_user_id per lead (for access checks). */
  async leadOwners(orgId: string, ids: string[]): Promise<Map<string, string | null>> {
    const uniq = [...new Set(ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x || '')))];
    if (!uniq.length) return new Map();
    const idList = sql.join(uniq.map((id) => sql`${id}::uuid`), sql`, `);
    const rows = (await this.db.execute(sql`
      SELECT id, assigned_user_id FROM leads
      WHERE organization_id = ${orgId} AND deleted_at IS NULL AND id IN (${idList})
    `)) as unknown as Array<{ id: string; assigned_user_id: string | null }>;
    return new Map(rows.map((r) => [String(r.id), r.assigned_user_id ? String(r.assigned_user_id) : null]));
  }

  /** Open tasks assigned to the member: overdue first, then soonest due. */
  async openTasks(orgId: string, userId: string, limit = 50): Promise<TaskCard[]> {
    const rows = (await this.db.execute(sql`
      SELECT t.id, t.title, t.work_kind, t.task_type, t.lead_id, t.due_at, t.priority,
             COALESCE(t.conversation_id, l.conversation_id) AS conversation_id,
             l.name AS lead_name, l.phone
      FROM tasks t
      LEFT JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
      WHERE t.organization_id = ${orgId} AND ${OPEN_TASK}
        AND (t.assigned_to_id = ${userId} OR (t.assigned_to_id IS NULL AND t.candidate_user_ids @> ${JSON.stringify([userId])}::jsonb))
      ORDER BY (t.due_at IS NULL), t.due_at ASC,
               CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
      LIMIT ${limit}
    `)) as unknown as Array<Record<string, unknown>>;
    const now = Date.now();
    return rows.map((r) => {
      const due = iso(r.due_at);
      return {
        id: String(r.id),
        title: String(r.title || ''),
        kind: (r.work_kind as string) || (r.task_type as string) || null,
        leadId: (r.lead_id as string) ?? null,
        leadName: (r.lead_name as string) ?? null,
        phone: (r.phone as string) ?? null,
        conversationId: (r.conversation_id as string) ?? null,
        dueAt: due,
        overdue: !!due && new Date(due).getTime() < now,
        priority: (r.priority as string) ?? null,
      };
    });
  }

  /** Chats assigned to the member with unread customer messages. */
  async unreadChats(orgId: string, userId: string): Promise<number> {
    const rows = (await this.db.execute(sql`
      SELECT count(*)::int AS n FROM conversations
      WHERE organization_id = ${orgId} AND assigned_user_id = ${userId}
        AND deleted_at IS NULL AND unread_count > 0
    `)) as unknown as Array<{ n: number }>;
    return Number(rows[0]?.n || 0);
  }

  /**
   * Chats whose last message is from the customer and nobody (person or AI) answered for at
   * least `minMinutes` (last 2 days). userId = only chats assigned to them; null = whole org.
   */
  async waitingReplies(
    orgId: string,
    userId: string | null,
    minMinutes: number,
    limit = 200,
  ): Promise<
    Array<{
      conversationId: string;
      leadId: string | null;
      leadName: string | null;
      assignedUserId: string | null;
      since: string;
      lastMessage: string | null;
    }>
  > {
    // The age comes from the customer's own last message, not conversations.last_message_at: an
    // internal note or call log bumps that column, and an old "Good morning" must not look new.
    const rows = (await this.db.execute(sql`
      SELECT c.id, c.active_lead_id, c.assigned_user_id, lm.created_at AS last_message_at, l.name AS lead_name,
        left(lm.content, 160) AS last_message
      FROM conversations c
      CROSS JOIN LATERAL (
        SELECT m.sender_type, m.created_at, m.content FROM messages m
        WHERE m.conversation_id = c.id AND m.deleted_at IS NULL AND COALESCE(m.is_internal, false) = false
        ORDER BY m.created_at DESC LIMIT 1
      ) lm
      LEFT JOIN leads l ON l.id = c.active_lead_id AND l.deleted_at IS NULL
      WHERE c.organization_id = ${orgId} AND c.deleted_at IS NULL AND c.blocked_at IS NULL
        ${userId ? sql`AND c.assigned_user_id = ${userId}` : sql``}
        AND c.last_message_at > now() - interval '2 days'
        AND lm.sender_type = 'customer'
        AND lm.created_at > now() - interval '2 days'
        AND lm.created_at < now() - (${minMinutes}::int * interval '1 minute')
      ORDER BY lm.created_at ASC
      LIMIT ${limit}
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      conversationId: String(r.id),
      leadId: (r.active_lead_id as string) ?? null,
      leadName: (r.lead_name as string) ?? null,
      assignedUserId: (r.assigned_user_id as string) ?? null,
      since: iso(r.last_message_at) || new Date().toISOString(),
      lastMessage: (r.last_message as string) ?? null,
    }));
  }

  /**
   * Leads worth a call when the boss / task queue runs dry (rules, no LLM): follow-up date passed,
   * new leads nobody has called, and hot leads gone quiet for a week. Best first.
   */
  async opportunityLeads(
    orgId: string,
    userId: string,
    limit = 30,
  ): Promise<Array<{ leadId: string; why: 'nfd_passed' | 'new_uncalled' | 'gone_quiet'; days: number }>> {
    const rows = (await this.db.execute(sql`
      SELECT l.id, l.created_at, l.updated_at, l.nfd_due_at, l.priority,
        EXISTS (SELECT 1 FROM agent_phone_call_events e WHERE e.organization_id = l.organization_id AND e.lead_id = l.id) AS called
      FROM leads l
      WHERE l.organization_id = ${orgId} AND l.assigned_user_id = ${userId} AND l.deleted_at IS NULL
        AND COALESCE(l.is_open, true)
        AND (
          (l.nfd_due_at IS NOT NULL AND l.nfd_due_at < now() AND l.nfd_due_at > now() - interval '30 days')
          OR l.created_at > now() - interval '3 days'
          OR (l.priority IN ('high', 'urgent') AND l.updated_at < now() - interval '7 days' AND l.updated_at > now() - interval '45 days')
        )
      ORDER BY l.updated_at DESC
      LIMIT 200
    `)) as unknown as Array<Record<string, unknown>>;
    const day = 24 * 3600_000;
    const out: Array<{ leadId: string; why: 'nfd_passed' | 'new_uncalled' | 'gone_quiet'; days: number; score: number }> = [];
    for (const r of rows) {
      const nfd = r.nfd_due_at ? new Date(String(r.nfd_due_at)).getTime() : null;
      const created = new Date(String(r.created_at)).getTime();
      const updated = new Date(String(r.updated_at)).getTime();
      if (nfd && nfd < Date.now()) {
        out.push({ leadId: String(r.id), why: 'nfd_passed', days: Math.max(1, Math.floor((Date.now() - nfd) / day)), score: 3 });
      } else if (created > Date.now() - 3 * day && !r.called) {
        out.push({ leadId: String(r.id), why: 'new_uncalled', days: Math.floor((Date.now() - created) / day), score: 2 });
      } else if (['high', 'urgent'].includes(String(r.priority)) && updated < Date.now() - 7 * day) {
        out.push({ leadId: String(r.id), why: 'gone_quiet', days: Math.max(1, Math.floor((Date.now() - updated) / day)), score: 1 });
      }
    }
    return out
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ score: _score, ...rest }) => rest);
  }

  /**
   * Dots the member cannot easily join themselves (CONTRACT §8): colleagues who worked on this
   * customer, another open lead with the same phone, proforma status, last call, products asked.
   * Only names and facts — never another lead's chat text.
   */
  async leadInsights(orgId: string, leadId: string, viewerUserId: string): Promise<string[]> {
    if (!/^[0-9a-f-]{36}$/i.test(leadId || '')) return [];
    const ago = (v: unknown) => {
      const t = v ? new Date(String(v instanceof Date ? v.toISOString() : v)).getTime() : NaN;
      if (Number.isNaN(t)) return '';
      const min = Math.max(0, Math.round((Date.now() - t) / 60000));
      if (min < 60) return `${min} min ago`;
      const h = Math.round(min / 60);
      if (h < 48) return `${h} h ago`;
      return `${Math.round(h / 24)} days ago`;
    };
    const clip = (v: unknown, n: number) => {
      const t = String(v ?? '').replace(/\s+/g, ' ').trim();
      return t.length > n ? `${t.slice(0, n - 1)}…` : t;
    };
    const out: string[] = [];
    const [activity, call, twin, pi, products, summaryRow, lastCall, openTask, tz] = await Promise.all([
      this.db.execute(sql`
        SELECT a.type, a.created_at, u.name FROM lead_activities a
        JOIN users u ON u.id = a.performed_by_id
        WHERE a.organization_id = ${orgId} AND a.lead_id = ${leadId}
          AND a.performed_by_id IS NOT NULL AND a.performed_by_id <> ${viewerUserId}
        ORDER BY a.created_at DESC LIMIT 1`),
      this.db.execute(sql`
        SELECT e.called_at, e.duration_seconds, e.direction, u.name, e.user_id FROM agent_phone_call_events e
        JOIN users u ON u.id = e.user_id
        WHERE e.organization_id = ${orgId} AND e.lead_id = ${leadId}
        ORDER BY e.called_at DESC NULLS LAST LIMIT 1`),
      this.db.execute(sql`
        SELECT o.id, u.name FROM leads l
        JOIN leads o ON o.organization_id = l.organization_id AND o.phone = l.phone AND o.id <> l.id
          AND o.deleted_at IS NULL AND o.is_open = true
        LEFT JOIN users u ON u.id = o.assigned_user_id
        WHERE l.id = ${leadId} AND l.organization_id = ${orgId} AND l.phone IS NOT NULL AND l.phone <> ''
        LIMIT 1`),
      this.db.execute(sql`
        SELECT number, status, updated_at FROM proforma_invoices
        WHERE organization_id = ${orgId} AND lead_id = ${leadId}
        ORDER BY updated_at DESC LIMIT 1`).catch(() => [] as unknown),
      this.db.execute(sql`
        SELECT p.name FROM lead_products lp JOIN products p ON p.id = lp.product_id
        WHERE lp.organization_id = ${orgId} AND lp.lead_id = ${leadId} AND p.deleted_at IS NULL
        ORDER BY lp.created_at DESC LIMIT 4`).catch(() => [] as unknown),
      this.db.execute(sql`
        SELECT ai_memory->>'summary' AS summary FROM leads
        WHERE organization_id = ${orgId} AND id = ${leadId} LIMIT 1`).catch(() => [] as unknown),
      this.db.execute(sql`
        SELECT metadata->>'summary' AS summary, description, created_at FROM lead_activities
        WHERE organization_id = ${orgId} AND lead_id = ${leadId} AND type = 'call'
        ORDER BY created_at DESC LIMIT 1`).catch(() => [] as unknown),
      this.db.execute(sql`
        SELECT title, due_at, metadata->>'remarks' AS remarks FROM tasks
        WHERE organization_id = ${orgId} AND lead_id = ${leadId} AND deleted_at IS NULL
          AND status IN ('todo', 'in_progress', 'blocked') AND COALESCE(task_type, '') NOT IN ('fms', 'help_slip')
        ORDER BY due_at ASC NULLS LAST LIMIT 1`).catch(() => [] as unknown),
      loadOrgTimezone(this.db, orgId).catch(() => undefined),
    ]);
    const first = (r: unknown) => ((r as Array<Record<string, unknown>>) || [])[0];
    const sm = first(summaryRow);
    if (sm?.summary) out.push(`Summary: ${clip(sm.summary, 240)}`);
    const lc = first(lastCall);
    if (lc && (lc.summary || lc.description)) out.push(`Last call note: ${clip(lc.summary || lc.description, 160)}`);
    const ot = first(openTask);
    if (ot?.title) {
      const due = ot.due_at ? shortDate(ot.due_at as Date | string, tz) : '';
      out.push(`Open task: "${clip(ot.title, 80)}"${due ? ` due ${due}` : ''}${ot.remarks ? ` — ${clip(ot.remarks, 120)}` : ''}`);
    }
    const a = first(activity);
    if (a) out.push(`${a.name} worked on this lead (${String(a.type).replace(/_/g, ' ')}) ${ago(a.created_at)}`);
    const c = first(call);
    if (c) {
      const who = String(c.user_id) === viewerUserId ? 'You' : String(c.name);
      const mins = Number(c.duration_seconds || 0) > 0 ? `, ${Math.max(1, Math.round(Number(c.duration_seconds) / 60))} min` : ', not connected';
      out.push(`${who} called ${ago(c.called_at)}${mins}`);
    }
    const t = first(twin);
    if (t) out.push(`Another open lead with the same phone is with ${t.name || 'nobody (unassigned)'}`);
    const p = first(pi);
    if (p) out.push(`Proforma ${p.number || ''} is ${p.status}`.replace(/\s+/g, ' '));
    const names = ((products as Array<Record<string, unknown>>) || []).map((r) => String(r.name));
    if (names.length) out.push(`Asked about: ${names.join(', ')}`);
    const best = await this.bestReplyWindow(orgId, leadId).catch(() => null);
    if (best) out.push(`Usually replies around ${best}`);
    return out;
  }

  /**
   * BACKGROUND for a reply draft (assistant-drafts.service.ts): the rolling summary, team notes /
   * calls newer than it, and up to 3 open-work lines. ≤ 1500 chars; '' when the lead has none.
   */
  async leadBackground(orgId: string, leadId: string): Promise<string> {
    if (!/^[0-9a-f-]{36}$/i.test(leadId || '')) return '';
    const rows = (r: unknown) => (r as Array<Record<string, any>>) || [];
    const [memoryRow, internal, calls, notes] = await Promise.all([
      this.db.execute(sql`SELECT ai_memory FROM leads WHERE organization_id = ${orgId} AND id = ${leadId} LIMIT 1`),
      this.db.execute(sql`
        SELECT m.sender_type, m.is_internal, m.content, m.metadata, m.created_at FROM messages m
        JOIN leads l ON l.conversation_id = m.conversation_id
        WHERE l.organization_id = ${orgId} AND l.id = ${leadId} AND m.is_internal = true AND m.deleted_at IS NULL
        ORDER BY m.created_at DESC LIMIT 5`).catch(() => [] as unknown),
      this.db.execute(sql`
        SELECT description, metadata, created_at FROM lead_activities
        WHERE organization_id = ${orgId} AND lead_id = ${leadId} AND type = 'call'
        ORDER BY created_at DESC LIMIT 5`).catch(() => [] as unknown),
      this.db.execute(sql`
        SELECT content, created_at FROM lead_notes WHERE lead_id = ${leadId} ORDER BY created_at DESC LIMIT 5`).catch(
        () => [] as unknown,
      ),
    ]);
    const memory = (rows(memoryRow)[0]?.ai_memory || {}) as Record<string, any>;
    const commitments = await loadOpenCommitments(this.db, orgId, leadId, { memory }).catch(() => ({
      openTasks: [],
      followups: [],
      memory: {},
    }));
    const summary = String(memory.summary || '');
    const text = buildLeadBackground({
      summary: summary.length > 600 ? `${summary.slice(0, 599)}…` : summary,
      internalItems: collectInternalItems({
        internalMessages: rows(internal).map((r) => ({
          senderType: String(r.sender_type),
          isInternal: Boolean(r.is_internal),
          content: r.content,
          metadata: r.metadata,
          createdAt: r.created_at,
        })),
        callLogs: rows(calls).map((r) => ({ description: r.description, metadata: r.metadata, createdAt: r.created_at })),
        leadNotes: rows(notes).map((r) => ({ content: r.content, createdAt: r.created_at })),
        summarizedUntil: memory.last_updated,
      }),
      commitmentLines: buildOpenCommitmentsBlock(commitments, { withHeader: false }).split('\n').filter(Boolean).slice(0, 3),
    });
    return text.length > 1500 ? `${text.slice(0, 1499)}…` : text;
  }

  /** "7–9 PM": the two-hour window (org time) the customer wrote in most, from 4+ messages in 60 days. */
  async bestReplyWindow(orgId: string, leadId: string): Promise<string | null> {
    const tz = await loadOrgTimezone(this.db, orgId);
    const rows = (await this.db.execute(sql`
      SELECT extract(hour FROM m.created_at AT TIME ZONE ${tz})::int AS h, count(*)::int AS n
      FROM leads l
      JOIN messages m ON m.conversation_id = l.conversation_id
      WHERE l.organization_id = ${orgId} AND l.id = ${leadId}::uuid AND m.sender_type = 'customer'
        AND m.deleted_at IS NULL AND m.created_at > now() - interval '60 days'
      GROUP BY 1
    `)) as unknown as Array<{ h: number; n: number }>;
    return bestWindowLabel(rows);
  }
}
