import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  actionButtons,
  type ActionButtonAction,
  type ActionButtonPlaceId,
  ACTION_BUTTON_PLACES,
} from '../../core/database/schema/action_buttons.js';
import { opsForms, opsFormSubmissions } from '../../core/database/schema/operations.js';
import type { OpsFormAudience } from '../../core/database/schema/operations.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { users } from '../../core/database/schema/users.js';
import {
  processInstances,
  processSteps,
  processTemplates,
  workTeams,
} from '../../core/database/schema/task_engine.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { leads } from '../../core/database/schema/leads.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { whatsappGroups } from '../../core/database/schema/whatsapp_groups.js';
import { customDashboards } from '../../core/database/schema/custom_dashboards.js';
import { loadOrgTimezone } from '../../shared/utils/org-timezone.util.js';
import { OpsFormsService } from '../operations/forms/forms.service.js';
import { TaskEngineDelegationService } from './task-engine-delegation.service.js';
import { TaskEngineNotifierService } from './task-engine-notifier.service.js';
import { TaskEngineSettingsService } from './task-engine-settings.service.js';
import {
  baseTokens,
  buttonAudienceCovers,
  buttonOnPlace,
  cleanButton,
  fillTokens,
  fillValueMap,
  contextLockedKeys,
  MAX_BUTTONS_PER_ORG,
  payloadTokens,
  SERVER_ACTIONS,
  unknownTokens,
  type ActionButtonInput,
  type CleanButton,
  type TokenValues,
} from './utils/action-buttons.util.js';
import { audienceCovers } from './utils/entry-points.util.js';

type Row = typeof actionButtons.$inferSelect;

/** Where a press happens: the screen and what is open on it. */
export interface PressContext {
  place?: ActionButtonPlaceId | null;
  chainId?: string | null;
  stepKey?: string | null;
  recordId?: string | null;
  taskId?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
}

export interface Actor {
  userId: string;
  role: string | null;
}

/** One action as the screen gets it: tokens filled, ids resolved. */
export type ActionView =
  | {
      type: 'open_form';
      formId: string;
      formName: string;
      prefill: Record<string, unknown>;
      /** Prefill keys filled from the record / task / lead the button sits on. */
      locked: string[];
      canStart: boolean;
      showEntries: 'none' | 'today' | 'week' | 'all';
      entriesScope: 'own' | 'all';
    }
  | { type: 'open_page'; page: string; filters: Record<string, unknown> }
  | { type: 'open_link'; url: string }
  | { type: 'quick_entry'; formId: string; formName: string }
  | { type: 'give_task'; title: string; pickAssignee: boolean }
  | { type: 'notify'; text: string };

export interface ButtonView {
  id: string;
  label: string;
  icon: string | null;
  color: string | null;
  /** Ask before running (owner text, or a default for notify / quick entry). */
  confirm: string | null;
  /** The server must run part of it: call POST /action-buttons/:id/run. */
  runOnServer: boolean;
  /** give_task without a fixed person: the screen asks whom. */
  pickAssignee: boolean;
  actions: ActionView[];
}

const MANAGER_ROLES = new Set(['owner', 'admin', 'manager', 'super_admin']);

/**
 * Owner buttons: any button, on any screen, doing owner-set actions (plan
 * "Action buttons"). The owner edits them here, on the web Buttons page, or from
 * their own AI over MCP; everyone else only sees the buttons meant for them.
 */
@Injectable()
export class TaskEngineActionButtonsService {
  private readonly logger = new Logger(TaskEngineActionButtonsService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly opsFormsService: OpsFormsService,
    private readonly delegation: TaskEngineDelegationService,
    private readonly notifier: TaskEngineNotifierService,
    private readonly settings: TaskEngineSettingsService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  // -------------------------------------------------------------------------
  // Owner side
  // -------------------------------------------------------------------------

  async assertCanEdit(orgId: string, actor: Actor) {
    await this.settings.assertCan(orgId, actor.userId, actor.role ?? '', 'chains');
  }

  private toClean(r: Row): CleanButton {
    return {
      label: r.label,
      icon: r.icon,
      color: r.color,
      sortOrder: r.sortOrder,
      places: r.places ?? [],
      audience: r.audience ?? null,
      actions: r.actions ?? [],
      confirmText: r.confirmText,
      chainId: r.chainId,
      active: r.active,
    };
  }

  /** Every button of the org (or one place / chain), each with what stops it from working. */
  async list(
    orgId: string,
    actor: Actor,
    filter: { place?: string | null; chainId?: string | null; deleted?: boolean } = {},
  ) {
    await this.assertCanEdit(orgId, actor);
    const rows = await this.db
      .select()
      .from(actionButtons)
      .where(
        and(
          eq(actionButtons.organizationId, orgId),
          filter.deleted
            ? sql`${actionButtons.deletedAt} is not null`
            : isNull(actionButtons.deletedAt),
        ),
      )
      .orderBy(asc(actionButtons.sortOrder), asc(actionButtons.createdAt));
    const picked = rows.filter(
      (r) =>
        (!filter.chainId ||
          r.chainId === filter.chainId ||
          (r.places ?? []).some((p) => p.chainId === filter.chainId) ||
          (r.actions ?? []).some((a) => a.type === 'start_chain' && a.chainId === filter.chainId)) &&
        (!filter.place || (r.places ?? []).some((p) => p.place === filter.place)),
    );
    const refs = await this.refs(orgId, picked.map((r) => this.toClean(r)));
    return picked.map((r) => this.describe(r, refs));
  }

  async get(orgId: string, id: string): Promise<Row> {
    const [row] = await this.db
      .select()
      .from(actionButtons)
      .where(and(eq(actionButtons.id, id), eq(actionButtons.organizationId, orgId)))
      .limit(1);
    if (!row) throw new NotFoundException('Button not found');
    return row;
  }

  /**
   * Check a button without saving: the cleaned button, every input error, what
   * would stop it (form not published, chain off …) and who would see it.
   */
  async preview(orgId: string, actor: Actor, input: ActionButtonInput & { id?: string }) {
    await this.assertCanEdit(orgId, actor);
    const current = input.id ? this.toClean(await this.get(orgId, input.id)) : null;
    const { button, errors } = cleanButton(input, current);
    const refs = await this.refs(orgId, [button]);
    const problems = [...errors, ...this.problemsOf(button, refs)];
    const members = await this.members(orgId);
    const teams = await this.teamsByUser(orgId);
    const seenBy = members.filter((m) =>
      buttonAudienceCovers(button.audience, { userId: m.id, role: m.role, teamIds: teams.get(m.id) ?? [] }),
    );
    const sampleTokens: TokenValues = {
      ...baseTokens({ id: actor.userId, name: members.find((m) => m.id === actor.userId)?.name ?? '' }, new Date(), await loadOrgTimezone(this.db, orgId)),
    };
    const tokenWarnings = new Set<string>();
    for (const a of button.actions) {
      const maps = a.type === 'open_form' || a.type === 'start_chain' ? [a.prefill] : a.type === 'quick_entry' ? [a.answers] : a.type === 'open_page' ? [a.filters] : [];
      for (const m of maps)
        for (const t of unknownTokens(m, sampleTokens))
          if (!/^(record|task|lead|chat)\./.test(t) && !['record.id', 'task.id', 'lead.id'].includes(t)) tokenWarnings.add(t);
    }
    return {
      button,
      ok: problems.length === 0,
      problems,
      unknownTokens: [...tokenWarnings],
      seenBy: { count: seenBy.length, names: seenBy.slice(0, 30).map((m) => m.name) },
      runsOnServer: button.actions.some((a) => SERVER_ACTIONS.has(a.type)),
      tokenHelp:
        'Tokens: {{today}} {{now}} {{time}} {{me}} {{me.name}}; on a record / task: {{record.id}} {{record.number}} {{record.<question key>}} {{task.id}} {{chain.name}}; on a lead / chat: {{lead.id}} {{lead.name}} {{lead.phone}}',
    };
  }

  /** Create (no id) or change (id) a button; only sent fields change. */
  async save(orgId: string, actor: Actor, input: ActionButtonInput & { id?: string; restore?: boolean }) {
    await this.assertCanEdit(orgId, actor);
    const existing = input.id ? await this.get(orgId, input.id) : null;
    const { button, errors } = cleanButton(input, existing ? this.toClean(existing) : null);
    const refs = await this.refs(orgId, [button]);
    const hard = [...errors, ...this.badRefs(button, refs)];
    if (hard.length) throw new BadRequestException(hard.join('\n'));
    const now = new Date();
    if (existing) {
      await this.db
        .update(actionButtons)
        .set({
          ...button,
          updatedBy: actor.userId,
          updatedAt: now,
          ...(input.restore ? { deletedAt: null } : {}),
        })
        .where(eq(actionButtons.id, existing.id));
      return this.describe(await this.get(orgId, existing.id), refs);
    }
    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(actionButtons)
      .where(and(eq(actionButtons.organizationId, orgId), isNull(actionButtons.deletedAt)));
    if (n >= MAX_BUTTONS_PER_ORG)
      throw new BadRequestException(`At most ${MAX_BUTTONS_PER_ORG} buttons per organization`);
    const [row] = await this.db
      .insert(actionButtons)
      .values({
        organizationId: orgId,
        ...button,
        sortOrder: input.sortOrder === undefined ? n : button.sortOrder,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();
    return this.describe(row, refs);
  }

  /** Soft delete: save with restore=true brings it back. */
  async remove(orgId: string, actor: Actor, id: string) {
    await this.assertCanEdit(orgId, actor);
    const row = await this.get(orgId, id);
    await this.db
      .update(actionButtons)
      .set({ deletedAt: new Date(), updatedBy: actor.userId, updatedAt: new Date() })
      .where(eq(actionButtons.id, row.id));
    return { id: row.id, label: row.label, deleted: true };
  }

  /** Put buttons in this order (ids not sent keep their place after them). */
  async reorder(orgId: string, actor: Actor, ids: string[]) {
    await this.assertCanEdit(orgId, actor);
    const clean = [...new Set((ids ?? []).filter((x) => typeof x === 'string'))];
    if (!clean.length) throw new BadRequestException('Send ids in the new order');
    await this.db.transaction(async (tx) => {
      for (const [i, id] of clean.entries())
        await tx
          .update(actionButtons)
          .set({ sortOrder: i })
          .where(and(eq(actionButtons.id, id), eq(actionButtons.organizationId, orgId)));
    });
    return { order: clean };
  }

  // -------------------------------------------------------------------------
  // Everyone: my buttons on a screen, and pressing one
  // -------------------------------------------------------------------------

  /** The buttons this person gets on this screen, tokens filled for what is open. */
  async mine(orgId: string, actor: Actor, ctx: PressContext): Promise<ButtonView[]> {
    const place = ctx.place && ACTION_BUTTON_PLACES.includes(ctx.place) ? ctx.place : 'tasks';
    const rows = await this.db
      .select()
      .from(actionButtons)
      .where(
        and(
          eq(actionButtons.organizationId, orgId),
          eq(actionButtons.active, true),
          isNull(actionButtons.deletedAt),
        ),
      )
      .orderBy(asc(actionButtons.sortOrder), asc(actionButtons.createdAt));
    if (!rows.length) return [];
    const tokens = await this.tokensFor(orgId, actor, ctx);
    const where = { chainId: ctx.chainId ?? tokens['chain.id'] ?? null, stepKey: ctx.stepKey ?? tokens['step.key'] ?? null };
    const onScreen = rows.filter((r) => buttonOnPlace(r.places ?? [], place, where));
    if (!onScreen.length) return [];
    const teamIds = (await this.teamsByUser(orgId)).get(actor.userId) ?? [];
    const person = { userId: actor.userId, role: actor.role, teamIds };
    const mineRows = onScreen.filter((r) => buttonAudienceCovers(r.audience, person));
    if (!mineRows.length) return [];
    const refs = await this.refs(orgId, mineRows.map((r) => this.toClean(r)));
    const out: ButtonView[] = [];
    for (const r of mineRows) {
      const view = this.viewFor(r, refs, actor, tokens);
      if (view) out.push(view);
    }
    return out;
  }

  /**
   * Press a button: run its server actions in order (quick entry, give task,
   * notify) with the same checks as a tap, then hand back what the screen opens.
   */
  async run(
    orgId: string,
    actor: Actor,
    id: string,
    ctx: PressContext,
    picked: { assigneeId?: string | null } = {},
  ) {
    const row = await this.get(orgId, id);
    if (row.deletedAt || !row.active) throw new BadRequestException('This button is switched off');
    const teamIds = (await this.teamsByUser(orgId)).get(actor.userId) ?? [];
    if (!buttonAudienceCovers(row.audience, { userId: actor.userId, role: actor.role, teamIds }))
      throw new ForbiddenException('This button is not for you');
    const tokens = await this.tokensFor(orgId, actor, ctx);
    const refs = await this.refs(orgId, [this.toClean(row)]);
    const view = this.viewFor(row, refs, actor, tokens);
    if (!view) throw new BadRequestException('This button cannot run right now (form or chain is off)');
    const results: Record<string, unknown>[] = [];
    const then: ActionView[] = [];
    let entryId: string | null = null;
    for (const a of row.actions ?? []) {
      if (a.type === 'quick_entry') {
        const answers = fillValueMap(a.answers, tokens);
        try {
          const sub: any = await this.opsFormsService.submitForm(orgId, actor.userId, a.formId, {
            payload: answers,
          });
          entryId = sub?.id ?? null;
          if (entryId) tokens['entry.id'] = entryId;
          results.push({ type: 'quick_entry', ok: true, formId: a.formId, entryId });
        } catch (err: any) {
          // Something the form needs is missing: open it with what we have, and stop here.
          results.push({ type: 'quick_entry', ok: false, formId: a.formId, error: err?.message ?? String(err) });
          then.push({
            type: 'open_form',
            formId: a.formId,
            formName: refs.forms.get(a.formId)?.name ?? '',
            prefill: answers,
            locked: contextLockedKeys(a.answers, answers),
            canStart: true,
            showEntries: 'none',
            entriesScope: 'own',
          });
          break;
        }
      } else if (a.type === 'give_task') {
        const assignee = a.assigneeId || picked.assigneeId || null;
        if (!assignee) throw new BadRequestException('Pick who gets the task');
        const due = new Date(Date.now() + (a.dueInHours ?? 24) * 3600_000);
        const made = await this.delegation.createFromButton(orgId, actor.userId, [
          {
            title: fillTokens(a.title, tokens).slice(0, 200),
            description: a.description ? fillTokens(a.description, tokens) : null,
            assigneeUserId: assignee,
            dueAt: due.toISOString(),
            priority: a.priority ?? 'medium',
          },
        ]);
        results.push({ type: 'give_task', ok: true, created: made?.created ?? [] });
      } else if (a.type === 'notify') {
        const text = fillTokens(a.text, tokens).slice(0, 1000);
        const sent: Record<string, unknown> = { type: 'notify', ok: true };
        if (a.userIds?.length) {
          const settings = await this.settings.get(orgId);
          const timeZone = await loadOrgTimezone(this.db, orgId);
          const outcome = await this.notifier.notify(
            { orgId, settings, timeZone },
            a.userIds,
            { title: row.label, text, channels: a.channels?.length ? a.channels : ['inapp'], kind: 'button' },
          );
          sent.people = Object.fromEntries(outcome);
        }
        if (a.whatsappGroupId) sent.group = await this.notifier.postToGroup(orgId, a.whatsappGroupId, text);
        results.push(sent);
      } else {
        const v = this.actionView(a, refs, actor, tokens);
        if (v) then.push(v);
      }
    }
    await this.db
      .update(actionButtons)
      .set({ pressCount: sql`${actionButtons.pressCount} + 1`, lastPressedAt: new Date() })
      .where(eq(actionButtons.id, row.id));
    return { id: row.id, label: row.label, results, then, entryId };
  }

  /**
   * Old "entry points" shape for apps built before buttons (GET /task-engine/entry-points):
   * the Tasks-page open_form / start_chain buttons of this person.
   */
  async legacyEntryPoints(orgId: string, actor: Actor) {
    const views = await this.mine(orgId, actor, { place: 'tasks' });
    const out: { formId: string; formName: string; label: string; canStart: boolean; showMine: boolean; scope: 'own' | 'all'; chainIds: string[] }[] = [];
    for (const v of views) {
      const a = v.actions[0];
      if (!a || a.type !== 'open_form' || v.actions.length > 1) continue;
      if (out.some((o) => o.formId === a.formId)) continue;
      out.push({
        formId: a.formId,
        formName: a.formName,
        label: v.label,
        canStart: a.canStart,
        showMine: a.showEntries !== 'none',
        scope: a.entriesScope,
        chainIds: [],
      });
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private viewFor(r: Row, refs: Refs, actor: Actor, tokens: TokenValues): ButtonView | null {
    if (r.chainId) {
      const chain = refs.chains.get(r.chainId);
      if (!chain || !chain.active) return null;
    }
    const views: ActionView[] = [];
    for (const a of r.actions ?? []) {
      const v = this.actionView(a, refs, actor, tokens);
      if (!v) return null; // one part cannot run for this person: no half buttons
      views.push(v);
    }
    if (!views.length) return null;
    const pickAssignee = views.some((v) => v.type === 'give_task' && v.pickAssignee);
    const needsConfirm = views.some((v) => v.type === 'notify' || v.type === 'quick_entry');
    return {
      id: r.id,
      label: r.label,
      icon: r.icon,
      color: r.color,
      confirm: r.confirmText ?? (needsConfirm ? r.label : null),
      runOnServer: (r.actions ?? []).some((a) => SERVER_ACTIONS.has(a.type)),
      pickAssignee,
      actions: views,
    };
  }

  private formOk(refs: Refs, formId: string, actor: Actor) {
    const f = refs.forms.get(formId);
    if (!f || f.status !== 'published') return null;
    const admin = !!actor.role && MANAGER_ROLES.has(actor.role);
    if (!admin && !audienceCovers(f.audience, actor.role, actor.userId)) return null;
    return f;
  }

  private actionView(a: ActionButtonAction, refs: Refs, actor: Actor, tokens: TokenValues): ActionView | null {
    switch (a.type) {
      case 'open_form': {
        const f = this.formOk(refs, a.formId, actor);
        if (!f) return null;
        const prefill = fillValueMap(a.prefill, tokens);
        return {
          type: 'open_form',
          formId: f.id,
          formName: f.name,
          prefill,
          locked: contextLockedKeys(a.prefill, prefill),
          canStart: a.canStart !== false,
          showEntries: a.showEntries ?? 'none',
          entriesScope: a.entriesScope ?? 'own',
        };
      }
      case 'start_chain': {
        const chain = refs.chains.get(a.chainId);
        if (!chain || !chain.active || !chain.startFormId) return null;
        const f = this.formOk(refs, chain.startFormId, actor);
        if (!f) return null;
        const prefill = fillValueMap(a.prefill, tokens);
        return {
          type: 'open_form',
          formId: f.id,
          formName: f.name,
          prefill,
          locked: contextLockedKeys(a.prefill, prefill),
          canStart: true,
          showEntries: 'none',
          entriesScope: 'own',
        };
      }
      case 'quick_entry': {
        const f = this.formOk(refs, a.formId, actor);
        return f ? { type: 'quick_entry', formId: f.id, formName: f.name } : null;
      }
      case 'open_page': {
        const filters = fillValueMap(a.filters, tokens);
        return { type: 'open_page', page: a.page, filters };
      }
      case 'open_link':
        return { type: 'open_link', url: a.url };
      case 'give_task':
        return { type: 'give_task', title: fillTokens(a.title, tokens), pickAssignee: !a.assigneeId };
      case 'notify':
        return { type: 'notify', text: fillTokens(a.text, tokens) };
      default:
        return null;
    }
  }

  /** {{tokens}} for this press: today / now / me, and the open record, task, lead or chat. */
  private async tokensFor(orgId: string, actor: Actor, ctx: PressContext): Promise<TokenValues> {
    const [me] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);
    const tokens: TokenValues = baseTokens(
      { id: actor.userId, name: me?.name ?? '' },
      new Date(),
      await loadOrgTimezone(this.db, orgId),
    );
    let instanceId = ctx.recordId ?? null;
    if (ctx.taskId) {
      const [t] = await this.db
        .select({ id: tasks.id, instanceId: tasks.processInstanceId, stepId: tasks.processStepId, leadId: tasks.leadId })
        .from(tasks)
        .where(and(eq(tasks.id, ctx.taskId), eq(tasks.organizationId, orgId)))
        .limit(1);
      if (t) {
        tokens['task.id'] = t.id;
        instanceId = instanceId ?? t.instanceId;
        if (t.leadId && !ctx.leadId) ctx = { ...ctx, leadId: t.leadId };
        if (t.stepId) {
          const [s] = await this.db
            .select({ key: processSteps.key })
            .from(processSteps)
            .where(eq(processSteps.id, t.stepId))
            .limit(1);
          if (s) tokens['step.key'] = s.key;
        }
      }
    }
    if (instanceId) {
      const [i] = await this.db
        .select({
          id: processInstances.id,
          templateId: processInstances.templateId,
          subjectKey: processInstances.subjectKey,
          subId: processInstances.subjectSubmissionId,
          chainName: processTemplates.name,
        })
        .from(processInstances)
        .innerJoin(processTemplates, eq(processTemplates.id, processInstances.templateId))
        .where(and(eq(processInstances.id, instanceId), eq(processInstances.organizationId, orgId)))
        .limit(1);
      if (i) {
        tokens['record.id'] = i.id;
        tokens['record.number'] = i.subjectKey ?? '';
        tokens['chain.id'] = i.templateId;
        tokens['chain.name'] = i.chainName;
        if (i.subId) {
          const [sub] = await this.db
            .select({ payload: opsFormSubmissions.payload })
            .from(opsFormSubmissions)
            .where(eq(opsFormSubmissions.id, i.subId))
            .limit(1);
          Object.assign(tokens, payloadTokens('record', sub?.payload as Record<string, unknown>));
          tokens['record.id'] = i.id;
        }
      }
    }
    let leadId = ctx.leadId ?? null;
    if (ctx.conversationId) {
      const [c] = await this.db
        .select({ id: conversations.id, leadId: conversations.activeLeadId, phone: conversations.customerPhone })
        .from(conversations)
        .where(and(eq(conversations.id, ctx.conversationId), eq(conversations.organizationId, orgId)))
        .limit(1);
      if (c) {
        tokens['chat.id'] = c.id;
        tokens['chat.phone'] = c.phone ?? '';
        tokens['lead.phone'] = c.phone ?? '';
        leadId = leadId ?? c.leadId;
      }
    }
    if (leadId) {
      const [l] = await this.db
        .select({ id: leads.id, name: leads.name, phone: leads.phone })
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, orgId)))
        .limit(1);
      if (l) {
        tokens['lead.id'] = l.id;
        tokens['lead.name'] = l.name ?? '';
        if (l.phone) tokens['lead.phone'] = l.phone;
      }
    }
    return tokens;
  }

  private async members(orgId: string) {
    return this.db
      .select({ id: organizationMemberships.userId, role: organizationMemberships.role, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(organizationMemberships.organizationId, orgId))
      .then((rows) => rows.map((r) => ({ id: r.id, role: String(r.role), name: r.name ?? '' })));
  }

  /** userId → the teams they are in. */
  private async teamsByUser(orgId: string): Promise<Map<string, string[]>> {
    const rows = await this.db
      .select({ id: workTeams.id, memberUserIds: workTeams.memberUserIds })
      .from(workTeams)
      .where(and(eq(workTeams.organizationId, orgId), isNull(workTeams.deletedAt)));
    const out = new Map<string, string[]>();
    for (const t of rows)
      for (const u of (t.memberUserIds as string[] | null) ?? []) out.set(u, [...(out.get(u) ?? []), t.id]);
    return out;
  }

  /** Everything the buttons point at, looked up once. */
  private async refs(orgId: string, buttons: CleanButton[]): Promise<Refs> {
    const formIds = new Set<string>();
    const chainIds = new Set<string>();
    const userIds = new Set<string>();
    const groupIds = new Set<string>();
    const dashIds = new Set<string>();
    for (const b of buttons) {
      if (b.chainId) chainIds.add(b.chainId);
      for (const p of b.places) if (p.chainId) chainIds.add(p.chainId);
      if (b.audience?.mode === 'users') b.audience.userIds.forEach((u) => userIds.add(u));
      for (const a of b.actions) {
        if (a.type === 'open_form' || a.type === 'quick_entry') formIds.add(a.formId);
        if (a.type === 'start_chain') chainIds.add(a.chainId);
        if (a.type === 'give_task' && a.assigneeId) userIds.add(a.assigneeId);
        if (a.type === 'notify') {
          a.userIds?.forEach((u) => userIds.add(u));
          if (a.whatsappGroupId) groupIds.add(a.whatsappGroupId);
        }
        if (a.type === 'open_page' && a.page === 'dashboard' && typeof a.filters?.dashboardId === 'string')
          dashIds.add(a.filters.dashboardId);
        if (a.type === 'open_page' && a.page === 'records' && typeof a.filters?.chainId === 'string')
          chainIds.add(a.filters.chainId);
      }
    }
    const uuid = (s: string) => /^[0-9a-f-]{36}$/i.test(s);
    const chains = chainIds.size
      ? await this.db
          .select({ id: processTemplates.id, name: processTemplates.name, active: processTemplates.active, startFormId: processTemplates.startFormId })
          .from(processTemplates)
          .where(and(eq(processTemplates.organizationId, orgId), isNull(processTemplates.deletedAt), inArray(processTemplates.id, [...chainIds].filter(uuid))))
      : [];
    for (const c of chains) if (c.startFormId) formIds.add(c.startFormId);
    const ids = (s: Set<string>) => [...s].filter(uuid);
    const [forms, members, groups, dashboards] = await Promise.all([
      ids(formIds).length
        ? this.db
            .select({ id: opsForms.id, name: opsForms.name, status: opsForms.status, audience: opsForms.audience })
            .from(opsForms)
            .where(and(eq(opsForms.organizationId, orgId), isNull(opsForms.deletedAt), inArray(opsForms.id, ids(formIds))))
        : [],
      ids(userIds).length
        ? this.db
            .select({ id: organizationMemberships.userId })
            .from(organizationMemberships)
            .where(and(eq(organizationMemberships.organizationId, orgId), inArray(organizationMemberships.userId, ids(userIds))))
        : [],
      ids(groupIds).length
        ? this.db
            .select({ id: whatsappGroups.id, subject: whatsappGroups.subject })
            .from(whatsappGroups)
            .where(and(eq(whatsappGroups.organizationId, orgId), inArray(whatsappGroups.id, ids(groupIds))))
        : [],
      ids(dashIds).length
        ? this.db
            .select({ id: customDashboards.id })
            .from(customDashboards)
            .where(and(eq(customDashboards.organizationId, orgId), inArray(customDashboards.id, ids(dashIds))))
        : [],
    ]);
    return {
      forms: new Map(forms.map((f) => [f.id, f as RefForm])),
      chains: new Map(chains.map((c) => [c.id, c])),
      memberIds: new Set(members.map((m) => m.id)),
      groups: new Map(groups.map((g) => [g.id, g.subject])),
      dashboardIds: new Set(dashboards.map((d) => d.id)),
    };
  }

  /** Pointers to things that are not this org's: refuse to save. */
  private badRefs(b: CleanButton, refs: Refs): string[] {
    const out: string[] = [];
    if (b.chainId && !refs.chains.has(b.chainId)) out.push(`chainId ${b.chainId} is not a chain of this organization`);
    for (const p of b.places)
      if (p.chainId && !refs.chains.has(p.chainId)) out.push(`places: chain ${p.chainId} not found`);
    if (b.audience?.mode === 'users')
      for (const u of b.audience.userIds) if (!refs.memberIds.has(u)) out.push(`audience: ${u} is not a member`);
    b.actions.forEach((a, i) => {
      const at = `actions[${i}]`;
      if ((a.type === 'open_form' || a.type === 'quick_entry') && !refs.forms.has(a.formId)) out.push(`${at}: form ${a.formId} not found`);
      if (a.type === 'start_chain' && !refs.chains.has(a.chainId)) out.push(`${at}: chain ${a.chainId} not found`);
      if (a.type === 'give_task' && a.assigneeId && !refs.memberIds.has(a.assigneeId)) out.push(`${at}: ${a.assigneeId} is not a member`);
      if (a.type === 'notify') {
        for (const u of a.userIds ?? []) if (!refs.memberIds.has(u)) out.push(`${at}: ${u} is not a member`);
        if (a.whatsappGroupId && !refs.groups.has(a.whatsappGroupId)) out.push(`${at}: WhatsApp group ${a.whatsappGroupId} not found`);
      }
      if (a.type === 'open_page' && a.page === 'dashboard' && typeof a.filters?.dashboardId === 'string' && !refs.dashboardIds.has(a.filters.dashboardId))
        out.push(`${at}: dashboard ${a.filters.dashboardId} not found`);
    });
    return out;
  }

  /** Saved, but will not show or run until fixed (the owner sees these). */
  private problemsOf(b: CleanButton, refs: Refs): string[] {
    const out = this.badRefs(b, refs);
    if (!b.active) out.push('Switched off');
    if (b.chainId && refs.chains.get(b.chainId)?.active === false) out.push('Its chain is switched off, so it does not show');
    for (const a of b.actions) {
      if ((a.type === 'open_form' || a.type === 'quick_entry') && refs.forms.get(a.formId) && refs.forms.get(a.formId)!.status !== 'published')
        out.push(`Form "${refs.forms.get(a.formId)!.name}" is not published, so the button does not show`);
      if (a.type === 'start_chain') {
        const c = refs.chains.get(a.chainId);
        if (c && !c.active) out.push(`Chain "${c.name}" is switched off`);
        if (c && !c.startFormId) out.push(`Chain "${c.name}" has no start form, so it cannot be started`);
      }
      if (a.type === 'open_form' || a.type === 'quick_entry') {
        const f = refs.forms.get(a.formId);
        if (f && b.audience && f.audience && f.audience.mode !== 'all')
          out.push(`Form "${f.name}" has its own audience: people outside it (agents) will not see this button`);
      }
    }
    return out;
  }

  private describe(r: Row, refs: Refs) {
    const clean = this.toClean(r);
    const problems = this.problemsOf(clean, refs);
    return {
      id: r.id,
      ...clean,
      deleted: !!r.deletedAt,
      working: problems.length === 0,
      problems,
      names: {
        forms: Object.fromEntries(
          clean.actions
            .filter((a): a is Extract<ActionButtonAction, { formId: string }> => 'formId' in a)
            .map((a) => [a.formId, refs.forms.get(a.formId)?.name ?? null]),
        ),
        chains: Object.fromEntries([...refs.chains.values()].map((c) => [c.id, c.name])),
        groups: Object.fromEntries(refs.groups),
      },
      pressCount: r.pressCount,
      lastPressedAt: r.lastPressedAt,
      updatedAt: r.updatedAt,
    };
  }
}

interface RefForm {
  id: string;
  name: string;
  status: string;
  audience: OpsFormAudience | null;
}

interface Refs {
  forms: Map<string, RefForm>;
  chains: Map<string, { id: string; name: string; active: boolean; startFormId: string | null }>;
  memberIds: Set<string>;
  groups: Map<string, string>;
  dashboardIds: Set<string>;
}
