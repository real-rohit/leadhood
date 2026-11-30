import { randomUUID } from 'node:crypto';
import type { TimelineV1 } from '../studio.types.js';
import type { StudioCommentRow, StudioReviewStore, StudioVersionRow } from './studio-review.store.js';
import { StudioReviewService } from './studio-review.service.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const PID = '33333333-3333-4333-8333-333333333333';
const OWNER = { userId: '44444444-4444-4444-8444-444444444444', role: 'owner' };
const AGENT = { userId: '55555555-5555-4555-8555-555555555555', role: 'agent' };

function timeline(): TimelineV1 {
  return {
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'natural', intensity: 0.5 },
    audio: { denoise: true, targetLufs: -14, music: { trackKey: `studio/${ORG}/m.mp3`, volume: 0.18, duck: true } },
    aroll: [{ id: 'a1', takeKey: `studio/${ORG}/t.mp4`, srcInMs: 0, srcOutMs: 10_000, atMs: 0 }],
    broll: [{ id: 'b1', kind: 'ai_video', mediaKey: `studio/${ORG}/b1.mp4`, atMs: 2000, durMs: 3000, layout: 'full', transition: 'cut', prompt: 'A kitchen' }],
    captions: { styleId: 'pop', words: [{ text: 'Hi', startMs: 0, endMs: 300 }] },
    overlays: [{ kind: 'logo', atMs: 0, durMs: 10_000, props: { mediaKey: `studio/${ORG}/logo.png` } }],
  };
}

/** In-memory StudioReviewStore. */
function memoryStore() {
  const comments: StudioCommentRow[] = [];
  const versions: StudioVersionRow[] = [];
  let meta: Record<string, unknown> = {};
  const store = {
    comments,
    versions,
    meta: () => meta,
    listComments: jest.fn(async () => comments.filter((c) => !c.deletedAt)),
    userNames: jest.fn(async (ids: string[]) => new Map(ids.map((id) => [id, `Name of ${id}`]))),
    getComment: jest.fn(async (_o: string, id: string) => comments.find((c) => c.id === id && !c.deletedAt) ?? null),
    insertComment: jest.fn(async (v: Partial<StudioCommentRow>) => {
      const row = { id: randomUUID(), status: 'open', parentId: null, deletedAt: null, resolvedAt: null, resolvedBy: null, appliedInVersion: null, createdAt: new Date(), updatedAt: new Date(), ...v } as StudioCommentRow;
      comments.push(row);
      return row;
    }),
    updateComment: jest.fn(async (_o: string, id: string, set: Partial<StudioCommentRow>) => {
      const row = comments.find((c) => c.id === id)!;
      Object.assign(row, set);
      return row;
    }),
    deleteComment: jest.fn(async (_o: string, id: string) => {
      for (const c of comments) if (c.id === id || c.parentId === id) c.deletedAt = new Date();
    }),
    resolveComments: jest.fn(async (_o: string, _p: string, ids: string[], n: number, userId: string | null) => {
      for (const c of comments) if (ids.includes(c.id)) Object.assign(c, { status: 'resolved', appliedInVersion: n, resolvedBy: userId });
      return ids.length;
    }),
    listVersions: jest.fn(async () => [...versions].sort((a, b) => b.number - a.number)),
    getVersion: jest.fn(async (_o: string, id: string) => versions.find((v) => v.id === id) ?? null),
    versionByNumber: jest.fn(async (_o: string, _p: string, n: number) => versions.find((v) => v.number === n) ?? null),
    insertVersion: jest.fn(async (v: Partial<StudioVersionRow>) => {
      const row = { id: randomUUID(), number: versions.length + 1, approvedBy: null, approvedAt: null, createdAt: new Date(), ...v } as StudioVersionRow;
      versions.push(row);
      return row;
    }),
    updateVersion: jest.fn(async (_o: string, id: string, set: Partial<StudioVersionRow>) => {
      const row = versions.find((v) => v.id === id)!;
      Object.assign(row, set);
      return row;
    }),
    unapproveOthers: jest.fn(async (_o: string, _p: string, keep: string) => {
      for (const v of versions) if (v.id !== keep && v.status === 'approved') v.status = 'draft';
    }),
    previewInUse: jest.fn(async (_p: string, key: string) => versions.some((v) => v.previewKey === key)),
    patchProjectMeta: jest.fn(async (_o: string, _p: string, fn: (m: Record<string, unknown>) => Record<string, unknown>) => (meta = fn(meta))),
    productsByIds: jest.fn(async () => []),
  };
  return store;
}

function setup() {
  const store = memoryStore();
  const project: Record<string, unknown> = {
    id: PID,
    organizationId: ORG,
    status: 'editing',
    timeline: timeline(),
    timelineMeta: { brollAssets: { b1: { assetId: 'asset-1', slotId: 's1' } } },
    script: { title: 'T', hook: 'H', lines: [], brollSlots: [], cta: 'Call', hashtags: [], language: 'en', estSeconds: 10 },
    source: { skillIds: ['starter:product-reel'] },
  };
  const studio = {
    assertEnabled: jest.fn(async () => ({})),
    findProject: jest.fn(async () => project),
    assetsOf: jest.fn(async (): Promise<Array<{ id: string; status: string; productId?: string | null }>> => []),
    saveTimeline: jest.fn(async (_o: string, _p: string, t: TimelineV1) => {
      project.timeline = t;
      return project;
    }),
    generateTools: jest.fn(async () => ({
      slots: [{ slotId: 's1', kind: 'ai_video', currentToolId: 'veo:fast:text', suggestion: { toolId: 'veo:fast:text' } }],
      tools: [],
    })),
    quoteTool: jest.fn(async (_o: string, _p: string, _s: string, tool: string) =>
      tool.startsWith('flow:')
        ? { toolId: tool, label: 'Google Flow', available: true, unavailableReason: null, costKind: 'own_plan', usd: null, credits: null, seconds: 8, confirmCostUsd: 0 }
        : { toolId: tool, label: 'Veo fast', available: true, unavailableReason: null, costKind: 'credits', usd: 1.2, credits: 120, seconds: 8, confirmCostUsd: 1.2 },
    ),
    generateWith: jest.fn(async () => ({ id: 'asset-2', status: 'generating' })),
    render: jest.fn(async () => project),
    emitCurrent: jest.fn(async () => undefined),
    isOrgKey: jest.fn((_o: string, k: string) => k.startsWith(`studio/${ORG}/`)),
    mediaUrl: jest.fn(async () => ({ url: 'https://cdn/preview.mp4' })),
  };
  const ai = {
    assertStudioSpendAllowed: jest.fn(async () => ({ estimateUsd: 0, dryRun: true })),
    generateStructured: jest.fn(),
    generateStructuredWithImages: jest.fn(),
    generateJsonFromMedia: jest.fn(),
  };
  const guidance = {
    forPicks: jest.fn(async () => ({ skills: [{ name: 'Reel', brandRules: ['Always show the logo'], qaChecklist: [], learnedRules: [] }], qa: [{ item: 'Hook in 3 s', source: 'skill "Reel"' }] })),
    recordVariety: jest.fn(async () => undefined),
  };
  // The store's meta patches land on the project row, as in the database.
  store.patchProjectMeta.mockImplementation(async (_o: string, _p: string, fn: (m: Record<string, unknown>) => Record<string, unknown>) => {
    project.timelineMeta = fn({ ...(project.timelineMeta as Record<string, unknown>) });
    return project.timelineMeta as Record<string, unknown>;
  });
  const svc = new StudioReviewService(store as unknown as StudioReviewStore, studio as never, ai as never, guidance as never);
  return { svc, store, studio, ai, guidance, project };
}

describe('StudioReviewService', () => {
  beforeEach(() => {
    process.env.VIDEO_STUDIO_AI_DRY_RUN = 'true';
  });
  afterEach(() => {
    delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
  });

  describe('comments', () => {
    it('adds a pinned comment, threads replies under the top comment, and lists them', async () => {
      const { svc } = setup();
      const top = await svc.addComment(ORG, AGENT, PID, { body: 'warmer here', startMs: 2000, endMs: 3000, x: 0.5, y: 0.25, track: 'broll', clipId: 'b1' });
      expect(top).toMatchObject({ x: 0.5, y: 0.25, track: 'broll', clipId: 'b1', status: 'open' });
      const reply = await svc.addComment(ORG, OWNER, PID, { body: 'agreed', parentId: top.id, startMs: 9000 });
      expect(reply).toMatchObject({ parentId: top.id, startMs: 2000 });
      const list = await svc.listComments(ORG, PID);
      expect(list.openCount).toBe(1);
      expect(list.comments[0].replies.map((r) => r.body)).toEqual(['agreed']);
    });

    it('refuses a frame pin outside 0..1 and an unknown track', async () => {
      const { svc } = setup();
      await expect(svc.addComment(ORG, AGENT, PID, { body: 'x', x: 2 })).rejects.toThrow(/between 0 and 1/);
      await expect(svc.addComment(ORG, AGENT, PID, { body: 'x', track: 'nope' })).rejects.toThrow(/Track must be/);
    });

    it('only the author or an owner / admin edits or deletes; anyone resolves', async () => {
      const { svc } = setup();
      const c = await svc.addComment(ORG, AGENT, PID, { body: 'mine' });
      const other = { userId: randomUUID(), role: 'agent' };
      await expect(svc.updateComment(ORG, other, c.id, { body: 'changed' })).rejects.toThrow(/Only the person/);
      await expect(svc.deleteComment(ORG, other, c.id)).rejects.toThrow(/Only the person/);
      expect((await svc.updateComment(ORG, other, c.id, { status: 'resolved' })).status).toBe('resolved');
      expect((await svc.updateComment(ORG, other, c.id, { status: 'open' })).status).toBe('open');
      expect((await svc.updateComment(ORG, OWNER, c.id, { body: 'by owner' })).body).toBe('by owner');
      await svc.deleteComment(ORG, AGENT, c.id);
      expect((await svc.listComments(ORG, PID)).comments).toEqual([]);
    });
  });

  describe('plan (dry run)', () => {
    it('uses the keyword planner, prices the scene and never spends', async () => {
      const { svc, studio } = setup();
      await svc.addComment(ORG, AGENT, PID, { body: 'make this a 3D cutaway of the dashboard', startMs: 2500, endMs: 3000 });
      await svc.addComment(ORG, AGENT, PID, { body: 'music louder', startMs: 0 });
      const plan = await svc.planRevision(ORG, AGENT, PID);
      expect(plan.source).toBe('keywords');
      expect(plan.ops.map((o) => o.type)).toEqual(['regenerate_scene', 'music']);
      expect(plan.scenes).toEqual([expect.objectContaining({ brollId: 'b1', slotId: 's1', toolId: 'veo:fast:text', usd: 1.2, credits: 120 })]);
      expect(plan.confirmCostUsd).toBe(1.2);
      expect(studio.generateWith).not.toHaveBeenCalled();
      expect(studio.saveTimeline).not.toHaveBeenCalled();
    });

    it('drops an op that breaks a skill rule and answers its comment with a note', async () => {
      const { svc } = setup();
      await svc.addComment(ORG, AGENT, PID, { body: 'remove the logo', startMs: 100 });
      const plan = await svc.planRevision(ORG, AGENT, PID);
      expect(plan.dropped[0].reason).toMatch(/logo must stay/);
      expect(plan.ops).toEqual([expect.objectContaining({ type: 'note' })]);
    });

    it('prices given ops (QA "fix all") without any comment', async () => {
      const { svc } = setup();
      const plan = await svc.planRevision(ORG, AGENT, PID, {
        ops: [{ type: 'regenerate_scene', brollId: 'b1', prompt: 'A brighter shot' }],
      });
      expect(plan.commentIds).toEqual([]);
      expect(plan.ops.map((o) => o.type)).toEqual(['regenerate_scene']);
      expect(plan.scenes[0]).toMatchObject({ brollId: 'b1', usd: 1.2 });
    });

    it('comments carry the author name', async () => {
      const { svc } = setup();
      await svc.addComment(ORG, AGENT, PID, { body: 'shorter', startMs: 0 });
      const { comments } = await svc.listComments(ORG, PID);
      expect(comments[0].authorName).toMatch(/^Name of /);
    });

    it('a Flow scene costs 0 credits', async () => {
      const { svc, studio } = setup();
      studio.generateTools.mockResolvedValueOnce({ slots: [{ slotId: 's1', kind: 'ai_video', currentToolId: 'flow:veo', suggestion: { toolId: 'flow:veo' } }], tools: [] });
      await svc.addComment(ORG, AGENT, PID, { body: 'regenerate this', startMs: 2500 });
      const plan = await svc.planRevision(ORG, AGENT, PID);
      expect(plan.scenes[0]).toMatchObject({ toolId: 'flow:veo', usd: 0, credits: 0 });
      expect(plan.confirmCostUsd).toBe(0);
    });
  });

  describe('apply + versions', () => {
    it('snapshots v1, applies, saves v2 with ops + comments, resolves them and queues a preview', async () => {
      const { svc, store, studio } = setup();
      const c = await svc.addComment(ORG, AGENT, PID, { body: 'music louder', startMs: 0 });
      const res = await svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'music', volume: 0.3, commentId: c.id }] });
      expect(store.versions.map((v) => [v.number, v.note])).toEqual([
        [1, 'Before the review changes'],
        [2, 'Applied 1 comment'],
      ]);
      expect((store.versions[0].timeline as TimelineV1).audio.music!.volume).toBe(0.18);
      expect((store.versions[1].timeline as TimelineV1).audio.music!.volume).toBe(0.3);
      expect(store.versions[1].commentIds).toEqual([c.id]);
      expect(res.version.number).toBe(2);
      expect(studio.saveTimeline).toHaveBeenCalledTimes(1);
      expect(store.comments[0]).toMatchObject({ status: 'resolved', appliedInVersion: 2 });
      expect(studio.render).toHaveBeenCalledWith(ORG, OWNER, PID, 'preview');
      expect(res.previewQueued).toBe(true);
    });

    it('rejects the whole batch when one op is wrong and changes nothing', async () => {
      const { svc, store, studio } = setup();
      await expect(
        svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'look', preset: 'warm' }, { type: 'remove_clip', clipId: 'b9' }] }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'studio_revision_rejected' }) });
      expect(store.versions).toEqual([]);
      expect(studio.saveTimeline).not.toHaveBeenCalled();
    });

    it('a paid scene needs confirmCostUsd ≥ the estimate; then it is made with that cost and no preview yet', async () => {
      const { svc, store, studio } = setup();
      const ops = [{ type: 'regenerate_scene', brollId: 'b1', prompt: 'A dashboard' }];
      await expect(svc.applyRevision(ORG, OWNER, PID, { ops })).rejects.toMatchObject({ response: expect.objectContaining({ code: 'studio_cost_confirm_needed', estimateUsd: 1.2 }) });
      expect(store.versions).toEqual([]);
      const res = await svc.applyRevision(ORG, OWNER, PID, { ops, confirmCostUsd: 1.2 });
      expect(studio.generateWith).toHaveBeenCalledWith(ORG, PID, 's1', expect.objectContaining({ tool: 'veo:fast:text', prompt: 'A dashboard', confirmCostUsd: 1.2 }));
      expect(res.regenerated).toEqual([expect.objectContaining({ brollId: 'b1', status: 'generating' })]);
      expect(res.previewQueued).toBe(false);
    });

    it('queues the preview once, when the last remade scene is done, and gives the version the new clip', async () => {
      const { svc, store, studio, project } = setup();
      await svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'regenerate_scene', brollId: 'b1', prompt: 'A dashboard' }], confirmCostUsd: 1.2 });
      expect((project.timelineMeta as { review: { pendingPreview: { assetIds: string[] } } }).review.pendingPreview.assetIds).toEqual(['asset-2']);
      studio.assetsOf.mockResolvedValue([{ id: 'asset-2', status: 'generating' }]);
      expect(await svc.onAssetSettled(ORG, PID, 'asset-2')).toEqual({ queued: false });
      // The clip lands on the timeline, then it is ready.
      (project.timeline as TimelineV1).broll[0].mediaKey = `studio/${ORG}/new.mp4`;
      studio.assetsOf.mockResolvedValue([{ id: 'asset-2', status: 'ready' }]);
      expect(await svc.onAssetSettled(ORG, PID, 'asset-2')).toEqual({ queued: true });
      expect(await svc.onAssetSettled(ORG, PID, 'asset-2')).toEqual({ queued: false });
      expect(studio.render).toHaveBeenCalledTimes(1);
      expect(studio.render).toHaveBeenCalledWith(ORG, { userId: OWNER.userId, role: null }, PID, 'preview');
      expect((store.versions[1].timeline as TimelineV1).broll[0].mediaKey).toBe(`studio/${ORG}/new.mp4`);
      expect(await svc.onAssetSettled(ORG, PID, 'other-asset')).toEqual({ queued: false });
    });

    it('the second part of a split keeps the scene link', async () => {
      const { svc, project } = setup();
      await svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'split_clip', clipId: 'b1', atMs: 3500 }] });
      expect((project.timelineMeta as { brollAssets: Record<string, unknown> }).brollAssets.b1_2).toEqual({ assetId: 'asset-1', slotId: 's1' });
    });

    it('a comment answered only by a note stays open', async () => {
      const { svc, store } = setup();
      const c = await svc.addComment(ORG, AGENT, PID, { body: 'nice' });
      await svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'note', text: 'nice', commentId: c.id }] });
      expect(store.comments[0].status).toBe('open');
    });

    it('createVersion numbers v1, v2 …; restore records "Restored from vN"', async () => {
      const { svc, studio, project } = setup();
      const v1 = await svc.createVersion(ORG, OWNER, PID);
      (project.timeline as TimelineV1).look.preset = 'warm';
      const v2 = await svc.createVersion(ORG, OWNER, PID, 'warm');
      expect([v1.number, v2.number]).toEqual([1, 2]);
      const v3 = await svc.restoreVersion(ORG, OWNER, v1.id);
      expect(v3).toMatchObject({ number: 3, note: 'Restored from v1' });
      expect(studio.saveTimeline).toHaveBeenLastCalledWith(ORG, PID, expect.objectContaining({ look: { preset: 'natural', intensity: 0.5 } }));
      const cmp = await svc.compareVersions(ORG, PID, 1, 2);
      expect(cmp.changes.map((c) => c.what)).toEqual(['Look natural (0.5) → warm (0.5)']);
    });

    it('approve marks one version approved, sets timelineMeta.review and saves the variety picks', async () => {
      const { svc, store, guidance, project } = setup();
      const v1 = await svc.createVersion(ORG, OWNER, PID);
      const v2 = await svc.createVersion(ORG, OWNER, PID);
      await svc.approveVersion(ORG, OWNER, v1.id);
      const res = await svc.approveVersion(ORG, OWNER, v2.id);
      expect(res).toMatchObject({ varietySaved: true, version: { status: 'approved', number: 2 } });
      expect(store.versions.map((v) => v.status)).toEqual(['draft', 'approved']);
      expect(project.timelineMeta).toMatchObject({ review: { approvedVersion: 2 } });
      expect(guidance.recordVariety).toHaveBeenLastCalledWith(
        ORG,
        ['starter:product-reel'],
        PID,
        v2.id,
        expect.objectContaining({ theme: 'natural', captionStyle: 'pop', music: `studio/${ORG}/m.mp3`, prompts: ['A kitchen'] }),
      );
    });
  });

  describe('previews', () => {
    it('links a preview to the newest version and keeps an old file a version still plays', async () => {
      const { svc, store, project } = setup();
      await svc.createVersion(ORG, OWNER, PID);
      expect(await svc.onPreviewRendered(ORG, PID, project.timeline, 'p/1.mp4', null)).toEqual({ deleteOld: false });
      expect(store.versions[0].previewKey).toBe('p/1.mp4');
      (project.timeline as TimelineV1).look.preset = 'warm';
      await svc.createVersion(ORG, OWNER, PID);
      // v2's preview replaces the project's file, but v1 still plays p/1.mp4.
      expect(await svc.onPreviewRendered(ORG, PID, project.timeline, 'p/2.mp4', 'p/1.mp4')).toEqual({ deleteOld: false });
      expect(store.versions[1].previewKey).toBe('p/2.mp4');
      // A preview of unsaved edits is not linked; the old file no version plays may go.
      (project.timeline as TimelineV1).look.preset = 'cool';
      expect(await svc.onPreviewRendered(ORG, PID, project.timeline, 'p/3.mp4', 'p/x.mp4')).toEqual({ deleteOld: true });
      expect(store.versions[1].previewKey).toBe('p/2.mp4');
    });
  });

  describe('QA', () => {
    it('dry run: deterministic checks + skill items marked not checked, saved in timelineMeta.qa', async () => {
      const { svc, project, ai } = setup();
      const qa = await svc.runQa(ORG, OWNER, PID);
      expect(qa.source).toBe('checks');
      expect(qa.results.find((r) => r.item === 'Hook in 3 s')).toMatchObject({ pass: null, source: 'skill "Reel"' });
      expect(qa.results.find((r) => r.item === 'Captions are on')!.pass).toBe(true);
      expect((project.timelineMeta as Record<string, unknown>).qa).toEqual(qa.results);
      expect(ai.generateStructuredWithImages).not.toHaveBeenCalled();
    });

    it('with AI on, Claude answers the skill items and its fixes join "fix all"', async () => {
      delete process.env.VIDEO_STUDIO_AI_DRY_RUN;
      const { svc, ai } = setup();
      ai.generateStructuredWithImages.mockResolvedValueOnce({
        data: { results: [{ item: 'Hook in 3 s', pass: false, note: 'Slow start', source: 'skill "Reel"', fix: [{ type: 'trim_clip', clipId: 'a1', cutStartMs: 500 }] }] },
      });
      const qa = await svc.runQa(ORG, OWNER, PID);
      expect(qa.source).toBe('ai');
      expect(qa.fixOps).toEqual([expect.objectContaining({ type: 'trim_clip', clipId: 'a1', cutStartMs: 500 })]);
    });
  });

  describe('critic', () => {
    it('dry run marks each answered comment from the applied ops and stores it on the version', async () => {
      const { svc, store } = setup();
      const c = await svc.addComment(ORG, AGENT, PID, { body: 'music louder' });
      await svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'music', volume: 0.3, commentId: c.id }] });
      store.versions[1].previewKey = 'p/2.mp4';
      const res = await svc.critic(ORG, OWNER, PID);
      expect(res.critic.verdicts).toEqual([expect.objectContaining({ commentId: c.id, done: true })]);
      expect((store.versions[1].timelineMeta as Record<string, unknown>).critic).toBeTruthy();
    });

    it('needs a preview first', async () => {
      const { svc } = setup();
      const c = await svc.addComment(ORG, AGENT, PID, { body: 'music louder' });
      await svc.applyRevision(ORG, OWNER, PID, { ops: [{ type: 'music', volume: 0.3, commentId: c.id }] });
      await expect(svc.critic(ORG, OWNER, PID)).rejects.toThrow(/no preview yet/);
    });
  });
});
