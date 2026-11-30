import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { assistantMemories, organizationMemberships, organizations } from '../../core/database/schema/index.js';
import { parseMembershipSettings, patchMembershipSettings } from '../../shared/utils/membership-settings.util.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantHealthService } from './assistant-health.service.js';
import { AssistantMemoryService } from './assistant-memory.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import { AssistantBrainCache } from './assistant-brain-cache.util.js';
import { readBrainOrgSettings, writeBrainEvent } from './assistant-brain-events.util.js';
import { assertBrainAccess, brainRoleKind, brainVisibleSet, managerSetOf } from './assistant-brain.guard.js';
import { NUDGE_KINDS, resolveSchedules, scheduleCounts, scheduleWritePath } from './assistant-schedules.registry.js';
import type { BrainTeamRow, ScheduleRow, WatchSettings } from './assistant.types.js';
import type { WatchSettingsPatch } from './assistant-settings.util.js';

type Viewer = { organizationId: string; userId: string; role: string };

const UUID = /^[0-9a-f-]{36}$/i;
const QUIET_MAX_MS = 7 * 24 * 3600_000;
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Brain page glue (addendum B): the team strip, Schedules & automations with provenance, and the
 * schedule toggles over exactly three write paths (org watch settings / member override / member
 * self, plus the agent's 7-day quiet). Zero LLM.
 */
@Injectable()
export class AssistantBrainService {
  private readonly cache: AssistantBrainCache;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly memory: AssistantMemoryService,
    private readonly watch: AssistantWatchService,
    private readonly health: AssistantHealthService,
  ) {
    this.cache = new AssistantBrainCache(redis);
  }

  private get db() {
    return this.database.db;
  }

  private async access(viewer: Viewer) {
    const [members, teams] = await Promise.all([this.context.members(viewer.organizationId), this.context.teams(viewer.organizationId)]);
    const visible = brainVisibleSet(viewer, members, teams);
    const set = brainRoleKind(viewer.role) === 'manager' ? managerSetOf(viewer.userId, members, teams) : null;
    return { members, teams, visible, set };
  }

  private async memberApp(orgId: string, userId: string): Promise<{ app: Record<string, unknown>; meta: Record<string, { byUserId: string; at: string } | undefined> }> {
    const [row] = await this.db
      .select({ settings: organizationMemberships.settings })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, orgId), eq(organizationMemberships.userId, userId)))
      .limit(1);
    const app = rec(parseMembershipSettings(row?.settings).app);
    return { app, meta: rec(app.aiAgentMeta) as Record<string, { byUserId: string; at: string } | undefined> };
  }

  private async orgRaw(orgId: string) {
    const [org] = await this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return (org?.settings || {}) as Record<string, any>;
  }

  private async runtimeFor(orgId: string, userId: string, viewerUserId: string) {
    const [tz, lang, lastTick, memRow] = await Promise.all([
      loadOrgTimezone(this.db, orgId),
      this.context.languageOf(orgId, viewerUserId),
      this.redis.get(`assistant:watch:last:${orgId}`).catch(() => null),
      this.db.select({ until: assistantMemories.summarizedUntil }).from(assistantMemories).where(and(eq(assistantMemories.organizationId, orgId), eq(assistantMemories.userId, userId))).limit(1),
    ]);
    return { tz, lang, lastTick, summarizedUntil: memRow[0]?.until?.toISOString() ?? null };
  }

  private async rowsFor(orgId: string, userId: string, viewer: Viewer, inSet: boolean): Promise<{ rows: ScheduleRow[]; timezone: string; now: string }> {
    const [org, raw, member, rt] = await Promise.all([this.watch.getSettings(orgId), this.orgRaw(orgId), this.memberApp(orgId, userId), this.runtimeFor(orgId, userId, viewer.userId)]);
    const settings = { ...org, ...(rec(raw.assistantWatch) as Partial<WatchSettings>) } as WatchSettings;
    const brain = readBrainOrgSettings(raw);
    const names = await this.context.userNames([
      ...Object.values(brain.meta).map((m) => m?.byUserId || ''),
      ...Object.values(member.meta).map((m) => m?.byUserId || ''),
    ]);
    const now = new Date();
    const rows = resolveSchedules({
      org: settings,
      meta: brain.meta as never,
      member: member.app,
      memberMeta: member.meta,
      viewer: { userId: viewer.userId, role: viewer.role, targetUserId: userId, inSet },
      runtime: { now, timezone: rt.tz, lang: rt.lang, names, lastWatchTickAt: rt.lastTick, summarizedUntil: rt.summarizedUntil, creditsPerUsd: await this.health.creditsPerUsd() },
    });
    return { rows, timezone: rt.tz, now: now.toISOString() };
  }

  /** GET /assistant/brain/team — one row per member in the viewer's set (owner / manager landing). */
  async team(viewer: Viewer): Promise<{ rows: BrainTeamRow[] }> {
    const { members, visible, set } = await this.access(viewer);
    if (brainRoleKind(viewer.role) === 'agent') throw new ForbiddenException('The team strip is for the owner, admins and managers');
    const cached = await this.cache.get<{ rows: BrainTeamRow[] }>('team', viewer.organizationId, null, { viewer: viewer.userId, role: viewer.role });
    if (cached) return cached;
    const live = members.filter((m) => !m.blocked && (visible === 'all' || visible.has(m.userId)));
    const ids = live.map((m) => m.userId);
    const [counts, budget, actions, turns] = await Promise.all([
      this.memory.counts(viewer.organizationId, ids),
      this.health.budgetPct(viewer.organizationId, ids),
      this.db.execute(sql`
        SELECT arguments ->> '_userId' AS user_id, count(*)::int AS n FROM mcp_audit_logs
        WHERE organization_id = ${viewer.organizationId} AND (arguments ->> '_via') = 'assistant' AND created_at > now() - interval '7 days'
        GROUP BY 1
      `) as unknown as Promise<Array<{ user_id: string; n: number }>>,
      this.db.execute(sql`
        SELECT user_id, max(created_at) AS at FROM assistant_messages WHERE organization_id = ${viewer.organizationId} GROUP BY user_id
      `) as unknown as Promise<Array<{ user_id: string; at: Date | string }>>,
    ]);
    const actionsBy = new Map(actions.map((a) => [a.user_id, Number(a.n)]));
    const turnsBy = new Map(turns.map((t) => [t.user_id, t.at instanceof Date ? t.at.toISOString() : new Date(t.at).toISOString()]));
    const rows: BrainTeamRow[] = [];
    for (const m of live) {
      const sched = await this.rowsFor(viewer.organizationId, m.userId, viewer, set ? set.has(m.userId) : true);
      const sc = scheduleCounts(sched.rows);
      const c = counts.get(m.userId) ?? { memories: 0, rules: 0, pinned: 0 };
      rows.push({
        userId: m.userId,
        name: m.name,
        agentOn: m.aiAgent,
        memories: c.memories,
        rules: c.rules,
        schedulesOn: sc.on,
        schedulesTotal: sc.total,
        actions7d: actionsBy.get(m.userId) ?? 0,
        budgetPct: budget.get(m.userId) ?? 0,
        lastTurnAt: turnsBy.get(m.userId) ?? null,
      });
    }
    rows.sort((a, b) => Number(b.agentOn) - Number(a.agentOn) || (b.lastTurnAt || '').localeCompare(a.lastTurnAt || '') || a.name.localeCompare(b.name));
    const out = { rows };
    await this.cache.set('team', viewer.organizationId, null, { viewer: viewer.userId, role: viewer.role }, out);
    return out;
  }

  /** The members the viewer may open (for the header picker / deep links). */
  async visibleMembers(viewer: Viewer): Promise<Array<{ userId: string; name: string; agentOn: boolean }>> {
    const { members, visible } = await this.access(viewer);
    return members.filter((m) => !m.blocked && (visible === 'all' || visible.has(m.userId))).map((m) => ({ userId: m.userId, name: m.name, agentOn: m.aiAgent }));
  }

  /** GET /assistant/brain/:userId/schedules */
  async schedules(viewer: Viewer, userId: string): Promise<{ rows: ScheduleRow[]; timezone: string; now: string }> {
    if (!UUID.test(userId)) throw new NotFoundException('Member not found');
    const { visible, set, members } = await this.access(viewer);
    assertBrainAccess(viewer, userId, visible);
    if (!members.some((m) => m.userId === userId)) throw new NotFoundException('Member not found');
    return this.rowsFor(viewer.organizationId, userId, viewer, set ? set.has(userId) : brainRoleKind(viewer.role) === 'director');
  }

  /** Counts for the BrainMap strip. */
  async map(viewer: Viewer, userId: string): Promise<{ memories: number; rules: number; schedulesOn: number; schedulesTotal: number; actions7d: number }> {
    const [counts, sched, actions] = await Promise.all([
      this.memory.counts(viewer.organizationId, [userId]),
      this.schedules(viewer, userId),
      this.db.execute(sql`
        SELECT count(*)::int AS n FROM mcp_audit_logs
        WHERE organization_id = ${viewer.organizationId} AND (arguments ->> '_via') = 'assistant' AND (arguments ->> '_userId') = ${userId} AND created_at > now() - interval '7 days'
      `) as unknown as Promise<Array<{ n: number }>>,
    ]);
    const c = counts.get(userId) ?? { memories: 0, rules: 0, pinned: 0 };
    const sc = scheduleCounts(sched.rows);
    return { memories: c.memories, rules: c.rules, schedulesOn: sc.on, schedulesTotal: sc.total, actions7d: Number(actions[0]?.n || 0) };
  }

  // ---- toggles ----------------------------------------------------------------------------

  /** Org switch → field patch on `assistantWatch` (B2 "Org rows"). */
  private orgPatch(key: string, on: boolean, current: WatchSettings): WatchSettingsPatch {
    if (key === 'watch' || key === 'edition' || key === 'wrapup') return { enabled: on };
    if (key.startsWith('nudge.')) {
      const kind = key.slice(6) as (typeof NUDGE_KINDS)[number];
      if (!NUDGE_KINDS.includes(kind)) throw new BadRequestException('Unknown nudge');
      return { nudges: { ...(current.nudges || {}), [kind]: on } };
    }
    if (key === 'callSummary') return { callSummary: on };
    // nightlyPrep merges by key: only the switch, the hour stays as saved (default startHour − 2, wrapping midnight).
    if (key === 'nightlyPrep') return { nightlyPrep: { enabled: on } };
    if (key === 'coachPrecompute') return { coachPrecompute: on ? 'signals_while_open' : 'off' };
    throw new BadRequestException('This row has no on/off switch; change it in Settings → AI → AI Agent');
  }

  /**
   * Org toggles go through `AssistantWatchService.updateSettings` (validation, provenance meta,
   * `setting_changed` events and the Brain cache bump in one place).
   */
  private async writeOrgPatch(viewer: Viewer, patch: WatchSettingsPatch): Promise<void> {
    await this.watch.updateSettings(viewer.organizationId, { userId: viewer.userId, role: viewer.role }, patch);
    await this.cache.bumpOrg(viewer.organizationId);
  }

  private async writeMemberApp(viewer: Viewer, userId: string, change: (app: Record<string, unknown>) => { app: Record<string, unknown>; metaKey: string; eventKind: 'schedule_toggled' | 'setting_changed'; key: string; before: unknown; after: unknown }) {
    const { app } = await this.memberApp(viewer.organizationId, userId);
    const out = change({ ...app });
    const meta = { ...rec(app.aiAgentMeta), [out.metaKey]: { byUserId: viewer.userId, at: new Date().toISOString() } };
    await patchMembershipSettings(this.db, userId, viewer.organizationId, { app: { ...out.app, aiAgentMeta: meta } });
    await writeBrainEvent(this.db, { organizationId: viewer.organizationId, userId, kind: out.eventKind, byUserId: viewer.userId, ref: { scope: 'member', key: out.key }, before: out.before, after: out.after });
    await this.cache.bumpMember(viewer.organizationId, userId);
  }

  /**
   * PATCH /assistant/brain/:userId/schedules/:key — dispatches to exactly these paths (B2):
   * org rows → watch settings (owner/admin); member override rows → the member's `aiAgentSchedules`
   * (owner/admin any, manager own set); self rows → the member's own `aiAgentSounds|Motion|Voice`;
   * an agent switching a nudge off for themself → 7-day `aiAgentQuiet`.
   */
  async toggle(viewer: Viewer, userId: string, key: string, on: boolean, until?: string | null): Promise<{ rows: ScheduleRow[]; timezone: string; now: string }> {
    if (!UUID.test(userId)) throw new NotFoundException('Member not found');
    const { visible, set } = await this.access(viewer);
    assertBrainAccess(viewer, userId, visible);
    const inSet = set ? set.has(userId) : brainRoleKind(viewer.role) === 'director';
    const path = scheduleWritePath(key, { userId: viewer.userId, role: viewer.role, targetUserId: userId, inSet });
    if (!path) throw new ForbiddenException('You cannot change this schedule');
    if (path === 'org') {
      const current = await this.watch.getSettings(viewer.organizationId);
      const raw = await this.orgRaw(viewer.organizationId);
      await this.writeOrgPatch(viewer, this.orgPatch(key, on, { ...current, ...(rec(raw.assistantWatch) as Partial<WatchSettings>) }));
    } else if (path === 'member') {
      await this.writeMemberApp(viewer, userId, (app) => {
        const map = rec(app.aiAgentSchedules);
        const before = map[key] ?? null;
        const after = { on, ...(until ? { until } : {}) };
        return { app: { ...app, aiAgentSchedules: { ...map, [key]: after } }, metaKey: 'aiAgentSchedules', eventKind: 'schedule_toggled', key, before, after };
      });
    } else if (path === 'self') {
      await this.writeMemberApp(viewer, userId, (app) => {
        const field = key === 'sounds' ? 'aiAgentSounds' : key === 'voice' ? 'aiAgentVoice' : 'aiAgentMotion';
        const before = app[field] ?? null;
        const after = key === 'motion' ? (on ? 'full' : 'off') : on;
        return { app: { ...app, [field]: after }, metaKey: field, eventKind: 'setting_changed', key, before, after };
      });
    } else {
      // quiet: "Fewer like this" for one nudge kind, at most 7 days.
      const kind = key.slice('nudge.'.length);
      await this.writeMemberApp(viewer, userId, (app) => {
        const quiet = rec(app.aiAgentQuiet);
        const before = quiet[kind] ?? null;
        if (on) {
          const { [kind]: _gone, ...rest } = quiet;
          return { app: { ...app, aiAgentQuiet: rest }, metaKey: 'aiAgentQuiet', eventKind: 'schedule_toggled', key, before, after: null };
        }
        const max = Date.now() + QUIET_MAX_MS;
        const want = until ? new Date(until).getTime() : max;
        const at = new Date(Math.min(Number.isFinite(want) && want > Date.now() ? want : max, max)).toISOString();
        const after = { until: at };
        return { app: { ...app, aiAgentQuiet: { ...quiet, [kind]: after } }, metaKey: 'aiAgentQuiet', eventKind: 'schedule_toggled', key, before, after };
      });
    }
    return this.rowsFor(viewer.organizationId, userId, viewer, inSet);
  }

  /** Members the viewer may act for (MCP scoping): 'all' for directors, else the set + self. */
  async setOf(viewer: Viewer): Promise<Set<string> | 'all'> {
    const { visible } = await this.access(viewer);
    return visible;
  }
}
