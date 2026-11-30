/**
 * Morning Brief setup per member (docs/ai-agent/brief-and-ai-employees-spec.md Part A).
 *
 * - `get` / `update` / `preview`: the same three calls behind `GET/PATCH /assistant/brief/:userId`,
 *   `POST /assistant/brief/:userId/preview` and the MCP tools `get_member_brief`,
 *   `update_member_brief`, `preview_member_brief` (same access rule everywhere).
 * - `customBlocks`: the owner's own sections of an edition (saved lead filter, task filter, a
 *   question the agent answers, fixed text), called by AssistantEditionService.build.
 *
 * Who may change it: owner / admin any member; a manager the members of their own team; a member
 * the order and visibility of their own built-in sections, only while `memberCanEdit` is on.
 * The setup is the member app key `aiAgentBrief`, so member templates carry it.
 */
import { BadRequestException, ForbiddenException, forwardRef, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizationMemberships } from '../../core/database/schema/index.js';
import { savedLeadFilters } from '../../core/database/schema/leads.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { parseAppSettings } from '../../shared/policies/member-app-config.js';
import {
  BRIEF_CUSTOM_PREFIX,
  BRIEF_DEFAULT_DAYS,
  BRIEF_LEADER_SECTIONS,
  BRIEF_LIST_SECTIONS,
  BRIEF_MAX_CUSTOM,
  BRIEF_SECTION_IDS,
  briefCustomId,
  briefHash,
  briefProblem,
  memberOwnSections,
  parseMemberBrief,
  resolveBrief,
  type BriefCustomSection,
  type BriefSectionEntry,
  type BriefSectionId,
  type MemberBrief,
  type ResolvedBrief,
} from '../../shared/policies/member-brief.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import { parseMembershipSettings, patchMembershipSettings } from '../../shared/utils/membership-settings.util.js';
import { addDaysToKey, loadOrgTimezone, zonedKeyStart, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { withNonSellSegmentsExcluded } from '../ai/services/segment-playbooks/customer-type-mode.query.js';
import { LeadFilterPresetsService } from '../leads/filter/lead-filter-presets.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { mergeListArg } from '../mcp/mcp-list-merge.util.js';
import type { OrganizationsService } from '../organizations/organizations.service.js';
import { tr } from '../task-engine/i18n/translate.js';
import { assertBudgetAllowed, generateForService } from './assistant-ai.adapter.js';
import { managerSetOf } from './assistant-brain.guard.js';
import { AssistantBudgetExceededError, AssistantBudgetService } from './assistant-budget.service.js';
import { AssistantContextService } from './assistant-context.service.js';
import { AssistantWatchService } from './assistant-watch.service.js';
import type { AssistantBlock, AssistantLanguage, PlanItem } from './assistant.types.js';
import { languagePromptName } from '../../shared/i18n/app-languages.js';

/** One flash-lite call per member per edition; counted in the member's daily AI Agent budget. */
export const BRIEF_ASK_OP = 'staff_assistant_brief_ask';
const ASK_TTL_SECONDS = 36 * 3600;
const DIRECTORS = new Set(['owner', 'admin', 'super_admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BriefViewer = { organizationId: string; userId: string; role: string };
/** full = the whole setup; own = order / visibility of their own built-in sections; view = read only. */
export type BriefAccess = 'full' | 'own' | 'view';

export type BriefSectionView = BriefSectionEntry & {
  custom: boolean;
  /** Owner section: its title and kind. */
  title?: string;
  kind?: BriefCustomSection['kind'];
  /** This viewer cannot move or switch it. */
  locked: boolean;
  /** Team / week review: shown only to members who lead people. */
  leaderOnly: boolean;
  /** A list section: `size` caps its rows. */
  list: boolean;
};

export interface BriefView {
  userId: string;
  name: string;
  role: string;
  /** false = no setup saved: today's fixed recipe, every day. */
  saved: boolean;
  access: BriefAccess;
  timezone: string;
  brief: {
    sections: BriefSectionView[];
    custom: BriefCustomSection[];
    time: string;
    days: string[];
    length: string;
    note: string;
    memberCanEdit: boolean;
  };
  /** What an empty field falls back to. */
  defaults: { time: string; days: string[]; length: 'standard' };
  /** Section ids an owner can list, in the default order. */
  catalogue: Array<{ id: BriefSectionId; leaderOnly: boolean; list: boolean }>;
  /** Saved lead filters a `leads` section can use (full access only). */
  presets?: Array<{ id: string; name: string }>;
  /** The saved setup as stored, without the member's own order (full access only; null = none saved). */
  raw?: MemberBrief | null;
  /** Hash of the saved setup (cache keys / "changed since" checks). */
  hash: string;
}

/** The request body of an update (PATCH and `update_member_brief`); every field optional. */
export type BriefPatch = {
  sections?: unknown;
  custom?: unknown;
  time?: unknown;
  days?: unknown;
  length?: unknown;
  note?: unknown;
  memberCanEdit?: unknown;
  /** {"sections": [ids], "custom": [ids]} removes saved entries. */
  listRemove?: unknown;
  /** ["sections" | "custom"]: the sent list is the whole new list. */
  listReplace?: unknown;
  /** Start from this member's saved setup (Copy to…). */
  copyFromUserId?: unknown;
  /** true = remove the setup (back to the default brief). */
  reset?: unknown;
};

type EditionPreview = (
  viewer: BriefViewer,
  brief: MemberBrief | null,
) => Promise<{ text: string; blocks: AssistantBlock[] }>;

@Injectable()
export class AssistantBriefService {
  private readonly logger = new Logger(AssistantBriefService.name);
  private previewer?: EditionPreview;

  constructor(
    private readonly database: DatabaseService,
    private readonly context: AssistantContextService,
    private readonly watch: AssistantWatchService,
    private readonly redis: RedisService,
    private readonly moduleRef: ModuleRef,
    @Inject(forwardRef(() => LeadsService)) private readonly leads: LeadsService,
    @Inject(forwardRef(() => LeadFilterPresetsService)) private readonly presets: LeadFilterPresetsService,
    @Optional() private readonly budget?: AssistantBudgetService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** AssistantEditionService hands over its builder (it lives in a module this one cannot import). */
  bindPreview(fn: EditionPreview): void {
    this.previewer = fn;
  }

  /**
   * OrganizationsService.updateMember, loaded on first use: a top-level import would pull the
   * organizations files into every module that imports the AI Agent core.
   */
  protected async memberWriter(): Promise<Pick<OrganizationsService, 'updateMember'>> {
    const { OrganizationsService: token } = await import('../organizations/organizations.service.js');
    return this.moduleRef.get(token, { strict: false });
  }

  // ---- reads -----------------------------------------------------------------------------------

  /** The member's raw `settings.app` and its parsed Morning Brief setup (null = none saved). */
  private async stored(orgId: string, userId: string): Promise<{ app: Record<string, unknown>; brief: MemberBrief | null } | null> {
    const [row] = await this.db
      .select({ settings: organizationMemberships.settings })
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, orgId), eq(organizationMemberships.userId, userId)))
      .limit(1);
    if (!row) return null;
    const raw = parseMembershipSettings(row.settings).app;
    const app = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    return { app, brief: parseAppSettings(app).aiAgentBrief ?? null };
  }

  /** The saved setup of a member (null = none): what the edition builder reads. */
  async savedBrief(orgId: string, userId: string): Promise<MemberBrief | null> {
    return (await this.stored(orgId, userId))?.brief ?? null;
  }

  /** Saved setups of every member of an org that has one (the morning loop reads them in one go). */
  async savedBriefs(orgId: string): Promise<Map<string, MemberBrief>> {
    const rows = (await this.db.execute(sql`
      SELECT user_id, settings->'app'->'aiAgentBrief' AS brief
      FROM organization_memberships
      WHERE organization_id = ${orgId} AND blocked_at IS NULL AND settings->'app'->'aiAgentBrief' IS NOT NULL
    `)) as unknown as Array<{ user_id: string; brief: unknown }>;
    const out = new Map<string, MemberBrief>();
    for (const r of rows) {
      const brief = parseMemberBrief(r.brief);
      if (brief) out.set(String(r.user_id), brief);
    }
    return out;
  }

  private async accessOf(viewer: BriefViewer, userId: string) {
    if (!UUID.test(userId)) throw new NotFoundException('Member not found');
    const members = await this.context.members(viewer.organizationId);
    const target = members.find((m) => m.userId === userId);
    if (!target) throw new NotFoundException('Member not found');
    const role = (viewer.role || '').toLowerCase();
    let full = DIRECTORS.has(role);
    if (!full && role === 'manager' && userId !== viewer.userId) {
      full = managerSetOf(viewer.userId, members, await this.context.teams(viewer.organizationId)).has(userId);
    }
    if (!full && userId !== viewer.userId) {
      throw new ForbiddenException(role === 'manager' ? 'You can open the Morning Brief of your own team only' : 'You can open your own Morning Brief only');
    }
    const leader = target.role !== 'agent' || members.some((m) => m.reportsToUserId === userId && !m.blocked);
    return { target, full, leader, role };
  }

  private view(
    target: { userId: string; name: string; role: string },
    brief: MemberBrief | null,
    access: BriefAccess,
    extra: { startHour: number; timezone: string; leader: boolean; presets?: Array<{ id: string; name: string }> },
  ): BriefView {
    // The editor shows the owner's order; a member sees their own order on top of it.
    const r = resolveBrief(access === 'full' && brief ? { ...brief, mine: undefined } : brief, { startHour: extra.startHour });
    const ownerOff = new Set((brief?.sections ?? []).filter((s) => !s.on).map((s) => s.id));
    const titles = new Map(r.custom.map((c) => [`${BRIEF_CUSTOM_PREFIX}${c.id}`, c]));
    const sections: BriefSectionView[] = [];
    for (const id of r.order) {
      const custom = titles.get(id);
      const leaderOnly = BRIEF_LEADER_SECTIONS.includes(id as BriefSectionId);
      // A member never sees the sections of people who lead a team, so they are not in their list.
      if (leaderOnly && !extra.leader && access !== 'full') continue;
      sections.push({
        id,
        on: r.on[id] !== false,
        ...(r.size[id] ? { size: r.size[id] } : {}),
        custom: !!custom,
        ...(custom ? { title: custom.title, kind: custom.kind } : {}),
        locked: access === 'view' || (access === 'own' && (!!custom || ownerOff.has(id))),
        leaderOnly,
        list: BRIEF_LIST_SECTIONS.includes(id as BriefSectionId),
      });
    }
    const defaults = resolveBrief({}, { startHour: extra.startHour });
    return {
      userId: target.userId,
      name: target.name,
      role: target.role,
      saved: !!brief,
      access,
      timezone: extra.timezone,
      brief: { sections, custom: r.custom, time: r.time, days: r.days, length: r.length, note: r.note, memberCanEdit: r.memberCanEdit },
      defaults: { time: defaults.time, days: [...BRIEF_DEFAULT_DAYS], length: 'standard' },
      catalogue: BRIEF_SECTION_IDS.map((id) => ({ id, leaderOnly: BRIEF_LEADER_SECTIONS.includes(id), list: BRIEF_LIST_SECTIONS.includes(id) })),
      ...(extra.presets ? { presets: extra.presets } : {}),
      ...(access === 'full' ? { raw: brief ? ownerPart(brief) : null } : {}),
      hash: briefHash(brief),
    };
  }

  /** GET /assistant/brief/:userId · MCP get_member_brief. */
  async get(viewer: BriefViewer, userId: string): Promise<BriefView> {
    const { target, full, leader } = await this.accessOf(viewer, userId);
    const org = viewer.organizationId;
    const [stored, settings, timezone, presets] = await Promise.all([
      this.stored(org, userId),
      this.watch.getSettings(org),
      loadOrgTimezone(this.db, org),
      full ? this.presets.list(org, viewer.userId, 'owner').catch(() => []) : Promise.resolve(undefined),
    ]);
    const brief = stored?.brief ?? null;
    const access: BriefAccess = full ? 'full' : brief?.memberCanEdit ? 'own' : 'view';
    return this.view(target, brief, access, {
      startHour: settings.startHour,
      timezone,
      leader,
      presets: presets?.map((p) => ({ id: p.id, name: p.name })),
    });
  }

  // ---- writes ----------------------------------------------------------------------------------

  /**
   * The setup after a change. Lists merge by id (a sent id updates that entry, a new one is added;
   * `listRemove` deletes, `listReplace` makes the sent list the whole list); a field set to null
   * goes back to its default; fields not sent stay as saved.
   */
  private merged(base: MemberBrief, patch: BriefPatch): MemberBrief {
    const args = definedOnly(patch) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...base };
    delete next.mine;
    for (const key of ['time', 'days', 'length', 'note', 'memberCanEdit'] as const) {
      if (!(key in args)) continue;
      if (args[key] === null || args[key] === '') delete next[key];
      else next[key] = args[key];
    }
    // New owner sections get an id from their title (the id is what later calls merge by).
    if (Array.isArray(args.custom)) {
      const taken = (base.custom ?? []).map((c) => c.id);
      args.custom = args.custom.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
        const c = item as Record<string, unknown>;
        if (typeof c.id === 'string' && c.id.trim()) return { ...c, id: c.id.trim().toLowerCase() };
        const id = briefCustomId(String(c.title ?? ''), taken);
        taken.push(id);
        return { ...c, id };
      });
    }
    const idKey = (item: unknown) => String((item as { id?: unknown } | null)?.id ?? '').trim().toLowerCase();
    const custom = mergeListArg<unknown>({ ...args, custom: args.custom === null ? [] : args.custom }, 'custom', base.custom ?? [], idKey);
    if (custom !== undefined) next.custom = custom;
    // Section ids are case-sensitive (`dontLose`): matched as sent.
    const sectionKey = (item: unknown) => String((item as { id?: unknown } | null)?.id ?? '').trim();
    const removeSections = sectionsRemoved(args.listRemove);
    const sectionArgs = { ...args, sections: args.sections === null ? [] : args.sections, listRemove: undefined };
    let sections = mergeListArg<unknown>(sectionArgs, 'sections', base.sections ?? [], sectionKey);
    if (removeSections.length) sections = (sections ?? base.sections ?? []).filter((s) => !removeSections.includes(sectionKey(s)));
    if (sections !== undefined) next.sections = sections;
    if (args.sections === null) delete next.sections;
    if (args.custom === null) delete next.custom;

    const problem = briefProblem(next);
    if (problem) throw new BadRequestException(problem);
    if (Array.isArray(next.custom) && next.custom.length > BRIEF_MAX_CUSTOM) {
      throw new BadRequestException(`At most ${BRIEF_MAX_CUSTOM} custom sections`);
    }
    return parseMemberBrief(next) ?? {};
  }

  /** Every saved lead filter a `leads` section names must exist in this org. */
  private async assertPresets(orgId: string, brief: MemberBrief): Promise<void> {
    const ids = [...new Set((brief.custom ?? []).filter((c) => c.kind === 'leads' && c.presetId).map((c) => c.presetId as string))];
    if (!ids.length) return;
    const rows = await this.db.select({ id: savedLeadFilters.id }).from(savedLeadFilters).where(eq(savedLeadFilters.organizationId, orgId));
    const known = new Set(rows.map((r) => String(r.id).toLowerCase()));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length) throw new BadRequestException('Saved filter not found. Pick one from Leads → saved filters (list_lead_filter_presets).');
  }

  /** PATCH /assistant/brief/:userId · MCP update_member_brief. */
  async update(viewer: BriefViewer, userId: string, patch: BriefPatch): Promise<BriefView> {
    const { full } = await this.accessOf(viewer, userId);
    const org = viewer.organizationId;
    const stored = await this.stored(org, userId);
    if (!stored) throw new NotFoundException('Member not found');
    const sent = definedOnly(patch ?? {}) as BriefPatch;

    if (!full) {
      // A member on their own brief: order and visibility of the built-in sections only.
      if (!stored.brief?.memberCanEdit) throw new ForbiddenException('Only the owner or an admin can change your Morning Brief');
      const other = Object.keys(sent).filter((k) => k !== 'sections' && k !== 'reset');
      if (other.length) throw new ForbiddenException('You can change only the order and visibility of the built-in sections');
      const all = sent.reset === true ? [] : memberOwnSections(sent.sections);
      if (!all) throw new BadRequestException('sections must be a list of { id, on }');
      // A section the owner switched off is not theirs to keep off (or on): it follows the owner.
      const ownerOff = new Set((stored.brief.sections ?? []).filter((x) => !x.on).map((x) => x.id));
      const mine = all.filter((m) => !ownerOff.has(m.id));
      const { mine: _old, ...owner } = stored.brief;
      const brief: MemberBrief = mine.length ? { ...owner, mine } : owner;
      await patchMembershipSettings(this.db, userId, org, { app: { ...stored.app, aiAgentBrief: brief } });
      return this.get(viewer, userId);
    }

    let base: MemberBrief = stored.brief ?? {};
    if (sent.copyFromUserId !== undefined && sent.copyFromUserId !== null) {
      const from = String(sent.copyFromUserId);
      const source = await this.accessOf(viewer, from);
      if (!source.full) throw new ForbiddenException('You cannot copy the Morning Brief of this member');
      base = (await this.savedBrief(org, from)) ?? {};
    }
    const { copyFromUserId: _from, reset, ...fields } = sent;
    const untouched = Object.keys(fields).length === 0;
    const copied = sent.copyFromUserId !== undefined && sent.copyFromUserId !== null;
    if (reset !== true && untouched && !copied) throw new BadRequestException('Nothing to change');
    const next = reset === true ? null : this.merged(base, fields);
    if (next) await this.assertPresets(org, next);
    // Same write path as every other member app key: provenance (aiAgentMeta), Brain history events,
    // "changed by hand" on a member who follows a template. The member's own order is kept there.
    const orgs = await this.memberWriter();
    // On their own membership the role checks are for other people's setup (as PATCH members/me).
    const actingRole = userId === viewer.userId ? 'owner' : viewer.role;
    await orgs.updateMember(org, actingRole, viewer.userId, userId, { app: { aiAgentBrief: next } });
    return this.get(viewer, userId);
  }

  /**
   * POST /assistant/brief/:userId/preview · MCP preview_member_brief: the brief built for that
   * member now. Nothing is saved to their thread and no push goes out. `draft` (full access only)
   * previews a setup that is not saved yet.
   */
  async preview(viewer: BriefViewer, userId: string, draft?: unknown): Promise<{ text: string; blocks: AssistantBlock[]; saved: boolean }> {
    const { target, full } = await this.accessOf(viewer, userId);
    if (!this.previewer) throw new BadRequestException('The Morning Brief preview is not available right now');
    const stored = await this.stored(viewer.organizationId, userId);
    let brief = stored?.brief ?? null;
    if (draft !== undefined && draft !== null) {
      if (!full) throw new ForbiddenException('Only the owner or an admin can preview a changed Morning Brief');
      const next = this.merged({}, { ...(draft as BriefPatch), listReplace: ['sections', 'custom'] });
      brief = stored?.brief?.mine?.length ? { ...next, mine: stored.brief.mine } : next;
    }
    const built = await this.previewer({ organizationId: viewer.organizationId, userId, role: target.role }, brief);
    return { ...built, saved: !!stored?.brief };
  }

  // ---- owner sections of an edition --------------------------------------------------------------

  /**
   * The owner's own sections, keyed `custom:<id>`. Hidden ones are not computed. `summary` is the
   * rest of the edition as plain lines (the `ask` section's context).
   */
  async customBlocks(
    v: BriefViewer,
    r: ResolvedBrief,
    ctx: { lang: AssistantLanguage; day: string; tz: string; summary: () => string | null },
  ): Promise<Record<string, AssistantBlock | null>> {
    const out: Record<string, AssistantBlock | null> = {};
    for (const c of r.custom) {
      const key = `${BRIEF_CUSTOM_PREFIX}${c.id}`;
      if (r.on[key] === false) continue;
      const limit = Math.min(c.limit ?? 5, r.length === 'short' ? 3 : 30);
      try {
        out[key] =
          c.kind === 'leads'
            ? await this.leadsBlock(v, c, limit, ctx.lang)
            : c.kind === 'tasks'
              ? await this.tasksBlock(v, c, limit, ctx)
              : c.kind === 'ask'
                ? await this.askBlock(v, c, ctx)
                : note(c.title, String(c.text || '').split('\n'));
      } catch (err) {
        this.logger.warn(`Brief section ${c.id} for ${v.userId} failed: ${String(err)}`);
        out[key] = null;
      }
    }
    return out;
  }

  /** A saved lead filter, for this member's own leads: the count in the title and the first leads as cards. */
  private async leadsBlock(v: BriefViewer, c: BriefCustomSection, limit: number, lang: AssistantLanguage): Promise<AssistantBlock> {
    const org = v.organizationId;
    const [preset] = await this.db
      .select({ id: savedLeadFilters.id, filterSpec: savedLeadFilters.filterSpec })
      .from(savedLeadFilters)
      .where(and(eq(savedLeadFilters.id, c.presetId as string), eq(savedLeadFilters.organizationId, org)))
      .limit(1);
    if (!preset) return note(c.title, [tr(lang, 'assistant.brief.filterMissing')]);
    const spec = this.presets.getFilterSpecFromPreset(preset);
    const query: Record<string, unknown> = {};
    if (spec.filters.length) query.filters = JSON.stringify({ filters: spec.filters, logic: spec.logic });
    query.excludeSegmentId = await withNonSellSegmentsExcluded(this.db, org, null);
    // Everyone's leads only for an owner / admin who asked for it; anyone else sees their own.
    if (c.assigned !== false || !DIRECTORS.has((v.role || '').toLowerCase())) query.assignedUserId = v.userId;
    const { ids, total } = await this.leads.listIds(org, query as never, { max: limit });
    const cards = await this.context.leadCards(org, ids.slice(0, limit));
    if (!cards.length) return note(c.title, [tr(lang, 'assistant.brief.noLeads')]);
    return { type: 'leads', title: tr(lang, 'assistant.brief.countTitle', { title: c.title, n: total }), leads: cards };
  }

  /** The member's open tasks narrowed by kind / category / due, as a plan list. */
  private async tasksBlock(
    v: BriefViewer,
    c: BriefCustomSection,
    limit: number,
    ctx: { lang: AssistantLanguage; day: string; tz: string },
  ): Promise<AssistantBlock> {
    const start = zonedKeyStart(ctx.day, ctx.tz).toISOString();
    const end = zonedKeyStart(addDaysToKey(ctx.day, 1), ctx.tz).toISOString();
    const due =
      c.due === 'overdue'
        ? sql`AND t.due_at < now()`
        : c.due === 'today'
          ? sql`AND t.due_at >= ${start}::timestamptz AND t.due_at < ${end}::timestamptz`
          : sql``;
    const rows = (await this.db.execute(sql`
      SELECT t.id, t.title, t.lead_id, t.due_at, COALESCE(t.conversation_id, l.conversation_id) AS conversation_id,
             l.name AS lead_name, count(*) OVER() AS total
      FROM tasks t
      LEFT JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL
      WHERE t.organization_id = ${v.organizationId} AND t.status IN ('todo','in_progress') AND t.deleted_at IS NULL
        AND (t.assigned_to_id = ${v.userId} OR (t.assigned_to_id IS NULL AND t.candidate_user_ids @> ${JSON.stringify([v.userId])}::jsonb))
        ${c.taskKind ? sql`AND t.work_kind = ${c.taskKind}` : sql``}
        ${c.category ? sql`AND lower(COALESCE(t.metadata->>'category', '')) = ${c.category.toLowerCase()}` : sql``}
        ${due}
      ORDER BY (t.due_at IS NULL), t.due_at ASC
      LIMIT ${limit}
    `)) as unknown as Array<Record<string, unknown>>;
    if (!rows.length) return note(c.title, [tr(ctx.lang, 'assistant.brief.noTasks')]);
    const now = Date.now();
    const items: PlanItem[] = rows.map((row) => {
      const at = row.due_at ? new Date(row.due_at as string | Date) : null;
      const today = !!at && at.getTime() >= Date.parse(start) && at.getTime() < Date.parse(end);
      const p = at && today ? zonedParts(at, ctx.tz) : null;
      return {
        time: p ? `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}` : null,
        title: String(row.title || ''),
        kind: 'task',
        leadId: (row.lead_id as string) ?? null,
        leadName: (row.lead_name as string) ?? null,
        taskId: String(row.id),
        conversationId: (row.conversation_id as string) ?? null,
        overdue: !!at && at.getTime() < now,
      };
    });
    return { type: 'plan', title: tr(ctx.lang, 'assistant.brief.countTitle', { title: c.title, n: Number(rows[0].total || rows.length) }), items };
  }

  /**
   * The owner's question, answered from the member's brief. One model call per member per day per
   * question (the answer is kept for the day; a changed question is a new one), counted in the
   * member's daily AI Agent budget; over budget = a line saying so, no call.
   */
  private async askBlock(
    v: BriefViewer,
    c: BriefCustomSection,
    ctx: { lang: AssistantLanguage; day: string; summary: () => string | null },
  ): Promise<AssistantBlock> {
    const org = v.organizationId;
    const key = `assistant:brief:ask:${org}:${v.userId}:${ctx.day}:${briefHash([c.prompt, ctx.lang])}`;
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) return note(c.title, answerLines(cached));
    try {
      await assertBudgetAllowed(this.budget, org, v.userId, BRIEF_ASK_OP);
    } catch (err) {
      if (err instanceof AssistantBudgetExceededError) return note(c.title, [tr(ctx.lang, 'assistant.brief.askBudget')]);
      throw err;
    }
    const system = [
      'You write one short section of a salesperson\'s morning brief inside Leadhood.',
      'Answer the manager\'s question for this one member, only from the data given. If the data does not answer it, say so in one line.',
      'At most 5 short lines, one point per line, no headings, no markdown, no greetings. Use customer names exactly as given. Never invent numbers, prices or promises.',
      `Write in ${languagePromptName(ctx.lang)}.`,
    ].join('\n');
    const prompt = `Question from the manager: ${c.prompt}\n\nThe member's brief today (${ctx.day}):\n${ctx.summary() || 'Nothing is pending today.'}`;
    try {
      const aiCore = this.moduleRef.get(AiCoreService, { strict: false });
      const res = await generateForService(aiCore, org, BRIEF_ASK_OP, prompt, system, { userId: v.userId, timeoutMs: 15_000 });
      const lines = answerLines(res.text);
      if (!lines.length) return note(c.title, [tr(ctx.lang, 'assistant.brief.askFailed')]);
      await this.redis.set(key, lines.join('\n'), ASK_TTL_SECONDS).catch(() => undefined);
      return note(c.title, lines);
    } catch (err) {
      this.logger.warn(`Brief question ${c.id} for ${v.userId} failed: ${String(err)}`);
      return note(c.title, [tr(ctx.lang, 'assistant.brief.askFailed')]);
    }
  }
}

/** The setup without the member's own order. */
function ownerPart(brief: MemberBrief): MemberBrief {
  const { mine: _mine, ...rest } = brief;
  return rest;
}

/** A titled list of lines (the edition's `recap` block without counters). */
function note(title: string, lines: string[]): AssistantBlock {
  return { type: 'recap', title, done: 0, pending: 0, lines: lines.map((l) => l.trim()).filter(Boolean).slice(0, 12) };
}

/** A model answer as at most 5 clean lines (list marks and markdown stars removed). */
export function answerLines(text: string): string[] {
  return String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim())
    .filter(Boolean)
    .slice(0, 5)
    .map((l) => (l.length > 220 ? `${l.slice(0, 219)}…` : l));
}

/** `listRemove.sections` as sent (section ids keep their case). */
function sectionsRemoved(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const keys = (raw as Record<string, unknown>).sections;
  return Array.isArray(keys) ? keys.map((k) => String(k).trim()).filter(Boolean) : [];
}
