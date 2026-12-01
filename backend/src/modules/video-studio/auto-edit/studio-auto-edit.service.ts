import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { and, eq, ne } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { studioProjects } from '../../../core/database/schema/video_studio.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { BG_PRICES, type BgChoice } from '../background/studio-background.util.js';
import { StudioBackgroundService } from '../background/studio-background.service.js';
import { StudioSkillsService } from '../skills/studio-skills.service.js';
import {
  autoEditBackgroundChoice,
  backgroundVarietyKey,
  cheaperAutoEdit,
  effectiveAutoEdit,
  type StudioSkillAutoEdit,
} from '../skills/studio-skill-auto-edit.util.js';
import type { StudioSkillView } from '../skills/studio-skill.types.js';
import { StudioGuidanceService } from '../studio-guidance.service.js';
import { costConfirmed } from '../studio-broll-plan.util.js';
import { StudioBrollCostConfirmError } from '../studio-broll.service.js';
import { StudioTranslationService } from '../translate/studio-translation.service.js';
import {
  STUDIO_ASPECTS,
  studioAiDryRun,
  type StudioAspect,
  type StudioScript,
  type StudioScriptSource,
} from '../studio.types.js';
import { VideoStudioService, type StudioActor } from '../video-studio.service.js';
import {
  autoEditCostLines,
  autoEditStateOf,
  autoEditSummary,
  backgroundBudgetUsd,
  brandMismatch,
  round4,
  skillThemeHint,
  type AutoEditCostLine,
  type AutoEditState,
} from './studio-auto-edit.util.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SKILL_ID = /^([0-9a-f-]{36}|starter:[a-z0-9-]{1,80})$/i;
const SOFT_BLUR: BgChoice = { removal: 'soft', fill: { kind: 'blur', blur: 0.6 } };
const DEFAULT_TITLE = 'My video';

export interface StudioAutoEditStartInput {
  skillId?: unknown;
  note?: unknown;
  title?: unknown;
  aspect?: unknown;
  language?: unknown;
  /** Use the video of another Studio project of the org (MCP; re-running a test video). */
  fromProjectId?: unknown;
}

export interface StudioAutoEditEstimate {
  ready: true;
  projectId: string;
  skill: { id: string; name: string };
  cheaper: boolean;
  lines: AutoEditCostLine[];
  editUsd: number;
  backgroundUsd: number;
  totalUsd: number;
  /** The per-video AI clip limit of the Studio settings. */
  capUsd: number;
  withinCap: boolean;
  creditsOn: boolean;
  /** Credits left this month (plan + top-ups); null when credits are off for the org. */
  creditsLeft: number | null;
  creditsPerUsd: number;
  resetsAt: string | null;
  upsell: 'none' | 'upgrade' | 'topup';
  /** Enough credits for this video. */
  enough: boolean;
  dryRun: boolean;
  background: { replace: boolean; removal: string; fill: string };
  brandMismatch: { id: string; name: string } | null;
  notes: string[];
}

export type StudioAutoEditNotReady = { ready: false; projectId: string; reason: 'upload' | 'listening' | 'busy' };

/**
 * "Auto edit with a skill" (docs/video-studio/auto-edit-with-skill.md): one video, one skill,
 * one yes. Start makes the project with the skill's autoEdit settings; estimate hears the words,
 * writes the scenes and prices everything (AI edit + new background) without spending; confirm
 * runs edit → background → render as one chain (kept in timelineMeta.autoEdit) and never spends
 * above the confirmed total: a higher real cost pauses the chain and asks.
 */
@Injectable()
export class StudioAutoEditService {
  private readonly logger = new Logger(StudioAutoEditService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly studio: VideoStudioService,
    private readonly backgrounds: StudioBackgroundService,
    private readonly skills: StudioSkillsService,
    private readonly guidance: StudioGuidanceService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() private readonly translation?: StudioTranslationService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ================================================================ screen 1

  /** The skills to pick from (with the last used one), the active brand and the credits. */
  async options(orgId: string, actor: StudioActor) {
    await this.studio.assertEnabled(orgId);
    const [{ skills }, last, org, credits] = await Promise.all([
      this.skills.list(orgId),
      this.studio.lastUsedSkillIds(orgId, actor?.userId ?? null, null).catch(() => [] as string[]),
      this.orgOf(orgId),
      this.ai.creditStatus(orgId).catch(() => null),
    ]);
    return {
      skills: skills.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        starter: s.starter,
        hasAutoEdit: !!s.autoEdit,
        autoEdit: effectiveAutoEdit(s.autoEdit),
      })),
      lastSkillId: last.find((id) => skills.some((s) => s.id === id)) ?? null,
      brand: org,
      dryRun: studioAiDryRun(),
      creditsOn: !!credits?.enabled && !credits.exempt,
      creditsLeft: credits ? Math.round(credits.balance.left * 10) / 10 : null,
      resetsAt: credits?.resetsAt ?? null,
    };
  }

  /** Makes the project with the skill's settings; the video is uploaded next (or copied). */
  async start(orgId: string, actor: StudioActor, input: StudioAutoEditStartInput) {
    await this.studio.assertEnabled(orgId);
    const skillId = String(input?.skillId ?? '').trim();
    if (!SKILL_ID.test(skillId)) throw new BadRequestException('Pick a skill.');
    const skill = await this.skills.get(orgId, skillId);
    const note = typeof input?.note === 'string' ? input.note.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    const fromProjectId = input?.fromProjectId ? String(input.fromProjectId) : null;
    if (fromProjectId && !UUID.test(fromProjectId)) throw new BadRequestException('fromProjectId must be a Studio video id.');
    const aspect = STUDIO_ASPECTS.includes(input?.aspect as StudioAspect) ? (input.aspect as StudioAspect) : '9:16';
    const title = typeof input?.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 200) : DEFAULT_TITLE;
    const view = await this.studio.createProject(orgId, actor, {
      title,
      aspect,
      ...(typeof input?.language === 'string' && input.language ? { language: input.language } : {}),
      preset: 'on_camera',
      source: { skillIds: [skill.id], skillsChosen: true, ...(note ? { instructions: note } : {}) },
    });
    const projectId = view.id;
    const row = await this.studio.findProject(orgId, projectId);
    if (!row) throw new NotFoundException('Video not found.');
    await this.studio.applyAutoEdit(orgId, row, effectiveAutoEdit(skill.autoEdit));
    await this.saveState(orgId, projectId, () => ({
      skillId: skill.id,
      stage: 'upload',
      note: note || null,
      by: actor?.userId ?? null,
      startedAt: new Date().toISOString(),
    }));
    if (fromProjectId) {
      if (!this.translation) throw new BadRequestException('Copying a video is not available right now.');
      await this.translation.copyTakeFromProject(orgId, actor, fromProjectId, projectId);
      await this.studio.listen(orgId, actor, projectId);
    }
    return this.status(orgId, projectId);
  }

  // ================================================================ screen 2

  /**
   * The cost of the whole auto edit, nothing spent: the words are heard first (the screen polls
   * while `ready` is false), the skill's edit is set up and its scenes written, then the AI edit
   * and the new background are priced together with the credits left.
   */
  async estimate(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    opts: { cheaper?: boolean } = {},
  ): Promise<StudioAutoEditEstimate | StudioAutoEditNotReady> {
    await this.studio.assertEnabled(orgId);
    let row = await this.row(orgId, projectId);
    const state = this.stateOf(row);
    if (row.status === 'processing' || row.status === 'rendering') {
      return { ready: false, projectId, reason: row.timeline ? 'busy' : 'listening' };
    }
    const takes = (await this.studio.takesOf(projectId)).filter(
      (t) => t.storageKey && t.status !== 'failed' && t.status !== 'uploading' && t.device !== 'tts' && t.device !== 'avatar',
    );
    if (!takes.length) return { ready: false, projectId, reason: 'upload' };
    const script = row.script as StudioScript | null;
    if (!script?.lines?.length) {
      if (takes.some((t) => t.transcript)) {
        throw new BadRequestException("We couldn't hear any words in this video. Upload a video where someone speaks.");
      }
      await this.studio.listen(orgId, actor, projectId);
      return { ready: false, projectId, reason: 'listening' };
    }
    const skill = await this.skills.get(orgId, state.skillId);
    const cheaper = opts.cheaper ?? state.cheaper ?? false;
    const auto = this.autoFor(skill, cheaper);
    // The skill's edit is set up (and its scenes written) once per level / cheaper choice.
    const appliedKey = `${auto.editLevel}|${cheaper ? 'cheap' : 'full'}`;
    const applied = state.appliedKey;
    const scenesMissing = auto.editLevel === 'full' && !script.brollSlots?.length;
    if (applied !== appliedKey || scenesMissing) {
      if (applied && applied !== appliedKey && script.brollSlots?.length) {
        // Other scenes (e.g. AI pictures before "Make cheaper version"): written again.
        await this.studio.setState(orgId, projectId, { script: { ...script, brollSlots: [] } });
      }
      await this.studio.setEditLevel(orgId, projectId, auto.editLevel);
      row = await this.row(orgId, projectId);
      row = await this.studio.applyAutoEdit(orgId, row, auto);
    }
    const edit = await this.studio.estimate(orgId, projectId);
    const choice = autoEditBackgroundChoice(auto, { prompt: 'theme', brandColor: await this.backgrounds.brandColorOf(orgId) });
    let bg = choice ? await this.backgrounds.quoteForAutoEdit(orgId, projectId, choice) : null;
    if (bg && choice?.fill.kind === 'ai' && !bg.dryRun) {
      // The background is written from the skill's theme map first (one small AI call).
      bg = {
        ...bg,
        lines: [{ item: 'auto_pick', usd: BG_PRICES.autoPickUsd }, ...bg.lines],
        totalUsd: round4(bg.totalUsd + BG_PRICES.autoPickUsd),
      };
    }
    const cost = autoEditCostLines(edit, bg);
    const credits = await this.ai.creditStatus(orgId).catch(() => null);
    const creditsOn = !!credits?.enabled && !credits.exempt && credits.billedBy === 'platform';
    const perUsd = credits?.creditsPerUsd ?? 0;
    const left = credits ? Math.round(credits.balance.left * 10) / 10 : null;
    const totalCredits = Math.ceil(cost.totalUsd * perUsd * 10) / 10;
    const mismatch = await this.mismatchOf(orgId, actor, row, state.note ?? null);
    await this.saveState(orgId, projectId, (s) => ({
      ...(s ?? state),
      stage: s?.stage === 'needs_confirm' ? 'needs_confirm' : 'estimate',
      cheaper,
      estimateUsd: cost.totalUsd,
      appliedKey,
    }));
    return {
      ready: true,
      projectId,
      skill: { id: skill.id, name: skill.name },
      cheaper,
      lines: cost.lines,
      editUsd: cost.editUsd,
      backgroundUsd: cost.backgroundUsd,
      totalUsd: cost.totalUsd,
      capUsd: edit.capUsd,
      withinCap: edit.withinCap,
      creditsOn,
      creditsLeft: left,
      creditsPerUsd: perUsd,
      resetsAt: credits?.resetsAt ?? null,
      upsell: credits?.upsell ?? 'none',
      enough: !creditsOn || left === null || left >= totalCredits,
      dryRun: studioAiDryRun(),
      background: { replace: !!choice, removal: auto.background.removal, fill: auto.background.fill },
      brandMismatch: mismatch,
      notes: [...edit.notes, ...(row.aspect !== '9:16' ? ['The video is not 9:16: it is cropped to 1080×1920 around the speaker.'] : [])],
    };
  }

  /**
   * "Make my video": the AI edit, the new background and the final render as one chain. The
   * confirmed total (USD; the MCP edge turns confirmCostCredits into it) must cover the fresh
   * estimate, else nothing starts and the answer asks for the new amount.
   */
  async confirm(orgId: string, actor: StudioActor, projectId: string, confirmCostUsd: unknown, idempotencyKey?: string) {
    const est = await this.estimate(orgId, actor, projectId);
    if (!est.ready) throw new BadRequestException('The video is not ready yet. Wait for its words to be heard.');
    if (!costConfirmed(confirmCostUsd, est.totalUsd)) throw new StudioBrollCostConfirmError(est.totalUsd);
    if (!est.enough) throw new BadRequestException('Not enough credits for this video. Buy a credit pack, upgrade the plan or make the cheaper version.');
    const confirmed = typeof confirmCostUsd === 'number' && Number.isFinite(confirmCostUsd) ? round4(confirmCostUsd) : est.totalUsd;
    // The AI edit may use what is left after the background's share; the background gets the rest.
    const editShare = round4(Math.max(est.editUsd, confirmed - est.backgroundUsd));
    const before = this.stateOf(await this.row(orgId, projectId));
    await this.saveState(orgId, projectId, (s) => ({
      ...(s ?? before),
      stage: 'edit',
      by: actor?.userId ?? s?.by ?? null,
      confirmedUsd: confirmed,
      editUsd: editShare,
      backgroundUsd: round4(confirmed - editShare),
      notes: [],
      error: null,
    }));
    try {
      await this.studio.process(orgId, actor, projectId, { confirmCostUsd: editShare, idempotencyKey });
    } catch (err) {
      await this.saveState(orgId, projectId, (s) => (s ? { ...s, stage: 'estimate' } : s));
      throw err;
    }
    return this.status(orgId, projectId);
  }

  /** Where the auto edit is, and once done what the AI did (screens 3 and 4). */
  async status(orgId: string, projectId: string) {
    const row = await this.row(orgId, projectId);
    const state = autoEditStateOf(row.timelineMeta);
    const meta = (row.timelineMeta ?? {}) as Record<string, unknown>;
    const bg = meta.background as { status?: string; fill?: { kind?: string; prompt?: string } } | undefined;
    return {
      projectId,
      title: row.title,
      status: row.status,
      step: row.step,
      progress: row.progress,
      error: row.error ?? state?.error ?? null,
      autoEdit: state
        ? {
            skillId: state.skillId,
            stage: state.stage,
            note: state.note ?? null,
            cheaper: !!state.cheaper,
            estimateUsd: state.estimateUsd ?? null,
            confirmedUsd: state.confirmedUsd ?? null,
            notes: state.notes ?? [],
            doneAt: state.doneAt ?? null,
          }
        : null,
      background: bg ? { status: bg.status ?? null, kind: bg.fill?.kind ?? null, prompt: bg.fill?.prompt ?? null } : null,
      costUsd: Number(row.costUsd ?? 0) || 0,
      summary: state?.stage === 'done' ? autoEditSummary(row.timeline) : [],
      videoId: row.videoId ?? null,
    };
  }

  // ================================================================ the chain (queue workers)

  /** After the AI edit saved its timeline: the new background next, else the render. */
  async afterEdit(orgId: string, projectId: string): Promise<void> {
    try {
      const row = await this.studio.findProject(orgId, projectId);
      const state = autoEditStateOf(row?.timelineMeta);
      if (!row || !state || state.stage !== 'edit') return;
      const skill = await this.skills.get(orgId, state.skillId).catch(() => null);
      if (!skill) return this.fail(orgId, projectId, state, 'The skill of this auto edit was deleted.');
      const auto = this.autoFor(skill, !!state.cheaper);
      let choice: BgChoice | null = null;
      if (auto.background.replace) {
        const recent = await this.recentBackgrounds(orgId, skill.id);
        const prompt =
          auto.background.fill === 'ai_from_theme' && auto.background.removal !== 'soft'
            ? await this.backgrounds.themePrompt(orgId, row, state.by ?? null, {
                theme: skillThemeHint([skill.instructions, ...skill.docs.map((d) => d.content)].join('\n')),
                note: state.note ?? null,
                avoid: recent.filter((k) => k.startsWith('ai:')).map((k) => k.slice(3)),
              })
            : null;
        choice = autoEditBackgroundChoice(auto, { prompt, brandColor: await this.backgrounds.brandColorOf(orgId), recent });
      }
      if (!choice) return this.render(orgId, projectId, { ...state });
      const quote = await this.backgrounds.quote(orgId, projectId, choice);
      const budget = backgroundBudgetUsd(state);
      if (quote.totalUsd > budget + 1e-6) {
        // Never above the yes: stop here and ask for the new amount.
        await this.saveState(orgId, projectId, (s) => (s ? { ...s, stage: 'needs_confirm', background: choice as never, estimateUsd: round4((s.editUsd ?? 0) + quote.totalUsd) } : s));
        await this.notify(orgId, state, projectId, 'Your video needs a new OK', 'The new background costs more than you approved. Open the video to see the new cost.');
        return;
      }
      try {
        const out = await this.backgrounds.apply(orgId, state.by ?? null, projectId, choice, quote.totalUsd);
        await this.saveState(orgId, projectId, (s) => (s ? { ...s, stage: out.started ? 'background' : s.stage, background: choice as never } : s));
        if (!out.started) await this.render(orgId, projectId, state);
      } catch (err) {
        this.logger.warn(`Auto edit background did not start for ${projectId}: ${(err as Error).message}`);
        await this.softFallback(orgId, projectId, state);
      }
    } catch (err) {
      this.logger.error(`Auto edit after the edit failed for ${projectId}: ${(err as Error).message}`);
      const row = await this.studio.findProject(orgId, projectId).catch(() => null);
      const state = autoEditStateOf(row?.timelineMeta);
      if (state) await this.fail(orgId, projectId, state, 'The video could not be finished. Try again.');
    }
  }

  /** After the background job: the render (a failed cut-out falls back to a free soft blur). */
  async afterBackground(orgId: string, projectId: string, status: string): Promise<void> {
    if (status !== 'ready' && status !== 'failed') return;
    try {
      const row = await this.studio.findProject(orgId, projectId);
      const state = autoEditStateOf(row?.timelineMeta);
      if (!row || !state || state.stage !== 'background') return;
      if (status === 'failed') return this.softFallback(orgId, projectId, state);
      await this.render(orgId, projectId, state);
    } catch (err) {
      this.logger.error(`Auto edit after the background failed for ${projectId}: ${(err as Error).message}`);
    }
  }

  /** After a final render (or a failed AI edit): done or failed, the note to the person, variety. */
  async afterRender(orgId: string, projectId: string, ok: boolean): Promise<void> {
    try {
      const row = await this.studio.findProject(orgId, projectId);
      const state = autoEditStateOf(row?.timelineMeta);
      if (!row || !state || (state.stage !== 'render' && state.stage !== 'edit')) return;
      if (!ok) return this.fail(orgId, projectId, state, row.error || 'The video could not be made. Try again.');
      if (state.stage !== 'render') return;
      await this.saveState(orgId, projectId, (s) => (s ? { ...s, stage: 'done', doneAt: new Date().toISOString() } : s));
      const key = backgroundVarietyKey((state.background as unknown as BgChoice) ?? null);
      const music = ((row.timeline as { audio?: { music?: { trackKey?: string } } } | null)?.audio?.music?.trackKey ?? null) as string | null;
      await this.guidance
        .recordVariety(orgId, [state.skillId], projectId, null, { background: key, music })
        .catch((err) => this.logger.warn(`Auto edit variety not saved for ${projectId}: ${(err as Error).message}`));
      await this.notify(orgId, state, projectId, 'Your video is ready', `"${row.title}" is edited and rendered. Open it to watch, download or post it.`);
    } catch (err) {
      this.logger.error(`Auto edit after the render failed for ${projectId}: ${(err as Error).message}`);
    }
  }

  // ================================================================ helpers

  private autoFor(skill: StudioSkillView, cheaper: boolean): StudioSkillAutoEdit {
    const auto = effectiveAutoEdit(skill.autoEdit);
    return cheaper ? cheaperAutoEdit(auto) : auto;
  }

  private async render(orgId: string, projectId: string, state: AutoEditState): Promise<void> {
    try {
      await this.saveState(orgId, projectId, (s) => (s ? { ...s, stage: 'render' } : s));
      await this.studio.render(orgId, { userId: state.by ?? null, role: null } as StudioActor, projectId, 'final');
    } catch (err) {
      await this.fail(orgId, projectId, state, (err as Error)?.message || 'The render did not start. Try again.');
    }
  }

  /** The cut-out or the AI background did not work: a free soft blur, noted, then the render. */
  private async softFallback(orgId: string, projectId: string, state: AutoEditState): Promise<void> {
    try {
      await this.backgrounds.apply(orgId, state.by ?? null, projectId, SOFT_BLUR, 0);
    } catch (err) {
      this.logger.warn(`Auto edit soft blur fallback failed for ${projectId}: ${(err as Error).message}`);
    }
    await this.saveState(orgId, projectId, (s) =>
      s ? { ...s, background: SOFT_BLUR as never, notes: [...(s.notes ?? []), 'background_soft_fallback'] } : s,
    );
    await this.render(orgId, projectId, state);
  }

  private async fail(orgId: string, projectId: string, state: AutoEditState, message: string): Promise<void> {
    await this.saveState(orgId, projectId, (s) => (s ? { ...s, stage: 'failed', error: message.slice(0, 300) } : s));
    await this.notify(orgId, state, projectId, 'Your video could not be made', message.slice(0, 300));
  }

  private async notify(orgId: string, state: AutoEditState, projectId: string, title: string, content: string) {
    if (!state.by || !this.notifications) return;
    await this.notifications
      .createNotification(orgId, state.by, title, content, 'workflow_alert', { kind: 'studio_auto_edit', projectId, link: `/dashboard/social/studio/auto/${projectId}` }, { push: true })
      .catch((err) => this.logger.warn(`Auto edit notification not sent for ${projectId}: ${(err as Error).message}`));
  }

  private async recentBackgrounds(orgId: string, skillId: string): Promise<string[]> {
    const picks = await this.guidance.variety(orgId, [skillId]).catch(() => ({}) as Record<string, Array<{ background?: string | null }>>);
    return ((picks as Record<string, Array<{ background?: string | null }>>)[skillId] ?? [])
      .map((p) => p.background)
      .filter((b): b is string => typeof b === 'string' && !!b);
  }

  private async mismatchOf(orgId: string, actor: StudioActor, row: { script: unknown }, note: string | null) {
    if (!actor?.userId) return null;
    const active = await this.orgOf(orgId);
    if (!active) return null;
    const others = await this.db
      .select({ id: organizations.id, slug: organizations.slug, companyName: businessProfiles.companyName })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(and(eq(organizationMemberships.userId, actor.userId), ne(organizationMemberships.organizationId, orgId)))
      .limit(50)
      .then((rows) => rows.map((r) => ({ id: r.id, name: r.companyName?.trim() || r.slug })))
      .catch(() => [] as Array<{ id: string; name: string }>);
    if (!others.length) return null;
    const words = ((row.script as StudioScript | null)?.lines ?? []).map((l) => l.text).join(' ');
    const hit = brandMismatch(`${words} ${note ?? ''}`, active, others);
    return hit ? { id: hit.id, name: hit.name } : null;
  }

  /** The organization's name (its business profile's company name, else its slug). */
  private async orgOf(orgId: string): Promise<{ id: string; name: string } | null> {
    const [org] = await this.db
      .select({ id: organizations.id, slug: organizations.slug, companyName: businessProfiles.companyName })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(eq(organizations.id, orgId))
      .limit(1);
    return org ? { id: org.id, name: org.companyName?.trim() || org.slug } : null;
  }

  private async row(orgId: string, projectId: string) {
    if (!UUID.test(String(projectId))) throw new NotFoundException('Video not found.');
    const row = await this.studio.findProject(orgId, projectId);
    if (!row || row.deletedAt) throw new NotFoundException('Video not found.');
    return row;
  }

  private stateOf(row: { timelineMeta: unknown; source: unknown }): AutoEditState {
    const state = autoEditStateOf(row.timelineMeta);
    if (state) return state;
    // Any uploaded video with a picked skill can be auto edited too (its first skill decides).
    const skillId = ((row.source ?? {}) as StudioScriptSource).skillIds?.[0];
    if (!skillId) throw new ConflictException('Pick a skill for this video first (Auto edit with a skill).');
    return { skillId: String(skillId), stage: 'upload' };
  }

  /** Writes timelineMeta.autoEdit under the row lock (the editor and background saves take it too). */
  private async saveState(
    orgId: string,
    projectId: string,
    change: (s: AutoEditState | null) => AutoEditState | null,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ timelineMeta: studioProjects.timelineMeta })
        .from(studioProjects)
        .where(and(eq(studioProjects.id, projectId), eq(studioProjects.organizationId, orgId)))
        .for('update')
        .limit(1);
      if (!locked) return;
      const meta = { ...((locked.timelineMeta ?? {}) as Record<string, unknown>) };
      const next = change(autoEditStateOf(meta));
      if (next) meta.autoEdit = next;
      else delete meta.autoEdit;
      await tx.update(studioProjects).set({ timelineMeta: meta, updatedAt: new Date() }).where(eq(studioProjects.id, projectId));
    });
    await this.studio.emitCurrent(orgId, projectId).catch(() => undefined);
  }
}
