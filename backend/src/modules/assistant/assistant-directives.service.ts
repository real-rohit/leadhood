import {
  BadRequestException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { canAccessAssignedUser, resolveTeamDataScope } from '../../core/auth/rbac/scope.util.js';
import {
  assistantDirectiveEvents,
  assistantDirectiveReads,
  assistantDirectives,
  assistantMessages,
  leads,
  organizations,
} from '../../core/database/schema/index.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import { LeadsService } from '../leads/leads.service.js';
import { LeadFilterPresetsService } from '../leads/filter/lead-filter-presets.service.js';
import { withNonSellSegmentsExcluded } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { loadOrgTimezone, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { tr } from '../task-engine/i18n/translate.js';
import {
  audienceIncludes,
  audienceIsEmpty,
  DIRECTIVE_ROLES,
  normalizeAudience,
  resolveAudienceUserIds,
  teamIdsOf,
} from './assistant-audience.util.js';
import { AssistantContextService, type AssistantMember, type AssistantTeam, type TouchedByUser } from './assistant-context.service.js';
import { AssistantDirectiveReportService } from './assistant-directive-report.service.js';
import { AssistantDirectiveRestateService, RESTATE_MAX_CALLS } from './assistant-directive-restate.service.js';
import {
  autoDoneReached,
  cleanScheduleDays,
  formatScheduleTime,
  occurrenceFor,
  parseScheduleTime,
  priorityIntOf,
  priorityLevelOf,
  scheduleOf,
  statusViewOf,
  STORED_STATUSES,
} from './assistant-directive-schedule.util.js';
import { resolveWatchSettings } from './assistant-watch.util.js';
import type {
  DirectiveAdmin,
  DirectiveAudience,
  DirectiveEvent,
  DirectiveEventActor,
  DirectiveEventKind,
  DirectiveInput,
  DirectivePriorityLevel,
  DirectiveRestatement,
  DirectiveSchedule,
  DirectiveScope,
  DirectiveStatus,
  DirectiveStatusView,
  WatchSettings,
} from './assistant.types.js';

type Row = typeof assistantDirectives.$inferSelect;

export const DIRECTIVE_MANAGERS = ['owner', 'admin', 'super_admin'];

export function canDirect(role: string | null | undefined): boolean {
  return DIRECTIVE_MANAGERS.includes((role || '').toLowerCase());
}

export type DirectiveViewer = { userId: string; role: string };

export type DirectiveScopeSet = { all: boolean; userIds: Set<string> };

/**
 * Who a viewer may instruct (addendum A2): owner/admin/super_admin = everyone (a super-admin JWT with
 * no membership counts as owner, repo rule); manager = members of teams they lead plus members who
 * report to them; agent = nobody.
 */
export function canDirectScoped(
  viewer: DirectiveViewer,
  members: Array<Pick<AssistantMember, 'userId' | 'reportsToUserId'>>,
  teams: Array<Pick<AssistantTeam, 'leadUserId' | 'memberUserIds'>>,
): DirectiveScopeSet {
  if (canDirect(viewer.role)) return { all: true, userIds: new Set(members.map((m) => m.userId)) };
  const userIds = new Set<string>();
  if ((viewer.role || '').toLowerCase() === 'manager') {
    for (const t of teams) if (t.leadUserId === viewer.userId) for (const id of t.memberUserIds) userIds.add(id);
    for (const m of members) if (m.reportsToUserId === viewer.userId) userIds.add(m.userId);
    userIds.delete(viewer.userId);
  }
  return { all: false, userIds };
}

export type MemberDirective = {
  id: string;
  text: string;
  fromName: string;
  createdAt: string;
  leadIds: string[];
  priority: number;
  seen: boolean;
  done: boolean;
  seenAt: string | null;
  voiceKey: string | null;
  voiceSeconds: number | null;
  /** Leads worked on since the instruction was given (call, stage move, note, message…). */
  touchedLeadIds: string[];
  kind: 'instruction' | 'question';
  answer: { verdict?: 'approve' | 'decline' | null; text?: string | null; byName: string; at: string } | null;
  /* v2 (read-only view) */
  status: DirectiveStatus;
  schedule: DirectiveSchedule;
  scheduleTime: string | null;
  priorityLevel: DirectivePriorityLevel;
  restatement: { text: string; plan: string[] } | null;
  /** yyyy-mm-dd the daily row opened for (org day). */
  occurrenceDay: string | null;
  myNote: string | null;
};

const AUDIO_TYPES: Record<string, string> = {
  webm: 'audio/webm',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
};
const audioTypeOf = (key: string) => AUDIO_TYPES[key.split('.').pop()?.toLowerCase() || ''] || 'audio/mpeg';

/** Where owners' voice notes are stored (one folder per org). */
export const voiceKeyPrefix = (orgId: string) => `assistant/${orgId}/voice/`;

const MAX_TEXT = 2000;
const MAX_LEADS = 200;
const MAX_NOTE = 600;
const MAX_ANSWER = 240;
/** Held lead move (owner decision 12). */
const ASSIGN_HOLD_MS = 5 * 60_000;
/** Edits this soon after create refresh open screens only; no member notification. */
const QUIET_EDIT_MS = 5 * 60_000;
const UUID = /^[0-9a-f-]{36}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

type ProgressCounts = Record<string, { touched: number; calls: number; messages: number; stageMoves: number }>;

/**
 * Owner / admin / manager instructions the members' AI Agent passes on (CONTRACT §1–3, addendum A).
 * Same service for the web page, the agent's create_directive tool and MCP.
 * `forMember` is read-only; every write to a row happens in `tick(orgId)` or on an explicit action.
 */
@Injectable()
export class AssistantDirectivesService {
  private readonly logger = new Logger(AssistantDirectivesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly context: AssistantContextService,
    private readonly realtime: RealtimeGateway,
    @Inject(forwardRef(() => LeadsService))
    private readonly leads: LeadsService,
    @Inject(forwardRef(() => LeadFilterPresetsService))
    private readonly presets: LeadFilterPresetsService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly restate: AssistantDirectiveRestateService,
    private readonly reports: AssistantDirectiveReportService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---- voice ---------------------------------------------------------------------------------

  /** Voice note for an instruction: stored, the key goes on the directive. */
  async uploadVoice(orgId: string, role: string, fileData: string, mimeType: string): Promise<{ voiceKey: string }> {
    if (!canDirect(role) && (role || '').toLowerCase() !== 'manager') {
      throw new ForbiddenException('Only the owner, an admin or a manager can give AI Agent instructions');
    }
    const mime = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('audio/')) throw new BadRequestException('Send an audio recording');
    const buffer = Buffer.from(fileData || '', 'base64');
    if (!buffer.length) throw new BadRequestException('Empty recording');
    if (buffer.length > 5 * 1024 * 1024) throw new BadRequestException('Voice note must be 5 MB or smaller');
    const key = this.storage.buildObjectKey('assistant', orgId, 'voice', this.storage.buildUniqueFileName('voice', mime));
    await this.storage.uploadBuffer(key, buffer, mime);
    return { voiceKey: key };
  }

  /** A short-lived link members can play (falls back to the API media proxy). */
  async voiceUrl(key: string | null | undefined): Promise<string | null> {
    if (!key) return null;
    const signed = await this.storage.signedDownloadUrl(key, {
      fileName: 'voice-note',
      contentType: audioTypeOf(key),
      expiresInSeconds: 24 * 3600,
    });
    return signed || this.storage.resolveProxyMediaUrl(key);
  }

  // ---- access ---------------------------------------------------------------------------------

  private async scopeOf(orgId: string, viewer: DirectiveViewer, pre?: { members: AssistantMember[]; teams: AssistantTeam[] }) {
    const [members, teams] = pre ? [pre.members, pre.teams] : await Promise.all([this.context.members(orgId), this.context.teams(orgId)]);
    return { members, teams, scope: canDirectScoped(viewer, members, teams) };
  }

  /** Owner/admin, or a manager with at least one member in their set. */
  private async assertDirector(orgId: string, viewer: DirectiveViewer) {
    const s = await this.scopeOf(orgId, viewer);
    if (!s.scope.all && !s.scope.userIds.size) {
      throw new ForbiddenException('Only the owner, an admin or a manager can give AI Agent instructions');
    }
    return s;
  }

  /** Every mutation needs the giver (or owner/admin). Managers get read + note + report on others' rows. */
  private assertOwns(row: Row, viewer: DirectiveViewer) {
    if (canDirect(viewer.role) || row.createdBy === viewer.userId) return;
    throw new ForbiddenException('Only the person who gave this instruction can change it');
  }

  private actorKind(role: string): DirectiveEventActor {
    const r = (role || '').toLowerCase();
    if (canDirect(r)) return 'owner';
    if (r === 'manager') return 'manager';
    return 'member';
  }

  private async watchSettings(orgId: string): Promise<WatchSettings> {
    const [org] = await this.db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, orgId)).limit(1);
    return resolveWatchSettings((org?.settings as Record<string, unknown> | undefined)?.assistantWatch);
  }

  // ---- input ----------------------------------------------------------------------------------

  private cleanInput(orgId: string, input: Partial<DirectiveInput>, partial: boolean, scope: DirectiveScopeSet, teams: AssistantTeam[]) {
    const out: Partial<Row> = {};
    if (input.text !== undefined || !partial) {
      const text = typeof input.text === 'string' ? input.text.trim() : '';
      if (!text) throw new BadRequestException('Write what the members should do');
      out.text = text.slice(0, MAX_TEXT);
    }
    if (input.audience !== undefined || !partial) {
      const audience = normalizeAudience(input.audience);
      if (audienceIsEmpty(audience)) {
        throw new BadRequestException('Pick who this is for: everyone, members, teams or roles');
      }
      if (!scope.all) {
        const outside =
          audience.all === true ||
          (audience.roles || []).length > 0 ||
          (audience.userIds || []).some((id) => !scope.userIds.has(id)) ||
          (audience.teamIds || []).some((tid) => {
            const t = teams.find((x) => x.id === tid);
            return !t || t.memberUserIds.some((id) => !scope.userIds.has(id));
          });
        if (outside) throw new ForbiddenException('You can only instruct your own team');
      }
      out.audience = audience;
    }
    if (input.leadIds !== undefined) {
      out.leadIds = Array.isArray(input.leadIds) ? [...new Set(input.leadIds.filter(isUuid))].slice(0, MAX_LEADS) : [];
    } else if (!partial) out.leadIds = [];
    if (input.priorityLevel !== undefined) {
      if (!['normal', 'high', 'urgent'].includes(String(input.priorityLevel))) throw new BadRequestException('priorityLevel must be normal, high or urgent');
      out.priorityLevel = input.priorityLevel;
      out.priority = priorityIntOf(input.priorityLevel);
    } else if (input.priority !== undefined && input.priority !== null) {
      const p = Number(input.priority);
      if (!Number.isFinite(p)) throw new BadRequestException('priority must be a number');
      out.priority = Math.max(-100, Math.min(100, Math.round(p)));
      out.priorityLevel = priorityLevelOf(undefined, out.priority);
    }
    if (input.schedule !== undefined) {
      if (!['once', 'daily', 'until_done'].includes(String(input.schedule))) throw new BadRequestException('schedule must be once, daily or until_done');
      out.schedule = input.schedule;
    }
    if (input.scheduleTime !== undefined) {
      if (input.scheduleTime === null || input.scheduleTime === '') out.scheduleTime = null;
      else {
        const t = parseScheduleTime(input.scheduleTime);
        if (!t) throw new BadRequestException('scheduleTime must be HH:mm');
        out.scheduleTime = formatScheduleTime(t);
      }
    }
    if (input.scheduleDays !== undefined) out.scheduleDays = cleanScheduleDays(input.scheduleDays);
    if (input.scope !== undefined) {
      if (input.scope === null) out.scope = null;
      else {
        const kind = String((input.scope as DirectiveScope).kind || '');
        if (!['members', 'team', 'member', 'leads', 'segment'].includes(kind)) throw new BadRequestException('scope.kind is not valid');
        const presetId = (input.scope as DirectiveScope).segmentPresetId;
        if (kind === 'segment' && !isUuid(presetId)) throw new BadRequestException('Pick a saved filter for the segment');
        out.scope = { kind: kind as DirectiveScope['kind'], ...(kind === 'segment' ? { segmentPresetId: presetId } : {}) };
      }
    }
    if (input.expiresAt !== undefined) {
      if (input.expiresAt === null || input.expiresAt === '') out.expiresAt = null;
      else {
        const d = new Date(input.expiresAt);
        if (Number.isNaN(d.getTime())) throw new BadRequestException('expiresAt is not a date');
        out.expiresAt = d;
      }
    }
    if (input.voiceKey !== undefined) {
      const key = typeof input.voiceKey === 'string' ? input.voiceKey.trim() : '';
      if (key && !key.startsWith(voiceKeyPrefix(orgId))) throw new BadRequestException('Unknown voice note');
      const seconds = Number(input.voiceSeconds);
      out.voice = key ? { key, ...(Number.isFinite(seconds) && seconds > 0 ? { seconds: Math.round(seconds) } : {}) } : null;
    }
    return out;
  }

  /**
   * Lead ids must be leads of this org and, for a giver who is not owner / admin (a manager), leads
   * of the giver's own team scope — the same scope a direct move by that person would have.
   */
  private async keepOrgLeads(orgId: string, ids: string[], giver?: DirectiveViewer): Promise<string[]> {
    if (!ids.length) return [];
    const owners = await this.context.leadOwners(orgId, ids);
    if (!giver || canDirect(giver.role)) return ids.filter((id) => owners.has(id));
    const scope = await resolveTeamDataScope(this.db, orgId, { userId: giver.userId, role: giver.role });
    return ids.filter((id) => owners.has(id) && canAccessAssignedUser(scope, owners.get(id)));
  }

  /** The instruction giver as they are now (role from memberships; gone → agent, the narrowest scope). */
  private async giverOf(orgId: string, row: Pick<Row, 'createdBy'>): Promise<DirectiveViewer> {
    const m = await this.context.member(orgId, row.createdBy).catch(() => null);
    return { userId: row.createdBy, role: m && !m.blocked ? m.role : 'agent' };
  }

  private reachOf(audience: DirectiveAudience, members: AssistantMember[], teams: AssistantTeam[]): string[] {
    return resolveAudienceUserIds(
      audience,
      members.filter((m) => !m.blocked),
      teams,
    );
  }

  private notify(orgId: string, userIds: string[], directiveId: string, extra: Record<string, unknown> = {}) {
    for (const userId of userIds) {
      this.realtime.emitToUser(orgId, userId, 'assistant:directive', { directiveId, ...extra });
    }
  }

  private async event(
    orgId: string,
    directiveId: string,
    kind: DirectiveEventKind,
    actor: DirectiveEventActor,
    opts: { byUserId?: string | null; userId?: string | null; note?: string; data?: Record<string, unknown> } = {},
  ) {
    await this.db
      .insert(assistantDirectiveEvents)
      .values({
        organizationId: orgId,
        directiveId,
        kind,
        actor,
        byUserId: opts.byUserId ?? null,
        userId: opts.userId ?? null,
        note: (opts.note || '').slice(0, 1000),
        data: opts.data ?? {},
      })
      .catch((err) => this.logger.warn(`directive event ${kind} failed: ${String(err)}`));
  }

  // ---- segments --------------------------------------------------------------------------------

  /** Saved lead filter presets the viewer may use as a segment (names only). */
  async segments(orgId: string, viewer: DirectiveViewer): Promise<Array<{ id: string; name: string }>> {
    await this.assertDirector(orgId, viewer);
    const rows = await this.presets.list(orgId, viewer.userId, viewer.role);
    return rows.map((r) => ({ id: r.id, name: r.name }));
  }

  private async presetQuery(orgId: string, viewer: DirectiveViewer, presetId: string) {
    const rows = await this.presets.list(orgId, viewer.userId, viewer.role);
    const preset = rows.find((r) => r.id === presetId);
    if (!preset) throw new NotFoundException('Saved filter not found');
    const spec = this.presets.getFilterSpecFromPreset(preset);
    const query: Record<string, unknown> = {};
    if (spec.filters.length) query.filters = JSON.stringify({ filters: spec.filters, logic: spec.logic });
    query.excludeSegmentId = await withNonSellSegmentsExcluded(this.db, orgId, null);
    return { preset, query };
  }

  /** How many leads a preset matches now (Redis 10 min). */
  async segmentCount(orgId: string, viewer: DirectiveViewer, presetId: string): Promise<{ count: number }> {
    await this.assertDirector(orgId, viewer);
    if (!isUuid(presetId)) throw new NotFoundException('Saved filter not found');
    const key = `assistant:segment:count:${orgId}:${presetId}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached !== null) return { count: Number(cached) || 0 };
    const { query } = await this.presetQuery(orgId, viewer, presetId);
    const { total } = await this.leads.listIds(orgId, query as any, { max: 1 });
    await this.redis.set(key, String(total), 600).catch(() => undefined);
    return { count: total };
  }

  /** Resolve a segment preset to lead ids (cap 200). */
  private async resolveSegment(orgId: string, viewer: DirectiveViewer, presetId: string): Promise<string[]> {
    const { query } = await this.presetQuery(orgId, viewer, presetId);
    const { ids } = await this.leads.listIds(orgId, query as any, { max: MAX_LEADS });
    return ids.slice(0, MAX_LEADS);
  }

  // ---- questions (member → boss) ---------------------------------------------------------------

  /**
   * A member asks the boss through their agent: goes to their manager (reports-to), else the
   * owner and admins; shows in their thread / Morning Edition with Approve / Decline / Reply.
   */
  async ask(orgId: string, asker: { userId: string; role: string }, text: string, leadIds: string[] = []) {
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    if (!clean) throw new BadRequestException('Write the question');
    const members = await this.context.members(orgId);
    const me = members.find((m) => m.userId === asker.userId);
    const live = members.filter((m) => !m.blocked && m.userId !== asker.userId);
    const boss = me?.reportsToUserId && live.some((m) => m.userId === me.reportsToUserId) ? [me.reportsToUserId] : [];
    const to = boss.length ? boss : live.filter((m) => m.role === 'owner' || m.role === 'admin').map((m) => m.userId);
    if (!to.length) throw new BadRequestException('There is nobody to ask yet');
    const [row] = await this.db
      .insert(assistantDirectives)
      .values({
        organizationId: orgId,
        createdBy: asker.userId,
        text: clean,
        kind: 'question',
        audience: { userIds: to },
        leadIds: await this.keepOrgLeads(orgId, leadIds.slice(0, 5)),
        priority: 10,
        expiresAt: new Date(Date.now() + 3 * 24 * 3600_000),
      })
      .returning();
    this.notify(orgId, to, row.id);
    const askerName = me?.name || '';
    for (const uid of to) {
      const lang = await this.context.languageOf(orgId, uid);
      await this.notifications
        .createNotification(orgId, uid, tr(lang, 'assistant.question.title', { name: askerName }), clean.slice(0, 200), 'workflow_alert', {
          event: 'assistant_question',
          directiveId: row.id,
        })
        .catch(() => undefined);
    }
    return { id: row.id, to: to.length };
  }

  /** The boss answers a member's question; the answer lands in the asker's thread. */
  async answer(
    orgId: string,
    answerer: { userId: string; role: string },
    id: string,
    input: { verdict?: 'approve' | 'decline' | null; text?: string | null },
  ) {
    const row = await this.row(orgId, id);
    if (row.kind !== 'question') throw new BadRequestException('This is not a question');
    const audience = normalizeAudience(row.audience);
    if (!(audience.userIds || []).includes(answerer.userId) && !canDirect(answerer.role)) {
      throw new ForbiddenException('This question was not sent to you');
    }
    const verdict = input.verdict === 'approve' || input.verdict === 'decline' ? input.verdict : null;
    const text = (input.text || '').trim().slice(0, 1000) || null;
    if (!verdict && !text) throw new BadRequestException('Approve, decline or write a reply');
    const at = new Date().toISOString();
    await this.db
      .update(assistantDirectives)
      .set({ answer: { verdict, text, byUserId: answerer.userId, at }, status: 'archived', updatedAt: new Date() })
      .where(eq(assistantDirectives.id, row.id));
    await this.writeDone(row.id, answerer.userId);
    const names = await this.context.userNames([answerer.userId]);
    const lang = await this.context.languageOf(orgId, row.createdBy);
    const who = names.get(answerer.userId) || '';
    const line = [
      verdict ? tr(lang, verdict === 'approve' ? 'assistant.question.approved' : 'assistant.question.declined', { name: who }) : tr(lang, 'assistant.question.replied', { name: who }),
      text ? `“${text}”` : '',
    ]
      .filter(Boolean)
      .join(' ');
    await this.db.insert(assistantMessages).values({
      organizationId: orgId,
      userId: row.createdBy,
      role: 'assistant',
      text: line,
      blocks: [{ type: 'done', ok: verdict !== 'decline', text: row.text.slice(0, 160) }],
      llm: [
        { role: 'user', raw: true, content: `[Boss answered my question "${row.text.slice(0, 200)}": ${verdict || ''} ${text || ''}]` },
        { role: 'assistant', content: line },
      ],
    });
    this.realtime.emitToUser(orgId, row.createdBy, 'assistant:directive', { directiveId: row.id, answered: true });
    await this.notifications
      .createNotification(orgId, row.createdBy, line.slice(0, 120), row.text.slice(0, 200), 'workflow_alert', {
        event: 'assistant_answer',
        directiveId: row.id,
      })
      .catch(() => undefined);
    return { ok: true };
  }

  // ---- list / get -------------------------------------------------------------------------------

  /**
   * Owner/admin: every instruction. Manager: rows they gave + rows reaching their set (read-only).
   * `status` filter: active | paused | snoozed | done | archived | expired | all (default: all but archived).
   */
  async list(
    orgId: string,
    viewer: DirectiveViewer,
    filter: { status?: string; memberId?: string; scope?: string; q?: string } = {},
  ): Promise<DirectiveAdmin[]> {
    const s = await this.assertDirector(orgId, viewer);
    const rows = await this.db
      .select()
      .from(assistantDirectives)
      .where(and(eq(assistantDirectives.organizationId, orgId), eq(assistantDirectives.kind, 'instruction')))
      .orderBy(desc(assistantDirectives.createdAt))
      .limit(300);
    const now = new Date();
    const live = s.members.filter((m) => !m.blocked);
    const q = (filter.q || '').trim().toLowerCase();
    const picked = rows.filter((r) => {
      const reach = this.reachOf(r.audience, live, s.teams);
      if (!s.scope.all && r.createdBy !== viewer.userId && !reach.some((id) => s.scope.userIds.has(id))) return false;
      const view = statusViewOf(r, now);
      const want = filter.status || '';
      if (want === 'all') {
        /* keep */
      } else if (want) {
        if (view !== want) return false;
      } else if (view === 'archived') return false;
      if (filter.memberId && !reach.includes(filter.memberId)) return false;
      if (filter.scope && (r.scope?.kind || '') !== filter.scope) return false;
      if (q && !r.text.toLowerCase().includes(q)) return false;
      return true;
    });
    return this.toAdmin(orgId, picked.slice(0, 200), viewer, { members: s.members, teams: s.teams });
  }

  async get(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin & { events: DirectiveEvent[] }> {
    const s = await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    const reach = this.reachOf(row.audience, s.members.filter((m) => !m.blocked), s.teams);
    if (!s.scope.all && row.createdBy !== viewer.userId && !reach.some((uid) => s.scope.userIds.has(uid))) {
      throw new NotFoundException('Instruction not found');
    }
    const [admin] = await this.toAdmin(orgId, [row], viewer, { members: s.members, teams: s.teams });
    return { ...admin, events: await this.events(orgId, id) };
  }

  /** Last 100 events of one directive, oldest first. */
  async events(orgId: string, id: string): Promise<DirectiveEvent[]> {
    const rows = await this.db
      .select()
      .from(assistantDirectiveEvents)
      .where(and(eq(assistantDirectiveEvents.organizationId, orgId), eq(assistantDirectiveEvents.directiveId, id)))
      .orderBy(desc(assistantDirectiveEvents.createdAt))
      .limit(100);
    const names = await this.context.userNames(rows.flatMap((r) => [r.byUserId, r.userId]).filter((x): x is string => !!x));
    return rows.reverse().map((r) => ({
      id: r.id,
      directiveId: r.directiveId,
      userId: r.userId,
      kind: r.kind as DirectiveEventKind,
      actor: r.actor as DirectiveEventActor,
      byUserId: r.byUserId,
      byName: r.byUserId ? names.get(r.byUserId) || null : r.userId ? names.get(r.userId) || null : null,
      note: r.note,
      data: r.data,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async row(orgId: string, id: string): Promise<Row> {
    if (!isUuid(id)) throw new NotFoundException('Instruction not found');
    const [row] = await this.db
      .select()
      .from(assistantDirectives)
      .where(and(eq(assistantDirectives.organizationId, orgId), eq(assistantDirectives.id, id)))
      .limit(1);
    if (!row) throw new NotFoundException('Instruction not found');
    return row;
  }

  private async toAdmin(
    orgId: string,
    rows: Row[],
    viewer: DirectiveViewer,
    pre?: { members: AssistantMember[]; teams: AssistantTeam[] },
  ): Promise<DirectiveAdmin[]> {
    if (!rows.length) return [];
    const [members, teams] = pre ? [pre.members, pre.teams] : await Promise.all([this.context.members(orgId), this.context.teams(orgId)]);
    const [reads, settings, tz] = await Promise.all([
      this.db.select().from(assistantDirectiveReads).where(inArray(assistantDirectiveReads.directiveId, rows.map((r) => r.id))),
      this.watchSettings(orgId),
      loadOrgTimezone(this.db, orgId),
    ]);
    const names = new Map(members.map((m) => [m.userId, m.name]));
    const creators = await this.context.userNames([...rows.map((r) => r.createdBy), ...rows.map((r) => r.pendingAssign?.userId).filter((x): x is string => !!x)]);
    const nowOrg = zonedParts(new Date(), tz);
    const touchedAll = await Promise.all(
      rows.map(async (r) => {
        const ids = (r.leadIds || []).map(String);
        if (!ids.length) return new Map<string, TouchedByUser>();
        const since = scheduleOf(r.schedule) === 'daily' ? occurrenceFor(r, nowOrg, tz, settings.startHour).since : r.createdAt;
        return this.context.touchedLeadsByUser(orgId, ids, since).catch(() => new Map<string, TouchedByUser>());
      }),
    );
    const voiceUrls = new Map(
      await Promise.all(rows.filter((r) => r.voice?.key).map(async (r) => [r.id, await this.voiceUrl(r.voice!.key)] as const)),
    );
    const firstLeadIds = [...new Set(rows.flatMap((r) => (r.leadIds || []).slice(0, 5).map(String)))];
    const leadNames = new Map(
      firstLeadIds.length
        ? (
            await this.db
              .select({ id: leads.id, name: leads.name })
              .from(leads)
              .where(and(eq(leads.organizationId, orgId), inArray(leads.id, firstLeadIds)))
          ).map((l) => [l.id, l.name || ''])
        : [],
    );
    // Latest note per (directive, member) for the per-member table.
    const noteRows = await this.db
      .select({ directiveId: assistantDirectiveEvents.directiveId, userId: assistantDirectiveEvents.userId, note: assistantDirectiveEvents.note, createdAt: assistantDirectiveEvents.createdAt })
      .from(assistantDirectiveEvents)
      .where(and(inArray(assistantDirectiveEvents.directiveId, rows.map((r) => r.id)), eq(assistantDirectiveEvents.kind, 'note')))
      .orderBy(desc(assistantDirectiveEvents.createdAt))
      .limit(500);
    const live = members.filter((m) => !m.blocked);
    const now = new Date();
    return rows.map((r, ri) => {
      const reach = this.reachOf(r.audience, live, teams);
      const mine = reads.filter((x) => x.directiveId === r.id);
      const touched = touchedAll[ri];
      const total = (r.leadIds || []).length;
      const allTouched = new Set<string>();
      for (const t of touched.values()) for (const id of t.leads) allTouched.add(id);
      const editable = canDirect(viewer.role) || r.createdBy === viewer.userId;
      const perMember = reach.map((userId) => {
        const t = touched.get(userId);
        const read = mine.find((x) => x.userId === userId);
        const lastNote = noteRows.find((n) => n.directiveId === r.id && n.userId === userId);
        return {
          userId,
          name: names.get(userId) || '',
          seenAt: read?.seenAt ? read.seenAt.toISOString() : null,
          doneAt: read?.doneAt ? read.doneAt.toISOString() : null,
          touched: t?.leads.size ?? 0,
          total,
          calls: t?.calls ?? 0,
          messages: t?.messages ?? 0,
          stageMoves: t?.stageMoves ?? 0,
          done: !!read?.doneAt,
          lastNote: lastNote?.note || null,
        };
      });
      return {
        id: r.id,
        text: r.text,
        audience: normalizeAudience(r.audience),
        leadIds: (r.leadIds || []).map(String),
        leads: (r.leadIds || [])
          .slice(0, 5)
          .map(String)
          .filter((id) => leadNames.has(id))
          .map((id) => ({ id, name: leadNames.get(id) || '' })),
        priority: r.priority,
        priorityLevel: priorityLevelOf(r.priorityLevel, r.priority),
        scope: r.scope ?? null,
        schedule: scheduleOf(r.schedule),
        scheduleTime: r.scheduleTime ?? null,
        scheduleDays: r.scheduleDays ?? null,
        voiceUrl: voiceUrls.get(r.id) ?? null,
        voiceSeconds: r.voice?.seconds ?? null,
        progress: total ? { done: allTouched.size, total } : null,
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        status: (STORED_STATUSES as readonly string[]).includes(r.status) ? (r.status as DirectiveStatus) : 'active',
        statusView: statusViewOf(r, now),
        createdAt: r.createdAt.toISOString(),
        createdBy: r.createdBy,
        createdByName: creators.get(r.createdBy) || 'Owner',
        fromName: creators.get(r.createdBy) || 'Owner',
        editable,
        reach: reach.length,
        reads: perMember.map((m) => ({ userId: m.userId, name: m.name, seenAt: m.seenAt, doneAt: m.doneAt })),
        perMember,
        snoozedUntil: r.snoozedUntil ? r.snoozedUntil.toISOString() : null,
        doneAt: r.doneAt ? r.doneAt.toISOString() : null,
        pausedAt: r.pausedAt ? r.pausedAt.toISOString() : null,
        lastOccurrenceDay: r.lastOccurrenceDay ? String(r.lastOccurrenceDay) : null,
        restatement: r.restatement ?? null,
        confirmedAt: r.confirmedAt ? r.confirmedAt.toISOString() : null,
        pendingAssign: r.pendingAssign
          ? { ...r.pendingAssign, name: creators.get(r.pendingAssign.userId) || names.get(r.pendingAssign.userId) || '' }
          : null,
        report: r.report ?? null,
        lastReportAt: r.report?.at ?? null,
      } as DirectiveAdmin;
    });
  }

  // ---- create / update ----------------------------------------------------------------------------

  private async restateRow(orgId: string, viewer: DirectiveViewer, row: Row, members: AssistantMember[], teams: AssistantTeam[], settings: WatchSettings) {
    const reachIds = this.reachOf(row.audience, members, teams);
    const names = new Map(members.map((m) => [m.userId, m.name]));
    const leadIds = (row.leadIds || []).slice(0, 10).map(String);
    const leadRows = leadIds.length
      ? await this.db.select({ name: leads.name }).from(leads).where(and(eq(leads.organizationId, orgId), inArray(leads.id, leadIds)))
      : [];
    const prev = row.restatement;
    const callsUsed = Number((await this.redis.get(`assistant:directive:restate:${row.id}`).catch(() => null)) || 0);
    const restatement = await this.restate.restate(orgId, viewer.userId, {
      text: row.text,
      reach: reachIds.length,
      reachNames: reachIds.map((id) => names.get(id) || '').filter(Boolean),
      leadNames: leadRows.map((l) => l.name || '').filter(Boolean),
      leadCount: (row.leadIds || []).length,
      schedule: scheduleOf(row.schedule),
      scheduleTime: row.scheduleTime,
      startHour: settings.startHour,
      answers: prev?.answers ?? [],
      modelAllowed: settings.directiveRestate !== false,
      callsUsed,
    });
    if (restatement.by === 'model') {
      await this.redis.set(`assistant:directive:restate:${row.id}`, String(callsUsed + 1), 30 * 24 * 3600).catch(() => undefined);
    }
    await this.db.update(assistantDirectives).set({ restatement, updatedAt: new Date() }).where(eq(assistantDirectives.id, row.id));
    await this.event(orgId, row.id, 'restated', 'copilot', { note: restatement.text.slice(0, 400), data: { by: restatement.by, asks: restatement.asks } });
    return restatement;
  }

  async create(orgId: string, actor: DirectiveViewer, input: DirectiveInput): Promise<DirectiveAdmin> {
    const s = await this.assertDirector(orgId, actor);
    const clean = this.cleanInput(orgId, input, false, s.scope, s.teams);
    let leadIds = await this.keepOrgLeads(orgId, (clean.leadIds || []) as string[], actor);
    if (clean.scope?.kind === 'segment' && clean.scope.segmentPresetId) {
      const fromSegment = await this.keepOrgLeads(orgId, await this.resolveSegment(orgId, actor, clean.scope.segmentPresetId), actor);
      leadIds = [...new Set([...leadIds, ...fromSegment])].slice(0, MAX_LEADS);
      clean.scope = { ...clean.scope, resolvedAt: new Date().toISOString() };
    }
    const settings = await this.watchSettings(orgId);
    const schedule = scheduleOf(clean.schedule);
    const [row] = await this.db
      .insert(assistantDirectives)
      .values({
        organizationId: orgId,
        createdBy: actor.userId,
        text: clean.text!,
        audience: clean.audience!,
        leadIds,
        priority: clean.priority ?? 0,
        priorityLevel: clean.priorityLevel ?? 'normal',
        scope: clean.scope ?? null,
        schedule,
        scheduleTime: schedule === 'daily' ? clean.scheduleTime ?? `${String(settings.startHour).padStart(2, '0')}:00` : null,
        scheduleDays: schedule === 'daily' ? clean.scheduleDays ?? null : null,
        expiresAt: clean.expiresAt ?? null,
        voice: clean.voice ?? null,
      })
      .returning();
    const actorKind = this.actorKind(actor.role);
    await this.event(orgId, row.id, 'created', actorKind, { byUserId: actor.userId, note: row.text.slice(0, 400) });
    const live = s.members.filter((m) => !m.blocked);
    const reach = this.reachOf(row.audience, live, s.teams);
    // Held lead move (owner decision 12): one assignee → the leads move on That's right / Move now / after 5 min.
    let pendingAssign: Row['pendingAssign'] = null;
    if ((input.assignLeads || clean.scope?.kind === 'segment') && reach.length === 1 && leadIds.length) {
      pendingAssign = { userId: reach[0], leadIds, runAt: new Date(Date.now() + ASSIGN_HOLD_MS).toISOString() };
      await this.db.update(assistantDirectives).set({ pendingAssign }).where(eq(assistantDirectives.id, row.id));
      await this.event(orgId, row.id, 'assign_pending', actorKind, {
        byUserId: actor.userId,
        userId: reach[0],
        note: `${leadIds.length} leads → ${live.find((m) => m.userId === reach[0])?.name || ''}`,
        data: pendingAssign as unknown as Record<string, unknown>,
      });
    }
    const restatement = await this.restateRow(orgId, actor, row, live, s.teams, settings);
    this.notify(orgId, reach, row.id);
    const fresh = { ...row, restatement, pendingAssign };
    return { ...(await this.toAdmin(orgId, [fresh], actor, { members: s.members, teams: s.teams }))[0], assigned: 0 };
  }

  async update(
    orgId: string,
    viewer: DirectiveViewer,
    id: string,
    patch: Partial<DirectiveInput> & { status?: string; snoozedUntil?: string | null },
  ): Promise<DirectiveAdmin> {
    const s = await this.assertDirector(orgId, viewer);
    const before = await this.row(orgId, id);
    this.assertOwns(before, viewer);
    const clean: Partial<Row> = this.cleanInput(orgId, patch, true, s.scope, s.teams);
    if (Array.isArray(clean.leadIds)) clean.leadIds = await this.keepOrgLeads(orgId, clean.leadIds as string[], viewer);
    if (clean.scope?.kind === 'segment' && clean.scope.segmentPresetId && clean.scope.segmentPresetId !== before.scope?.segmentPresetId) {
      const fromSegment = await this.keepOrgLeads(orgId, await this.resolveSegment(orgId, viewer, clean.scope.segmentPresetId), viewer);
      clean.leadIds = [...new Set([...((clean.leadIds ?? before.leadIds) || []).map(String), ...fromSegment])].slice(0, MAX_LEADS);
      clean.scope = { ...clean.scope, resolvedAt: new Date().toISOString() };
    }
    const now = new Date();
    const actorKind = this.actorKind(viewer.role);
    const statusEvents: Array<[DirectiveEventKind, string]> = [];
    if (patch.snoozedUntil !== undefined && patch.snoozedUntil !== null && patch.snoozedUntil !== '') {
      const d = new Date(patch.snoozedUntil);
      if (Number.isNaN(d.getTime()) || d.getTime() <= now.getTime()) throw new BadRequestException('snoozedUntil must be a future time');
      clean.snoozedUntil = d;
      if (patch.status === undefined) patch.status = 'snoozed';
    }
    if (patch.status !== undefined) {
      if (!(STORED_STATUSES as readonly string[]).includes(String(patch.status))) {
        throw new BadRequestException('status must be active, paused, snoozed, done or archived');
      }
      const status = patch.status as DirectiveStatus;
      clean.status = status;
      if (status === 'paused') {
        clean.pausedAt = now;
        statusEvents.push(['paused', '']);
      } else if (status === 'snoozed') {
        if (!clean.snoozedUntil && !before.snoozedUntil) throw new BadRequestException('Say until when it is snoozed');
        statusEvents.push(['snoozed', (clean.snoozedUntil || before.snoozedUntil)!.toISOString()]);
      } else if (status === 'done') {
        clean.doneAt = now;
        statusEvents.push(['done', 'marked done']);
      } else if (status === 'active') {
        clean.pausedAt = null;
        clean.snoozedUntil = null;
        clean.doneAt = null;
        if (before.status !== 'active') statusEvents.push(['resumed', '']);
      }
    }
    const textChanged = clean.text !== undefined && clean.text !== before.text;
    const scopeChanged =
      (clean.scope !== undefined && JSON.stringify(clean.scope) !== JSON.stringify(before.scope ?? null)) ||
      (clean.leadIds !== undefined && JSON.stringify(clean.leadIds) !== JSON.stringify(before.leadIds)) ||
      (clean.audience !== undefined && JSON.stringify(clean.audience) !== JSON.stringify(normalizeAudience(before.audience)));
    const scheduleChanged =
      (clean.schedule !== undefined && clean.schedule !== before.schedule) ||
      (clean.scheduleTime !== undefined && clean.scheduleTime !== before.scheduleTime) ||
      (clean.scheduleDays !== undefined && JSON.stringify(clean.scheduleDays) !== JSON.stringify(before.scheduleDays ?? null));
    if (textChanged || scopeChanged || scheduleChanged) clean.confirmedAt = null;
    // A "Fix it" that changes who / which leads cancels the held move; the new restatement offers it again.
    if (scopeChanged && before.pendingAssign) {
      clean.pendingAssign = null;
      await this.event(orgId, before.id, 'assign_cancelled', actorKind, { byUserId: viewer.userId, note: 'scope edited' });
    }
    const [row] = await this.db
      .update(assistantDirectives)
      .set({ ...(clean as Partial<typeof assistantDirectives.$inferInsert>), updatedAt: now })
      .where(and(eq(assistantDirectives.organizationId, orgId), eq(assistantDirectives.id, id)))
      .returning();
    for (const [kind, note] of statusEvents) await this.event(orgId, row.id, kind, actorKind, { byUserId: viewer.userId, note });
    const changedKeys = Object.keys(clean).filter((k) => k !== 'status');
    if (changedKeys.length) await this.event(orgId, row.id, 'edited', actorKind, { byUserId: viewer.userId, note: changedKeys.join(', ') });
    const settings = await this.watchSettings(orgId);
    let restatement = row.restatement;
    if (textChanged || scopeChanged || scheduleChanged) {
      restatement = await this.restateRow(orgId, viewer, row, s.members.filter((m) => !m.blocked), s.teams, settings);
    }
    if (scopeChanged && before.pendingAssign) {
      // Offer the move again with the new reach when still one assignee.
      const live = s.members.filter((m) => !m.blocked);
      const reach = this.reachOf(row.audience, live, s.teams);
      if (reach.length === 1 && row.leadIds.length) {
        const pendingAssign = { userId: reach[0], leadIds: row.leadIds.map(String), runAt: new Date(Date.now() + ASSIGN_HOLD_MS).toISOString() };
        await this.db.update(assistantDirectives).set({ pendingAssign }).where(eq(assistantDirectives.id, row.id));
        row.pendingAssign = pendingAssign;
        await this.event(orgId, row.id, 'assign_pending', actorKind, { byUserId: viewer.userId, userId: reach[0], data: pendingAssign });
      }
    }
    await this.renotifyAfterEdit(orgId, viewer, before, row, s.members, s.teams);
    return (await this.toAdmin(orgId, [{ ...row, restatement }], viewer, { members: s.members, teams: s.teams }))[0];
  }

  /**
   * Re-notify rule (A2): < 5 min after create → socket refresh only; later → one "Instruction updated"
   * notification to the current reach, new members get the normal new-instruction push, nobody gets two.
   */
  private async renotifyAfterEdit(orgId: string, viewer: DirectiveViewer, before: Row, row: Row, members: AssistantMember[], teams: AssistantTeam[]) {
    const live = members.filter((m) => !m.blocked);
    const oldReach = new Set(this.reachOf(before.audience, live, teams));
    const newReach = this.reachOf(row.audience, live, teams);
    this.notify(orgId, [...new Set([...oldReach, ...newReach])], row.id, { updated: true });
    if (row.createdAt.getTime() > Date.now() - QUIET_EDIT_MS) return;
    if (statusViewOf(row) !== 'active') return;
    const names = await this.context.userNames([viewer.userId]);
    const who = names.get(viewer.userId) || '';
    for (const uid of newReach) {
      if (uid === viewer.userId) continue;
      const lang = await this.context.languageOf(orgId, uid);
      const added = !oldReach.has(uid);
      await this.notifications
        .createNotification(
          orgId,
          uid,
          added ? tr(lang, 'assistant.directiveTitle', { name: who }) : tr(lang, 'assistant.directive.updated', { name: who }),
          row.text.slice(0, 200),
          'workflow_alert',
          { event: added ? 'assistant_directive' : 'assistant_directive_updated', directiveId: row.id },
        )
        .catch(() => undefined);
    }
  }

  async archive(orgId: string, viewer: DirectiveViewer, id: string) {
    await this.update(orgId, viewer, id, { status: 'archived' });
    return { ok: true };
  }

  /** That's right: stamps confirmedAt and runs the held lead move. */
  async confirm(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    this.assertOwns(row, viewer);
    await this.db.update(assistantDirectives).set({ confirmedAt: new Date(), confirmedBy: viewer.userId, updatedAt: new Date() }).where(eq(assistantDirectives.id, id));
    await this.event(orgId, id, 'confirmed', this.actorKind(viewer.role), { byUserId: viewer.userId });
    if (row.pendingAssign) await this.runPendingAssign(orgId, { ...row, confirmedAt: new Date() }, viewer);
    return this.adminOne(orgId, viewer, id);
  }

  /** Re-run the restatement (counts against the 3-call cap; rule fallback past it). */
  async restateNow(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    const s = await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    this.assertOwns(row, viewer);
    await this.restateRow(orgId, viewer, row, s.members.filter((m) => !m.blocked), s.teams, await this.watchSettings(orgId));
    return this.adminOne(orgId, viewer, id);
  }

  /** Answer one of the copilot's asks: appended to the text, re-restated once (cap applies). */
  async answerAsk(orgId: string, viewer: DirectiveViewer, id: string, index: number, text: string): Promise<DirectiveAdmin> {
    const s = await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    this.assertOwns(row, viewer);
    const asks = row.restatement?.asks ?? [];
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= asks.length) throw new BadRequestException('That question is not open');
    const answer = (text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER);
    if (!answer) throw new BadRequestException('Write the answer');
    const answers = [...(row.restatement?.answers ?? [])];
    answers[i] = answer;
    const nextText = `${row.text}\n— ${answer}`.slice(0, MAX_TEXT);
    const restatement: DirectiveRestatement = { ...row.restatement!, answers };
    await this.db.update(assistantDirectives).set({ text: nextText, restatement, confirmedAt: null, updatedAt: new Date() }).where(eq(assistantDirectives.id, id));
    await this.event(orgId, id, 'ask_answered', this.actorKind(viewer.role), { byUserId: viewer.userId, note: answer, data: { index: i, ask: asks[i] } });
    const fresh = { ...row, text: nextText, restatement };
    await this.restateRow(orgId, viewer, fresh, s.members.filter((m) => !m.blocked), s.teams, await this.watchSettings(orgId));
    this.notify(orgId, this.reachOf(row.audience, s.members.filter((m) => !m.blocked), s.teams), id, { updated: true });
    return this.adminOne(orgId, viewer, id);
  }

  /** Owner tap "Move now". */
  async runAssign(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    this.assertOwns(row, viewer);
    if (!row.pendingAssign) throw new BadRequestException('No lead move is waiting');
    await this.runPendingAssign(orgId, row, viewer);
    return this.adminOne(orgId, viewer, id);
  }

  /** Owner tap "Cancel move". */
  async cancelAssign(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    this.assertOwns(row, viewer);
    if (row.pendingAssign) {
      await this.db.update(assistantDirectives).set({ pendingAssign: null, updatedAt: new Date() }).where(eq(assistantDirectives.id, id));
      await this.event(orgId, id, 'assign_cancelled', this.actorKind(viewer.role), { byUserId: viewer.userId });
    }
    return this.adminOne(orgId, viewer, id);
  }

  private async runPendingAssign(orgId: string, row: Row, by: DirectiveViewer | null) {
    const pa = row.pendingAssign;
    if (!pa) return;
    // Clear first so two callers never move twice.
    const cleared = await this.db
      .update(assistantDirectives)
      .set({ pendingAssign: null, updatedAt: new Date() })
      .where(and(eq(assistantDirectives.id, row.id), sql`${assistantDirectives.pendingAssign} IS NOT NULL`))
      .returning({ id: assistantDirectives.id });
    if (!cleared.length) return;
    // The background move (5 min, nobody tapped) runs as the giver with their real role and scope.
    const actor = by ?? (await this.giverOf(orgId, row));
    const leadIds = await this.keepOrgLeads(orgId, pa.leadIds, actor);
    const res = await this.leads.bulkReassign(orgId, actor.userId, leadIds, pa.userId, actor);
    const names = await this.context.userNames([pa.userId]);
    const note = `${res.reassigned} leads → ${names.get(pa.userId) || ''}`;
    const actorKind: DirectiveEventActor = by ? this.actorKind(by.role) : 'system';
    await this.event(orgId, row.id, 'assign_run', actorKind, { byUserId: by?.userId ?? null, userId: pa.userId, note, data: { reassigned: res.reassigned, failed: res.failed.length } });
    await this.event(orgId, row.id, 'reassigned', actorKind, { byUserId: by?.userId ?? null, userId: pa.userId, note });
    this.notify(orgId, [pa.userId], row.id, { assigned: res.reassigned });
  }

  /** Owner tap "Report now" (SQL only; any director in reach). */
  async reportNow(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    const s = await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    const reach = this.reachOf(row.audience, s.members.filter((m) => !m.blocked), s.teams);
    if (!s.scope.all && row.createdBy !== viewer.userId && !reach.some((uid) => s.scope.userIds.has(uid))) throw new NotFoundException('Instruction not found');
    const [settings, tz] = await Promise.all([this.watchSettings(orgId), loadOrgTimezone(this.db, orgId)]);
    await this.recordProgress(orgId, row, s.members, s.teams, settings, tz);
    await this.reports.buildReport(orgId, row, { members: s.members, tz, settings, actor: { userId: viewer.userId, actorKind: canDirect(viewer.role) ? 'owner' : 'manager' } });
    return this.adminOne(orgId, viewer, id);
  }

  /** A note on the instruction by anyone it reaches (member, manager, giver) or the copilot's directive_note tool. */
  async note(orgId: string, viewer: DirectiveViewer, id: string, text: string, actor: DirectiveEventActor = 'member') {
    const row = await this.row(orgId, id);
    const clean = (text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
    if (!clean) throw new BadRequestException('Write the note');
    const [members, teams] = await Promise.all([this.context.members(orgId), this.context.teams(orgId)]);
    const reach = this.reachOf(row.audience, members.filter((m) => !m.blocked), teams);
    const scope = canDirectScoped(viewer, members, teams);
    const allowed = canDirect(viewer.role) || row.createdBy === viewer.userId || reach.includes(viewer.userId) || reach.some((uid) => scope.userIds.has(uid));
    if (!allowed) throw new NotFoundException('Instruction not found');
    await this.event(orgId, id, 'note', actor === 'copilot' ? 'copilot' : this.actorKind(viewer.role), { byUserId: viewer.userId, userId: viewer.userId, note: clean });
    // The giver hears about member notes ("boss ko bolo ki…").
    if (row.createdBy !== viewer.userId) {
      const names = await this.context.userNames([viewer.userId]);
      const lang = await this.context.languageOf(orgId, row.createdBy);
      await this.notifications
        .createNotification(orgId, row.createdBy, `${names.get(viewer.userId) || ''}: ${row.text.slice(0, 60)}`, clean.slice(0, 200), 'workflow_alert', {
          event: 'assistant_directive_note',
          directiveId: id,
          memberUserId: viewer.userId,
        })
        .catch(() => undefined);
      this.realtime.emitToUser(orgId, row.createdBy, 'assistant:directive', { directiveId: id, note: true });
      void lang;
    }
    return { ok: true };
  }

  /** Copy an instruction as a fresh active one (same reach / leads / schedule), restated again. */
  async duplicate(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    await this.assertDirector(orgId, viewer);
    const row = await this.row(orgId, id);
    this.assertOwns(row, viewer);
    return this.create(orgId, viewer, {
      text: row.text,
      audience: normalizeAudience(row.audience),
      leadIds: (row.leadIds || []).map(String),
      priorityLevel: priorityLevelOf(row.priorityLevel, row.priority),
      scope: row.scope ?? null,
      schedule: scheduleOf(row.schedule),
      scheduleTime: row.scheduleTime,
      scheduleDays: row.scheduleDays ?? null,
      expiresAt: null,
      voiceKey: row.voice?.key ?? null,
      voiceSeconds: row.voice?.seconds ?? null,
    });
  }

  private async adminOne(orgId: string, viewer: DirectiveViewer, id: string): Promise<DirectiveAdmin> {
    const row = await this.row(orgId, id);
    return (await this.toAdmin(orgId, [row], viewer))[0];
  }

  // ---- member view (read-only) -----------------------------------------------------------------------

  /** Active, started, not expired instructions that reach this member, highest priority first. No writes. */
  async forMember(orgId: string, userId: string, role: string): Promise<MemberDirective[]> {
    const rows = await this.db
      .select()
      .from(assistantDirectives)
      .where(
        and(
          eq(assistantDirectives.organizationId, orgId),
          inArray(assistantDirectives.status, ['active', 'snoozed']),
          sql`${assistantDirectives.startsAt} <= now()`,
          sql`(${assistantDirectives.expiresAt} IS NULL OR ${assistantDirectives.expiresAt} > now())`,
        ),
      )
      .orderBy(desc(assistantDirectives.priority), desc(assistantDirectives.createdAt))
      .limit(100);
    if (!rows.length) return [];
    const [teams, settings, tz] = await Promise.all([this.context.teams(orgId), this.watchSettings(orgId), loadOrgTimezone(this.db, orgId)]);
    const nowOrg = zonedParts(new Date(), tz);
    const now = new Date();
    const myTeams = teamIdsOf(userId, teams);
    const mine = rows.filter((r) => {
      if (statusViewOf(r, now) !== 'active') return false;
      if (!audienceIncludes(r.audience, { userId, role }, myTeams)) return false;
      if (r.kind === 'instruction' && scheduleOf(r.schedule) === 'daily' && !occurrenceFor(r, nowOrg, tz, settings.startHour).open) return false;
      return true;
    });
    if (!mine.length) return [];
    const [reads, creators, notes] = await Promise.all([
      this.db
        .select()
        .from(assistantDirectiveReads)
        .where(and(eq(assistantDirectiveReads.userId, userId), inArray(assistantDirectiveReads.directiveId, mine.map((r) => r.id)))),
      this.context.userNames([...mine.map((r) => r.createdBy), ...mine.map((r) => r.answer?.byUserId).filter((x): x is string => !!x)]),
      this.db
        .select({ directiveId: assistantDirectiveEvents.directiveId, note: assistantDirectiveEvents.note })
        .from(assistantDirectiveEvents)
        .where(and(inArray(assistantDirectiveEvents.directiveId, mine.map((r) => r.id)), eq(assistantDirectiveEvents.kind, 'note'), eq(assistantDirectiveEvents.userId, userId)))
        .orderBy(desc(assistantDirectiveEvents.createdAt))
        .limit(100),
    ]);
    const touched = await Promise.all(
      mine.map((r) => {
        const ids = (r.leadIds || []).map(String);
        if (!ids.length) return Promise.resolve(new Set<string>());
        const since = scheduleOf(r.schedule) === 'daily' ? occurrenceFor(r, nowOrg, tz, settings.startHour).since : r.createdAt;
        return this.context.touchedLeads(orgId, ids, since).catch(() => new Set<string>());
      }),
    );
    return mine.map((r, i) => {
      const read = reads.find((x) => x.directiveId === r.id);
      const occ = scheduleOf(r.schedule) === 'daily' ? occurrenceFor(r, nowOrg, tz, settings.startHour) : null;
      return {
        id: r.id,
        text: r.text,
        fromName: creators.get(r.createdBy) || 'Owner',
        createdAt: r.createdAt.toISOString(),
        leadIds: (r.leadIds || []).map(String),
        priority: r.priority,
        seen: !!read?.seenAt,
        done: !!read?.doneAt,
        seenAt: read?.seenAt ? read.seenAt.toISOString() : null,
        voiceKey: r.voice?.key ?? null,
        voiceSeconds: r.voice?.seconds ?? null,
        touchedLeadIds: [...touched[i]],
        kind: (r.kind === 'question' ? 'question' : 'instruction') as 'instruction' | 'question',
        answer: r.answer ? { ...r.answer, byName: creators.get(r.answer.byUserId) || '' } : null,
        status: (STORED_STATUSES as readonly string[]).includes(r.status) ? (r.status as DirectiveStatus) : 'active',
        schedule: scheduleOf(r.schedule),
        scheduleTime: r.scheduleTime ?? null,
        priorityLevel: priorityLevelOf(r.priorityLevel, r.priority),
        restatement: r.restatement ? { text: r.restatement.text, plan: r.restatement.plan } : null,
        occurrenceDay: occ ? occ.day : null,
        myNote: notes.find((n) => n.directiveId === r.id)?.note || null,
      };
    });
  }

  /** Leads the member was told to work on (open directives) — they may see these. */
  async directiveLeadIds(orgId: string, userId: string, role: string): Promise<string[]> {
    const list = await this.forMember(orgId, userId, role);
    return [...new Set(list.filter((d) => !d.done).flatMap((d) => d.leadIds))];
  }

  private async assertReaches(orgId: string, userId: string, role: string, id: string) {
    const list = await this.forMember(orgId, userId, role);
    if (!list.some((d) => d.id === id)) throw new NotFoundException('Instruction not found');
  }

  async markSeen(orgId: string, userId: string, role: string, id: string) {
    await this.assertReaches(orgId, userId, role, id);
    await this.db
      .insert(assistantDirectiveReads)
      .values({ directiveId: id, userId, seenAt: new Date() })
      .onConflictDoUpdate({
        target: [assistantDirectiveReads.directiveId, assistantDirectiveReads.userId],
        set: { seenAt: sql`COALESCE(${assistantDirectiveReads.seenAt}, now())` },
      });
    return { ok: true };
  }

  async markDone(orgId: string, userId: string, role: string, id: string, note?: string) {
    await this.assertReaches(orgId, userId, role, id);
    await this.writeDone(id, userId);
    const clean = (note || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);
    if (clean) await this.event(orgId, id, 'note', 'member', { byUserId: userId, userId, note: clean });
    await this.event(orgId, id, 'done', 'member', { byUserId: userId, userId, note: clean });
    return { ok: true };
  }

  private async writeDone(id: string, userId: string) {
    const now = new Date();
    await this.db
      .insert(assistantDirectiveReads)
      .values({ directiveId: id, userId, seenAt: now, doneAt: now })
      .onConflictDoUpdate({
        target: [assistantDirectiveReads.directiveId, assistantDirectiveReads.userId],
        set: {
          seenAt: sql`COALESCE(${assistantDirectiveReads.seenAt}, now())`,
          doneAt: now,
        },
      });
  }

  /** People, teams and roles a directive can be for (the pickers) — managers see only their set. */
  async audienceOptions(orgId: string, viewer: DirectiveViewer) {
    const s = await this.assertDirector(orgId, viewer);
    const members = s.members.filter((m) => !m.blocked && (s.scope.all || s.scope.userIds.has(m.userId)));
    const teams = s.teams.filter((t) => s.scope.all || t.leadUserId === viewer.userId);
    return {
      members: members.map((m) => ({ id: m.userId, name: m.name, role: m.role, aiAgent: m.aiAgent })),
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        memberIds: [...new Set([...(t.leadUserId ? [t.leadUserId] : []), ...t.memberUserIds])],
      })),
      roles: s.scope.all ? [...DIRECTIVE_ROLES] : [],
      managerScope: !s.scope.all,
    };
  }

  // ---- the per-org tick (every write that is not an explicit action lives here) --------------------------

  /**
   * Called once per org from the watch loop (5 min): daily occurrences, snooze resume, held lead moves,
   * per-member progress events, auto-done + done report, segment refresh once a day, evening digest.
   */
  async tick(orgId: string, now = new Date()): Promise<void> {
    const [settings, tz, members, teams] = await Promise.all([
      this.watchSettings(orgId),
      loadOrgTimezone(this.db, orgId),
      this.context.members(orgId),
      this.context.teams(orgId),
    ]);
    const nowOrg = zonedParts(now, tz);
    const day = `${nowOrg.year}-${String(nowOrg.month).padStart(2, '0')}-${String(nowOrg.day).padStart(2, '0')}`;
    const rows = await this.db
      .select()
      .from(assistantDirectives)
      .where(
        and(
          eq(assistantDirectives.organizationId, orgId),
          eq(assistantDirectives.kind, 'instruction'),
          inArray(assistantDirectives.status, ['active', 'snoozed']),
        ),
      )
      .limit(300);
    const live = members.filter((m) => !m.blocked);
    for (const row of rows) {
      try {
        // Snooze over → active again.
        if (row.status === 'snoozed' && row.snoozedUntil && row.snoozedUntil.getTime() <= now.getTime()) {
          await this.db.update(assistantDirectives).set({ status: 'active', snoozedUntil: null, updatedAt: now }).where(eq(assistantDirectives.id, row.id));
          row.status = 'active';
          await this.event(orgId, row.id, 'resumed', 'system', { note: 'snooze ended' });
          this.notify(orgId, this.reachOf(row.audience, live, teams), row.id);
        }
        if (row.status !== 'active') continue;
        if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) continue;
        // Held lead move past its time and untouched since create.
        if (row.pendingAssign && new Date(row.pendingAssign.runAt).getTime() <= now.getTime()) {
          await this.runPendingAssign(orgId, row, null);
          row.pendingAssign = null;
        }
        // Daily occurrence (atomic: one caller wins).
        if (scheduleOf(row.schedule) === 'daily') {
          const occ = occurrenceFor(row, nowOrg, tz, settings.startHour);
          if (occ.fresh && (await this.openOccurrence(row.id, occ.day))) {
            await this.db.update(assistantDirectiveReads).set({ doneAt: null }).where(eq(assistantDirectiveReads.directiveId, row.id));
            await this.event(orgId, row.id, 'occurrence', 'system', { note: occ.day, data: { day: occ.day } });
            row.lastOccurrenceDay = occ.day;
            this.notify(orgId, this.reachOf(row.audience, live, teams), row.id);
          }
          if (!occ.open) continue;
        }
        // Segment refresh once per org day (new matching leads join, cap 200, removed stay).
        if (row.scope?.kind === 'segment' && row.scope.segmentPresetId && settings.segmentRefresh !== false) {
          const resolvedDay = (row.scope.resolvedAt || '').slice(0, 10);
          if (resolvedDay < day) {
            try {
              const giver = await this.giverOf(orgId, row);
              const fresh = await this.keepOrgLeads(orgId, await this.resolveSegment(orgId, giver, row.scope.segmentPresetId), giver);
              const merged = [...new Set([...(row.leadIds || []).map(String), ...fresh])].slice(0, MAX_LEADS);
              const scope = { ...row.scope, resolvedAt: now.toISOString() };
              await this.db.update(assistantDirectives).set({ leadIds: merged, scope, updatedAt: now }).where(eq(assistantDirectives.id, row.id));
              row.leadIds = merged;
              row.scope = scope;
            } catch (err) {
              this.logger.warn(`segment refresh ${row.id} failed: ${String(err)}`);
            }
          }
        }
        const progress = await this.recordProgress(orgId, row, members, teams, settings, tz, nowOrg);
        // Auto-done for once / until_done.
        const reach = this.reachOf(row.audience, live, teams);
        const reads = await this.db.select().from(assistantDirectiveReads).where(eq(assistantDirectiveReads.directiveId, row.id));
        const doneMembers = reach.filter((uid) => reads.some((x) => x.userId === uid && x.doneAt)).length;
        const allTouched = new Set<string>();
        for (const t of progress.values()) for (const lid of t.leads) allTouched.add(lid);
        if (autoDoneReached({ schedule: scheduleOf(row.schedule), reach: reach.length, doneMembers, totalLeads: (row.leadIds || []).length, touchedLeads: allTouched.size })) {
          const [done] = await this.db
            .update(assistantDirectives)
            .set({ status: 'done', doneAt: now, updatedAt: now })
            .where(and(eq(assistantDirectives.id, row.id), eq(assistantDirectives.status, 'active')))
            .returning();
          if (done) {
            await this.event(orgId, row.id, 'done', 'system', { note: 'every member finished' });
            await this.reports.doneReport(orgId, done, { members, tz, settings }).catch((err) => this.logger.warn(`done report ${row.id} failed: ${String(err)}`));
            this.notify(orgId, [row.createdBy, ...reach], row.id, { done: true });
          }
        }
      } catch (err) {
        this.logger.warn(`directive tick ${row.id} failed: ${String(err)}`);
      }
    }
    // Evening digest: one per giver per org day, from endHour − 1 (24 → 23).
    const digestHour = Math.min(23, settings.endHour) - 1;
    if (nowOrg.hour >= digestHour) {
      await this.reports.eveningDigest(orgId, { day, tz, settings, members }).catch((err) => this.logger.warn(`directive digest failed: ${String(err)}`));
    }
  }

  /** One atomic UPDATE: only the caller that gets a row back opens today's occurrence. */
  async openOccurrence(id: string, day: string): Promise<boolean> {
    const rows = (await this.db.execute(sql`
      UPDATE assistant_directives SET last_occurrence_day = ${day}::date
      WHERE id = ${id}::uuid AND (last_occurrence_day IS NULL OR last_occurrence_day < ${day}::date)
      RETURNING id
    `)) as unknown as unknown[];
    return Array.isArray(rows) ? rows.length > 0 : (rows as any)?.rowCount > 0;
  }

  /**
   * Per-member progress (A1): diffs touchedLeadsByUser against Redis and writes one `progress` event per
   * (directive, member) whose counts grew. Called from the tick and from Report now — never from forMember.
   */
  async recordProgress(orgId: string, row: Row, members: AssistantMember[], teams: AssistantTeam[], settings: WatchSettings, tz: string, nowOrg = zonedParts(new Date(), tz)) {
    const ids = (row.leadIds || []).map(String);
    if (!ids.length) return new Map<string, TouchedByUser>();
    const since = scheduleOf(row.schedule) === 'daily' ? occurrenceFor(row, nowOrg, tz, settings.startHour).since : row.createdAt;
    const touched = await this.context.touchedLeadsByUser(orgId, ids, since);
    const key = `assistant:directive:progress:${row.id}`;
    let last: ProgressCounts = {};
    const raw = await this.redis.get(key).catch(() => null);
    if (raw) {
      try {
        last = JSON.parse(raw) as ProgressCounts;
      } catch {
        last = {};
      }
    } else {
      // Rebuild from the last progress events (Redis lost).
      const evs = await this.db
        .select({ data: assistantDirectiveEvents.data })
        .from(assistantDirectiveEvents)
        .where(and(eq(assistantDirectiveEvents.directiveId, row.id), eq(assistantDirectiveEvents.kind, 'progress')))
        .orderBy(asc(assistantDirectiveEvents.createdAt))
        .limit(500);
      for (const e of evs) {
        const d = e.data as Record<string, unknown>;
        if (typeof d.userId === 'string') last[d.userId] = { touched: Number(d.touched) || 0, calls: Number(d.calls) || 0, messages: Number(d.messages) || 0, stageMoves: Number(d.stageMoves) || 0 };
      }
    }
    const reach = new Set(this.reachOf(row.audience, members.filter((m) => !m.blocked), teams));
    const names = new Map(members.map((m) => [m.userId, m.name]));
    const next: ProgressCounts = { ...last };
    let changed = false;
    for (const [userId, t] of touched) {
      if (!reach.has(userId)) continue;
      const cur = { touched: t.leads.size, calls: t.calls, messages: t.messages, stageMoves: t.stageMoves };
      const prev = last[userId];
      const grew = !prev || cur.touched > prev.touched || cur.calls > prev.calls || cur.messages > prev.messages || cur.stageMoves > prev.stageMoves;
      if (!grew) continue;
      changed = true;
      next[userId] = cur;
      const details = await this.context.touchDetails(orgId, userId, ids, since, 2).catch(() => []);
      const lang = await this.context.languageOf(orgId, row.createdBy);
      const note = details.length
        ? details
            .map((d) =>
              d.kind === 'stage' && d.stage
                ? tr(lang, 'assistant.directive.progressLine', { name: d.leadName, stage: d.stage })
                : `${d.kind === 'call' ? 'Called' : d.kind === 'message' ? 'Messaged' : 'Worked on'} ${d.leadName}`.trim(),
            )
            .join(' · ')
        : `${names.get(userId) || ''}: ${cur.touched}/${ids.length}`;
      await this.event(orgId, row.id, 'progress', 'copilot', { userId, note, data: { userId, leadIds: [...t.leads].slice(0, 50), total: ids.length, ...cur } });
    }
    if (changed || !raw) await this.redis.set(key, JSON.stringify(next), 7 * 24 * 3600).catch(() => undefined);
    return touched;
  }
}
