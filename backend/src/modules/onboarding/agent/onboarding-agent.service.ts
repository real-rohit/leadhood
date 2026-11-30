import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  businessProfiles,
  onboardingChanges,
  onboardingSessions,
  organizations,
} from '../../../core/database/schema/index.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import type { McpActor } from '../../mcp/mcp-tool.util.js';
import { MemoryStoreService } from '../../memory/memory-store.service.js';
import { MemorySettingsService } from '../../memory/memory-settings.service.js';
import {
  AGENT_LED_ONBOARDING_FLAG,
  ONBOARDING_AI_OP,
  type OnboardingChannel,
} from '../../memory/contracts.js';
import { OnboardingService } from '../onboarding.service.js';
import { timezoneFromSettings } from '../subscription.util.js';
import {
  editableFields,
  fieldFor,
  looksLikeSecret,
  onboardingSlotKey,
  redactSecrets,
} from './onboarding-graph.js';
import { line, type AgentReply } from './onboarding-lines.js';
import { CHECKLIST_STAGES } from '../checklist-v2.util.js';
import {
  nextOpenStep,
  reduceTurn,
  slot,
  type AgentAction,
  type PendingConfirm,
  type ReducerInput,
  type ReducerState,
  type ReducerStep,
} from './onboarding-reducer.js';
import {
  TURN_SYSTEM_PROMPT,
  buildTurnPrompt,
  parseTurnJson,
} from './onboarding-turn-parse.js';

/** Group order of checklist v2 steps; steps without a group (old checklist) keep their place. */
function stageRank(stage: string | undefined): number {
  const i = stage
    ? CHECKLIST_STAGES.indexOf(stage as (typeof CHECKLIST_STAGES)[number])
    : -1;
  return i < 0 ? 0 : i;
}

/** How a tool is called: McpExecutorService.call, set by the controller on boot (no import cycle). */
export type OnboardingToolCaller = (
  actor: McpActor,
  name: string,
  args: Record<string, unknown>,
) => Promise<{
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
}>;

/** CONTRACT "Onboarding agent": the view every surface (web, app, MCP) gets back. */
export type OnboardingAgentView = {
  sessionId: string;
  currentStep: string | null;
  steps: {
    id: string;
    titleKey: string;
    title: string;
    done: boolean;
    /** Checklist v2 (new workspaces): basics | today | this_week | later, and rough minutes. */
    stage?: string;
    minutes?: number;
    fields: { key: string; label: string; value: string | null }[];
  }[];
  pendingConfirm: null | {
    step: string;
    field: string;
    before: string | null;
    after: string;
    changeId?: string;
  };
  reply: AgentReply | null;
  transcript: { role: 'user' | 'agent'; text: string; at: string }[];
  changes: {
    id: string;
    step: string;
    field: string;
    before: string | null;
    after: string | null;
    at: string;
    undone: boolean;
  }[];
};

export type OnboardingTurnBody = {
  text?: string;
  action?: AgentAction;
  channel?: OnboardingChannel;
};

const ACTION_TYPES = new Set([
  'goto_step',
  'confirm',
  'cancel',
  'undo',
  'skip',
]);
const TRANSCRIPT_MAX = 40;
const CHANGES_MAX = 20;
const TEXT_MAX = 2000;
const TURN_TIMEOUT_MS = 25_000;

type SessionRow = typeof onboardingSessions.$inferSelect;
type TranscriptEntry = { role: 'user' | 'agent'; text: string; at: string };

const isOwnerAdmin = (role: string) =>
  role === 'owner' || role === 'admin' || role === 'super_admin';

/**
 * Agent-led onboarding (docs/agent-memory/PLAN.md §4). A chat on top of the same checklist:
 * the model reads what the owner wrote (one decisions-route call), the pure reducer decides, and
 * every write runs as the person through McpExecutorService.call (same role checks and v2 gate as
 * the app). Each write is logged in onboarding_changes (undo reverts it through the same path) and,
 * with memory v2 writing for onboarding, becomes a trusted org fact.
 */
@Injectable()
export class OnboardingAgentService {
  private readonly logger = new Logger(OnboardingAgentService.name);
  private caller: OnboardingToolCaller | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly onboarding: OnboardingService,
    private readonly memoryStore: MemoryStoreService,
    private readonly memorySettings: MemorySettingsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  setToolCaller(caller: OnboardingToolCaller) {
    this.caller = caller;
  }

  private get db() {
    return this.database.db;
  }

  private get ai(): AiCoreService | null {
    try {
      return this.moduleRef.get(AiCoreService, { strict: false });
    } catch {
      return null;
    }
  }

  async assertOn(organizationId: string) {
    const settings = await orgSettingsCached(this.db, organizationId);
    if (!isModuleOn(settings, AGENT_LED_ONBOARDING_FLAG)) {
      throw new ForbiddenException(
        'Agent-led onboarding is off for this organization',
      );
    }
  }

  /* ---------- public API ---------- */

  async getSession(
    actor: McpActor,
    channel: OnboardingChannel = 'web',
  ): Promise<OnboardingAgentView> {
    await this.assertOn(actor.organizationId);
    const session = await this.ensureSession(actor, channel);
    const ctx = await this.context(actor);
    let reply: AgentReply | null = null;
    if (!session.currentStep) {
      const first = nextOpenStep(ctx.steps, null) ?? ctx.steps[0]?.id ?? null;
      if (first) {
        reply = line('welcome', {
          step: ctx.steps.find((s) => s.id === first)?.title ?? first,
        });
        await this.saveSession(actor.organizationId, session.id, {
          currentStep: first,
          transcript: this.appendTranscript(session, [
            { role: 'agent', text: reply.text },
          ]),
        });
        return this.view(actor, session.id, ctx, reply);
      }
    }
    return this.view(actor, session.id, ctx, reply);
  }

  async turn(
    actor: McpActor,
    body: OnboardingTurnBody,
  ): Promise<OnboardingAgentView> {
    await this.assertOn(actor.organizationId);
    const channel = body.channel ?? 'web';
    const text =
      typeof body.text === 'string' ? body.text.trim().slice(0, TEXT_MAX) : '';
    const action = body.action;
    if (action && !ACTION_TYPES.has(action.type))
      throw new BadRequestException('Unknown action');
    if (!text && !action)
      throw new BadRequestException('Send text or an action');

    const session = await this.ensureSession(actor, channel);
    const ctx = await this.context(actor);
    const state = this.reducerState(session, ctx);
    const userLine: Omit<TranscriptEntry, 'at'>[] = [];

    let input: ReducerInput;
    if (action) {
      input = { kind: 'action', action };
    } else if (looksLikeSecret(text)) {
      // Never sent to the model, never kept as typed.
      userLine.push({ role: 'user', text: redactSecrets(text) });
      input = { kind: 'secret' };
    } else {
      userLine.push({ role: 'user', text });
      const parse = await this.parseText(actor, state, text, session);
      if (!parse) {
        const reply = line('aiUnavailable');
        await this.saveSession(actor.organizationId, session.id, {
          channel,
          transcript: this.appendTranscript(session, [
            ...userLine,
            { role: 'agent', text: reply.text },
          ]),
        });
        return this.view(actor, session.id, ctx, reply);
      }
      input = { kind: 'parse', parse };
    }

    return this.applyTurn(actor, session, ctx, state, input, userLine, channel);
  }

  /** A direct answer (MCP update_onboarding_answer): no model call, same rules as a typed one. */
  async answer(
    actor: McpActor,
    input: {
      step: string;
      field: string;
      value: string;
      channel?: OnboardingChannel;
    },
  ): Promise<OnboardingAgentView> {
    await this.assertOn(actor.organizationId);
    if (!fieldFor(input.step, input.field)) {
      throw new BadRequestException(
        `Not an editable answer. Editable: ${editableFields()
          .map((e) => `${e.step}.${e.field.key}`)
          .join(', ')}`,
      );
    }
    const channel = input.channel ?? 'mcp';
    const session = await this.ensureSession(actor, channel);
    const ctx = await this.context(actor);
    const state = this.reducerState(session, ctx);
    if (looksLikeSecret(input.value))
      return this.applyTurn(
        actor,
        session,
        ctx,
        state,
        { kind: 'secret' },
        [],
        channel,
      );
    return this.applyTurn(
      actor,
      session,
      ctx,
      state,
      {
        kind: 'parse',
        parse: {
          intent: 'edit_field',
          step: input.step,
          patches: [
            { step: input.step, field: input.field, value: input.value },
          ],
          confidence: 1,
        },
      },
      [],
      channel,
    );
  }

  /* ---------- turn ---------- */

  private async applyTurn(
    actor: McpActor,
    session: SessionRow,
    ctx: Ctx,
    state: ReducerState,
    input: ReducerInput,
    userLine: Omit<TranscriptEntry, 'at'>[],
    channel: OnboardingChannel,
  ): Promise<OnboardingAgentView> {
    const out = reduceTurn(state, input);
    let reply = out.reply;
    let wrote = false;

    for (const e of out.effects) {
      if (e.kind === 'write') {
        const res = await this.write(
          actor,
          session.id,
          e.step,
          e.field,
          e.after,
          channel,
        );
        if (!res.ok) {
          reply = line('writeFailed', {
            field: fieldFor(e.step, e.field)?.label ?? e.field,
            error: res.error,
          });
          break;
        }
        wrote = true;
      } else if (e.kind === 'skip') {
        try {
          await this.onboarding.completeStep(
            actor.userId,
            actor.organizationId,
            actor.role,
            e.step,
          );
          wrote = true;
        } catch (err) {
          reply = line('writeFailed', { field: e.step, error: errText(err) });
        }
      } else if (e.kind === 'undo') {
        const r = await this.undo(actor, session.id, e.changeId, channel);
        reply = r.reply;
        wrote = wrote || r.ok;
      }
    }

    let currentStep = out.currentStep;
    let fresh = ctx;
    if (wrote) {
      await this.onboarding
        .markOrgCompleteIfDone(actor.userId, actor.organizationId)
        .catch(() => false);
      fresh = await this.context(actor);
      if (out.advance && fresh.steps.find((s) => s.id === currentStep)?.done) {
        currentStep = nextOpenStep(fresh.steps, currentStep) ?? currentStep;
      }
    }

    await this.saveSession(actor.organizationId, session.id, {
      channel,
      currentStep,
      pendingConfirm: out.pendingConfirm,
      transcript: this.appendTranscript(session, [
        ...userLine,
        ...(reply ? [{ role: 'agent' as const, text: reply.text }] : []),
      ]),
    });
    return this.view(actor, session.id, fresh, reply);
  }

  private async parseText(
    actor: McpActor,
    state: ReducerState,
    text: string,
    session: SessionRow,
  ) {
    const ai = this.ai;
    if (!ai) return null;
    try {
      const res = await ai.generateForService(
        actor.organizationId,
        ONBOARDING_AI_OP,
        buildTurnPrompt(state, text, session.transcript || []),
        TURN_SYSTEM_PROMPT,
        { forceJson: true, userId: actor.userId, timeoutMs: TURN_TIMEOUT_MS },
      );
      return parseTurnJson(
        res?.text ?? '',
        new Set(state.steps.map((s) => s.id)),
      );
    } catch (err) {
      this.logger.warn(`onboarding turn parse failed: ${errText(err)}`);
      return null;
    }
  }

  /* ---------- writes ---------- */

  /** Writes one answer as the person, logs it, and stores it as a trusted org fact. */
  private async write(
    actor: McpActor,
    sessionId: string,
    step: string,
    field: string,
    value: string,
    channel: OnboardingChannel,
    opts: { undoOf?: string } = {},
  ): Promise<
    { ok: true; changeId: string | null } | { ok: false; error: string }
  > {
    const def = fieldFor(step, field);
    if (!def)
      return { ok: false, error: 'This answer is set up on its own page' };
    if (!isOwnerAdmin(actor.role))
      return {
        ok: false,
        error: 'Only an owner or admin can change setup answers',
      };
    const before =
      (await this.savedValues(actor.organizationId))[slot(step, field)] ?? null;

    try {
      if ('tool' in def.write) {
        if (!this.caller)
          return {
            ok: false,
            error: 'Setup is starting; try again in a moment',
          };
        const res = await this.caller(actor, def.write.tool, {
          [def.write.arg]: value,
        });
        if (res?.isError) {
          const msg = res.structuredContent?.error;
          return {
            ok: false,
            error:
              typeof msg === 'string' && msg ? msg : 'The change was not saved',
          };
        }
      } else {
        if (def.write.arg === 'timezone' && !value.trim())
          return { ok: false, error: 'The timezone cannot be empty' };
        await this.onboarding.saveCompanyProfile(
          actor.organizationId,
          definedOnly({ [def.write.arg]: value }),
        );
      }
    } catch (err) {
      return { ok: false, error: errText(err) };
    }

    if (opts.undoOf) {
      await this.factFor(actor, step, field, value || null, opts.undoOf);
      return { ok: true, changeId: null };
    }
    const [row] = await this.db
      .insert(onboardingChanges)
      .values({
        organizationId: actor.organizationId,
        sessionId,
        step,
        field,
        before,
        after: value,
        changedBy: actor.userId,
        channel,
      })
      .returning({ id: onboardingChanges.id });
    await this.factFor(actor, step, field, value, row.id);
    return { ok: true, changeId: row.id };
  }

  /** The confirmed answer as a trusted org fact (slot onboarding.<step>.<field>); empty → forget it. */
  private async factFor(
    actor: McpActor,
    step: string,
    field: string,
    value: string | null,
    changeId: string,
  ) {
    try {
      if (
        !(await this.memorySettings.writes(actor.organizationId, 'onboarding'))
      )
        return;
      const scope = { kind: 'org' as const, id: actor.organizationId };
      const slotKey = onboardingSlotKey(step, field);
      if (!value) {
        const chain = await this.memoryStore.timeline(
          actor.organizationId,
          scope,
          { slotKey },
        );
        for (const f of (chain as { id: string; validTo: string | null }[]) ??
          []) {
          if (!f.validTo)
            await this.memoryStore.remove(
              actor.organizationId,
              f.id,
              actor.userId,
            );
        }
        return;
      }
      await this.memoryStore.add(actor.organizationId, {
        scope,
        memType: 'semantic',
        slotKey,
        text: `${fieldFor(step, field)?.label ?? field}: ${value}`,
        provenance: 'owner',
        importance: 0.9,
        confidence: 1,
        sourceRefs: [
          {
            kind: 'onboarding_change',
            id: changeId,
            table: 'onboarding_changes',
          },
        ],
        createdBy: actor.userId,
      });
    } catch (err) {
      // Memory is a mirror: a failed fact never undoes the saved answer.
      this.logger.warn(`onboarding fact skipped: ${errText(err)}`);
    }
  }

  /** Reverts the last (or given) change through the same write path. */
  private async undo(
    actor: McpActor,
    sessionId: string,
    changeId: string | undefined,
    channel: OnboardingChannel,
  ): Promise<{ ok: boolean; reply: AgentReply }> {
    const where = changeId
      ? and(
          eq(onboardingChanges.organizationId, actor.organizationId),
          eq(onboardingChanges.sessionId, sessionId),
          eq(onboardingChanges.id, changeId),
        )
      : and(
          eq(onboardingChanges.organizationId, actor.organizationId),
          eq(onboardingChanges.sessionId, sessionId),
          isNull(onboardingChanges.undoneAt),
        );
    const [change] = await this.db
      .select()
      .from(onboardingChanges)
      .where(where)
      .orderBy(desc(onboardingChanges.createdAt))
      .limit(1);
    if (!change || change.undoneAt)
      return { ok: false, reply: line('nothingToUndo') };
    const label = fieldFor(change.step, change.field)?.label ?? change.field;
    const res = await this.write(
      actor,
      sessionId,
      change.step,
      change.field,
      change.before ?? '',
      channel,
      { undoOf: change.id },
    );
    if (!res.ok)
      return {
        ok: false,
        reply: line('writeFailed', { field: label, error: res.error }),
      };
    await this.db
      .update(onboardingChanges)
      .set({ undoneAt: new Date() })
      .where(
        and(
          eq(onboardingChanges.organizationId, actor.organizationId),
          eq(onboardingChanges.id, change.id),
        ),
      );
    return {
      ok: true,
      reply: change.before
        ? line('undone', { field: label, value: change.before })
        : line('undoneEmpty', { field: label }),
    };
  }

  /* ---------- state ---------- */

  private async ensureSession(
    actor: McpActor,
    channel: OnboardingChannel,
  ): Promise<SessionRow> {
    const find = () =>
      this.db
        .select()
        .from(onboardingSessions)
        .where(
          and(
            eq(onboardingSessions.organizationId, actor.organizationId),
            eq(onboardingSessions.userId, actor.userId),
          ),
        )
        .limit(1);
    const [row] = await find();
    if (row) return row;
    await this.db
      .insert(onboardingSessions)
      .values({
        organizationId: actor.organizationId,
        userId: actor.userId,
        channel,
      })
      .onConflictDoNothing();
    const [created] = await find();
    return created;
  }

  private async saveSession(
    organizationId: string,
    sessionId: string,
    patch: {
      currentStep?: string | null;
      pendingConfirm?: PendingConfirm | null;
      transcript?: TranscriptEntry[];
      channel?: string;
    },
  ) {
    await this.db
      .update(onboardingSessions)
      .set({
        ...definedOnly(patch),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(onboardingSessions.organizationId, organizationId),
          eq(onboardingSessions.id, sessionId),
        ),
      );
  }

  private appendTranscript(
    session: SessionRow,
    lines: Omit<TranscriptEntry, 'at'>[],
  ): TranscriptEntry[] {
    const at = new Date().toISOString();
    const prev = ((session.transcript || []) as TranscriptEntry[]).filter(
      (t) => t && typeof t.text === 'string',
    );
    return [
      ...prev,
      ...lines.map((l) => ({ ...l, text: l.text.slice(0, TEXT_MAX), at })),
    ].slice(-TRANSCRIPT_MAX);
  }

  /** Saved values of every editable field, `step.field` → value. */
  async savedValues(
    organizationId: string,
  ): Promise<Record<string, string | null>> {
    const [profile] = await this.db
      .select({
        companyName: businessProfiles.companyName,
        industry: businessProfiles.industry,
        description: businessProfiles.description,
        targetAudience: businessProfiles.targetAudience,
        toneOfVoice: businessProfiles.toneOfVoice,
        agentIdentityName: businessProfiles.agentIdentityName,
        agentPersona: businessProfiles.agentPersona,
      })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId))
      .limit(1);
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const v = (x: unknown) =>
      typeof x === 'string' && x.trim() ? x.trim() : null;
    return {
      'company_profile.companyName': v(profile?.companyName),
      'company_profile.timezone': v(timezoneFromSettings(org?.settings || {})),
      'business_identity.industry': v(profile?.industry),
      'business_identity.description': v(profile?.description),
      'business_identity.targetAudience': v(profile?.targetAudience),
      'business_identity.toneOfVoice': v(profile?.toneOfVoice),
      'business_identity.agentIdentityName': v(profile?.agentIdentityName),
      'business_identity.agentPersona': v(profile?.agentPersona),
    };
  }

  private async context(actor: McpActor): Promise<Ctx> {
    const status = await this.onboarding.getStatus(
      actor.userId,
      actor.organizationId,
      actor.role,
    );
    // Hidden steps (checklist v2: the own AI key while Leadhood credits cover it) are not walked through.
    const steps = (status.steps || [])
      .filter((s) => !s.hidden)
      .map((s) => ({
        id: s.id,
        title: s.title,
        titleKey: s.titleKey ?? `webOnboarding.steps.${s.id}.title`,
        done: !!s.done,
        ...(s.stage ? { stage: s.stage, minutes: s.minutes } : {}),
      }))
      // Checklist v2: walk the groups in the order the Setup page shows them (Today first, the
      // optional MCP helper last), not the old step order.
      .map((s, i) => ({ s, i }))
      .sort((a, b) => stageRank(a.s.stage) - stageRank(b.s.stage) || a.i - b.i)
      .map(({ s }) => s);
    return {
      steps,
      saved: await this.savedValues(actor.organizationId),
      canEdit: isOwnerAdmin(actor.role),
    };
  }

  private reducerState(session: SessionRow, ctx: Ctx): ReducerState {
    const pc = session.pendingConfirm as PendingConfirm | null;
    return {
      currentStep: session.currentStep,
      steps: ctx.steps,
      saved: ctx.saved,
      pendingConfirm:
        pc && typeof pc.step === 'string' && typeof pc.field === 'string'
          ? pc
          : null,
      canEdit: ctx.canEdit,
    };
  }

  private async view(
    actor: McpActor,
    sessionId: string,
    ctx: Ctx,
    reply: AgentReply | null,
  ): Promise<OnboardingAgentView> {
    const [s] = await this.db
      .select()
      .from(onboardingSessions)
      .where(
        and(
          eq(onboardingSessions.organizationId, actor.organizationId),
          eq(onboardingSessions.id, sessionId),
        ),
      )
      .limit(1);
    const changes = await this.db
      .select()
      .from(onboardingChanges)
      .where(
        and(
          eq(onboardingChanges.organizationId, actor.organizationId),
          eq(onboardingChanges.sessionId, sessionId),
        ),
      )
      .orderBy(desc(onboardingChanges.createdAt))
      .limit(CHANGES_MAX);
    const pc = (s?.pendingConfirm ?? null) as PendingConfirm | null;
    return {
      sessionId,
      currentStep: s?.currentStep ?? null,
      steps: ctx.steps.map((st) => ({
        id: st.id,
        titleKey: st.titleKey,
        title: st.title,
        done: st.done,
        ...(st.stage ? { stage: st.stage, minutes: st.minutes } : {}),
        fields: editableFields()
          .filter((e) => e.step === st.id)
          .map((e) => ({
            key: e.field.key,
            label: e.field.label,
            value: ctx.saved[slot(st.id, e.field.key)] ?? null,
          })),
      })),
      pendingConfirm:
        pc && pc.step
          ? {
              step: pc.step,
              field: pc.field,
              before: pc.before ?? null,
              after: pc.after,
            }
          : null,
      reply,
      transcript: ((s?.transcript || []) as TranscriptEntry[])
        .slice(-TRANSCRIPT_MAX)
        .map((t) => ({
          role: t.role === 'user' ? 'user' : 'agent',
          text: t.text,
          at: t.at,
        })),
      changes: changes.map((c) => ({
        id: c.id,
        step: c.step,
        field: c.field,
        before: c.before,
        after: c.after,
        at: c.createdAt.toISOString(),
        undone: !!c.undoneAt,
      })),
    };
  }
}

type Ctx = {
  steps: (ReducerStep & {
    titleKey: string;
    stage?: string;
    minutes?: number;
  })[];
  saved: Record<string, string | null>;
  canEdit: boolean;
};

function errText(err: unknown): string {
  const e = err as { response?: { message?: unknown }; message?: unknown };
  const m = e?.response?.message ?? e?.message;
  if (Array.isArray(m)) return m.join('; ');
  return typeof m === 'string' && m ? m : 'Something went wrong';
}
