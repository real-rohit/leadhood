/**
 * The studio agent (Kiran by default; contract: side-session note studio-agent.md): a chat per
 * Video Studio project that does every edit from natural language (English, Hinglish, Hindi).
 *
 * One turn:
 * 1. Known asks ("Hindi mein kar do", shorten, hook, CTA, tone, render final, new version, undo,
 *    yes / no to an open plan) follow a fixed recipe (studio-agent-intent.util.ts).
 * 2. Anything else goes to the org's chat model with the studio tools (studio-agent-tools.util.ts).
 * 3. Free steps run at once through McpExecutorService (same validation, permissions and credits
 *    as MCP). Costly steps (AI edit, AI clips, avatar clip, render, dubbing) become a plan priced by
 *    studio_estimate_cost that the person confirms; it then runs as their own action.
 * 4. A turn that changed the project keeps a snapshot (undo) and, when there is an edit, saves a
 *    studio version.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { studioAgentMessages, studioProjects } from '../../../core/database/schema/video_studio.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { McpExecutorService } from '../../mcp/mcp-executor.service.js';
import { withHumanAction } from '../../mcp/mcp-call-context.js';
import type { McpActor } from '../../mcp/mcp-tool.util.js';
import { webMcpScopesForRole } from '../../mcp/webmcp.util.js';
import { tr, type MessageKey } from '../../task-engine/i18n/translate.js';
import { canEditStudioSettings } from '../studio-settings.util.js';
import { projectPipeline } from '../studio-build.util.js';
import { studioIssueLines } from '../studio-issues.util.js';
import { isKeepEdit } from '../translate/studio-keep-edit.util.js';
import { STUDIO_OPS, studioAiDryRun, type StudioScript, type TimelineV1 } from '../studio.types.js';
import { VideoStudioService, type StudioProjectRow } from '../video-studio.service.js';
import {
  detectReplyLanguage,
  isCancelText,
  isConfirmText,
  isCostlyStudioTool,
  mergeRefresh,
  parseStudioAgentIntent,
  refreshPartsFor,
  studioAgentRecipe,
  type StudioAgentIntent,
  type StudioAgentProjectFacts,
  type StudioAgentReplyLanguage,
} from './studio-agent-intent.util.js';
import {
  STUDIO_AGENT_SETTINGS_KEY,
  cleanStudioAgentPersonaPatch,
  resolveStudioAgentPersona,
} from './studio-agent-persona.util.js';
import {
  STUDIO_AGENT_MCP_TOOLS,
  isStudioAgentHelper,
  studioAgentSystemPrompt,
  studioAgentTakesProject,
  studioAgentTools,
} from './studio-agent-tools.util.js';
import {
  changedSnapshotKeys,
  lastUndoableMessage,
  studioAgentRestorePatch,
  takeStudioAgentSnapshot,
} from './studio-agent-undo.util.js';
import { fixCaptionWords, mergeEditedScript } from './studio-agent-script.util.js';
import {
  captionFocusMs,
  cleanFormFields,
  cleanFormValues,
  formFillSchema,
  heuristicFormFill,
  musicOffAsk,
  normalizeStudioAgentFocus,
  plainValue,
  studioAgentFocusPrompt,
  voiceSpeedDelta,
  type StudioAgentFocus,
  type StudioAgentFormField,
} from './studio-agent-focus.util.js';
import { cleanStudioAgentChoices, stripLinks, type StudioAgentChoices } from './studio-agent-choices.util.js';
import type { StudioAgentFocusResult, StudioAgentFormFill } from './studio-agent.types.js';
import {
  STUDIO_AGENT_SOCKET_EVENT,
  type StudioAgentFrame,
  type StudioAgentMessage,
  type StudioAgentPersona,
  type StudioAgentPlan,
  type StudioAgentPlanStep,
  type StudioAgentRefreshPart,
  type StudioAgentSendInput,
  type StudioAgentSnapshot,
  type StudioAgentStep,
  type StudioAgentThread,
  type StudioAgentTurnResult,
} from './studio-agent.types.js';

export interface StudioAgentViewer {
  organizationId: string;
  userId: string;
  role: string;
  permissions?: string[];
}

type MessageRow = typeof studioAgentMessages.$inferSelect;

const MAX_ROUNDS = 6;
const HISTORY = 14;
const BUSY_MS = 5 * 60_000;
const MAX_TEXT = 4000;

/** Tools that change nothing (no snapshot / version needed). */
const READ_TOOLS = new Set([
  'studio_get_project',
  'studio_get_config',
  'studio_estimate_cost',
  'studio_list_tts_voices',
  'studio_list_voices',
  'studio_list_presenters',
  'studio_list_avatars',
  'studio_list_versions',
  'studio_compare_versions',
  'studio_list_comments',
  'studio_list_generate_tools',
  'studio_list_video_providers',
  'studio_list_project_assets',
  'studio_translate_languages',
  'studio_translate_quote',
  'studio_get_translation',
  'studio_get_avatar_clip',
  'studio_run_qa',
  'studio_run_critic',
  'agent_inspect_scene',
  'agent_propose_plan',
]);

const STEP_LABELS: Record<string, string> = {
  studio_get_project: 'Reading the project',
  studio_estimate_cost: 'Checking the cost',
  studio_write_script: 'Writing the script',
  studio_update_script: 'Saving the script',
  studio_update_project: 'Updating the project',
  studio_set_project_voice: 'Setting the voice',
  studio_set_project_avatar: 'Setting the avatar',
  studio_set_project_build: 'Changing how the video is made',
  studio_update_timeline: 'Saving the edit',
  studio_swap_broll: 'Swapping the scene',
  studio_save_version: 'Saving a version',
  studio_restore_version: 'Restoring a version',
  studio_process_project: 'Re-making the video',
  studio_render_project: 'Rendering',
  studio_regenerate_broll: 'Making a new AI scene',
  studio_generate_broll: 'Making the scene',
  studio_make_avatar_clip: 'Making the avatar clip',
  studio_translate_video: 'Dubbing the video',
  studio_translate_quote: 'Pricing the translation',
  studio_list_tts_voices: 'Looking at voices',
  studio_run_critic: 'Watching the video',
  studio_run_qa: 'Checking the video',
  agent_edit_script: 'Editing the script',
  agent_match_voice: 'Picking a voice',
  agent_fix_caption: 'Fixing the caption',
  agent_set_music: 'Changing the music',
  agent_inspect_scene: 'Looking at the scene',
  agent_propose_plan: 'Preparing the plan',
  agent_show_choices: 'Showing the options',
};

const EDIT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    hook: { type: 'string' },
    cta: { type: 'string' },
    ctaButton: { type: 'string' },
    hashtags: { type: 'array', items: { type: 'string' } },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, text: { type: 'string' }, role: { type: 'string', enum: ['hook', 'body', 'cta'] } },
        required: ['id', 'text'],
      },
    },
    scenes: {
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' }, description: { type: 'string' } }, required: ['id', 'description'] },
    },
  },
  required: ['lines'],
};

interface TurnCtx {
  viewer: StudioAgentViewer;
  actor: McpActor;
  projectId: string;
  lang: StudioAgentReplyLanguage;
  steps: StudioAgentStep[];
  refresh: StudioAgentRefreshPart[];
  wrote: boolean;
  /** The person approved (button or a clear yes): confirm-guarded tools may run. */
  approved: boolean;
  plan: StudioAgentPlan | null;
  emit: (f: StudioAgentFrame) => void;
  focus: StudioAgentFocus | null;
  focusResult: StudioAgentFocusResult | null;
  formFill: StudioAgentFormFill | null;
  /** Options shown as cards with this reply (agent_show_choices). */
  choices: StudioAgentChoices | null;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[A-Za-z0-9:_-]{1,80}$/.test(x)).slice(0, 10) : [];

@Injectable()
export class StudioAgentService {
  private readonly logger = new Logger(StudioAgentService.name);
  private readonly busy = new Map<string, number>();

  constructor(
    private readonly database: DatabaseService,
    private readonly studio: VideoStudioService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    // forwardRef: McpModule's studio agent executor resolves this service lazily.
    @Inject(forwardRef(() => McpExecutorService)) private readonly executor: McpExecutorService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ================================================================ persona

  async persona(orgId: string): Promise<StudioAgentPersona> {
    const settings = await this.studio.orgSettings(orgId);
    return resolveStudioAgentPersona(settings[STUDIO_AGENT_SETTINGS_KEY]);
  }

  async updatePersona(orgId: string, role: string, patch: unknown): Promise<StudioAgentPersona> {
    await this.studio.assertEnabled(orgId);
    if (!canEditStudioSettings(role)) throw new ForbiddenException('Only an owner or admin can change the studio agent');
    const reset = isObj(patch) && patch.reset === true;
    const clean = reset ? {} : cleanStudioAgentPersonaPatch(patch);
    await this.db.transaction(async (tx) => {
      const [org] = await tx
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .for('update');
      const current = ((org?.settings ?? {}) as Record<string, unknown>)[STUDIO_AGENT_SETTINGS_KEY];
      const next = reset ? {} : { ...(isObj(current) ? current : {}), ...clean };
      await tx
        .update(organizations)
        .set({
          settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), ${`{${STUDIO_AGENT_SETTINGS_KEY}}`}::text[], ${JSON.stringify(next)}::jsonb, true)`,
          updatedAt: new Date(),
        })
        .where(eq(organizations.id, orgId));
    });
    return this.persona(orgId);
  }

  // ================================================================ thread

  async thread(orgId: string, projectId: string, opts: { limit?: number; before?: string } = {}): Promise<StudioAgentThread> {
    await this.studio.assertEnabled(orgId);
    await this.projectRow(orgId, projectId);
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    let beforeAt: Date | null = null;
    if (opts.before) {
      const [b] = await this.db
        .select({ createdAt: studioAgentMessages.createdAt })
        .from(studioAgentMessages)
        .where(and(eq(studioAgentMessages.id, opts.before), eq(studioAgentMessages.projectId, projectId)))
        .limit(1);
      beforeAt = b?.createdAt ?? null;
    }
    const rows = await this.db
      .select()
      .from(studioAgentMessages)
      .where(
        and(
          eq(studioAgentMessages.organizationId, orgId),
          eq(studioAgentMessages.projectId, projectId),
          beforeAt ? lt(studioAgentMessages.createdAt, beforeAt) : undefined,
        ),
      )
      .orderBy(desc(studioAgentMessages.createdAt))
      .limit(limit + 1);
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const state = await this.state(orgId, projectId);
    return {
      projectId,
      persona: await this.persona(orgId),
      messages: page.reverse().map((r) => this.view(r)),
      pendingPlan: state.pending ? this.publicPlan(state.pending.plan) : null,
      canUndo: state.canUndo,
      busy: this.isBusy(projectId),
      hasMore,
    };
  }

  // ================================================================ send

  /** Before a stream opens: the errors that stay plain HTTP (studio off, no project, busy). */
  async assertCanSend(orgId: string, projectId: string): Promise<void> {
    await this.studio.assertEnabled(orgId);
    await this.projectRow(orgId, projectId);
    if (this.isBusy(projectId)) throw new ConflictException('The agent is already working on this video');
  }

  async send(
    viewer: StudioAgentViewer,
    projectId: string,
    input: StudioAgentSendInput,
    onFrame?: (f: StudioAgentFrame) => void,
  ): Promise<StudioAgentTurnResult> {
    const orgId = viewer.organizationId;
    await this.studio.assertEnabled(orgId);
    await this.projectRow(orgId, projectId);
    let text = str(input?.text).slice(0, MAX_TEXT);
    if (input?.kickoff) {
      const first = await this.firstUserText(orgId, projectId);
      if (!text) text = first ?? '';
    }
    if (!text && !input?.confirmPlanId && !input?.cancelPlanId) {
      throw new BadRequestException('Say what to change in the video');
    }
    this.lock(projectId);
    const emit = (f: StudioAgentFrame) => {
      try {
        onFrame?.(f);
      } catch {
        /* the stream closed */
      }
    };
    try {
      const out: StudioAgentMessage[] = [];
      if (text && !input?.kickoff) {
        const focus0 = normalizeStudioAgentFocus(input?.focus);
        const userMsg = await this.save(orgId, projectId, viewer.userId, {
          role: 'user',
          text,
          ...(focus0 ? { meta: { kind: '', focus: focus0 } } : {}),
        });
        out.push(userMsg);
        emit({ event: 'turn', data: { userMessage: userMsg } });
      }
      const ctx: TurnCtx = {
        viewer,
        actor: this.actorOf(viewer),
        projectId,
        lang: detectReplyLanguage(text || 'ok'),
        steps: [],
        refresh: [],
        wrote: false,
        approved: false,
        plan: null,
        emit,
        focus: normalizeStudioAgentFocus(input?.focus),
        focusResult: null,
        formFill: null,
        choices: null,
      };
      const before = takeStudioAgentSnapshot(await this.projectRow(orgId, projectId));
      const state = await this.state(orgId, projectId);
      const pending = state.pending;
      const intent = parseStudioAgentIntent(text);

      let reply: string;
      let summary: string | null = null;
      if (pending && (input?.confirmPlanId === pending.plan.id || (!input?.confirmPlanId && intent.kind === 'confirm'))) {
        ctx.approved = true;
        reply = await this.runPlan(ctx, pending.row, pending.plan);
        summary = pending.plan.summary;
      } else if (pending && (input?.cancelPlanId === pending.plan.id || intent.kind === 'cancel')) {
        await this.setPlanStatus(pending.row, { ...pending.plan, status: 'cancelled' });
        reply = this.say(ctx.lang, 'cancelled');
      } else if (input?.confirmPlanId || input?.cancelPlanId) {
        throw new ConflictException('That plan is no longer open');
      } else if (intent.kind === 'undo') {
        const undone = await this.undoInTurn(ctx);
        reply = undone ? this.say(ctx.lang, 'undone', undone) : this.say(ctx.lang, 'nothing_to_undo');
      } else {
        if (pending) await this.setPlanStatus(pending.row, { ...pending.plan, status: 'expired' });
        const res = await this.handleAsk(ctx, text, intent, Boolean(input?.kickoff));
        reply = res.reply;
        summary = res.summary;
      }

      // Undo + version for a turn that changed the project.
      const after = await this.projectRow(orgId, projectId);
      const changed = changedSnapshotKeys(before, takeStudioAgentSnapshot(after));
      let versionNumber: number | null = null;
      if (changed.length && after.timeline && intent.kind !== 'new_version') {
        versionNumber = await this.saveVersion(ctx, `Agent: ${(summary ?? text).slice(0, 120)}`);
      }
      // Signed storage links never show as text; with choices every link lives on its card.
      reply = stripLinks(reply, !!ctx.choices) || reply;
      const assistant = await this.save(orgId, projectId, null, {
        role: 'assistant',
        text: reply,
        steps: ctx.steps,
        plan: ctx.plan,
        refresh: ctx.refresh,
        snapshot: changed.length ? before : null,
        summary: summary ?? (text ? text.slice(0, 200) : null),
        versionNumber,
        ...(ctx.focusResult || ctx.formFill || ctx.choices
          ? { meta: { kind: '', ...(ctx.focusResult ? { focusResult: ctx.focusResult } : {}), ...(ctx.formFill ? { formFill: ctx.formFill } : {}), ...(ctx.choices ? { choices: ctx.choices } : {}) } }
          : {}),
      });
      out.push(assistant);
      const end = await this.state(orgId, projectId);
      return {
        messages: out,
        pendingPlan: end.pending ? this.publicPlan(end.pending.plan) : null,
        canUndo: end.canUndo,
        refresh: ctx.refresh,
        ...(ctx.focusResult ? { focusResult: ctx.focusResult } : {}),
        ...(ctx.formFill ? { formFill: ctx.formFill } : {}),
      };
    } finally {
      this.busy.delete(projectId);
    }
  }

  /** Undo from the Undo button / MCP: same as "undo last change" in the chat. */
  async undo(viewer: StudioAgentViewer, projectId: string): Promise<StudioAgentTurnResult> {
    return this.send(viewer, projectId, { text: 'undo last change' });
  }

  // ================================================================ start + recreate

  /** The one-prompt start: makes the project and saves the prompt as the first chat message. */
  async start(
    viewer: StudioAgentViewer,
    input: {
      prompt?: unknown;
      aspect?: unknown;
      preset?: unknown;
      language?: unknown;
      productIds?: unknown;
      skillIds?: unknown;
      referenceIds?: unknown;
      targetSeconds?: unknown;
      tone?: unknown;
      userScript?: unknown;
    },
  ) {
    const prompt = str(input?.prompt).slice(0, 2000);
    // "My script": the person's own words, spoken as written (no AI rewrite of the lines).
    const userScript = str(input?.userScript).replace(/\r/g, '').slice(0, 8000);
    if (prompt.length < 3) throw new BadRequestException('Tell the agent what the video is about');
    const actor = this.actorOf(viewer);
    // Product tags read as their names ("@[Name](product:<id>)" → "Name"); the title stays the
    // default so the script's own title replaces it once the script is written.
    const plain = prompt.replace(/@\[([^\]\n]{1,120})\]\(product:[0-9a-f-]{36}\)/gi, '$1');
    const created = await this.callOk(actor, 'studio_create_project', {
      title: 'New video',
      source: {
        brief: prompt,
        topic: plain.slice(0, 200),
        ...(ids(input?.productIds).length ? { productIds: ids(input?.productIds) } : {}),
        ...(Number(input?.targetSeconds) >= 5 ? { targetSeconds: Math.min(300, Math.round(Number(input?.targetSeconds))) } : {}),
        ...(str(input?.tone) ? { tone: str(input?.tone) } : {}),
        ...(userScript.trim() ? { userScript: userScript.trim() } : {}),
      },
      ...(str(input?.aspect) ? { aspect: str(input.aspect) } : {}),
      ...(str(input?.preset) ? { preset: str(input.preset) } : {}),
      ...(str(input?.language) ? { language: str(input.language) } : {}),
    });
    const project = (isObj(created) && isObj(created.project) ? created.project : created) as Record<string, unknown>;
    const projectId = str(project.id);
    if (!projectId) throw new BadRequestException('The video could not be created');
    if (ids(input?.skillIds).length || ids(input?.referenceIds).length) {
      await this.callOk(actor, 'studio_set_project_brief', {
        projectId,
        ...(ids(input?.skillIds).length ? { skillIds: ids(input?.skillIds).slice(0, 3) } : {}),
        ...(ids(input?.referenceIds).length ? { referenceIds: ids(input?.referenceIds).slice(0, 3) } : {}),
      });
    }
    const msg = await this.save(viewer.organizationId, projectId, viewer.userId, { role: 'user', text: prompt });
    return { project, threadMessageId: msg.id };
  }

  /** "Recreate with the new studio": a new project from an old one's brief, script and choices. */
  async recreate(viewer: StudioAgentViewer, projectId: string) {
    const orgId = viewer.organizationId;
    await this.studio.assertEnabled(orgId);
    const old = await this.projectRow(orgId, projectId);
    const { build } = projectPipeline(old);
    const actor = this.actorOf(viewer);
    const created = await this.callOk(actor, 'studio_create_project', {
      title: `${old.title}`.slice(0, 190),
      aspect: old.aspect,
      language: old.language,
      preset: old.mode === 'custom' ? 'custom' : old.mode,
      ...(old.mode === 'custom' ? { build } : {}),
      source: isObj(old.source) && Object.keys(old.source).length ? old.source : { topic: old.title },
      ...(isObj(old.voice) && str(old.voice.voiceId) ? { voice: old.voice } : {}),
    });
    const project = (isObj(created) && isObj(created.project) ? created.project : created) as Record<string, unknown>;
    const newId = str(project.id);
    if (!newId) throw new BadRequestException('The video could not be created');
    const script = old.script as StudioScript | null;
    if (script && Array.isArray(script.lines) && script.lines.length) {
      await this.studio.updateProject(orgId, newId, { script, language: old.language });
    }
    if (isObj(old.avatar)) {
      await this.db.update(studioProjects).set({ avatar: old.avatar, updatedAt: new Date() }).where(eq(studioProjects.id, newId));
    }
    await this.save(orgId, newId, null, {
      role: 'system',
      text: `Recreated from "${old.title}" with the new studio.`,
      meta: { kind: 'recreated', params: { title: old.title } },
    });
    await this.save(orgId, newId, viewer.userId, {
      role: 'user',
      text: script?.lines?.length
        ? 'Rebuild this video with the new studio: keep the script, then make it.'
        : 'Rebuild this video with the new studio from its brief.',
    });
    const fresh = await this.studio.getProject(orgId, newId);
    return { project: fresh.project };
  }

  // ================================================================ one ask

  private async handleAsk(
    ctx: TurnCtx,
    text: string,
    intent: StudioAgentIntent,
    kickoff: boolean,
  ): Promise<{ reply: string; summary: string | null }> {
    const orgId = ctx.viewer.organizationId;
    const row = await this.projectRow(orgId, ctx.projectId);
    const facts = await this.factsOf(row);
    if (facts.busy && intent.kind !== 'explain_scene' && intent.kind !== 'unknown') {
      return { reply: this.say(ctx.lang, 'busy'), summary: null };
    }

    // Kickoff (the one-prompt start or a recreate): a script first, then the next step.
    if (kickoff) {
      // A recreated project already has its script: keep it.
      if (!facts.hasScript) await this.tool(ctx, 'studio_write_script', {});
      const fresh = await this.factsOf(await this.projectRow(orgId, ctx.projectId));
      const plan = this.makeSteps(fresh);
      if (plan.length) await this.proposePlan(ctx, 'Make the video from the new script', plan, 'make_video');
      return { reply: await this.compose(ctx, text, 'kickoff'), summary: facts.hasScript ? 'Ready to make the video' : 'Wrote the script' };
    }

    if (intent.kind === 'new_version') {
      if (!facts.hasTimeline) return { reply: this.say(ctx.lang, 'no_edit_yet'), summary: null };
      const n = await this.saveVersion(ctx, 'Saved from the chat');
      return { reply: this.say(ctx.lang, 'version_saved', n ? `v${n}` : '').replace(' .', '.'), summary: 'Saved a new version' };
    }

    if (ctx.focus) {
      const scoped = await this.handleFocus(ctx, text, intent, row, facts);
      if (scoped) return scoped;
    }
    // A focused ask on one element never runs a whole-script recipe (a step focus may).
    const scopedOnly = !!ctx.focus && ctx.focus.type !== 'step';
    const recipe = scopedOnly ? null : studioAgentRecipe(intent, facts);
    if (recipe) {
      for (const s of recipe.now) {
        const r = await this.tool(ctx, s.tool, s.args ?? {}, s.label);
        if (isObj(r) && r.error) break;
      }
      if (recipe.plan.length && !ctx.steps.some((s) => s.status === 'error')) {
        await this.proposePlan(ctx, recipe.summary, recipe.plan, intent.kind, recipe.params);
      }
      return { reply: await this.compose(ctx, text, recipe.note ?? null), summary: recipe.summary };
    }

    if (studioAiDryRun()) {
      return { reply: this.say(ctx.lang, 'dry_run_unknown'), summary: null };
    }
    return { reply: await this.loop(ctx, text, row), summary: text.slice(0, 200) };
  }

  /** Steps that make the video (after a new script), by pipeline. */
  private makeSteps(f: StudioAgentProjectFacts): StudioAgentPlanStep[] {
    const s = (tool: string, label: string, args: Record<string, unknown> = {}): StudioAgentPlanStep => ({ tool, label, costly: true, args });
    if (f.pipeline === 'faceless') return [s('studio_process_project', 'Make the voice, scenes and captions'), s('studio_render_project', 'Render a preview', { quality: 'preview' })];
    if (f.pipeline === 'avatar') return [s('studio_make_avatar_clip', 'Make the avatar clip')];
    return [];
  }

  // ================================================================ scoped asks (focus)

  /**
   * The person clicked one element and asked about it: change only that element and answer with
   * what changed. Null = this ask needs the model (or the id is stale): the normal path runs, with
   * the focus in the model's prompt.
   */
  private async handleFocus(
    ctx: TurnCtx,
    text: string,
    intent: StudioAgentIntent,
    row: StudioProjectRow,
    facts: StudioAgentProjectFacts,
  ): Promise<{ reply: string; summary: string | null } | null> {
    const f = ctx.focus!;
    const orgId = ctx.viewer.organizationId;
    const script = row.script as StudioScript | null;
    const done = (before: string | undefined, after: string | undefined, changed = true) => {
      ctx.focusResult = { type: f.type, id: f.id, label: f.label, changed, ...(before !== undefined ? { before } : {}), ...(after !== undefined ? { after } : {}) };
    };
    const failed = () => ctx.steps.some((s) => s.status === 'error');
    const changedReply = (before?: string, after?: string) =>
      failed()
        ? this.say(ctx.lang, 'could_not_finish', ctx.steps.find((s) => s.status === 'error')?.detail ?? f.label)
        : before !== undefined && after !== undefined && before !== after
          ? tr(ctx.lang, 'studioAgent.focusChanged', { label: f.label, before: before.slice(0, 120), after: after.slice(0, 120) })
          : tr(ctx.lang, 'studioAgent.focusDone', { label: f.label });
    const remakePlan = async () => {
      if (!facts.hasTimeline || failed()) return;
      const steps = this.makeSteps(facts);
      if (steps.length) await this.proposePlan(ctx, 'Re-make the video with the change', steps, 'remake');
    };

    switch (f.type) {
      case 'line': {
        if (f.id === 'hook' || f.id === 'cta') {
          if (!script?.lines?.length) return null;
          const part = f.id === 'cta' ? 'call to action (the last line and the end card button)' : 'hook (the first line)';
          const before = f.id === 'cta' ? script.cta : script.hook;
          const instruction = intent.kind === 'language'
            ? `Translate only the ${part} to ${intent.languageName}. Keep every other line exactly as it is.`
            : `Change only the ${part}: ${text}. Keep every other line exactly as it is.`;
          await this.tool(ctx, 'agent_edit_script', { instruction });
          const next = (await this.projectRow(orgId, ctx.projectId)).script as StudioScript | null;
          const after = f.id === 'cta' ? next?.cta : next?.hook;
          done(before, after, !failed());
          await remakePlan();
          return { reply: changedReply(before, after), summary: `Changed ${f.label}` };
        }
        const line = script?.lines.find((l) => l.id === f.id);
        if (!line) return null;
        const instruction = intent.kind === 'language' ? `Translate this line to ${intent.languageName}` : text;
        const r = await this.tool(ctx, 'agent_edit_line', { lineId: line.id, instruction });
        const after = isObj(r) && isObj(r.line) ? str(r.line.text) : undefined;
        done(line.text, after, !failed());
        await remakePlan();
        return { reply: changedReply(line.text, after), summary: `Changed ${f.label}` };
      }
      case 'scene': {
        const slots = script?.brollSlots ?? [];
        const at = slots.findIndex((s) => s.id === f.id);
        if (at < 0) return null;
        if (intent.kind === 'explain_scene' || studioAiDryRun()) {
          await this.tool(ctx, 'agent_inspect_scene', { scene: at + 1 });
          if (studioAiDryRun()) return { reply: await this.compose(ctx, text, null), summary: null };
        }
        return null; // the model swaps / regenerates that one slot (focus in its prompt)
      }
      case 'caption': {
        const atMs = captionFocusMs(f);
        const asked = intent.kind === 'fix_caption' && intent.from && intent.to ? { from: intent.from, to: intent.to } : null;
        const short = plainValue(text);
        const fix = asked ?? (f.value && short && short.split(/\s+/).length <= 6 ? { from: f.value, to: short } : null);
        if (!fix) return null;
        await this.tool(ctx, 'agent_fix_caption', { from: fix.from, to: fix.to, ...(atMs !== null ? { atMs } : {}) });
        done(fix.from, fix.to, !failed());
        return { reply: changedReply(fix.from, fix.to), summary: `Changed ${f.label}` };
      }
      case 'voice': {
        if (intent.kind === 'language') {
          await this.tool(ctx, 'agent_match_voice', { language: intent.language });
          done(undefined, undefined, !failed());
          await remakePlan();
          return { reply: changedReply(), summary: `Changed ${f.label}` };
        }
        const delta = voiceSpeedDelta(text);
        const voice = isObj(row.voice) ? row.voice : null;
        if (delta === null || !voice || !str(voice.voiceId)) return null;
        const before = Number(voice.speed) || 1;
        const speed = Math.min(1.2, Math.max(0.7, Math.round((before + delta) * 100) / 100));
        await this.tool(ctx, 'studio_set_project_voice', { ...voice, speed });
        done(String(before), String(speed), !failed());
        await remakePlan();
        return { reply: changedReply(String(before), String(speed)), summary: `Changed ${f.label}` };
      }
      case 'music': {
        if (!row.timeline) return null;
        const before = (row.timeline as TimelineV1).audio.music?.trackKey ?? '';
        const off = musicOffAsk(text);
        const r = await this.tool(ctx, 'agent_set_music', off ? { off: true } : { mood: plainValue(text).slice(0, 40) });
        const after = isObj(r) && isObj(r.music) ? str(r.music.trackKey) : '';
        done(before || undefined, after || undefined, !failed());
        return { reply: failed() ? changedReply() : tr(ctx.lang, 'studioAgent.focusDone', { label: f.label }), summary: `Changed ${f.label}` };
      }
      case 'field': {
        const field: StudioAgentFormField = { id: f.id, label: f.label, type: 'text', ...(f.value ? { value: f.value } : {}) };
        const fill = await this.fillFields(orgId, ctx.viewer.userId, [field], text, f.value ? { [f.id]: f.value } : {});
        const value = fill.values[f.id];
        ctx.formFill = fill;
        if (value === undefined) return { reply: tr(ctx.lang, 'studioAgent.formMissing', { fields: f.label }), summary: null };
        await this.applyField(ctx, f.field ?? f.id, String(value));
        done(f.value, String(value), !failed());
        return { reply: failed() ? changedReply() : tr(ctx.lang, 'studioAgent.focusSet', { label: f.label, value: String(value).slice(0, 120) }), summary: `Set ${f.label}` };
      }
      default:
        return null;
    }
  }

  /** A form field the server knows saves at once; any other field is only filled on screen. */
  private async applyField(ctx: TurnCtx, field: string, value: string): Promise<void> {
    const name = field.toLowerCase().replace(/[^a-z]/g, '');
    if (name === 'title') await this.tool(ctx, 'studio_update_project', { title: value.slice(0, 200) });
    else if (name === 'aspect' && ['9:16', '1:1', '16:9'].includes(value)) await this.tool(ctx, 'studio_update_project', { aspect: value });
    else if (name === 'instructions' || name === 'briefinstructions') await this.tool(ctx, 'studio_set_project_brief', { instructions: value.slice(0, 4000) });
    else if (name === 'userscript' || name === 'myscript') await this.tool(ctx, 'studio_set_project_brief', { userScript: value.slice(0, 8000) });
  }

  /** Values for form fields from what the person said (model; no model in dry run). */
  private async fillFields(
    orgId: string,
    userId: string,
    fields: StudioAgentFormField[],
    text: string,
    current: Record<string, unknown>,
  ): Promise<StudioAgentFormFill & { reply?: string }> {
    const quick = heuristicFormFill(fields, text);
    if (studioAiDryRun()) return quick;
    try {
      const raw = await this.ai.generateStructured<{ values?: Record<string, unknown>; reply?: string }>(
        orgId,
        STUDIO_OPS.agent,
        [
          'Fill these form fields from what the person said. Leave out a field they did not mention. Keep values short; numbers as numbers; select fields only with one of their values.',
          `Fields (JSON): ${JSON.stringify(fields.map((x) => ({ id: x.id, label: x.label, type: x.type, options: x.options?.map((o) => o.value), now: current[x.id] ?? x.value ?? null })))}`,
          `The person said: ${text.slice(0, 2000)}`,
        ].join('\n'),
        formFillSchema(fields),
        'You fill forms for a video studio from chat. Never invent prices or offers. JSON only.',
        'low',
      );
      void userId;
      const values = { ...quick.values, ...cleanFormValues(fields, raw?.values) };
      return { values, missing: fields.filter((x) => !(x.id in values)).map((x) => x.id), reply: str(raw?.reply) || undefined };
    } catch (err) {
      this.logger.warn(`studio agent form fill fell back: ${(err as Error).message}`);
      return quick;
    }
  }

  /**
   * "Fill this form from chat" (the start form, the brief, any form): the UI sends the fields and
   * what the person said; the answer is the values to put in, plus what is still missing.
   */
  async formFill(
    viewer: StudioAgentViewer,
    input: { form?: unknown; fields?: unknown; text?: unknown; current?: unknown; projectId?: unknown },
  ): Promise<StudioAgentFormFill & { reply: string }> {
    await this.studio.assertEnabled(viewer.organizationId);
    const fields = cleanFormFields(input?.fields);
    if (!fields.length) throw new BadRequestException('Send the form fields to fill');
    const text = str(input?.text).slice(0, MAX_TEXT);
    if (!text) throw new BadRequestException('Say what to put in the form');
    const current = isObj(input?.current) ? input.current : {};
    const out = await this.fillFields(viewer.organizationId, viewer.userId, fields, text, current);
    const lang = detectReplyLanguage(text);
    const label = (id: string) => fields.find((x) => x.id === id)?.label ?? id;
    const filled = Object.keys(out.values).map(label);
    const reply = out.reply
      ?? [
        filled.length ? tr(lang, 'studioAgent.formFilled', { fields: filled.join(', ') }) : '',
        out.missing.length ? tr(lang, 'studioAgent.formMissing', { fields: out.missing.map(label).join(', ') }) : '',
      ].filter(Boolean).join(' ');
    return { values: out.values, missing: out.missing, reply };
  }

  /** Projects that have an agent chat (the UI marks the others as old: "Recreate with the new studio"). */
  async threadProjectIds(orgId: string): Promise<{ projectIds: string[] }> {
    await this.studio.assertEnabled(orgId);
    const rows = await this.db
      .selectDistinct({ projectId: studioAgentMessages.projectId })
      .from(studioAgentMessages)
      .where(eq(studioAgentMessages.organizationId, orgId));
    return { projectIds: rows.map((r) => r.projectId) };
  }

  // ================================================================ model loop

  private async loop(ctx: TurnCtx, text: string, row: StudioProjectRow): Promise<string> {
    const orgId = ctx.viewer.organizationId;
    const history = await this.history(orgId, ctx.projectId);
    const messages: Record<string, unknown>[] = [...history];
    if (!history.length || history[history.length - 1].content !== text) messages.push({ role: 'user', content: text });
    const tools = studioAgentTools();
    const persona = await this.persona(orgId);
    const state = await this.state(orgId, ctx.projectId);
    let finalText = '';
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const project = await this.projectBrief(await this.projectRow(orgId, ctx.projectId));
      const system = studioAgentSystemPrompt({
        persona,
        replyLanguage: ctx.lang,
        project,
        pendingPlan: ctx.plan ?? (state.pending ? state.pending.plan : null),
        dryRun: studioAiDryRun(),
        focus: ctx.focus ? studioAgentFocusPrompt(ctx.focus) : null,
      });
      const last = round === MAX_ROUNDS - 1;
      const res = await this.ai.generateText(
        orgId,
        STUDIO_OPS.agent,
        messages as never,
        system,
        false,
        'high',
        tools,
        false,
        ctx.viewer.userId,
        last ? 'none' : 'auto',
      );
      finalText = (res.text ?? '').trim();
      const calls = (res.toolCalls ?? []) as { id: string; function: { name: string; arguments: string } }[];
      if (!calls.length) break;
      messages.push({ role: 'assistant', content: res.text || null, tool_calls: calls });
      for (const call of calls) {
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments || '{}');
        } catch {
          args = {};
        }
        const result = await this.tool(ctx, call.function.name, isObj(args) ? args : {});
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify(result ?? null).slice(0, 12000),
        });
      }
    }
    void row;
    return finalText || this.say(ctx.lang, 'done');
  }

  /** The reply after a recipe ran: the model words it in the person's language (template in dry run). */
  private async compose(ctx: TurnCtx, ask: string, note: string | null): Promise<string> {
    const failed = ctx.steps.filter((s) => s.status === 'error');
    if (studioAiDryRun()) {
      const parts = [failed.length ? this.say(ctx.lang, 'could_not_finish', failed[0].detail ?? failed[0].label) : this.say(ctx.lang, 'done')];
      const done = ctx.steps.filter((s) => s.status === 'done').map((s) => s.label);
      if (done.length) parts.push(`${done.join(', ')}.`);
      if (ctx.plan) parts.push(tr(ctx.lang, 'studioAgent.planWaits', { plan: ctx.plan.summary, credits: ctx.plan.costCredits }));
      if (note && note !== 'kickoff') parts.push(note);
      return parts.join(' ');
    }
    const orgId = ctx.viewer.organizationId;
    const persona = await this.persona(orgId);
    const facts = {
      ask,
      did: ctx.steps.map((s) => ({ step: s.label, status: s.status, detail: s.detail })),
      plan: ctx.plan ? { summary: ctx.plan.summary, steps: ctx.plan.steps.map((s) => s.label), costCredits: ctx.plan.costCredits, dryRun: ctx.plan.dryRun } : null,
      note: note === 'kickoff' ? 'The script of this new video is ready. Tell the person in one line, then the plan.' : note,
    };
    try {
      const res = await this.ai.generateText(
        orgId,
        STUDIO_OPS.agent,
        [{ role: 'user', content: `What you did this turn (JSON): ${JSON.stringify(facts)}\nWrite your reply to the person now. If a plan waits, end by asking them to confirm it on screen.` }] as never,
        studioAgentSystemPrompt({ persona, replyLanguage: ctx.lang, project: {}, pendingPlan: null, dryRun: false }),
        false,
        'low',
        undefined,
        false,
        ctx.viewer.userId,
      );
      const t = (res.text ?? '').trim();
      if (t) return t.slice(0, 2000);
    } catch (err) {
      this.logger.warn(`studio agent reply not written: ${(err as Error).message}`);
    }
    return failed.length ? this.say(ctx.lang, 'could_not_finish', failed[0].detail ?? failed[0].label) : this.say(ctx.lang, 'done');
  }

  // ================================================================ tools

  /** Runs one tool for the turn: emits running/done steps and refresh frames. */
  private async tool(ctx: TurnCtx, name: string, rawArgs: Record<string, unknown>, label?: string): Promise<unknown> {
    const step: StudioAgentStep = { id: randomUUID(), tool: name, label: label ?? STEP_LABELS[name] ?? 'Working on it', status: 'running' };
    const langParam = typeof rawArgs.language === 'string' ? rawArgs.language : Array.isArray(rawArgs.targets) ? String(rawArgs.targets[0] ?? '') : '';
    if (langParam) step.params = { language: langParam };
    ctx.steps.push(step);
    ctx.emit({ event: 'step', data: { ...step } });
    let result: unknown;
    try {
      if (isCostlyStudioTool(name) && !ctx.approved) {
        // The model called a paid step directly: turn it into a plan instead.
        const plan = await this.proposePlan(ctx, label ?? STEP_LABELS[name] ?? name, [
          { tool: name, label: label ?? STEP_LABELS[name] ?? name, costly: true, args: rawArgs },
        ]);
        result = { held: true, planId: plan.id, costCredits: plan.costCredits, note: 'Waiting for the person to confirm the plan on screen.' };
        step.status = 'skipped';
        step.detail = 'Waiting for your OK';
      } else if (isStudioAgentHelper(name)) {
        result = await this.helper(ctx, name, rawArgs);
      } else if ((STUDIO_AGENT_MCP_TOOLS as readonly string[]).includes(name)) {
        result = await this.mcp(ctx, name, rawArgs);
      } else {
        result = { error: `Unknown tool ${name}` };
      }
      if (step.status === 'running') {
        if (isObj(result) && typeof result.error === 'string') {
          step.status = 'error';
          step.detail = String(result.error).slice(0, 200);
        } else if (isObj(result) && result.needsCostConfirm === true) {
          step.status = 'skipped';
          step.detail = 'Waiting for your OK';
        } else {
          step.status = 'done';
          if (!READ_TOOLS.has(name)) {
            ctx.wrote = true;
            const parts = refreshPartsFor(name);
            if (parts.length) {
              ctx.refresh = mergeRefresh(ctx.refresh, parts);
              ctx.emit({ event: 'refresh', data: { parts } });
            }
          }
        }
      }
    } catch (err) {
      step.status = 'error';
      step.detail = String((err as Error)?.message || 'Failed').slice(0, 200);
      result = { error: step.detail };
    }
    ctx.emit({ event: 'step', data: { ...step } });
    return result;
  }

  /** A studio_* MCP tool on this project (projectId pinned), as the person. */
  private async mcp(ctx: TurnCtx, name: string, rawArgs: Record<string, unknown>): Promise<unknown> {
    const args: Record<string, unknown> = { ...rawArgs };
    if (studioAgentTakesProject(name)) args.projectId = ctx.projectId;
    const run = () => this.executor.call(ctx.actor, name, args);
    const res = ctx.approved ? await withHumanAction(ctx.viewer.userId, run) : await run();
    const structured = (res.structuredContent ?? {}) as Record<string, unknown>;
    if (res.isError) return { error: typeof structured.error === 'string' ? structured.error : 'The step failed' };
    return structured;
  }

  /** A tool that must succeed (start / recreate). */
  private async callOk(actor: McpActor, name: string, args: Record<string, unknown>): Promise<unknown> {
    const res = await this.executor.call(actor, name, args);
    const structured = (res.structuredContent ?? {}) as Record<string, unknown>;
    if (res.isError) throw new BadRequestException(typeof structured.error === 'string' ? structured.error : 'The step failed');
    return isObj(structured.data) ? structured.data : structured;
  }

  private async helper(ctx: TurnCtx, name: string, args: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case 'agent_edit_script':
        return this.editScript(ctx, str(args.instruction), str(args.language) || null, Number(args.targetSeconds) || null);
      case 'agent_edit_line': {
        const lineId = str(args.lineId);
        const instruction = str(args.instruction);
        if (!lineId || !instruction) return { error: 'Say which line and how to change it' };
        const line = await this.studio.rewriteLine(ctx.viewer.organizationId, ctx.projectId, lineId, instruction);
        return { ok: true, line };
      }
      case 'agent_match_voice':
        return this.matchVoice(ctx, str(args.language) || null, str(args.voiceId) || null);
      case 'agent_fix_caption':
        return this.fixCaption(ctx, str(args.from), str(args.to), Number.isFinite(Number(args.atMs)) ? Number(args.atMs) : null);
      case 'agent_set_music':
        return this.setMusic(ctx, args);
      case 'agent_inspect_scene':
        return this.inspectScene(ctx, Number(args.scene));
      case 'agent_show_choices': {
        const choices = cleanStudioAgentChoices(args);
        if (!choices) return { error: 'Give at least two options, each with a label and a reply' };
        ctx.choices = choices;
        return { ok: true, shown: choices.options.length, note: 'Shown to the person as cards. Do not repeat the options or any links in your reply.' };
      }
      case 'agent_propose_plan': {
        const steps = Array.isArray(args.steps) ? args.steps : [];
        const clean: StudioAgentPlanStep[] = steps
          .filter(isObj)
          .filter((s) => (STUDIO_AGENT_MCP_TOOLS as readonly string[]).includes(str(s.tool)))
          .slice(0, 8)
          .map((s) => ({ tool: str(s.tool), label: str(s.label).slice(0, 120) || STEP_LABELS[str(s.tool)] || str(s.tool), costly: isCostlyStudioTool(str(s.tool)), args: isObj(s.args) ? s.args : {} }));
        if (!clean.length) return { error: 'The plan needs at least one studio tool step' };
        const plan = await this.proposePlan(ctx, str(args.summary).slice(0, 200) || 'Plan', clean);
        return { planId: plan.id, costCredits: plan.costCredits, dryRun: plan.dryRun, note: 'Shown to the person with Confirm / Cancel.' };
      }
      default:
        return { error: `Unknown tool ${name}` };
    }
  }

  /** The script changed from an instruction (translate, shorten, hook, CTA, tone), saved at once. */
  private async editScript(ctx: TurnCtx, instruction: string, language: string | null, targetSeconds: number | null) {
    const orgId = ctx.viewer.organizationId;
    const row = await this.projectRow(orgId, ctx.projectId);
    const script = row.script as StudioScript | null;
    if (!script || !Array.isArray(script.lines) || !script.lines.length) {
      // No script yet: write one (in the new language when asked).
      if (language) await this.studio.updateProject(orgId, ctx.projectId, { language });
      return this.mcp(ctx, 'studio_write_script', {});
    }
    if (!instruction && !language) return { error: 'Say how the script should change' };
    let next: StudioScript;
    if (studioAiDryRun()) {
      next = { ...script, language: language ?? script.language };
    } else {
      const raw = await this.ai.generateStructured<{
        title?: string; hook?: string; cta?: string; ctaButton?: string; hashtags?: string[];
        lines: { id: string; text: string; role?: 'hook' | 'body' | 'cta' }[];
        scenes?: { id: string; description: string }[];
      }>(
        orgId,
        STUDIO_OPS.agentEdit,
        [
          `Instruction: ${instruction || `Translate the script to ${language}.`}`,
          language ? `Write the result in language code "${language}" (hinglish = Hindi in Latin letters mixed with English).` : 'Keep the script language.',
          targetSeconds ? `Target length: about ${targetSeconds} seconds (about ${Math.round(targetSeconds * 2.4)} words).` : '',
          'Return every line of the new script in order. Keep the id of each line that stays (new lines get new ids like "n1"). Lines are short teleprompter lines (under 14 words).',
          'scenes: only scenes whose description must change (translate descriptions when translating). Never invent prices, offers or product facts.',
          `Current script (JSON): ${JSON.stringify({ title: script.title, hook: script.hook, cta: script.cta, ctaButton: script.ctaButton, hashtags: script.hashtags, lines: script.lines.map((l) => ({ id: l.id, text: l.text, role: l.role })), scenes: (script.brollSlots ?? []).map((s) => ({ id: s.id, lineId: s.lineId, description: s.description })) })}`,
        ].filter(Boolean).join('\n'),
        EDIT_SCHEMA,
        'You edit short video scripts for small businesses. Follow the instruction exactly and return JSON only.',
      );
      next = mergeEditedScript(script, raw, language);
    }
    const project = await this.studio.updateProject(orgId, ctx.projectId, { script: next, ...(language ? { language } : {}) });
    return { ok: true, lines: next.lines.length, language: next.language, estSeconds: next.estSeconds, title: (project as { title?: string })?.title };
  }

  /** A voice that speaks `language` (own clone first, then a stock voice), set on the project. */
  private async matchVoice(ctx: TurnCtx, language: string | null, voiceId: string | null) {
    if (voiceId) return this.mcp(ctx, 'studio_set_project_voice', { voiceId });
    const list = await this.mcp(ctx, 'studio_list_tts_voices', {});
    const voices = (isObj(list) && Array.isArray(list.items) ? list.items : isObj(list) && Array.isArray(list.data) ? list.data : []) as {
      id: string; name: string; kind: string; language?: string; studioVoiceId?: string | null; isDefault?: boolean;
    }[];
    const code = (language ?? '').toLowerCase().replace('hinglish', 'hi');
    const fits = (v: { language?: string }) => !code || !v.language || v.language.toLowerCase().startsWith(code);
    const pick =
      voices.find((v) => v.kind === 'cloned' && v.isDefault && fits(v)) ??
      voices.find((v) => v.kind === 'stock' && v.language && fits(v)) ??
      voices.find((v) => v.kind === 'cloned' && fits(v)) ??
      null;
    if (!pick) return { ok: true, kept: true, note: 'The current voice is kept (it reads any language the script is in).' };
    return this.mcp(ctx, 'studio_set_project_voice', { voiceId: pick.id, ...(pick.studioVoiceId ? { studioVoiceId: pick.studioVoiceId } : {}) });
  }

  private async fixCaption(ctx: TurnCtx, from: string, to: string, atMs: number | null) {
    if (!from || !to) return { error: 'Say which caption word to change and to what' };
    const row = await this.projectRow(ctx.viewer.organizationId, ctx.projectId);
    const timeline = row.timeline as TimelineV1 | null;
    if (!timeline?.captions?.words?.length) return { error: 'The video has no captions yet: make the video first' };
    const next = fixCaptionWords(timeline, from, to, atMs);
    if (!next.count) return { error: 'That word is not in the captions' };
    const saved = await this.mcp(ctx, 'studio_update_timeline', { timeline: next.timeline });
    return isObj(saved) && saved.error ? saved : { ok: true, replaced: next.count };
  }

  private async setMusic(ctx: TurnCtx, args: Record<string, unknown>) {
    const row = await this.projectRow(ctx.viewer.organizationId, ctx.projectId);
    const timeline = row.timeline as TimelineV1 | null;
    if (!timeline) return { error: 'The video has no edit yet: make the video first' };
    const next: TimelineV1 = JSON.parse(JSON.stringify(timeline));
    if (args.off === true) {
      delete next.audio.music;
    } else {
      let key = str(args.trackKey);
      if (!key) {
        const lib = await this.executor.call(ctx.actor, 'get_video_music', {});
        const data = ((lib.structuredContent ?? {}) as Record<string, unknown>).data ?? lib.structuredContent;
        const tracks = (isObj(data) && Array.isArray(data.tracks) ? data.tracks : []) as { key: string; name?: string; title?: string; looks?: string[] }[];
        const mood = str(args.mood).toLowerCase();
        const current = timeline.audio.music?.trackKey;
        const others = tracks.filter((t) => t.key !== current);
        const byMood = mood ? others.find((t) => `${t.name ?? t.title ?? ''} ${(t.looks ?? []).join(' ')}`.toLowerCase().includes(mood)) : undefined;
        key = (byMood ?? others[0])?.key ?? '';
        if (!key) return { error: 'No other music track is in the music library yet (Video design → Music)' };
      }
      const volume = Number(args.volume);
      next.audio.music = {
        trackKey: key,
        volume: Number.isFinite(volume) ? Math.min(Math.max(volume, 0), 1) : (timeline.audio.music?.volume ?? 0.25),
        duck: timeline.audio.music?.duck ?? true,
      };
    }
    const saved = await this.mcp(ctx, 'studio_update_timeline', { timeline: next });
    return isObj(saved) && saved.error ? saved : { ok: true, music: next.audio.music ?? null };
  }

  private async inspectScene(ctx: TurnCtx, scene: number) {
    const data = await this.studio.getProject(ctx.viewer.organizationId, ctx.projectId);
    const script = (data.project as { script?: StudioScript | null }).script;
    const slots = script?.brollSlots ?? [];
    if (!Number.isFinite(scene) || scene < 1 || scene > slots.length) {
      return { error: 'Pick a scene number that is in the script', scenes: slots.length };
    }
    const slot = slots[scene - 1];
    const line = script?.lines.find((l) => l.id === slot.lineId) ?? null;
    const assets = (data.assets as Record<string, unknown>[]).filter((a) => a.slotId === slot.id);
    return {
      scene,
      slot,
      line: line ? { id: line.id, text: line.text } : null,
      assets: assets.map((a) => ({ id: a.id, kind: a.kind, status: a.status, provider: a.provider, error: a.error ?? null, prompt: a.prompt ?? null, dryRun: a.dryRun ?? false })),
      hint: 'If it needs a new look: studio_swap_broll (own media, free) or a plan with studio_regenerate_broll (AI, costs credits).',
    };
  }

  // ================================================================ plans

  private async proposePlan(
    ctx: TurnCtx,
    summary: string,
    steps: StudioAgentPlanStep[],
    kind = 'custom',
    params?: Record<string, string | number>,
  ): Promise<StudioAgentPlan> {
    let cost = 0;
    let dryRun = studioAiDryRun();
    const tools = new Set(steps.map((s) => s.tool));
    if (tools.has('studio_process_project') || tools.has('studio_make_avatar_clip')) {
      const est = await this.mcp(ctx, 'studio_estimate_cost', {});
      if (isObj(est)) {
        const d = isObj(est.data) ? est.data : est;
        cost += Number(d.totalCredits) || 0;
        if (d.dryRun === true) dryRun = true;
      }
    }
    for (const s of steps) {
      if (s.tool === 'studio_regenerate_broll' || s.tool === 'studio_generate_broll') {
        // Called without confirmCostCredits: nothing is made, the answer carries the estimate.
        const q = await this.mcp(ctx, s.tool, { ...(s.args ?? {}) });
        const d = isObj(q) && isObj(q.data) ? q.data : q;
        if (isObj(d)) cost += Number(d.estimateCredits) || 0;
      }
      if (s.tool === 'studio_translate_video') {
        const q = await this.mcp(ctx, 'studio_translate_quote', { targets: (s.args?.targets as unknown) ?? [] });
        const d = isObj(q) && isObj(q.data) ? q.data : q;
        if (isObj(d)) cost += Number(d.totalCredits) || 0;
      }
    }
    const plan: StudioAgentPlan = {
      id: randomUUID(),
      summary: summary.slice(0, 200),
      kind,
      ...(params ? { params } : {}),
      steps: steps.map((s) => ({ ...s, costly: isCostlyStudioTool(s.tool) })),
      costCredits: Math.round(cost * 100) / 100,
      dryRun,
      status: 'pending',
    };
    ctx.plan = plan;
    ctx.emit({ event: 'plan', data: this.publicPlan(plan) });
    return plan;
  }

  private async runPlan(ctx: TurnCtx, row: MessageRow, plan: StudioAgentPlan): Promise<string> {
    await this.setPlanStatus(row, { ...plan, status: 'confirmed' });
    let failed: string | null = null;
    for (const s of plan.steps) {
      const args: Record<string, unknown> = { ...(s.args ?? {}) };
      if (s.tool === 'studio_process_project' || s.tool === 'studio_regenerate_broll' || s.tool === 'studio_generate_broll') {
        args.confirmCostCredits = plan.costCredits;
      }
      if (s.tool === 'studio_translate_video') {
        args.confirm = true;
        args.confirmCostCredits = plan.costCredits;
      }
      // FR-26: one key per confirmed plan step, so a double confirm / re-sent turn runs and charges once.
      if (
        s.tool === 'studio_process_project' ||
        s.tool === 'studio_regenerate_broll' ||
        s.tool === 'studio_generate_broll' ||
        s.tool === 'studio_translate_video' ||
        s.tool === 'studio_render_project'
      ) {
        args.idempotencyKey = `agent-${plan.id}-${plan.steps.indexOf(s)}`;
      }
      if (s.tool === 'studio_render_project' && plan.steps.some((x) => x.tool === 'studio_process_project')) {
        // The edit runs in the background: the render waits for it (queued after the AI edit).
        const r = await this.tool(ctx, s.tool, args, s.label);
        if (isObj(r) && r.error && /busy|processing|running|wait/i.test(String(r.error))) {
          // Remember it on the video: the pipeline starts this render as soon as the edit is done.
          const quality = args.quality === 'final' ? 'final' : 'preview';
          const row = await this.projectRow(ctx.viewer.organizationId, ctx.projectId);
          await this.studio.setState(ctx.viewer.organizationId, ctx.projectId, {
            timelineMeta: { ...((row.timelineMeta ?? {}) as Record<string, unknown>), renderAfterEdit: { quality, by: ctx.viewer.userId } },
          });
          const st = ctx.steps[ctx.steps.length - 1];
          st.status = 'done';
          st.detail = 'Starts by itself as soon as the edit is ready';
          ctx.emit({ event: 'step', data: { ...st } });
          continue;
        }
        if (isObj(r) && r.error) failed = String(r.error);
        continue;
      }
      const r = await this.tool(ctx, s.tool, args, s.label);
      if (isObj(r) && (r.error || r.needsCostConfirm)) {
        failed = r.error ? String(r.error) : 'The cost went up: ask me again to see the new price';
        break;
      }
    }
    if (studioAiDryRun() || failed) {
      return failed ? this.say(ctx.lang, 'could_not_finish', failed) : this.say(ctx.lang, 'started', plan.summary);
    }
    return this.compose(ctx, plan.summary, 'The person confirmed the plan; the steps above started (they run in the background, a few minutes).');
  }

  private async setPlanStatus(row: MessageRow, plan: StudioAgentPlan) {
    await this.db.update(studioAgentMessages).set({ plan }).where(eq(studioAgentMessages.id, row.id));
  }

  private publicPlan(plan: StudioAgentPlan): StudioAgentPlan {
    return { ...plan, steps: plan.steps.map(({ tool, label, costly }) => ({ tool, label, costly })) };
  }

  // ================================================================ undo + versions

  private async undoInTurn(ctx: TurnCtx): Promise<string | null> {
    const orgId = ctx.viewer.organizationId;
    const rows = await this.db
      .select()
      .from(studioAgentMessages)
      .where(and(eq(studioAgentMessages.organizationId, orgId), eq(studioAgentMessages.projectId, ctx.projectId)))
      .orderBy(desc(studioAgentMessages.createdAt))
      .limit(100);
    const target = lastUndoableMessage(rows);
    if (!target) return null;
    const row = await this.projectRow(orgId, ctx.projectId);
    if (['processing', 'rendering'].includes(row.status)) throw new ConflictException('The video is being made right now: undo when it is ready');
    const step: StudioAgentStep = { id: randomUUID(), tool: 'agent_undo', label: 'Undoing the last change', status: 'running' };
    ctx.steps.push(step);
    ctx.emit({ event: 'step', data: { ...step } });
    const patch = studioAgentRestorePatch(target.snapshot as StudioAgentSnapshot, takeStudioAgentSnapshot(row));
    if (Object.keys(patch).length) {
      await this.db
        .update(studioProjects)
        .set({ ...(patch as Partial<typeof studioProjects.$inferInsert>), updatedAt: new Date() })
        .where(and(eq(studioProjects.id, ctx.projectId), eq(studioProjects.organizationId, orgId)));
      await this.studio.emitCurrent(orgId, ctx.projectId);
    }
    await this.db.update(studioAgentMessages).set({ undone: true }).where(eq(studioAgentMessages.id, target.id));
    step.status = 'done';
    ctx.emit({ event: 'step', data: { ...step } });
    const parts = refreshPartsFor('agent_undo');
    ctx.refresh = mergeRefresh(ctx.refresh, parts);
    ctx.emit({ event: 'refresh', data: { parts } });
    await this.save(orgId, ctx.projectId, null, {
      role: 'system',
      text: `Undid: ${target.summary ?? 'the last change'}`,
      meta: { kind: 'undone', params: { what: target.summary ?? '' } },
    });
    return target.summary ?? 'the last change';
  }

  private async saveVersion(ctx: TurnCtx, note: string): Promise<number | null> {
    const r = await this.mcp(ctx, 'studio_save_version', { note: note.slice(0, 200) });
    if (!isObj(r) || r.error) return null;
    const d = isObj(r.data) ? r.data : r;
    const n = Number((isObj(d.version) ? d.version.number : d.number) ?? NaN);
    if (Number.isFinite(n)) {
      ctx.refresh = mergeRefresh(ctx.refresh, ['versions']);
      ctx.emit({ event: 'refresh', data: { parts: ['versions'] } });
      return n;
    }
    return null;
  }

  // ================================================================ state + storage

  private async state(orgId: string, projectId: string) {
    const rows = await this.db
      .select()
      .from(studioAgentMessages)
      .where(and(eq(studioAgentMessages.organizationId, orgId), eq(studioAgentMessages.projectId, projectId)))
      .orderBy(desc(studioAgentMessages.createdAt))
      .limit(60);
    let pending: { row: MessageRow; plan: StudioAgentPlan } | null = null;
    for (const r of rows) {
      const p = r.plan as StudioAgentPlan | null;
      if (r.role === 'assistant' && p && p.status === 'pending') {
        pending = { row: r, plan: p };
        break;
      }
    }
    return { pending, canUndo: !!lastUndoableMessage(rows) };
  }

  private async history(orgId: string, projectId: string): Promise<{ role: 'user' | 'assistant'; content: string }[]> {
    const rows = await this.db
      .select({ role: studioAgentMessages.role, text: studioAgentMessages.text })
      .from(studioAgentMessages)
      .where(and(eq(studioAgentMessages.organizationId, orgId), eq(studioAgentMessages.projectId, projectId)))
      .orderBy(desc(studioAgentMessages.createdAt))
      .limit(HISTORY);
    return rows
      .reverse()
      .filter((r) => (r.role === 'user' || r.role === 'assistant') && r.text)
      .map((r) => ({ role: r.role as 'user' | 'assistant', content: r.text.slice(0, 2000) }));
  }

  private async firstUserText(orgId: string, projectId: string): Promise<string | null> {
    const rows = await this.db
      .select({ role: studioAgentMessages.role, text: studioAgentMessages.text })
      .from(studioAgentMessages)
      .where(and(eq(studioAgentMessages.organizationId, orgId), eq(studioAgentMessages.projectId, projectId)))
      .orderBy(desc(studioAgentMessages.createdAt))
      .limit(5);
    return rows.find((r) => r.role === 'user')?.text ?? null;
  }

  private async save(
    orgId: string,
    projectId: string,
    userId: string | null,
    m: {
      role: 'user' | 'assistant' | 'system';
      text: string;
      steps?: StudioAgentStep[];
      plan?: StudioAgentPlan | null;
      refresh?: StudioAgentRefreshPart[];
      snapshot?: StudioAgentSnapshot | null;
      summary?: string | null;
      versionNumber?: number | null;
      meta?: {
        kind: string;
        params?: Record<string, string | number>;
        focus?: StudioAgentFocus;
        focusResult?: StudioAgentFocusResult;
        formFill?: StudioAgentFormFill;
        choices?: StudioAgentChoices;
      };
    },
  ): Promise<StudioAgentMessage> {
    const [row] = await this.db
      .insert(studioAgentMessages)
      .values({
        organizationId: orgId,
        projectId,
        userId,
        role: m.role,
        text: m.text.slice(0, 8000),
        steps: m.steps ?? [],
        plan: m.plan ?? null,
        refresh: m.refresh ?? [],
        snapshot: m.snapshot ?? null,
        summary: m.summary ?? null,
        versionNumber: m.versionNumber ?? null,
        meta: m.meta ?? {},
      })
      .returning();
    try {
      this.realtime?.emitToOrganization(orgId, STUDIO_AGENT_SOCKET_EVENT, { projectId, messageId: row.id });
    } catch {
      /* socket is best effort */
    }
    return this.view(row);
  }

  private view(r: MessageRow): StudioAgentMessage {
    const plan = r.plan as StudioAgentPlan | null;
    const meta = (r.meta ?? {}) as {
      kind?: string;
      params?: Record<string, string | number>;
      focus?: StudioAgentFocus;
      focusResult?: StudioAgentFocusResult;
      formFill?: StudioAgentFormFill;
      choices?: StudioAgentChoices;
    };
    return {
      id: r.id,
      ...(meta.kind ? { kind: meta.kind, params: meta.params ?? {} } : {}),
      ...(meta.focus ? { focus: meta.focus } : {}),
      ...(meta.focusResult ? { focusResult: meta.focusResult } : {}),
      ...(meta.formFill ? { formFill: meta.formFill } : {}),
      ...(meta.choices ? { choices: meta.choices } : {}),
      role: r.role as StudioAgentMessage['role'],
      text: r.text,
      createdAt: r.createdAt.toISOString(),
      ...(r.role === 'assistant'
        ? {
            steps: (r.steps as StudioAgentStep[]) ?? [],
            ...(plan ? { plan: this.publicPlan(plan) } : {}),
            refresh: (r.refresh as StudioAgentRefreshPart[]) ?? [],
            undoable: !!r.snapshot && !r.undone,
            undone: r.undone,
            versionNumber: r.versionNumber ?? null,
          }
        : {}),
    };
  }

  private async projectRow(orgId: string, projectId: string): Promise<StudioProjectRow> {
    const row = await this.studio.findProject(orgId, projectId);
    if (!row) throw new NotFoundException('Studio project not found');
    return row;
  }

  private async factsOf(row: StudioProjectRow): Promise<StudioAgentProjectFacts> {
    const script = row.script as StudioScript | null;
    return {
      pipeline: isKeepEdit(row as never) ? 'keep_edit' : projectPipeline(row).pipeline,
      hasScript: !!script?.lines?.length,
      hasTimeline: !!row.timeline,
      hasFinalVideo: !!row.videoId,
      language: row.language,
      busy: ['processing', 'rendering'].includes(row.status),
    };
  }

  /** What the model sees of the project each round (short). */
  private async projectBrief(row: StudioProjectRow): Promise<Record<string, unknown>> {
    const script = row.script as StudioScript | null;
    const t = row.timeline as TimelineV1 | null;
    // Every take (failed ones too) and the same issue cards the screen shows: the agent never
    // says "no take was recorded" when a take failed, and never contradicts the screen.
    const detail = await this.studio.getProject(row.organizationId, row.id).catch(() => null);
    const build = projectPipeline(row).build;
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      step: row.step,
      error: row.error,
      language: row.language,
      aspect: row.aspect,
      pipeline: (await this.factsOf(row)).pipeline,
      build: { presenter: build.presenter, voice: build.voice, scenes: build.scenes, sceneTool: build.sceneTool },
      takes: (detail?.takes ?? []).map((k) => ({
        n: k.takeNumber,
        status: k.status,
        seconds: Number(k.durationSec) || null,
        size: k.width && k.height ? `${k.width}x${k.height}` : null,
        error: k.error,
      })),
      issues: detail ? studioIssueLines(detail.issues) : [],
      voice: row.voice,
      avatar: row.avatar,
      script: script
        ? {
            hook: script.hook,
            cta: script.cta,
            estSeconds: script.estSeconds,
            lines: script.lines.map((l) => ({ id: l.id, text: l.text })),
            scenes: (script.brollSlots ?? []).map((s, i) => ({ n: i + 1, id: s.id, lineId: s.lineId, kind: s.kind, description: s.description })),
          }
        : null,
      edit: t
        ? { brollClips: t.broll.length, captionWords: t.captions?.words.length ?? 0, music: t.audio.music?.trackKey ?? null, look: t.look }
        : null,
      hasFinalVideo: !!row.videoId,
    };
  }

  private actorOf(v: StudioAgentViewer): McpActor {
    return {
      organizationId: v.organizationId,
      userId: v.userId,
      role: v.role,
      grantedPermissions: v.permissions ?? [],
      scopes: webMcpScopesForRole(v.role, true),
      apiKeyId: '',
      clientType: 'assistant',
      kind: 'assistant',
    };
  }

  private isBusy(projectId: string): boolean {
    const at = this.busy.get(projectId);
    if (!at) return false;
    if (Date.now() - at > BUSY_MS) {
      this.busy.delete(projectId);
      return false;
    }
    return true;
  }

  private lock(projectId: string) {
    if (this.isBusy(projectId)) throw new ConflictException('The agent is already working on this video');
    this.busy.set(projectId, Date.now());
  }

  /** Short fixed replies in the person's language (task-engine MESSAGES, studioAgent.*). */
  private say(lang: StudioAgentReplyLanguage, key: string, arg = ''): string {
    const keys: Record<string, MessageKey> = {
      cancelled: 'studioAgent.cancelled',
      undone: 'studioAgent.undone',
      nothing_to_undo: 'studioAgent.nothingToUndo',
      busy: 'studioAgent.busy',
      no_edit_yet: 'studioAgent.noEditYet',
      version_saved: 'studioAgent.versionSaved',
      dry_run_unknown: 'studioAgent.dryRun',
      could_not_finish: 'studioAgent.couldNotFinish',
      started: 'studioAgent.started',
    };
    return tr(lang, keys[key] ?? 'studioAgent.done', { what: arg, version: arg, why: arg, plan: arg });
  }
}
