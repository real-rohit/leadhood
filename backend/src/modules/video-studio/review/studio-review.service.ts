import { arollOutMs } from '../render/timeline.types.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractStorageKeyFromUrl } from '../../../infrastructure/storage/media-url.util.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { runFfmpegCapture } from '../references/studio-reference-stats.util.js';
import { StudioBrollCostConfirmError, StudioBrollService } from '../studio-broll.service.js';
import { StudioGuidanceService, skillIdsOrDefault } from '../studio-guidance.service.js';
import { parseProductMentions } from '../studio-guidance.util.js';
import { canEditStudioSettings } from '../studio-settings.util.js';
import { validateTimelineV1 } from '../studio-timeline.util.js';
import {
  STUDIO_OPS,
  studioAiDryRun,
  type StudioScript,
  type StudioScriptSource,
  type StudioTimelineMeta,
  type TimelineV1,
} from '../studio.types.js';
import {
  VideoStudioService,
  type StudioActor,
  type StudioProjectRow,
} from '../video-studio.service.js';
import {
  CRITIC_SCHEMA,
  CRITIC_WATCH_SCHEMA,
  QA_SCHEMA,
  QA_SYSTEM,
  REVISION_PLAN_SCHEMA,
  REVISION_PLAN_SYSTEM,
  StudioRevisionBatchError,
  applyRevisionOps,
  compareTimelines,
  criticPrompt,
  deterministicQa,
  heuristicRevisionOps,
  normalizeRevisionOps,
  qaFixOps,
  qaPrompt,
  revisionPlanPrompt,
  revisionRulesFromSkills,
  sameTimeline,
  validateRevisionOps,
  varietyPicksOf,
  withOverlayIds,
  type StudioCriticVerdict,
  type StudioQaResult,
  type StudioRevisionComment,
  type StudioRevisionOp,
  type StudioRevisionProblem,
  type StudioRevisionRules,
} from './studio-revision.util.js';
import {
  StudioReviewStore,
  type StudioCommentRow,
  type StudioVersionRow,
} from './studio-review.store.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMENT_TRACKS = ['aroll', 'broll', 'captions', 'overlays', 'voice', 'music'] as const;
const MAX_COMMENT_CHARS = 4000;
const MAX_COMMENTS_PER_PROJECT = 500;
const BUSY = ['processing', 'rendering'];
/** Gemini takes inline video up to ~20 MB. */
const GEMINI_MAX_BYTES = 18 * 1024 * 1024;
const QA_FRAMES = 8;
const PROMPT_TOOL_FALLBACK = 'ai_image';

export interface StudioCommentInput {
  body: string;
  startMs?: number;
  endMs?: number;
  x?: number | null;
  y?: number | null;
  track?: string | null;
  clipId?: string | null;
  parentId?: string | null;
}

export interface StudioCommentPatch {
  body?: string;
  /** 'resolved' resolves, 'open' unresolves. */
  status?: 'open' | 'resolved';
}

export interface StudioPlannedScene {
  brollId: string;
  slotId: string;
  toolId: string;
  toolLabel: string;
  costKind: string;
  usd: number;
  credits: number;
  available: boolean;
  unavailableReason: string | null;
  commentId: string | null;
}

export interface StudioRevisionPlan {
  /** 'ai' (Claude planned it) or 'keywords' (dry run, AI off or the AI failed). */
  source: 'ai' | 'keywords';
  ops: StudioRevisionOp[];
  /** Ops the planner gave that did not fit the timeline or the skill rules (left out of `ops`). */
  dropped: StudioRevisionProblem[];
  notes: Array<{ text: string; commentId: string | null }>;
  warnings: string[];
  scenes: StudioPlannedScene[];
  totalUsd: number;
  totalCredits: number;
  /** Pass this (or more) as confirmCostUsd to apply. 0 = free (Flow and own media cost no credits). */
  confirmCostUsd: number;
  /** Set when the org's AI budget would refuse the paid scenes now. */
  spendBlocked: string | null;
  commentIds: string[];
  changes: ReturnType<typeof compareTimelines>;
}

export interface StudioApplyInput {
  ops: unknown;
  confirmCostUsd?: number;
  /** Comments this batch answers (also taken from each op's commentId). */
  commentIds?: string[];
  note?: string | null;
}

/**
 * The review loop (docs/video-studio/skills-references-review.md §4): time-pinned comments,
 * comments → typed edit ops (Claude, or the keyword planner in a dry run), atomic apply with the
 * credit check, versions v1, v2 … with compare / restore / approve, QA and the optional critic.
 * Gemini watches renders; Claude decides. Every public method checks the studio flag first.
 * The MCP studio review tools call these methods; keep their names stable.
 */
/**
 * Every paid scene runs on a key the org saved itself (its tools quote 0 credits for a price): no
 * credits are needed. One scene on Leadhood's key keeps the credit check on the whole total.
 */
function ownKeyOnly(scenes: Array<{ usd: number; credits: number }>): boolean {
  const paid = scenes.filter((s) => s.usd > 0);
  return paid.length > 0 && paid.every((s) => s.credits === 0);
}

@Injectable()
export class StudioReviewService implements OnModuleInit {
  private readonly logger = new Logger(StudioReviewService.name);

  constructor(
    private readonly store: StudioReviewStore,
    private readonly studio: VideoStudioService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    @Optional() private readonly guidance?: StudioGuidanceService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly broll?: StudioBrollService,
  ) {}

  /** When the scenes a revision made again are all done, the preview of that version is queued. */
  onModuleInit() {
    this.broll?.onAssetSettled((e) => this.onAssetSettled(e.orgId, e.projectId, e.assetId));
  }

  // ================================================================ comments

  async listComments(orgId: string, projectId: string) {
    await this.studio.assertEnabled(orgId);
    await this.project(orgId, projectId);
    const rows = await this.store.listComments(orgId, projectId);
    const names = await this.store.userNames([...new Set(rows.map((r) => r.authorId).filter((x): x is string => !!x))]).catch(() => new Map<string, string>());
    const views = rows.map((r) => ({ ...this.commentView(r), authorName: (r.authorId && names.get(r.authorId)) || null }));
    const top = views.filter((c) => !c.parentId);
    return {
      comments: top.map((c) => ({ ...c, replies: views.filter((r) => r.parentId === c.id) })),
      openCount: top.filter((c) => c.status === 'open').length,
    };
  }

  async addComment(orgId: string, actor: StudioActor, projectId: string, input: StudioCommentInput) {
    await this.studio.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const body = String(input?.body ?? '').trim();
    if (!body) throw new BadRequestException('Write the comment first.');
    if (body.length > MAX_COMMENT_CHARS) throw new BadRequestException(`A comment can be at most ${MAX_COMMENT_CHARS} characters.`);
    const existing = await this.store.listComments(orgId, projectId);
    if (existing.length >= MAX_COMMENTS_PER_PROJECT) {
      throw new BadRequestException('This video has too many comments. Resolve or delete some first.');
    }
    let parentId: string | null = null;
    let startMs = int(input.startMs, 0);
    let endMs = int(input.endMs, startMs);
    if (input.parentId) {
      const parent = existing.find((c) => c.id === input.parentId);
      if (!parent) throw new BadRequestException('The comment you reply to was not found.');
      // Replies hang on the top comment of the thread and share its time.
      parentId = parent.parentId ?? parent.id;
      startMs = parent.startMs;
      endMs = parent.endMs;
    }
    if (startMs < 0 || endMs < startMs) throw new BadRequestException('The comment time is not valid.');
    const x = frame(input.x, 'x');
    const y = frame(input.y, 'y');
    const track = input.track == null || input.track === '' ? null : String(input.track);
    if (track && !COMMENT_TRACKS.includes(track as (typeof COMMENT_TRACKS)[number])) {
      throw new BadRequestException(`Track must be one of: ${COMMENT_TRACKS.join(', ')}.`);
    }
    const clipId = input.clipId ? String(input.clipId).slice(0, 60) : null;
    const versions = await this.store.listVersions(orgId, projectId);
    const row = await this.store.insertComment({
      organizationId: orgId,
      projectId: project.id,
      parentId,
      authorId: actor?.userId ?? null,
      versionNumber: versions[0]?.number ?? null,
      body,
      startMs,
      endMs,
      frameX: x == null ? null : String(x),
      frameY: y == null ? null : String(y),
      track,
      clipId,
      status: 'open',
    });
    return this.commentView(row);
  }

  async updateComment(orgId: string, actor: StudioActor, commentId: string, patch: StudioCommentPatch) {
    await this.studio.assertEnabled(orgId);
    const row = await this.comment(orgId, commentId);
    const set: Record<string, unknown> = {};
    if (patch?.body !== undefined) {
      this.assertOwnOrAdmin(row, actor);
      const body = String(patch.body ?? '').trim();
      if (!body) throw new BadRequestException('A comment cannot be empty.');
      if (body.length > MAX_COMMENT_CHARS) throw new BadRequestException(`A comment can be at most ${MAX_COMMENT_CHARS} characters.`);
      set.body = body;
    }
    if (patch?.status !== undefined) {
      // Anyone with studio access can resolve / unresolve.
      if (patch.status === 'resolved') {
        Object.assign(set, { status: 'resolved', resolvedBy: actor?.userId ?? null, resolvedAt: new Date() });
      } else if (patch.status === 'open') {
        Object.assign(set, { status: 'open', resolvedBy: null, resolvedAt: null, appliedInVersion: null });
      } else {
        throw new BadRequestException('Status must be open or resolved.');
      }
    }
    if (!Object.keys(set).length) throw new BadRequestException('Nothing to change.');
    const saved = await this.store.updateComment(orgId, commentId, set);
    return this.commentView(saved ?? row);
  }

  async deleteComment(orgId: string, actor: StudioActor, commentId: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.comment(orgId, commentId);
    this.assertOwnOrAdmin(row, actor);
    await this.store.deleteComment(orgId, commentId);
    return { deleted: true, id: commentId };
  }

  // ================================================================ plan + apply

  /**
   * Dry run of "Apply comments": the open top-level comments (or the ones named) as edit ops, with
   * the credit cost of each scene that would be made again. Never changes or spends anything on
   * media; the AI planner call itself counts toward the marketing AI budget like any AI step.
   */
  async planRevision(
    orgId: string,
    actor: StudioActor,
    projectId: string,
    opts: { commentIds?: string[]; ops?: unknown[] } = {},
  ): Promise<StudioRevisionPlan> {
    await this.studio.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const timeline = this.timelineOf(project);
    const all = await this.store.listComments(orgId, projectId);
    // Ops given by the caller (QA "fix all"): priced and checked like a planned batch, no comments.
    const given = Array.isArray(opts.ops) && opts.ops.length ? normalizeRevisionOps(opts.ops) : null;
    const want = opts.commentIds?.length ? new Set(opts.commentIds) : null;
    const comments = given
      ? []
      : all
          .filter((c) => !c.parentId && c.status === 'open' && (!want || want.has(c.id)))
          .map((c) => this.planComment(c, all));
    if (given && !given.length) throw new BadRequestException('None of the given changes can be read.');
    if (!given && !comments.length) {
      throw new BadRequestException(want ? 'None of these comments is open.' : 'There are no open comments to apply.');
    }
    const { rules, ruleLines } = await this.rulesFor(orgId, project);
    const ctx = { brollSlots: this.slotsOf(project) };

    let source: StudioRevisionPlan['source'] = 'keywords';
    let ops: StudioRevisionOp[] = given ?? [];
    if (!given && !studioAiDryRun()) {
      try {
        ops = await this.aiPlan(orgId, timeline, comments, ruleLines);
        if (ops.length) source = 'ai';
      } catch (err) {
        this.logger.warn(`Studio revision plan for ${projectId}: AI planner failed (${(err as Error).message}); using keywords.`);
      }
    }
    if (!given && !ops.length) ops = heuristicRevisionOps(comments, timeline);

    // Ops that do not fit are left out one by one, so the plan the person sees is a valid batch.
    const dropped: StudioRevisionProblem[] = [];
    for (let round = 0; round < 5 && ops.length; round++) {
      const problems = validateRevisionOps(timeline, ops, rules, ctx);
      if (!problems.length) break;
      const bad = new Set(problems.filter((p) => p.type !== 'timeline').map((p) => p.index));
      if (!bad.size) {
        // The batch as a whole breaks the timeline: keep only notes.
        dropped.push(...problems);
        ops = ops.filter((o) => o.type === 'note' || o.type === 'speed');
        break;
      }
      dropped.push(...problems.filter((p) => bad.has(p.index)).map((p) => ({ ...p, reason: `${describeOp(ops[p.index])}: ${p.reason}` })));
      ops = ops.filter((_, i) => !bad.has(i));
    }
    // Each comment still gets an answer: one that lost all its ops becomes a note.
    for (const c of comments) {
      if (!ops.some((o) => o.commentId === c.id)) {
        ops.push({ type: 'note', text: parseProductMentions(c.body).plain.slice(0, 500), commentId: c.id, reason: 'Needs a manual edit.' });
      }
    }

    const result = ops.length ? safeApply(timeline, ops, ctx, rules) : null;
    const scenes = result ? await this.priceScenes(orgId, projectId, result.regenerate) : [];
    const totalUsd = round2(scenes.reduce((s, x) => s + x.usd, 0));
    const totalCredits = scenes.reduce((s, x) => s + x.credits, 0);
    let spendBlocked: string | null = null;
    if (totalUsd > 0) {
      try {
        await this.ai.assertStudioSpendAllowed(orgId, totalUsd, undefined, { ownKey: ownKeyOnly(scenes) });
      } catch (err) {
        spendBlocked = (err as Error).message;
      }
    }
    this.logger.log(`Studio revision plan for ${projectId} by ${actor?.userId ?? 'unknown'}: ${ops.length} ops (${source}), $${totalUsd.toFixed(2)}`);
    return {
      source,
      ops,
      dropped,
      notes: result?.notes.map((n) => ({ text: n.text, commentId: n.commentId })) ?? [],
      warnings: result?.warnings ?? [],
      scenes,
      totalUsd,
      totalCredits,
      confirmCostUsd: totalUsd,
      spendBlocked,
      commentIds: comments.map((c) => c.id),
      changes: result ? compareTimelines(timeline, result.timeline) : [],
    };
  }

  /**
   * Applies one batch atomically: v1 snapshot when there is no version yet, all ops checked
   * together, the timeline saved through the editor's path, changed scenes made again (paid tools
   * need confirmCostUsd ≥ the total), v(n+1) saved with the ops and comments, those comments
   * resolved, and a 480p preview queued when no scene is still being made.
   */
  async applyRevision(orgId: string, actor: StudioActor, projectId: string, input: StudioApplyInput) {
    await this.studio.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    if (BUSY.includes(project.status)) {
      throw new ConflictException('The video is being processed or rendered. Try again when it is done.');
    }
    const timeline = this.timelineOf(project);
    const ops = normalizeRevisionOps(input?.ops);
    if (!ops.length) throw new BadRequestException('There are no changes to apply. Plan the comments first.');

    const comments = await this.store.listComments(orgId, projectId);
    const known = new Set(comments.map((c) => c.id));
    const unknown = ops.find((o) => o.commentId && !known.has(o.commentId));
    if (unknown) throw new BadRequestException(`Comment ${unknown.commentId} is not on this video.`);

    const { rules } = await this.rulesFor(orgId, project);
    const ctx = { brollSlots: this.slotsOf(project) };
    let result;
    try {
      result = applyRevisionOps(timeline, ops, ctx, rules);
    } catch (err) {
      if (err instanceof StudioRevisionBatchError) {
        throw new BadRequestException({
          message: 'None of the changes were applied: ' + err.problems.map((p) => `change ${p.index + 1} (${p.type}): ${p.reason}`).join(' '),
          code: 'studio_revision_rejected',
          problems: err.problems,
        });
      }
      throw err;
    }
    for (const op of ops) {
      if (op.type === 'replace_scene' && op.mediaKey && !this.studio.isOrgKey(orgId, op.mediaKey)) {
        throw new BadRequestException('The file to put on the scene does not belong to this organization.');
      }
    }

    // Price every scene before anything changes; a refusal leaves the video as it was.
    const scenes = await this.priceScenes(orgId, projectId, result.regenerate);
    const blocked = scenes.find((s) => !s.available);
    if (blocked) {
      throw new BadRequestException(`Scene ${blocked.brollId} cannot be made with ${blocked.toolLabel}: ${blocked.unavailableReason ?? 'not available now'}. Pick another tool.`);
    }
    const totalUsd = round2(scenes.reduce((s, x) => s + x.usd, 0));
    if (totalUsd > 0) {
      if (!(typeof input.confirmCostUsd === 'number' && input.confirmCostUsd + 1e-6 >= totalUsd)) {
        throw new StudioBrollCostConfirmError(totalUsd);
      }
      await this.ai.assertStudioSpendAllowed(orgId, totalUsd, undefined, { ownKey: ownKeyOnly(scenes) });
    }

    const versions = await this.store.listVersions(orgId, projectId);
    if (!versions.length) {
      await this.store.insertVersion(this.snapshotValues(orgId, project, actor, 'Before the review changes'));
    }

    await this.studio.saveTimeline(orgId, projectId, result.timeline);
    if (result.splits.length) {
      // The second part of a split keeps its scene link, so it can be swapped or made again.
      await this.store.patchProjectMeta(orgId, projectId, (meta) => {
        const links = { ...((meta.brollAssets ?? {}) as Record<string, unknown>) };
        for (const sp of result.splits) if (links[sp.from] && !links[sp.to]) links[sp.to] = links[sp.from];
        return { ...meta, brollAssets: links };
      });
    }

    const regenerated: Array<{ brollId: string; slotId: string; toolId: string; status: string; assetId?: string; error?: string }> = [];
    for (const job of result.regenerate) {
      const scene = scenes.find((s) => s.brollId === job.brollId)!;
      try {
        const asset = await this.studio.generateWith(orgId, projectId, job.slotId, {
          tool: scene.toolId,
          prompt: job.prompt,
          productId: job.productId,
          confirmCostUsd: scene.usd,
        });
        regenerated.push({ brollId: job.brollId, slotId: job.slotId, toolId: scene.toolId, status: asset?.status ?? 'cleared', ...(asset?.id ? { assetId: asset.id } : {}) });
      } catch (err) {
        this.logger.warn(`Studio revision: scene ${job.brollId} of ${projectId} not made again: ${(err as Error).message}`);
        regenerated.push({ brollId: job.brollId, slotId: job.slotId, toolId: scene.toolId, status: 'failed', error: (err as Error).message });
      }
    }

    const after = (await this.studio.findProject(orgId, projectId)) ?? project;
    const commentIds = [
      ...new Set([...(input.commentIds ?? []).filter((id) => known.has(id)), ...ops.map((o) => o.commentId).filter((x): x is string => !!x)]),
    ];
    const version = await this.store.insertVersion({
      ...this.snapshotValues(orgId, after, actor, input.note?.trim() || `Applied ${commentIds.length} comment${commentIds.length === 1 ? '' : 's'}`),
      ops: ops as unknown as Record<string, unknown>[],
      commentIds,
    });
    const notesOnly = new Set(
      commentIds.filter((id) => ops.filter((o) => o.commentId === id).every((o) => o.type === 'note' || o.type === 'speed')),
    );
    // A comment answered only by a note stays open: nothing on the video changed for it.
    await this.store.resolveComments(orgId, projectId, commentIds.filter((id) => !notesOnly.has(id)), version.number, actor?.userId ?? null);

    const pending = regenerated.some((r) => r.status === 'generating' || r.status === 'planned');
    let previewQueued = false;
    let previewNote: string | null = null;
    if (pending) {
      const assetIds = regenerated.filter((r) => (r.status === 'generating' || r.status === 'planned') && r.assetId).map((r) => r.assetId as string);
      await this.store.patchProjectMeta(orgId, projectId, (meta) => ({
        ...meta,
        review: {
          ...((meta.review ?? {}) as Record<string, unknown>),
          pendingPreview: { versionId: version.id, versionNumber: version.number, assetIds, userId: actor?.userId ?? null, at: new Date().toISOString() },
        },
      }));
      previewNote = 'The new scenes are being made. The preview starts by itself when they are ready.';
    } else {
      try {
        await this.studio.render(orgId, actor, projectId, 'preview');
        previewQueued = true;
      } catch (err) {
        previewNote = `Preview not started: ${(err as Error).message}`;
      }
    }
    this.logger.log(`Studio revision applied to ${projectId} as v${version.number} by ${actor?.userId ?? 'unknown'} (${ops.length} ops, $${totalUsd.toFixed(2)})`);
    return {
      version: this.versionView(version),
      regenerated,
      notes: result.notes.map((n) => ({ text: n.text, commentId: n.commentId })),
      warnings: result.warnings,
      totalUsd,
      previewQueued,
      previewNote,
    };
  }

  // ================================================================ versions

  async listVersions(orgId: string, projectId: string) {
    await this.studio.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const rows = await this.store.listVersions(orgId, projectId);
    const meta = (project.timelineMeta ?? {}) as Record<string, unknown>;
    const review = (meta.review ?? {}) as Record<string, unknown>;
    return {
      versions: await Promise.all(rows.map((r) => this.versionWithLink(r))),
      approvedVersion: typeof review.approvedVersion === 'number' ? review.approvedVersion : null,
      /** True when the editor's timeline differs from the newest version (unsaved manual edits). */
      unsaved: rows.length ? !!project.timeline && !sameTimeline(withOverlayIds(project.timeline as TimelineV1), withOverlayIds(rows[0].timeline as TimelineV1)) : !!project.timeline,
    };
  }

  /** Saves the current edit as a new version (manual edits share the same history). */
  async createVersion(orgId: string, actor: StudioActor, projectId: string, note?: string | null) {
    await this.studio.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    this.timelineOf(project);
    const row = await this.store.insertVersion(this.snapshotValues(orgId, project, actor, note?.trim() || 'Saved by hand'));
    return this.versionView(row);
  }

  /** The change list from version a to version b (version numbers). */
  async compareVersions(orgId: string, projectId: string, a: number, b: number) {
    await this.studio.assertEnabled(orgId);
    await this.project(orgId, projectId);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) {
      throw new BadRequestException('Give two version numbers, for example a=1 and b=2.');
    }
    const [va, vb] = await Promise.all([this.store.versionByNumber(orgId, projectId, a), this.store.versionByNumber(orgId, projectId, b)]);
    if (!va || !vb) throw new NotFoundException(`Version ${!va ? a : b} was not found.`);
    return {
      a: await this.versionWithLink(va),
      b: await this.versionWithLink(vb),
      changes: compareTimelines(va.timeline as TimelineV1, vb.timeline as TimelineV1),
    };
  }

  /** Copies an old version back into the editor and records it as a new version "Restored from vN". */
  async restoreVersion(orgId: string, actor: StudioActor, versionId: string) {
    await this.studio.assertEnabled(orgId);
    const v = await this.version(orgId, versionId);
    const project = await this.project(orgId, v.projectId);
    if (BUSY.includes(project.status)) {
      throw new ConflictException('The video is being processed or rendered. Try again when it is done.');
    }
    await this.studio.saveTimeline(orgId, v.projectId, v.timeline);
    const after = (await this.studio.findProject(orgId, v.projectId)) ?? project;
    const row = await this.store.insertVersion({
      ...this.snapshotValues(orgId, after, actor, `Restored from v${v.number}`),
      // The old render still matches this timeline.
      previewKey: v.previewKey ?? null,
    });
    return this.versionView(row);
  }

  /** Marks a version approved, writes the skills' variety memory and timelineMeta.review.approvedVersion. */
  async approveVersion(orgId: string, actor: StudioActor, versionId: string) {
    await this.studio.assertEnabled(orgId);
    const v = await this.version(orgId, versionId);
    const project = await this.project(orgId, v.projectId);
    const saved = await this.store.updateVersion(orgId, v.id, { status: 'approved', approvedBy: actor?.userId ?? null, approvedAt: new Date() });
    await this.store.unapproveOthers(orgId, v.projectId, v.id);
    await this.store.patchProjectMeta(orgId, v.projectId, (meta) => ({
      ...meta,
      review: { ...((meta.review ?? {}) as Record<string, unknown>), approvedVersion: v.number, approvedAt: new Date().toISOString(), approvedBy: actor?.userId ?? null },
    }));
    // The default recipe counts as the video's skill, so its next video looks different too.
    const skillIds = skillIdsOrDefault(((project.source ?? {}) as StudioScriptSource).skillIds);
    let varietySaved = false;
    if (skillIds.length && this.guidance) {
      try {
        await this.guidance.recordVariety(orgId, skillIds.map(String), v.projectId, v.id, varietyPicksOf(v.timeline as TimelineV1));
        varietySaved = true;
      } catch (err) {
        this.logger.warn(`Studio variety memory not saved for ${v.projectId}: ${(err as Error).message}`);
      }
    }
    await this.studio.emitCurrent(orgId, v.projectId);
    return { version: this.versionView(saved ?? v), varietySaved };
  }

  /**
   * Called by the render job after a 480p preview: links the file to the newest version when that
   * version is the edit that was rendered. Returns whether the old preview file may be deleted
   * (never while a version still plays it).
   */
  async onPreviewRendered(orgId: string, projectId: string, rendered: unknown, newKey: string | null, oldKey: string | null): Promise<{ deleteOld: boolean }> {
    try {
      if (newKey) {
        const [latest] = await this.store.listVersions(orgId, projectId);
        if (latest && sameTimeline(withOverlayIds(latest.timeline as TimelineV1), withOverlayIds(rendered as TimelineV1))) {
          await this.store.updateVersion(orgId, latest.id, { previewKey: newKey });
        }
      }
      if (!oldKey || oldKey === newKey) return { deleteOld: false };
      return { deleteOld: !(await this.store.previewInUse(projectId, oldKey)) };
    } catch (err) {
      this.logger.warn(`Studio preview link for ${projectId} not saved: ${(err as Error).message}`);
      // When unsure, keep the file: a lost version preview is worse than a stray file.
      return { deleteOld: false };
    }
  }

  /**
   * A clip finished or gave up. When it was the last scene a revision was waiting for, the newest
   * version takes the timeline with the new clips and its 480p preview is queued (once).
   */
  async onAssetSettled(orgId: string, projectId: string, assetId: string): Promise<{ queued: boolean }> {
    const project = await this.studio.findProject(orgId, projectId);
    const pending = ((project?.timelineMeta as Record<string, unknown> | null)?.review as Record<string, unknown> | undefined)?.pendingPreview as
      | { versionId: string; assetIds: string[]; userId: string | null }
      | undefined;
    if (!project || !pending || !Array.isArray(pending.assetIds) || !pending.assetIds.includes(assetId)) return { queued: false };
    const assets = await this.studio.assetsOf(projectId);
    const waiting = assets.some((a) => pending.assetIds.includes(a.id) && (a.status === 'generating' || a.status === 'planned'));
    if (waiting) return { queued: false };
    // Cleared under the row lock, so two clips finishing together queue one preview.
    let mine = false;
    await this.store.patchProjectMeta(orgId, projectId, (meta) => {
      const review = { ...((meta.review ?? {}) as Record<string, unknown>) };
      const cur = review.pendingPreview as { versionId?: string } | undefined;
      if (cur?.versionId !== pending.versionId) return meta;
      mine = true;
      delete review.pendingPreview;
      return { ...meta, review };
    });
    if (!mine) return { queued: false };
    const fresh = (await this.studio.findProject(orgId, projectId)) ?? project;
    const [latest] = await this.store.listVersions(orgId, projectId);
    if (latest?.id === pending.versionId && fresh.timeline) {
      // The version was saved before the clips were done: give it the timeline with them.
      await this.store.updateVersion(orgId, latest.id, { timeline: structuredClone(withOverlayIds(fresh.timeline as TimelineV1)) });
    }
    try {
      await this.studio.render(orgId, { userId: pending.userId ?? null, role: null }, projectId, 'preview');
      return { queued: true };
    } catch (err) {
      this.logger.warn(`Studio preview after revision of ${projectId} not started: ${(err as Error).message}`);
      return { queued: false };
    }
  }

  // ================================================================ QA + critic

  /**
   * QA before publishing: deterministic checks always; with AI on, Claude checks the script, the
   * timeline and key frames of the latest preview against every skill checklist / brand rule item
   * and compares each product scene with the real product photo. Saved in timelineMeta.qa.
   */
  async runQa(orgId: string, actor: StudioActor, projectId: string) {
    await this.studio.assertEnabled(orgId);
    const project = await this.project(orgId, projectId);
    const timeline = this.timelineOf(project);
    const script = (project.script ?? null) as StudioScript | null;
    const g = this.guidance ? await this.guidance.forPicks(orgId, (project.source ?? {}) as StudioScriptSource) : null;
    const items = g?.qa ?? [];
    let results: StudioQaResult[] = deterministicQa(timeline, script);
    let source: 'ai' | 'checks' = 'checks';

    const assetProduct = await this.assetProducts(project.id);
    const productScenes = this.productSceneIds(project, timeline, assetProduct);
    if (!studioAiDryRun() && (items.length || productScenes.length)) {
      try {
        const ai = await this.aiQa(orgId, project, timeline, script, items, productScenes);
        results = [...results, ...ai];
        source = 'ai';
      } catch (err) {
        this.logger.warn(`Studio QA for ${projectId}: AI check failed (${(err as Error).message}); deterministic checks only.`);
      }
    }
    if (source === 'checks') {
      results = [...results, ...items.map((i) => ({ item: i.item, source: i.source, pass: null, note: 'Not checked: the AI check is off. Check it by eye.' }))];
    }
    const qa = { results, fixOps: qaFixOps(results), checkedAt: new Date().toISOString(), source, checkedBy: actor?.userId ?? null };
    await this.store.patchProjectMeta(orgId, projectId, (meta) => ({ ...meta, qa: qa.results, qaAt: qa.checkedAt, qaSource: source }));
    await this.studio.emitCurrent(orgId, projectId);
    return qa;
  }

  /**
   * Optional critic after a revision: Gemini watches the newest preview, Claude marks each comment
   * the newest version answered as done or not. Stored on that version (timelineMeta.critic).
   */
  async critic(orgId: string, actor: StudioActor, projectId: string) {
    await this.studio.assertEnabled(orgId);
    await this.project(orgId, projectId);
    const [latest] = await this.store.listVersions(orgId, projectId);
    if (!latest) throw new BadRequestException('There is no version to check yet. Apply comments first.');
    const ids = ((latest.commentIds ?? []) as string[]).filter((x) => typeof x === 'string');
    if (!ids.length) throw new BadRequestException(`Version ${latest.number} answered no comments.`);
    if (!latest.previewKey) throw new BadRequestException(`Version ${latest.number} has no preview yet. Render a preview first.`);
    const all = await this.store.listComments(orgId, projectId);
    const comments = all.filter((c) => ids.includes(c.id)).map((c) => this.planComment(c, all));
    const ops = normalizeRevisionOps(latest.ops);
    const timeline = latest.timeline as TimelineV1;

    let verdicts: StudioCriticVerdict[];
    let source: 'ai' | 'none' = 'none';
    if (studioAiDryRun()) {
      verdicts = comments.map((c) => ({ commentId: c.id, done: ops.some((o) => o.commentId === c.id && o.type !== 'note' && o.type !== 'speed'), note: 'Dry run: marked from the applied changes, not from the video.' }));
    } else {
      const media = await this.withPreview(latest.previewKey, timeline, async (file, frames) => {
        let notes: unknown = null;
        const size = (await stat(file)).size;
        if (size <= GEMINI_MAX_BYTES) {
          notes = await this.ai
            .generateJsonFromMedia(orgId, STUDIO_OPS.referenceWatch, 'Watch this short video with its sound. Note with times in seconds what is on screen in each scene, the caption words, overlays, the music level and the colour look.', [{ mimeType: 'video/mp4', base64: (await readFile(file)).toString('base64') }], CRITIC_WATCH_SCHEMA, 'You report only what you see and hear, with times.')
            .then((r) => r.data)
            .catch((err) => {
              this.logger.warn(`Studio critic: Gemini did not watch ${projectId} (${(err as Error).message}); Claude uses frames only.`);
              return null;
            });
        }
        const { data } = await this.ai.generateStructuredWithImages<{ verdicts: StudioCriticVerdict[] }>(
          orgId,
          STUDIO_OPS.revisionPlan,
          criticPrompt({ timeline, comments, ops, notes, frames }),
          frames.map((f) => ({ mimeType: f.mimeType, base64: f.base64 })),
          CRITIC_SCHEMA,
          'You are a strict video review critic. You mark a comment done only when the video shows it. Strict JSON.',
        );
        return data;
      });
      const want = new Set(comments.map((c) => c.id));
      verdicts = (media?.verdicts ?? [])
        .filter((v) => v && want.has(v.commentId))
        .map((v) => ({ commentId: v.commentId, done: v.done === true, note: String(v.note ?? '').slice(0, 300) }));
      source = 'ai';
    }
    const critic = { verdicts, checkedAt: new Date().toISOString(), previewKey: latest.previewKey, source, checkedBy: actor?.userId ?? null };
    const saved = await this.store.updateVersion(orgId, latest.id, {
      timelineMeta: { ...((latest.timelineMeta ?? {}) as Record<string, unknown>), critic },
    });
    return { version: this.versionView(saved ?? latest), critic };
  }

  // ================================================================ helpers

  private async aiPlan(orgId: string, timeline: TimelineV1, comments: StudioRevisionComment[], rules: string[]): Promise<StudioRevisionOp[]> {
    const ids = [...new Set(comments.flatMap((c) => parseProductMentions(c.body).productIds))].slice(0, 10);
    const products = await this.store.productsByIds(orgId, ids);
    const data = await this.ai.generateStructured<{ ops: unknown }>(
      orgId,
      STUDIO_OPS.revisionPlan,
      revisionPlanPrompt({ timeline, comments, rules, products: products.map((p) => ({ id: p.id, name: p.name })) }),
      REVISION_PLAN_SCHEMA,
      REVISION_PLAN_SYSTEM,
    );
    const known = new Set(comments.map((c) => c.id));
    return normalizeRevisionOps(data?.ops).filter((o) => !o.commentId || known.has(o.commentId));
  }

  private async aiQa(
    orgId: string,
    project: StudioProjectRow,
    timeline: TimelineV1,
    script: StudioScript | null,
    items: Array<{ item: string; source: string }>,
    productScenes: Array<{ brollId: string; productId: string }>,
  ): Promise<StudioQaResult[]> {
    const meta = (project.timelineMeta ?? {}) as Record<string, unknown>;
    const previewKey = typeof meta.previewKey === 'string' ? meta.previewKey : null;
    const productRows = await this.store.productsByIds(orgId, [...new Set(productScenes.map((p) => p.productId))]);
    const productPhotos: Array<{ name: string; brollId: string; mimeType: string; base64: string }> = [];
    for (const ps of productScenes.slice(0, 4)) {
      const row = productRows.find((r) => r.id === ps.productId);
      const photo = row ? await this.readImage(row.images[0]) : null;
      if (row && photo) productPhotos.push({ name: row.name, brollId: ps.brollId, ...photo });
    }
    const run = async (frames: Array<{ atSec: number; label: string; mimeType: string; base64: string }>) => {
      const images = [...frames, ...productPhotos.map((p) => ({ atSec: 0, label: `real product photo of ${p.name} (scene ${p.brollId})`, mimeType: p.mimeType, base64: p.base64 }))];
      const { data } = await this.ai.generateStructuredWithImages<{ results: unknown[] }>(
        orgId,
        STUDIO_OPS.qa,
        qaPrompt({ timeline, script, items, frames: images.map((f) => ({ atSec: f.atSec, label: f.label })), productPhotos: productPhotos.map((p) => ({ name: p.name, brollId: p.brollId })) }),
        images.map((f) => ({ mimeType: f.mimeType, base64: f.base64 })),
        QA_SCHEMA,
        QA_SYSTEM,
      );
      return (Array.isArray(data?.results) ? data.results : [])
        .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { item?: unknown }).item === 'string')
        .slice(0, 60)
        .map((r) => {
          const fix = normalizeRevisionOps(r.fix);
          return {
            item: String(r.item).slice(0, 500),
            pass: r.pass === true,
            note: String(r.note ?? '').slice(0, 300),
            source: String(r.source ?? 'skill').slice(0, 120),
            ...(fix.length ? { fix } : {}),
          };
        });
    };
    if (!previewKey) return run([]);
    const out = await this.withPreview(previewKey, timeline, async (_file, frames) =>
      run(frames.map((f) => ({ ...f, label: f.brollId ? `frame of scene ${f.brollId}` : 'frame' }))),
    );
    return out ?? run([]);
  }

  /** Downloads a preview, takes key frames (one per scene, then spread), runs `fn`, cleans up. */
  private async withPreview<T>(
    key: string,
    timeline: TimelineV1,
    fn: (file: string, frames: Array<{ atSec: number; brollId: string | null; mimeType: string; base64: string }>) => Promise<T>,
  ): Promise<T | null> {
    if (!this.storage) return null;
    const dir = await mkdtemp(join(tmpdir(), 'studio-review-'));
    try {
      const file = join(dir, 'preview.mp4');
      if (!(await this.storage.downloadToFile(key, file))) return null;
      const points: Array<{ atMs: number; brollId: string | null }> = timeline.broll.slice(0, QA_FRAMES).map((b) => ({ atMs: b.atMs + Math.round(b.durMs / 2), brollId: b.id }));
      const total = timeline.aroll.reduce((m, c) => Math.max(m, c.atMs + arollOutMs(c)), 0);
      for (let i = 0; points.length < QA_FRAMES && i < QA_FRAMES; i++) points.push({ atMs: Math.round(((i + 0.5) / QA_FRAMES) * total), brollId: null });
      const frames: Array<{ atSec: number; brollId: string | null; mimeType: string; base64: string }> = [];
      for (let i = 0; i < points.length; i++) {
        const out = join(dir, `f${i}.jpg`);
        try {
          await runFfmpegCapture(['-hide_banner', '-ss', String(points[i].atMs / 1000), '-i', file, '-frames:v', '1', '-vf', 'scale=512:-2', '-q:v', '5', '-y', out], 30_000);
          frames.push({ atSec: Math.round(points[i].atMs / 100) / 10, brollId: points[i].brollId, mimeType: 'image/jpeg', base64: (await readFile(out)).toString('base64') });
        } catch {
          /* a frame that cannot be read is skipped */
        }
      }
      return await fn(file, frames);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async readImage(link: string | undefined): Promise<{ mimeType: string; base64: string } | null> {
    if (!link || !this.storage) return null;
    const key = extractStorageKeyFromUrl(link) ?? link;
    try {
      const obj = await this.storage.readObject(key);
      const buffer = obj?.buffer ?? (obj?.path ? await readFile(obj.path) : null);
      if (!buffer?.length || buffer.length > 5 * 1024 * 1024) return null;
      return { mimeType: obj?.mimeType || 'image/jpeg', base64: buffer.toString('base64') };
    } catch {
      return null;
    }
  }

  /** B-roll scenes that show a catalog product, from their asset rows. */
  private productSceneIds(project: StudioProjectRow, timeline: TimelineV1, assetProduct: Map<string, string>): Array<{ brollId: string; productId: string }> {
    const meta = (project.timelineMeta ?? {}) as Partial<StudioTimelineMeta>;
    const assetIds = Object.fromEntries(Object.entries(meta.brollAssets ?? {}).map(([id, v]) => [id, v?.assetId ?? null]));
    const products = ((project.timelineMeta as Record<string, unknown> | null)?.brollProducts ?? {}) as Record<string, string>;
    const out: Array<{ brollId: string; productId: string }> = [];
    for (const b of timeline.broll) {
      const productId = products[b.id] ?? assetProduct.get(assetIds[b.id] ?? '') ?? null;
      if (productId && UUID.test(productId)) out.push({ brollId: b.id, productId });
    }
    return out;
  }

  /** assetId → productId of the project's B-roll assets. */
  private async assetProducts(projectId: string): Promise<Map<string, string>> {
    try {
      const assets = await this.studio.assetsOf(projectId);
      return new Map(assets.filter((a) => a.productId).map((a) => [a.id, a.productId as string]));
    } catch {
      return new Map();
    }
  }

  private async priceScenes(orgId: string, projectId: string, jobs: Array<{ brollId: string; slotId: string; tool: string | null; commentId: string | null }>): Promise<StudioPlannedScene[]> {
    if (!jobs.length) return [];
    const tools = await this.studio.generateTools(orgId, { projectId });
    const out: StudioPlannedScene[] = [];
    for (const job of jobs) {
      const slot = tools.slots.find((s) => s.slotId === job.slotId);
      let toolId = job.tool ?? slot?.currentToolId ?? slot?.suggestion?.toolId ?? PROMPT_TOOL_FALLBACK;
      // A new prompt needs a maker, not the same photo again.
      if (!job.tool && (toolId === 'own_media' || toolId === 'import_file')) {
        const ai = tools.tools.filter((t) => t.available && t.id !== 'own_media' && t.id !== 'import_file').sort((a, b) => (a.usd ?? 0) - (b.usd ?? 0));
        toolId = ai[0]?.id ?? PROMPT_TOOL_FALLBACK;
      }
      try {
        const q = await this.studio.quoteTool(orgId, projectId, job.slotId, toolId);
        const usd = q.costKind === 'credits' ? round2(q.confirmCostUsd) : 0;
        out.push({ brollId: job.brollId, slotId: job.slotId, toolId: q.toolId, toolLabel: q.label, costKind: q.costKind, usd, credits: q.costKind === 'credits' ? (q.credits ?? 0) : 0, available: q.available, unavailableReason: q.unavailableReason, commentId: job.commentId });
      } catch (err) {
        out.push({ brollId: job.brollId, slotId: job.slotId, toolId, toolLabel: toolId, costKind: 'credits', usd: 0, credits: 0, available: false, unavailableReason: (err as Error).message, commentId: job.commentId });
      }
    }
    return out;
  }

  private async rulesFor(orgId: string, project: StudioProjectRow): Promise<{ rules: StudioRevisionRules; ruleLines: string[] }> {
    if (!this.guidance) return { rules: {}, ruleLines: [] };
    const g = await this.guidance.forPicks(orgId, (project.source ?? {}) as StudioScriptSource);
    return {
      rules: revisionRulesFromSkills(g.skills ?? []),
      ruleLines: [...(g.skills ?? []).flatMap((s) => [...(s.brandRules ?? []), ...(s.learnedRules ?? []).map((r) => r.text)])].slice(0, 40),
    };
  }

  private slotsOf(project: StudioProjectRow): Record<string, string | null> {
    const meta = (project.timelineMeta ?? {}) as Partial<StudioTimelineMeta>;
    return Object.fromEntries(Object.entries(meta.brollAssets ?? {}).map(([id, v]) => [id, v?.slotId ?? null]));
  }

  /** A top-level comment with its replies folded in (the planner reads the whole thread). */
  private planComment(c: StudioCommentRow, all: StudioCommentRow[]): StudioRevisionComment {
    const replies = all.filter((r) => r.parentId === c.id).map((r) => r.body);
    return {
      id: c.id,
      body: [c.body, ...replies].join('\n').slice(0, 4000),
      startMs: c.startMs,
      endMs: c.endMs,
      track: c.track,
      clipId: c.clipId,
    };
  }

  private snapshotValues(orgId: string, project: StudioProjectRow, actor: StudioActor, note: string) {
    const meta = { ...((project.timelineMeta ?? {}) as Record<string, unknown>) };
    // Per-project results that are not part of the edit itself.
    delete meta.qa;
    delete meta.review;
    return {
      organizationId: orgId,
      projectId: project.id,
      status: 'draft',
      note: note.slice(0, 500),
      // A copy: the version never shares objects with the live edit.
      timeline: structuredClone(withOverlayIds(project.timeline as TimelineV1)),
      timelineMeta: structuredClone(meta),
      script: project.script ? structuredClone(project.script) : null,
      ops: [] as Record<string, unknown>[],
      commentIds: [] as string[],
      previewKey: null as string | null,
      videoId: null as string | null,
      createdBy: actor?.userId ?? null,
    };
  }

  private timelineOf(project: StudioProjectRow): TimelineV1 {
    if (!project.timeline) throw new BadRequestException('This video has no timeline yet. Run the AI edit first.');
    const t = withOverlayIds(project.timeline as TimelineV1);
    const problems = validateTimelineV1(t);
    if (problems.length) throw new BadRequestException({ message: `The saved timeline has a problem: ${problems[0]}`, errors: problems });
    return t;
  }

  private async project(orgId: string, projectId: string): Promise<StudioProjectRow> {
    const row = UUID.test(String(projectId)) ? await this.studio.findProject(orgId, projectId) : null;
    if (!row) throw new NotFoundException('Video project not found');
    return row;
  }

  private async comment(orgId: string, commentId: string): Promise<StudioCommentRow> {
    const row = UUID.test(String(commentId)) ? await this.store.getComment(orgId, commentId) : null;
    if (!row) throw new NotFoundException('Comment not found');
    return row;
  }

  private async version(orgId: string, versionId: string): Promise<StudioVersionRow> {
    const row = UUID.test(String(versionId)) ? await this.store.getVersion(orgId, versionId) : null;
    if (!row) throw new NotFoundException('Version not found');
    return row;
  }

  private assertOwnOrAdmin(row: StudioCommentRow, actor: StudioActor) {
    if (row.authorId && row.authorId === actor?.userId) return;
    if (canEditStudioSettings(actor?.role)) return;
    throw new ForbiddenException('Only the person who wrote this comment, an owner or an admin can change or delete it.');
  }

  commentView(r: StudioCommentRow) {
    return {
      id: r.id,
      projectId: r.projectId,
      parentId: r.parentId ?? null,
      authorId: r.authorId ?? null,
      versionNumber: r.versionNumber ?? null,
      body: r.body,
      startMs: r.startMs,
      endMs: r.endMs,
      x: r.frameX == null ? null : Number(r.frameX),
      y: r.frameY == null ? null : Number(r.frameY),
      track: r.track ?? null,
      clipId: r.clipId ?? null,
      status: r.status,
      resolvedBy: r.resolvedBy ?? null,
      resolvedAt: r.resolvedAt ? new Date(r.resolvedAt).toISOString() : null,
      appliedInVersion: r.appliedInVersion ?? null,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
      updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
    };
  }

  /** A version with a playable link to its preview (null when it has none). */
  async versionWithLink(r: StudioVersionRow) {
    const previewUrl = r.previewKey
      ? await this.studio
          .mediaUrl(r.organizationId, r.projectId, r.previewKey)
          .then((x) => x.url)
          .catch(() => null)
      : null;
    return { ...this.versionView(r), previewUrl };
  }

  versionView(r: StudioVersionRow) {
    const meta = (r.timelineMeta ?? {}) as Record<string, unknown>;
    return {
      id: r.id,
      projectId: r.projectId,
      number: r.number,
      status: r.status,
      note: r.note ?? null,
      timeline: r.timeline as TimelineV1,
      script: r.script ?? null,
      ops: (r.ops ?? []) as StudioRevisionOp[],
      commentIds: (r.commentIds ?? []) as string[],
      previewKey: r.previewKey ?? null,
      videoId: r.videoId ?? null,
      critic: (meta.critic ?? null) as { verdicts: StudioCriticVerdict[]; checkedAt: string } | null,
      createdBy: r.createdBy ?? null,
      approvedBy: r.approvedBy ?? null,
      approvedAt: r.approvedAt ? new Date(r.approvedAt).toISOString() : null,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : null,
    };
  }
}

function safeApply(...args: Parameters<typeof applyRevisionOps>) {
  try {
    return applyRevisionOps(...args);
  } catch {
    return null;
  }
}

function describeOp(op: StudioRevisionOp | undefined): string {
  if (!op) return 'Change';
  const id = 'clipId' in op ? op.clipId : 'brollId' in op ? op.brollId : 'overlayId' in op ? op.overlayId : '';
  return `${op.type.replace(/_/g, ' ')}${id ? ` on ${id}` : ''}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function int(v: unknown, fallback: number): number {
  if (v === undefined || v === null || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new BadRequestException('Times must be numbers of milliseconds.');
  return Math.round(n);
}

function frame(v: unknown, what: 'x' | 'y'): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!(n >= 0 && n <= 1)) throw new BadRequestException(`The frame pin ${what} must be between 0 and 1.`);
  return Math.round(n * 10000) / 10000;
}
