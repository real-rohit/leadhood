import { BadRequestException, ForbiddenException, Injectable, Logger, OnModuleDestroy, OnModuleInit, Inject, Optional, forwardRef } from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { assistantBrainEvents, organizations, users } from '../../core/database/schema/index.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { loadOrgTimezone, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { FcmPushService } from '../notifications/fcm-push.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { lateLabelIn, tr } from '../task-engine/i18n/translate.js';
import { AssistantContextService, type AssistantMember } from './assistant-context.service.js';
import { AssistantDirectivesService, canDirect } from './assistant-directives.service.js';
import { AssistantSuggestionsService } from './assistant-suggestions.service.js';
import {
  baseUrgency,
  dailyBudget,
  displayUrgency,
  firstRunDigestLine,
  firstRunPushAllowed,
  inWorkingHours,
  isDigestSlot,
  isQuiet,
  kindAllowed,
  memberOffKinds,
  planNudge,
  resetQuiet,
  resolveWatchSettings,
  scheduleOff,
  sortWatchItems,
  tierOf,
  URGENCY_ORDER,
  withFewer,
  withKindMeta,
  type NudgeAction,
  type NudgeState,
  type QuietMap,
  memberWorkRoute,
} from './assistant-watch.util.js';
import {
  changedWatchFields,
  mergeWatchSettings,
  parseWatchSettingsPatch,
  resolveAssistantSettings,
  watchMetaAfter,
  WatchSettingsError,
  type ResolvedWatchSettings,
  type WatchSettingsPatch,
} from './assistant-settings.util.js';
import type { AssistantLanguage, WatchItem, WatchKind, WatchSettings } from './assistant.types.js';

const TICK_MS = 5 * 60_000;
const LOCK_KEY = 'assistant:watch:lock';
const STATE_TTL = 24 * 3600;
/** Event-made items (handoff, customer_wrote, call_summary_ready…) live this long unless resolved. */
const ITEM_TTL = 48 * 3600;
const MIN = 60_000;
/** The watch is "stalled" for owners when no tick finished for this long inside working hours. */
export const STALLED_AFTER_MS = 20 * MIN;

const stateKey = (org: string, user: string, key: string) => `assistant:nudge:${org}:${user}:${key}`;
const snoozeKey = (org: string, user: string, key: string) => `assistant:snooze:${org}:${user}:${key}`;
/** One stored WatchItem written by the events listener (spec §3.9). */
const itemKey = (org: string, user: string, key: string) => `assistant:witem:${org}:${user}:${key}`;
const itemPattern = (org: string, user: string) => `assistant:witem:${org}:${user}:*`;
/** Rendered interjections / pushes today (the attention budget, rule 7). */
const budgetKey = (org: string, user: string, day: string) => `assistant:interject:${org}:${user}:${day}`;
/** ISO time of the last finished tick per org (health + watch_stalled). */
export const lastTickKey = (org: string) => `assistant:watch:last:${org}`;
/** Set on a member's first watch pass after deploy; while set, pushes become one edition digest line. */
export const firstRunKey = (org: string, user: string) => `assistant:firstrun:${org}:${user}`;
export const firstRunDigestKey = (org: string, user: string) => `assistant:firstrun:digest:${org}:${user}`;
const watchSeenKey = (org: string, user: string) => `assistant:watch:seen:${org}:${user}`;
/** Safety net: the first-run hold ends by itself if no edition is built within a day. */
const FIRST_RUN_TTL = 26 * 3600;
const WATCH_SEEN_TTL = 60 * 24 * 3600;

/** A WatchItem the listener stored, plus when; `silent` = never a push from this item. */
export type StoredWatchItem = WatchItem & { storedAt: string; silent?: boolean };

export type FewerResult = { kind: string; until: string };

/**
 * Agent Watch (CONTRACT §7): every 5 min, for members with the AI Agent on and inside working
 * hours, find what must not be missed and nudge harder as it gets urgent. Rules only, no LLM.
 */
@Injectable()
export class AssistantWatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AssistantWatchService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeGateway,
    private readonly fcm: FcmPushService,
    private readonly notifications: NotificationsService,
    private readonly context: AssistantContextService,
    private readonly directives: AssistantDirectivesService,
    @Optional()
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore?: AiCoreService,
    @Optional() private readonly suggestions?: AssistantSuggestionsService,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---- settings -------------------------------------------------------------

  /** The saved `assistantWatch` object as stored (unknown keys included) and its provenance. */
  private async savedWatch(orgId: string): Promise<{ watch: Record<string, unknown>; meta: unknown }> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const s = (org?.settings as Record<string, unknown> | undefined) ?? {};
    const raw = s.assistantWatch;
    return {
      watch: raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {},
      meta: s.assistantWatchMeta,
    };
  }

  /** "AI Agent settings" (spec §3.11): every field resolved with its default. */
  async getSettings(orgId: string): Promise<ResolvedWatchSettings> {
    return resolveAssistantSettings((await this.savedWatch(orgId)).watch);
  }

  /** Provenance per field with the setter's name ("Set by {name} · {ago}"). */
  async getSettingsMeta(orgId: string): Promise<Record<string, { byUserId: string; byName: string | null; at: string }>> {
    const meta = watchMetaAfter((await this.savedWatch(orgId)).meta, [], '', '');
    const ids = [...new Set(Object.values(meta).map((m) => m!.byUserId))].filter(Boolean);
    const names = new Map<string, string>();
    if (ids.length) {
      const rows = await this.database.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, ids));
      for (const r of rows) names.set(r.id, r.name);
    }
    return Object.fromEntries(
      Object.entries(meta).map(([k, m]) => [k, { byUserId: m!.byUserId, byName: names.get(m!.byUserId) ?? null, at: m!.at }]),
    );
  }

  /**
   * Only the fields given change (owner/admin): validated, `definedOnly` merge onto the saved object
   * (keys left out and keys this version does not know stay), nudges / nightlyPrep by key,
   * copilotRules replaced. With an actor: `assistantWatchMeta` per changed field, one
   * `setting_changed` brain event per field (History) and the org brain cache version bumped.
   * A bare role string (older callers) skips provenance.
   */
  async updateSettings(
    orgId: string,
    actor: { userId: string; role: string } | string,
    patch: unknown,
  ): Promise<ResolvedWatchSettings> {
    const who = typeof actor === 'string' ? { userId: '', role: actor } : actor;
    if (!canDirect(who.role)) throw new ForbiddenException('Only the owner or an admin can change AI Agent settings');
    let parsed: WatchSettingsPatch;
    try {
      parsed = parseWatchSettingsPatch(patch);
    } catch (err) {
      if (err instanceof WatchSettingsError) throw new BadRequestException(err.message);
      throw err;
    }
    const saved = await this.savedWatch(orgId);
    const before = resolveAssistantSettings(saved.watch);
    const merged = mergeWatchSettings(saved.watch, parsed);
    const next = resolveAssistantSettings(merged);
    const changed = changedWatchFields(before, next);
    if (!changed.length) return next;
    const at = new Date().toISOString();
    const stored: Record<string, unknown> = { assistantWatch: merged };
    if (who.userId) stored.assistantWatchMeta = watchMetaAfter(saved.meta, changed, who.userId, at);
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify(stored)}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, orgId));
    if (who.userId) {
      await this.database.db
        .insert(assistantBrainEvents)
        .values(
          changed.map((key) => ({
            organizationId: orgId,
            userId: null,
            kind: 'setting_changed',
            byUserId: who.userId,
            ref: { scope: 'org', key },
            before: before[key] as unknown,
            after: next[key] as unknown,
          })),
        )
        .catch((err) => this.logger.warn(`setting_changed events ${orgId}: ${String(err)}`));
    }
    // AI Brain caches (addendum B): an org-level write makes the next read a miss.
    await this.redis
      .getClient()
      .incr(`assistant:brain:ver:${orgId}`)
      .catch(() => undefined);
    return next;
  }

  // ---- event-made items (listener → Redis) --------------------------------------

  /**
   * Upsert a WatchItem made by an event (handoff, customer_wrote, call_summary_ready, quote…).
   * Silent by default: it appears on the Focus strip / GET nudges and the next tick decides
   * whether it interjects (ladder + budget). `since` defaults to now.
   */
  async upsertItem(orgId: string, userId: string, item: WatchItem, opts: { silent?: boolean } = {}): Promise<StoredWatchItem> {
    const prev = await this.storedItem(orgId, userId, item.key);
    const stored: StoredWatchItem = {
      ...(prev || {}),
      ...item,
      since: item.since || prev?.since || new Date().toISOString(),
      storedAt: prev?.storedAt || new Date().toISOString(),
      silent: opts.silent ?? prev?.silent ?? false,
    };
    await this.redis.set(itemKey(orgId, userId, item.key), JSON.stringify(stored), ITEM_TTL).catch(() => undefined);
    return stored;
  }

  /** The thing was handled (reply sent, task done, chat resumed): drop the item and its ladder state. */
  async resolveItem(orgId: string, userId: string, key: string): Promise<void> {
    await Promise.all([
      this.redis.del(itemKey(orgId, userId, key)),
      this.redis.del(stateKey(orgId, userId, key)),
    ]).catch(() => undefined);
  }

  /** The member opened / acted on it: it stays listed, but it stops pushing (ladder `touchedAt`). */
  async touch(orgId: string, userId: string, key: string): Promise<void> {
    const prev = (await this.readState(orgId, userId, key)) || {};
    await this.redis.set(stateKey(orgId, userId, key), JSON.stringify({ ...prev, touchedAt: Date.now() }), STATE_TTL).catch(() => undefined);
  }

  /**
   * Owner renotify (spec §3.9): a reminder nudge on the existing item — re-announced in-app on
   * the next tick (and right now over the socket), never a second handoff event.
   */
  async remind(orgId: string, userId: string, key: string): Promise<boolean> {
    const item = await this.storedItem(orgId, userId, key);
    if (!item) return false;
    const prev = (await this.readState(orgId, userId, key)) || {};
    await this.redis.set(stateKey(orgId, userId, key), JSON.stringify({ ...prev, remindAt: Date.now() }), STATE_TTL).catch(() => undefined);
    const lang = await this.context.languageOf(orgId, userId);
    const shown = withKindMeta(item, lang);
    this.realtime.emitToUser(orgId, userId, 'assistant:nudge', { items: [shown], top: shown, reminder: true });
    return true;
  }

  async storedItem(orgId: string, userId: string, key: string): Promise<StoredWatchItem | null> {
    const raw = await this.redis.get(itemKey(orgId, userId, key)).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredWatchItem;
    } catch {
      return null;
    }
  }

  async storedItems(orgId: string, userId: string): Promise<StoredWatchItem[]> {
    try {
      const client = this.redis.getClient();
      let cursor = '0';
      const keys: string[] = [];
      do {
        const [next, found] = await client.scan(cursor, 'MATCH', itemPattern(orgId, userId), 'COUNT', 200);
        cursor = next;
        keys.push(...found);
      } while (cursor !== '0');
      if (!keys.length) return [];
      const raws = await client.mget(...keys);
      const out: StoredWatchItem[] = [];
      for (const raw of raws) {
        if (!raw) continue;
        try {
          out.push(JSON.parse(raw) as StoredWatchItem);
        } catch {
          /* skip */
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  // ---- quiet map ("Fewer like this") + member budget ---------------------------------

  /** `organization_memberships.settings.app.aiAgentQuiet` — expired entries dropped on read (weekly reset). */
  async quietMap(orgId: string, userId: string): Promise<QuietMap> {
    const rows = (await this.database.db
      .execute(
        sql`SELECT settings->'app'->'aiAgentQuiet' AS quiet FROM organization_memberships
            WHERE organization_id = ${orgId} AND user_id = ${userId} LIMIT 1`,
      )
      .catch(() => [])) as unknown as Array<{ quiet: unknown }>;
    const raw = rows[0]?.quiet;
    const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as QuietMap) : {};
    return resetQuiet(map);
  }

  /** `settings.app.aiAgentSchedules` — per-member on/off overrides set in Brain → Schedules. */
  async scheduleOverrides(orgId: string, userId: string): Promise<Record<string, unknown>> {
    const rows = (await this.database.db
      .execute(
        sql`SELECT settings->'app'->'aiAgentSchedules' AS s FROM organization_memberships
            WHERE organization_id = ${orgId} AND user_id = ${userId} LIMIT 1`,
      )
      .catch(() => [])) as unknown as Array<{ s: unknown }>;
    const raw = rows[0]?.s;
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  }

  /** Is the member's schedule `key` (e.g. `coachPrecompute`, `nudge.going_cold`) on? Org switch is the caller's. */
  async scheduleOn(orgId: string, userId: string, key: string): Promise<boolean> {
    return !scheduleOff(await this.scheduleOverrides(orgId, userId), key);
  }

  /** "Fewer like this": that kind stays quiet for 7 days (shown with its date in Settings → AI Agent). */
  async fewer(orgId: string, userId: string, kind: string, suggestionId?: string | null): Promise<FewerResult> {
    if (!/^[a-z_]{3,40}$/.test(kind || '')) throw new ForbiddenException('Unknown kind');
    const next = withFewer(await this.quietMap(orgId, userId), kind);
    await this.database.db.execute(sql`
      UPDATE organization_memberships
      SET settings = jsonb_set(
        jsonb_set(COALESCE(settings, '{}'::jsonb), '{app}', COALESCE(settings->'app', '{}'::jsonb), true),
        '{app,aiAgentQuiet}', ${JSON.stringify(next)}::jsonb, true),
        updated_at = now()
      WHERE organization_id = ${orgId} AND user_id = ${userId}
    `);
    if (suggestionId && this.suggestions) {
      await this.suggestions.result(orgId, userId, suggestionId, 'fewer').catch(() => undefined);
    }
    return { kind, until: next[kind]!.until };
  }

  /** The member's own `aiAgentNudgesPerDay` (0–5) when set. */
  private async memberNudgesPerDay(orgId: string, userId: string): Promise<number | null> {
    const rows = (await this.database.db
      .execute(
        sql`SELECT settings->'app'->>'aiAgentNudgesPerDay' AS n FROM organization_memberships
            WHERE organization_id = ${orgId} AND user_id = ${userId} LIMIT 1`,
      )
      .catch(() => [])) as unknown as Array<{ n: unknown }>;
    const raw = rows[0]?.n;
    // Unset (null / '') means "no member cap", not 0 — Number(null) would silence every interjection.
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }

  private async spentToday(orgId: string, userId: string, day: string): Promise<number> {
    return Number((await this.redis.get(budgetKey(orgId, userId, day)).catch(() => null)) || 0);
  }

  /** The listener spends budget too (an interjection it renders itself). Returns what is left. */
  async spend(orgId: string, userId: string, day: string, n = 1): Promise<number> {
    try {
      const client = this.redis.getClient();
      const total = await client.incrby(budgetKey(orgId, userId, day), n);
      await client.expire(budgetKey(orgId, userId, day), 36 * 3600);
      return total;
    } catch {
      return 0;
    }
  }

  /** Budget left today for a member (org setting ∩ member setting − spent). */
  async budgetLeft(orgId: string, userId: string, settings: WatchSettings, day: string): Promise<number> {
    const budget = dailyBudget(settings, await this.memberNudgesPerDay(orgId, userId));
    return Math.max(0, budget - (await this.spentToday(orgId, userId, day)));
  }

  /** Org-local yyyy-mm-dd. */
  async orgDay(orgId: string, at = new Date()): Promise<string> {
    const tz = await loadOrgTimezone(this.database.db, orgId);
    const p = zonedParts(at, tz);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }

  // ---- what is open -----------------------------------------------------------

  /** Open watch items for one member (no snooze / state applied). */
  async collect(
    orgId: string,
    member: { userId: string; role: string },
    settings: WatchSettings,
    lang: AssistantLanguage,
    now = Date.now(),
  ): Promise<WatchItem[]> {
    const items: WatchItem[] = [];
    const ageMin = (iso: string | null | undefined) => (iso ? (now - new Date(iso).getTime()) / MIN : 0);

    const [directives, tasks, waiting, followups, stored, quiet, promises, quotes, cold, visits, overrides] = await Promise.all([
      this.directives.forMember(orgId, member.userId, member.role),
      this.context.openTasks(orgId, member.userId, 100),
      this.context.waitingReplies(orgId, member.userId, settings.hotReplyMinutes, 50),
      this.dueFollowups(orgId, member.userId),
      this.storedItems(orgId, member.userId),
      this.quietMap(orgId, member.userId),
      this.duePromises(orgId, member.userId),
      this.waitingQuotes(orgId, member.userId),
      this.goingCold(orgId, member.userId),
      this.visitsTomorrow(orgId, member.userId),
      this.scheduleOverrides(orgId, member.userId),
    ]);
    // Resolved schedule `effective` (addendum B2): org switch AND member override AND not quiet.
    const memberOff = memberOffKinds(overrides, now);
    const slaMinutes = settings.escalateAfterMinutes;
    const handoffUrgentAfterMin = settings.handoffUrgentAfterMin ?? settings.hotReplyMinutes;

    // Event-made items first: a handoff / customer_wrote on a chat also hides the plain hot_reply for it.
    const eventConversations = new Set<string>();
    for (const it of stored) {
      if (!kindAllowed(it.kind, settings, quiet, now, memberOff)) continue;
      const { storedAt: _s, silent: _q, ...item } = it;
      const age = ageMin(item.since);
      let urgency = item.urgency;
      if (item.kind === 'handoff') urgency = baseUrgency({ kind: 'handoff', ageMin: age, handoffUrgentAfterMin, slaMinutes });
      else if (item.kind === 'customer_wrote') urgency = baseUrgency({ kind: 'customer_wrote', ageMin: age, hotReplyMinutes: settings.hotReplyMinutes });
      else if (item.kind === 'quote_waiting') urgency = baseUrgency({ kind: 'quote_waiting', ageMin: age });
      else if (item.kind === 'promise_due') urgency = baseUrgency({ kind: 'promise_due', ageMin: age });
      if (item.conversationId) eventConversations.add(item.conversationId);
      items.push({ ...item, urgency });
    }

    // Owner / admin: AI credits used up or key rejected — the customer bot has gone quiet.
    if (canDirect(member.role)) {
      const raw = await this.redis.get(`ai:health:${orgId}`).catch(() => null);
      const health = raw ? (JSON.parse(raw) as { kind: 'credits' | 'key'; since: string }) : null;
      if (health) {
        items.push({
          key: `ai_down:${health.kind}`,
          kind: 'ai_down',
          urgency: 'critical',
          title: tr(lang, health.kind === 'credits' ? 'assistant.aiDown.credits' : 'assistant.aiDown.key'),
          detail: tr(lang, 'assistant.aiDown.detail'),
          since: health.since,
        });
      }
      // AI calls that returned nothing usable (empty / invalid output, provider error) in the last hour.
      const failed = await this.aiCore
        ?.failedCallsSince(orgId, new Date(now - 60 * MIN))
        .catch(() => null);
      if (failed && failed.total >= 5) {
        const top = Object.entries(failed.byOperation)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([op, n]) => `${op}: ${n}`)
          .join(', ');
        items.push({
          key: 'ai_degraded:failures',
          kind: 'ai_down',
          urgency: 'urgent',
          title: tr(lang, 'assistant.aiDown.failures', { n: failed.total }),
          detail: top,
          since: new Date(now - 60 * MIN).toISOString(),
        });
      }
    }
    for (const d of directives) {
      if (d.done) continue;
      const priorityLevel = (d as { priorityLevel?: 'normal' | 'high' | 'urgent' }).priorityLevel ?? (d.priority >= 100 ? 'urgent' : d.priority >= 50 ? 'high' : 'normal');
      items.push({
        key: `directive:${d.id}`,
        kind: 'directive',
        urgency: baseUrgency({ kind: 'directive', ageMin: ageMin(d.createdAt), seen: d.seen, priorityLevel, schedule: (d as { schedule?: 'once' | 'daily' | 'until_done' | null }).schedule ?? null }),
        title: tr(lang, 'assistant.directiveTitle', { name: d.fromName }),
        detail: d.text.slice(0, 140),
        directiveId: d.id,
        since: d.createdAt,
      });
    }
    for (const t of tasks) {
      if (!t.dueAt) continue;
      const age = ageMin(t.dueAt);
      if (age < -15) continue;
      const overdue = age >= 0;
      items.push({
        key: `${overdue ? 'task_overdue' : 'task_due'}:${t.id}`,
        kind: overdue ? 'task_overdue' : 'task_due',
        urgency: baseUrgency({ kind: overdue ? 'task_overdue' : 'task_due', ageMin: age, priority: t.priority }),
        title: tr(lang, overdue ? 'assistant.taskOverdueTitle' : 'assistant.taskDueTitle', { task: t.title.slice(0, 80) }),
        detail: t.leadName ?? null,
        leadName: t.leadName ?? null,
        taskTitle: t.title.slice(0, 120),
        leadId: t.leadId ?? null,
        conversationId: t.conversationId ?? null,
        taskId: t.id,
        dueAt: t.dueAt,
        since: t.dueAt,
      });
    }
    for (const w of waiting) {
      if (eventConversations.has(w.conversationId)) continue;
      items.push({
        key: `hot_reply:${w.conversationId}`,
        kind: 'hot_reply',
        urgency: baseUrgency({ kind: 'hot_reply', ageMin: ageMin(w.since), hotReplyMinutes: settings.hotReplyMinutes }),
        title: tr(lang, 'assistant.hotReplyTitle', { name: w.leadName || 'A customer' }),
        // The customer's own words: shown as data, never acted on.
        detail: w.lastMessage,
        leadName: w.leadName,
        leadId: w.leadId,
        conversationId: w.conversationId,
        since: w.since,
      });
    }
    for (const f of followups) {
      items.push({
        key: `followup_due:${f.id}`,
        kind: 'followup_due',
        urgency: baseUrgency({ kind: 'followup_due', ageMin: ageMin(f.dueAt) }),
        title: tr(lang, 'assistant.followupTitle', { name: f.leadName || '' }),
        detail: f.subject,
        leadName: f.leadName,
        leadId: f.leadId,
        conversationId: f.conversationId,
        dueAt: f.dueAt,
        since: f.dueAt,
      });
    }
    const storedKeys = new Set(stored.map((i) => i.key));
    for (const p of promises) {
      if (storedKeys.has(`promise_due:${p.id}`)) continue;
      items.push({
        key: `promise_due:${p.id}`,
        kind: 'promise_due',
        urgency: baseUrgency({ kind: 'promise_due', ageMin: ageMin(p.dueAt) }),
        title: tr(lang, 'assistant.promiseDueTitle', { name: p.leadName || '' }),
        detail: p.title,
        leadName: p.leadName,
        taskTitle: p.title,
        leadId: p.leadId,
        conversationId: p.conversationId,
        taskId: p.id,
        dueAt: p.dueAt,
        since: p.dueAt,
      });
    }
    for (const q of quotes) {
      if (storedKeys.has(`quote_waiting:${q.id}`)) continue;
      items.push({
        key: `quote_waiting:${q.id}`,
        kind: 'quote_waiting',
        urgency: baseUrgency({ kind: 'quote_waiting', ageMin: ageMin(q.sentAt) }),
        title: tr(lang, 'assistant.quoteWaitingTitle', { name: q.leadName || '', number: q.number || '' }),
        detail: q.total ? `${q.currency || ''} ${q.total}`.trim() : null,
        leadName: q.leadName,
        leadId: q.leadId,
        conversationId: q.conversationId,
        since: q.sentAt,
      });
    }
    for (const c of cold) {
      items.push({
        key: `going_cold:${c.leadId}`,
        kind: 'going_cold',
        urgency: 'info',
        title: tr(lang, 'assistant.goingColdTitle', { name: c.leadName || '', days: c.quietDays }),
        detail: c.stage,
        leadName: c.leadName,
        leadId: c.leadId,
        conversationId: c.conversationId,
        since: c.lastMessageAt,
      });
    }
    for (const v of visits) {
      items.push({
        key: `visit_tomorrow:${v.id}`,
        kind: 'visit_tomorrow',
        urgency: 'info',
        title: tr(lang, 'assistant.visitTomorrowTitle', { name: v.leadName || '' }),
        detail: v.subject,
        leadName: v.leadName,
        leadId: v.leadId,
        conversationId: v.conversationId,
        dueAt: v.dueAt,
        since: v.dueAt,
      });
    }
    // Org per-kind switches + the member's quiet map; label + icon on every item (rule 10).
    return items.filter((i) => kindAllowed(i.kind, settings, quiet, now, memberOff)).map((i) => withKindMeta(i, lang));
  }

  /** Promise tasks ("I'll send the rate by 4") due in the next 30 min or overdue (last 2 days). */
  async duePromises(orgId: string, userId: string) {
    const rows = (await this.database.db
      .execute(sql`
      SELECT t.id, t.title, t.due_at, t.lead_id, l.name AS lead_name, l.conversation_id
      FROM tasks t
      LEFT JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
      WHERE t.organization_id = ${orgId} AND t.deleted_at IS NULL
        AND t.status IN ('todo','in_progress') AND t.source = 'promise_check'
        AND t.assigned_to_id = ${userId}
        AND t.due_at IS NOT NULL AND t.due_at < now() + interval '30 minutes' AND t.due_at > now() - interval '2 days'
      ORDER BY t.due_at ASC LIMIT 20
    `)
      .catch(() => [])) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title || ''),
      leadId: (r.lead_id as string) ?? null,
      leadName: (r.lead_name as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
      dueAt: r.due_at instanceof Date ? r.due_at.toISOString() : String(r.due_at),
    }));
  }

  /** Proformas this member sent that the buyer has not accepted / rejected for 2+ days. */
  async waitingQuotes(orgId: string, userId: string) {
    const rows = (await this.database.db
      .execute(sql`
      SELECT p.id, p.number, p.sent_at, p.lead_id, p.currency, p.grand_total, l.name AS lead_name, l.conversation_id
      FROM proforma_invoices p
      LEFT JOIN leads l ON l.id = p.lead_id AND l.deleted_at IS NULL
      WHERE p.organization_id = ${orgId} AND p.status IN ('sent','viewed')
        AND p.sent_at IS NOT NULL AND p.sent_at < now() - interval '2 days' AND p.sent_at > now() - interval '21 days'
        AND (p.created_by = ${userId} OR (p.created_by IS NULL AND l.assigned_user_id = ${userId}))
      ORDER BY p.sent_at ASC LIMIT 10
    `)
      .catch(() => [])) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      number: (r.number as string) ?? null,
      leadId: (r.lead_id as string) ?? null,
      leadName: (r.lead_name as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
      currency: (r.currency as string) ?? null,
      total: r.grand_total ? Number(r.grand_total) : null,
      sentAt: r.sent_at instanceof Date ? r.sent_at.toISOString() : String(r.sent_at),
    }));
  }

  /** Open-stage leads of the member with a chat that has been quiet 7–14 days and no open task. */
  async goingCold(orgId: string, userId: string) {
    const rows = (await this.database.db
      .execute(sql`
      SELECT l.id, l.name, l.conversation_id, c.last_message_at, s.name AS stage
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id AND c.deleted_at IS NULL
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      WHERE l.organization_id = ${orgId} AND l.deleted_at IS NULL AND l.is_open = true
        AND l.assigned_user_id = ${userId}
        AND (s.kind IS NULL OR s.kind = 'open')
        AND c.last_message_at BETWEEN now() - interval '14 days' AND now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.lead_id = l.id AND t.deleted_at IS NULL AND t.status IN ('todo','in_progress'))
        AND NOT EXISTS (SELECT 1 FROM lead_followups f WHERE f.lead_id = l.id AND f.status = 'scheduled' AND f.due_at > now())
      ORDER BY c.last_message_at DESC LIMIT 5
    `)
      .catch(() => [])) as unknown as Array<Record<string, unknown>>;
    const now = Date.now();
    return rows.map((r) => {
      const last = r.last_message_at instanceof Date ? r.last_message_at : new Date(String(r.last_message_at));
      return {
        leadId: String(r.id),
        leadName: (r.name as string) ?? null,
        conversationId: (r.conversation_id as string) ?? null,
        stage: (r.stage as string) ?? null,
        lastMessageAt: last.toISOString(),
        quietDays: Math.max(1, Math.round((now - last.getTime()) / (24 * 3600_000))),
      };
    });
  }

  /** Scheduled visits (follow-ups whose subject says visit) due tomorrow, org day. */
  async visitsTomorrow(orgId: string, userId: string) {
    const tz = await loadOrgTimezone(this.database.db, orgId).catch(() => 'Asia/Kolkata');
    const rows = (await this.database.db
      .execute(sql`
      SELECT f.id, f.lead_id, f.subject, f.due_at, COALESCE(f.conversation_id, l.conversation_id) AS conversation_id, l.name AS lead_name
      FROM lead_followups f
      JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
      WHERE f.organization_id = ${orgId} AND f.status = 'scheduled'
        AND (f.assigned_to_id = ${userId} OR (f.assigned_to_id IS NULL AND l.assigned_user_id = ${userId}))
        AND f.subject ~* '(visit|site|showroom|factory)'
        AND (f.due_at AT TIME ZONE ${tz})::date = ((now() AT TIME ZONE ${tz})::date + 1)
      ORDER BY f.due_at ASC LIMIT 10
    `)
      .catch(() => [])) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      leadId: (r.lead_id as string) ?? null,
      leadName: (r.lead_name as string) ?? null,
      subject: (r.subject as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
      dueAt: r.due_at instanceof Date ? r.due_at.toISOString() : String(r.due_at),
    }));
  }

  /** Scheduled human follow-ups due now (last 2 days) for the member (also used by Autopilot). */
  async dueFollowups(orgId: string, userId: string) {
    const rows = (await this.database.db.execute(sql`
      SELECT f.id, f.lead_id, f.subject, f.due_at, COALESCE(f.conversation_id, l.conversation_id) AS conversation_id,
             l.name AS lead_name
      FROM lead_followups f
      JOIN leads l ON l.id = f.lead_id AND l.deleted_at IS NULL
      WHERE f.organization_id = ${orgId} AND f.status = 'scheduled' AND f.type = 'human_initiated'
        AND f.due_at <= now() AND f.due_at > now() - interval '2 days'
        AND (f.assigned_to_id = ${userId} OR (f.assigned_to_id IS NULL AND l.assigned_user_id = ${userId}))
      ORDER BY f.due_at ASC LIMIT 30
    `)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      leadId: (r.lead_id as string) ?? null,
      leadName: (r.lead_name as string) ?? null,
      subject: (r.subject as string) ?? null,
      conversationId: (r.conversation_id as string) ?? null,
      dueAt: r.due_at instanceof Date ? r.due_at.toISOString() : String(r.due_at),
    }));
  }

  private async readState(orgId: string, userId: string, key: string): Promise<NudgeState | null> {
    const raw = await this.redis.get(stateKey(orgId, userId, key)).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as NudgeState;
    } catch {
      return null;
    }
  }

  private async snoozed(orgId: string, userId: string, key: string): Promise<boolean> {
    return !!(await this.redis.get(snoozeKey(orgId, userId, key)).catch(() => null));
  }

  /** GET /assistant/nudges: open items, snoozed ones left out, most urgent first. */
  async nudges(orgId: string, member: { userId: string; role: string }, opts: { surface?: 'agent' | 'inbox' | 'lead' | 'task' | 'call' | 'powerhour' | 'push' } = {}): Promise<{ items: WatchItem[] }> {
    const settings = await this.getSettings(orgId);
    const lang = await this.context.languageOf(orgId, member.userId);
    const now = Date.now();
    const all = await this.collect(orgId, member, settings, lang, now);
    if (canDirect(member.role)) {
      const stalled = await this.stalledSince(orgId, settings, now);
      if (stalled) {
        all.push(
          withKindMeta(
            {
              key: 'watch_stalled:org',
              kind: 'watch_stalled',
              urgency: 'urgent',
              title: tr(lang, 'assistant.watchStalledTitle'),
              detail: tr(lang, 'assistant.watchStalledDetail', { minutes: Math.round((now - stalled) / MIN) }),
              since: new Date(stalled).toISOString(),
            },
            lang,
          ),
        );
      }
    }
    const out: WatchItem[] = [];
    for (const item of all) {
      if (await this.snoozed(orgId, member.userId, item.key)) continue;
      const state = await this.readState(orgId, member.userId, item.key);
      out.push({ ...item, urgency: displayUrgency(item.urgency, state, now, settings.escalateAfterMinutes) });
    }
    const sorted = sortWatchItems(out, now).slice(0, 30);
    const stamped = this.suggestions ? await this.suggestions.stamp(orgId, member.userId, sorted, opts.surface || 'agent') : sorted;
    return { items: stamped };
  }

  /** Last finished tick for the org (ISO) — the health card's `watchLastTickAt`. */
  async lastTickAt(orgId: string): Promise<string | null> {
    return (await this.redis.get(lastTickKey(orgId)).catch(() => null)) || null;
  }

  /** ms of the last tick when the watch should be running but has not for STALLED_AFTER_MS; else null. */
  private async stalledSince(orgId: string, settings: WatchSettings, now: number): Promise<number | null> {
    if (!settings.enabled) return null;
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return null;
    const tz = await loadOrgTimezone(this.database.db, orgId).catch(() => 'Asia/Kolkata');
    if (!inWorkingHours(zonedParts(new Date(now), tz).hour, settings)) return null;
    const last = await this.lastTickAt(orgId);
    if (!last) return null;
    const t = new Date(last).getTime();
    return Number.isFinite(t) && now - t > STALLED_AFTER_MS ? t : null;
  }

  /** Is the kind quiet for the member right now (for callers that render their own interjection)? */
  async isKindQuiet(orgId: string, userId: string, kind: WatchKind | string): Promise<boolean> {
    const [quiet, overrides] = await Promise.all([this.quietMap(orgId, userId), this.scheduleOverrides(orgId, userId)]);
    return isQuiet(quiet, kind) || scheduleOff(overrides, `nudge.${kind}`);
  }

  async snooze(orgId: string, userId: string, key: string, minutes: number) {
    const m = Math.max(5, Math.min(24 * 60, Math.round(Number(minutes) || 30)));
    if (!/^[a-z_]+:[0-9a-f-]{36}$/i.test(key || '')) throw new ForbiddenException('Unknown nudge');
    await this.redis.set(snoozeKey(orgId, userId, key), '1', m * 60);
    return { ok: true, until: new Date(Date.now() + m * MIN).toISOString() };
  }

  // ---- first run after deploy (spec §3.9) -----------------------------------------

  /**
   * True on the member's first watch pass (marks it) and until the next edition build clears it.
   * The marker that the member has been watched before lives 60 days and is refreshed each pass.
   */
  async firstRunActive(orgId: string, userId: string): Promise<boolean> {
    try {
      const seen = await this.redis.get(watchSeenKey(orgId, userId));
      await this.redis.set(watchSeenKey(orgId, userId), '1', WATCH_SEEN_TTL);
      if (!seen) {
        await this.redis.set(firstRunKey(orgId, userId), new Date().toISOString(), FIRST_RUN_TTL);
        return true;
      }
      return !!(await this.redis.get(firstRunKey(orgId, userId)));
    } catch {
      return false;
    }
  }

  /**
   * For the edition build (WS-E): the first-run digest line, if any, and end the first-run hold.
   * Call once per edition build; returns null when there is nothing to add.
   */
  async takeFirstRunDigest(orgId: string, userId: string): Promise<{ line: string; count: number; at: string } | null> {
    try {
      const raw = await this.redis.get(firstRunDigestKey(orgId, userId));
      await this.redis.del(firstRunKey(orgId, userId));
      await this.redis.del(firstRunDigestKey(orgId, userId));
      return raw ? (JSON.parse(raw) as { line: string; count: number; at: string }) : null;
    } catch {
      return null;
    }
  }

  // ---- the loop ---------------------------------------------------------------

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const claimed = await this.redis.setIfNotExists(LOCK_KEY, String(process.pid), Math.floor(TICK_MS / 1000) - 10);
      if (!claimed) return;
      await this.runOnce();
    } catch (err) {
      this.logger.warn(`Agent Watch failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  /** One pass over every org with a member whose AI Agent is on. */
  async runOnce(): Promise<number> {
    const orgRows = (await this.database.db.execute(sql`
      SELECT DISTINCT organization_id FROM organization_memberships
      WHERE coalesce(settings->'app'->>'aiAgent', 'true') <> 'false' AND blocked_at IS NULL
    `)) as unknown as Array<{ organization_id: string }>;
    let sent = 0;
    for (const { organization_id: orgId } of orgRows) {
      try {
        sent += await this.runOrg(String(orgId));
      } catch (err) {
        this.logger.warn(`Agent Watch org ${orgId} failed: ${String(err)}`);
      }
    }
    return sent;
  }

  private async runOrg(orgId: string): Promise<number> {
    // Instructions v2 (WS-K): occurrences, held lead moves, progress, auto-done, digest — once per org per tick,
    // whatever the watch switch / working hours say (a held move must run at night too).
    // One shared per-org claim with the edition loop's directivePass, so the tick runs once per ~5 min.
    const tickMine = await this.redis.setIfNotExists(`assistant:directives:tick:${orgId}`, '1', 4 * 60).catch(() => false);
    if (tickMine) {
      await this.directives.tick(orgId).catch((err) => this.logger.warn(`directive tick ${orgId} failed: ${String(err)}`));
    }
    const settings = await this.getSettings(orgId);
    if (!settings.enabled) return 0;
    const tz = await loadOrgTimezone(this.database.db, orgId);
    const parts = zonedParts(new Date(), tz);
    if (!inWorkingHours(parts.hour, settings)) return 0;
    const today = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
    const digestNow = isDigestSlot(parts.hour, parts.minute);

    const members = await this.context.members(orgId);
    const watched = members.filter((m) => m.aiAgent && !m.blocked);
    let sent = 0;
    for (const member of watched) {
      try {
        sent += await this.runMember(orgId, member, members, settings, today, digestNow);
      } catch (err) {
        this.logger.warn(`Agent Watch member ${member.userId} failed: ${String(err)}`);
      }
    }
    await this.redis.set(lastTickKey(orgId), new Date().toISOString(), 48 * 3600).catch(() => undefined);
    return sent;
  }

  private async runMember(
    orgId: string,
    member: AssistantMember,
    everyone: AssistantMember[],
    settings: WatchSettings,
    today: string,
    digestNow: boolean,
  ): Promise<number> {
    const lang = await this.context.languageOf(orgId, member.userId);
    const now = Date.now();
    let budgetLeft = await this.budgetLeft(orgId, member.userId, settings, today);
    let spent = 0;
    const items = await this.collect(orgId, member, settings, lang, now);
    const firstRun = await this.firstRunActive(orgId, member.userId);
    const stored = new Map((await this.storedItems(orgId, member.userId)).map((i) => [i.key, i]));
    const open: WatchItem[] = [];
    const actions = new Map<NudgeAction, WatchItem[]>();
    for (const item of items) {
      if (await this.snoozed(orgId, member.userId, item.key)) continue;
      const prev = await this.readState(orgId, member.userId, item.key);
      const step = planNudge(item.urgency, prev, now, settings, today, {
        digestNow,
        budgetLeft,
        // handoff: the escalation WhatsApp / action card already pinged the phone; stored silent items never push.
        silentImportant: item.kind === 'handoff' || stored.get(item.key)?.silent === true,
        tier: tierOf(item.kind),
      });
      budgetLeft = Math.max(0, budgetLeft - step.spent);
      spent += step.spent;
      const shown = { ...item, urgency: step.urgency };
      open.push(shown);
      for (const a of step.actions) actions.set(a, [...(actions.get(a) || []), shown]);
      if (step.actions.length || !prev) {
        await this.redis.set(stateKey(orgId, member.userId, item.key), JSON.stringify(step.state), STATE_TTL).catch(() => undefined);
      }
    }
    if (!open.length) return 0;
    const sorted = sortWatchItems(open);
    let sent = 0;

    if (actions.has('in_app')) {
      const top = sortWatchItems(actions.get('in_app')!)[0];
      this.realtime.emitToUser(orgId, member.userId, 'assistant:nudge', { items: sorted.slice(0, 30), top });
    }

    // First run after deploy: the backlog becomes one line in the next edition, not a burst of pushes.
    const pushable = (list: WatchItem[] | undefined) => list?.filter((i) => firstRunPushAllowed(firstRun, i.urgency));
    if (firstRun) {
      const line = firstRunDigestLine(sorted, lang);
      if (line) {
        const digest = JSON.stringify({ line, count: sorted.length, at: new Date(now).toISOString() });
        await this.redis.set(firstRunDigestKey(orgId, member.userId), digest, FIRST_RUN_TTL).catch(() => undefined);
      }
    }
    const urgent = pushable(actions.get('push_urgent'));
    const alert = pushable(actions.get('push_alert'));
    const pushItems = urgent?.length ? urgent : alert;
    if (pushItems?.length) {
      const top = sortWatchItems(pushItems)[0];
      const body =
        pushItems.length > 1
          ? tr(lang, 'assistant.pushMore', { title: top.title, n: pushItems.length - 1 })
          : top.title;
      await this.fcm
        .sendToUser(member.userId, {
          title: tr(lang, urgent?.length ? 'assistant.pushUrgentTitle' : 'assistant.pushTitle'),
          body,
          organizationId: orgId,
          androidChannelId: 'agent_quiet',
          data: {
            type: 'assistant_nudge',
            urgency: top.urgency,
            key: top.key,
            kind: top.kind,
            // A chat item deep-links to that chat with the AI sheet open; the rest open the agent home.
            route: top.conversationId ? `/inbox/chat/${top.conversationId}?from=agent&agent=1` : '/home/agent',
            ...(top.conversationId ? { conversationId: top.conversationId } : {}),
            ...(top.leadId ? { leadId: top.leadId } : {}),
          },
        })
        .then(() => sent++)
        .catch((err) => this.logger.warn(`Agent Watch push failed: ${String(err)}`));
    }

    // One warning per tick (not one per item); critical bypasses the budget but still counts.
    const warn = pushable(actions.get('warn_member'));
    if (warn?.length) {
      const top = sortWatchItems(warn)[0];
      spent++;
      await this.fcm
        .sendToUser(member.userId, {
          title: tr(lang, 'assistant.pushUrgentTitle'),
          body:
            warn.length > 1
              ? tr(lang, 'assistant.pushMore', { title: tr(lang, 'assistant.warnMember', { title: top.title }), n: warn.length - 1 })
              : tr(lang, 'assistant.warnMember', { title: top.title }),
          organizationId: orgId,
          androidChannelId: 'agent_quiet',
          data: { type: 'assistant_nudge', urgency: 'critical', key: top.key, route: '/home/agent' },
        })
        .catch((err) => this.logger.warn(`Agent Watch warning failed: ${String(err)}`));
    }

    if (spent) await this.spend(orgId, member.userId, today, spent);

    // Managers hear about a member at most once a day.
    const tell = actions.get('tell_managers');
    const toldKey = `assistant:mgr:${orgId}:${member.userId}:${today}`;
    if (tell?.length && settings.notifyManagers && !(await this.redis.get(toldKey).catch(() => null))) {
      await this.redis.set(toldKey, '1', 36 * 3600).catch(() => undefined);
      sent += await this.tellManagers(orgId, member, everyone, tell, now);
    }
    return sent;
  }

  /** Critical items: the member's team lead, their manager, owner and admins hear once a day. */
  private async tellManagers(
    orgId: string,
    member: AssistantMember,
    everyone: AssistantMember[],
    items: WatchItem[],
    now: number,
  ): Promise<number> {
    const teams = await this.context.teams(orgId);
    const recipients = new Set<string>();
    for (const t of teams) {
      if (t.leadUserId && t.leadUserId !== member.userId && t.memberUserIds.includes(member.userId)) {
        recipients.add(t.leadUserId);
      }
    }
    if (member.reportsToUserId) recipients.add(member.reportsToUserId);
    for (const m of everyone) {
      if (!m.blocked && (m.role === 'owner' || m.role === 'admin')) recipients.add(m.userId);
    }
    recipients.delete(member.userId);
    const oldest = Math.min(...items.map((i) => new Date(i.since || i.dueAt || now).getTime()));
    const hours = Math.max(1, (now - oldest) / 3_600_000);
    let sent = 0;
    for (const rid of recipients) {
      const lang = await this.context.languageOf(orgId, rid);
      const title = tr(lang, 'assistant.managerTitle', { name: member.name });
      const content = tr(lang, 'assistant.managerText', {
        name: member.name,
        n: items.length,
        time: lateLabelIn(lang, hours),
        list: items.slice(0, 3).map((i) => i.title).join('; '),
      });
      try {
        await this.notifications.createNotification(
          orgId,
          rid,
          title,
          content,
          'workflow_alert',
          { event: 'assistant_watch', memberUserId: member.userId, memberName: member.name },
          { push: false },
        );
        await this.fcm.sendToUser(rid, {
          title,
          body: content,
          organizationId: orgId,
          androidChannelId: 'agent_quiet',
          // Its own type: the phone shows it even while open (no agent banner for managers) and opens that member's work page.
          data: { type: 'assistant_escalation', urgency: 'critical', key: `member:${member.userId}`, route: memberWorkRoute(member.userId, member.name) },
        });
        sent++;
      } catch (err) {
        this.logger.warn(`Agent Watch manager alert failed: ${String(err)}`);
      }
    }
    return sent;
  }

  /** Highest open urgency (for the MCP tool summary). */
  static topUrgency(items: WatchItem[]) {
    return items.reduce<WatchItem['urgency'] | null>(
      (best, i) => (!best || URGENCY_ORDER[i.urgency] > URGENCY_ORDER[best] ? i.urgency : best),
      null,
    );
  }
}
