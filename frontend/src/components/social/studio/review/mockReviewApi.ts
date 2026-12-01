/**
 * In-memory review API for the editor demo page and tests. Every answer is built in the REAL
 * server shape (backend/src/modules/video-studio/review/studio-review.service.ts) and goes through
 * the same normalisers as the real client, so the demo exercises them too. No network calls.
 */
import {
  normalizeApply,
  normalizeComment,
  normalizeComments,
  normalizeCompare,
  normalizeCritic,
  normalizePlan,
  normalizeQa,
  normalizeVersion,
  normalizeVersions,
  type StudioReviewApi,
  type StudioReviewOp,
} from '../../../../services/video-studio-review.service';
import type { StudioProjectSubscribe } from './useStudioReview';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();

export const MOCK_REVIEW_PROJECT = 'demo-project';
export const MOCK_REVIEW_USER = 'user-owner';

type Raw = Record<string, unknown>;

/** Comment rows as the server views them (commentView). */
export function mockCommentRows(): Raw[] {
  const base = {
    projectId: MOCK_REVIEW_PROJECT,
    authorId: MOCK_REVIEW_USER,
    parentId: null,
    status: 'open',
    versionNumber: 2,
    appliedInVersion: null,
    x: null,
    y: null,
    track: null,
    clipId: null,
  };
  return [
    { ...base, id: 'c1', body: 'This marble photo looks too dark. Use a brighter one.', startMs: 2700, endMs: 2700, x: 0.52, y: 0.42, track: 'broll', clipId: 'b1', createdAt: iso(40) },
    { ...base, id: 'c2', body: 'Write "50+ varieties" here, it reads faster.', startMs: 4200, endMs: 6600, track: 'captions', createdAt: iso(35) },
    { ...base, id: 'c2r', parentId: 'c2', authorId: 'user-agent', body: 'Agree, and keep it on one line.', startMs: 4200, endMs: 6600, createdAt: iso(30) },
    { ...base, id: 'c3', body: 'The WhatsApp card sits under the Instagram caption. Move it up.', startMs: 10800, endMs: 10800, x: 0.5, y: 0.9, track: 'overlays', createdAt: iso(20) },
    { ...base, id: 'c4', body: 'Spell the business name in full on the name card.', startMs: 900, endMs: 900, x: 0.3, y: 0.78, status: 'resolved', versionNumber: 1, appliedInVersion: 2, track: 'overlays', createdAt: iso(120) },
  ];
}

/** Version rows as the server views them (versionWithLink). */
export function mockVersionRows(): Raw[] {
  return [
    { id: 'v1', projectId: MOCK_REVIEW_PROJECT, number: 1, status: 'draft', note: null, ops: [], commentIds: [], previewKey: null, previewUrl: null, critic: null, createdAt: iso(180) },
    {
      id: 'v2',
      projectId: MOCK_REVIEW_PROJECT,
      number: 2,
      status: 'draft',
      note: 'Name card fixed',
      ops: [{ type: 'move_overlay', overlayId: 'ov_lower', reason: 'Full business name', commentId: 'c4' }],
      commentIds: ['c4'],
      previewKey: null,
      previewUrl: null,
      critic: { verdicts: [{ commentId: 'c4', done: true, note: 'The name card shows the full name.' }], checkedAt: iso(55) },
      createdAt: iso(60),
    },
  ];
}

/** The server's planned ops for the open comments (snake_case types, stable ids, one commentId). */
export const MOCK_PLAN_OPS: StudioReviewOp[] = [
  { type: 'replace_scene', brollId: 'b1', productId: 'p-marble', reason: 'A brighter product photo of the same marble.', commentId: 'c1' },
  { type: 'caption_text', fromMs: 4200, toMs: 6600, text: '50+ varieties in stock', reason: 'One short line, as asked.', commentId: 'c2' },
  { type: 'move_overlay', overlayId: 'ov_cta', atMs: 10500, position: 'middle', reason: 'Card moved above the bottom 220 px.', commentId: 'c3' },
  { type: 'regenerate_scene', brollId: 'b2', prompt: 'Brighter kitchen light on white marble', tool: 'veo-3.1-fast', reason: 'Brighter kitchen light to match the new photo.', commentId: 'c1' },
];

/** Plan `scenes`: what each new scene costs, by brollId. */
const MOCK_SCENES: Raw[] = [
  { brollId: 'b1', slotId: 's1', toolId: 'product_photo', toolLabel: 'Product photo', costKind: 'free', usd: 0, credits: 0, available: true, unavailableReason: null, commentId: 'c1' },
  { brollId: 'b2', slotId: 's2', toolId: 'veo-3.1-fast', toolLabel: 'Good quality', costKind: 'credits', usd: 0.6, credits: 12, available: true, unavailableReason: null, commentId: 'c1' },
];

/** The server's QA answer (runQa). */
export const MOCK_QA_RAW: Raw = {
  results: [
    { item: 'Hook in the first 3 seconds', pass: true, note: '', source: 'checks' },
    { item: 'Real logo only, never AI-made', pass: true, note: '', source: 'Product in a home' },
    { item: 'Nothing in the bottom 220 px', pass: false, note: 'The WhatsApp card at 0:10 sits in it.', source: 'checks', fix: [MOCK_PLAN_OPS[2]] },
    { item: 'At least 2 product photos', pass: true, note: '', source: 'Product in a home' },
    { item: 'Stone colour matches the real product', pass: false, note: 'Scene 1 looks darker than the catalog photo.', source: 'product honesty', fix: [MOCK_PLAN_OPS[0]] },
    { item: 'Music mood fits the brand', pass: null, note: 'Not checked: the AI check is off. Check it by eye.', source: 'Product in a home' },
  ],
  fixOps: [MOCK_PLAN_OPS[2], MOCK_PLAN_OPS[0]],
  checkedAt: iso(1),
  source: 'ai',
};

/** Fake API with state; `delayMs` 0 in tests. */
export function createMockReviewApi(delayMs = 350): { api: StudioReviewApi; subscribe: StudioProjectSubscribe } {
  let comments = mockCommentRows();
  let versions = mockVersionRows();
  let approvedVersion: number | null = null;
  let seq = 100;
  const listeners = new Set<Parameters<StudioProjectSubscribe>[1]>();
  const emit = (e: Parameters<Parameters<StudioProjectSubscribe>[1]>[0]) => listeners.forEach((l) => l(e));
  const pause = () => (delayMs ? wait(delayMs) : Promise.resolve());
  const latestNumber = () => Math.max(0, ...versions.map((v) => Number(v.number)));
  const NAMES: Record<string, string> = { [MOCK_REVIEW_USER]: 'Local Admin', 'user-agent': 'Test Sales One' };
  const named = (c: Raw) => ({ ...c, authorName: NAMES[String(c.authorId)] ?? null });
  const commentsBody = () => {
    const top = comments.filter((c) => !c.parentId);
    return {
      comments: top.map((c) => ({ ...named(c), replies: comments.filter((r) => r.parentId === c.id).map(named) })),
      openCount: top.filter((c) => c.status === 'open').length,
    };
  };

  const api: StudioReviewApi = {
    listComments: async () => {
      await pause();
      return normalizeComments(commentsBody());
    },
    createComment: async (_p, input) => {
      await pause();
      const row: Raw = {
        id: `c${++seq}`,
        projectId: MOCK_REVIEW_PROJECT,
        parentId: input.parentId ?? null,
        authorId: MOCK_REVIEW_USER,
        versionNumber: latestNumber(),
        body: input.body,
        startMs: input.startMs,
        endMs: input.endMs,
        x: input.x ?? null,
        y: input.y ?? null,
        track: input.track ?? null,
        clipId: input.clipId ?? null,
        status: 'open',
        appliedInVersion: null,
        createdAt: new Date().toISOString(),
      };
      comments = [...comments, row];
      return normalizeComment(row);
    },
    updateComment: async (id, patch) => {
      await pause();
      comments = comments.map((c) => (c.id === id ? { ...c, ...patch } : c));
      return normalizeComment(comments.find((c) => c.id === id));
    },
    deleteComment: async (id) => {
      await pause();
      comments = comments.filter((c) => c.id !== id && c.parentId !== id);
      return { ok: true };
    },
    planRevision: async (_p, input = {}) => {
      const { commentIds } = input;
      await wait(delayMs * 3);
      const open = comments.filter((c) => !c.parentId && c.status === 'open').map((c) => String(c.id));
      const ids = new Set(commentIds?.length ? commentIds : open);
      // With ops (QA "Fix all") the server prices and checks those; otherwise it plans from comments.
      const ops = input.ops?.length ? input.ops : MOCK_PLAN_OPS.filter((op) => op.commentId && ids.has(op.commentId));
      const scenes = MOCK_SCENES.filter((s) => ops.some((op) => op.brollId === s.brollId));
      const totalUsd = scenes.reduce((n, s) => n + Number(s.usd), 0);
      return normalizePlan({
        source: 'ai',
        ops,
        dropped: [],
        notes: ops.length && !input.ops?.length ? [{ text: 'Only scenes 1 and 2 are made again; the rest is a timeline change.', commentId: null }] : [],
        warnings: [],
        scenes,
        totalUsd,
        totalCredits: scenes.reduce((n, s) => n + Number(s.credits), 0),
        confirmCostUsd: totalUsd,
        spendBlocked: null,
        commentIds: input.ops?.length ? [] : [...ids],
        changes: [],
      });
    },
    applyRevision: async (_p, input) => {
      await pause();
      const paid = MOCK_SCENES.filter((s) => input.ops.some((op) => op.brollId === s.brollId)).reduce((n, s) => n + Number(s.usd), 0);
      if (paid > 0 && !((input.confirmCostUsd ?? 0) + 1e-6 >= paid)) {
        throw Object.assign(new Error('Confirm the cost'), {
          response: { data: { code: 'studio_cost_confirm_needed', estimateUsd: paid, message: 'Confirm the cost' } },
        });
      }
      const number = latestNumber() + 1;
      const commentIds = [...new Set([...(input.commentIds ?? []), ...input.ops.map((op) => op.commentId).filter((x): x is string => !!x)])];
      const row: Raw = {
        id: `v${number}`,
        projectId: MOCK_REVIEW_PROJECT,
        number,
        status: 'draft',
        note: 'Applied comments',
        ops: input.ops,
        commentIds,
        previewKey: null,
        previewUrl: null,
        critic: null,
        createdAt: new Date().toISOString(),
      };
      versions = [row, ...versions];
      // The server resolves the comments a batch answers.
      comments = comments.map((c) =>
        commentIds.includes(String(c.id)) ? { ...c, appliedInVersion: number, status: 'resolved' } : c,
      );
      const regenerated = input.ops
        .filter((op) => op.type === 'regenerate_scene' || op.type === 'replace_scene')
        .map((op) => ({ brollId: op.brollId, slotId: 's', toolId: 'x', status: op.type === 'regenerate_scene' ? 'generating' : 'ready', assetId: 'asset' }));
      const working = regenerated.some((r) => r.status === 'generating');
      // Fake live progress (the real one is the studio:project:updated socket), then the preview lands.
      void (async () => {
        const steps: Array<[number, 'generate' | 'timeline' | 'render']> = [
          [0.2, 'generate'],
          [0.55, 'timeline'],
          [0.85, 'render'],
        ];
        for (const [progress, step] of steps) {
          await wait(Math.max(200, delayMs * 2));
          emit({ projectId: MOCK_REVIEW_PROJECT, status: step === 'render' ? 'rendering' : 'editing', step, progress });
        }
        await wait(Math.max(200, delayMs * 2));
        versions = versions.map((v) => (v.id === row.id ? { ...v, previewKey: `preview_v${number}` } : v));
        emit({ projectId: MOCK_REVIEW_PROJECT, status: 'editing', step: null, progress: 1 });
      })();
      return normalizeApply({
        version: row,
        regenerated,
        notes: [],
        warnings: [],
        totalUsd: paid,
        previewQueued: !working,
        previewNote: working ? 'The preview starts by itself when the new scenes are ready.' : 'A preview render has started.',
      });
    },
    listVersions: async () => {
      await pause();
      return normalizeVersions({ versions, approvedVersion, unsaved: false });
    },
    saveVersion: async () => {
      await pause();
      const number = latestNumber() + 1;
      const row: Raw = { id: `v${number}`, projectId: MOCK_REVIEW_PROJECT, number, status: 'draft', note: 'Saved by hand', ops: [], commentIds: [], previewKey: null, previewUrl: null, critic: null, createdAt: new Date().toISOString() };
      versions = [row, ...versions];
      return normalizeVersion(row);
    },
    compareVersions: async (_p, a, b) => {
      await pause();
      const va = versions.find((v) => v.number === a);
      const vb = versions.find((v) => v.number === b);
      const later = Number(vb?.number ?? 0) > Number(va?.number ?? 0) ? vb : va;
      const changes = ((later?.ops as StudioReviewOp[] | undefined) ?? []).map((op) => ({
        kind: 'changed',
        part: op.brollId ? 'scene' : op.overlayId ? 'overlay' : 'captions',
        id: op.brollId ?? op.overlayId,
        what: op.reason ?? op.type,
      }));
      return normalizeCompare({ a: va, b: vb, changes });
    },
    restoreVersion: async (id) => {
      await pause();
      const from = versions.find((v) => v.id === id);
      const number = latestNumber() + 1;
      const row: Raw = { ...from, id: `v${number}`, number, status: 'draft', note: `Restored from v${from?.number}`, ops: [], commentIds: [], createdAt: new Date().toISOString() };
      versions = [row, ...versions];
      return normalizeVersion({ version: row }.version);
    },
    approveVersion: async (id) => {
      await pause();
      versions = versions.map((v) => (v.id === id ? { ...v, status: 'approved' } : v));
      const v = versions.find((x) => x.id === id);
      approvedVersion = Number(v?.number ?? 0) || null;
      return normalizeVersion(v);
    },
    runQa: async () => {
      await wait(delayMs * 3);
      return normalizeQa(MOCK_QA_RAW);
    },
    runCritic: async () => {
      await wait(delayMs * 3);
      const [latest] = versions;
      const critic = {
        verdicts: ((latest?.commentIds as string[]) ?? []).map((commentId, i) => ({ commentId, done: i === 0, note: i === 0 ? '' : 'Still a little dark at 0:03.' })),
        checkedAt: new Date().toISOString(),
        previewKey: latest?.previewKey,
        source: 'ai',
      };
      versions = versions.map((v, i) => (i === 0 ? { ...v, critic } : v));
      return { version: normalizeVersion(versions[0]), critic: normalizeCritic(critic) };
    },
    listSkills: async () => [
      { id: 'demo-skill-product-in-home', name: 'Product in a home (our copy)', description: undefined, starter: false },
      { id: 'starter:product-in-home', name: 'Product in a home', description: undefined, starter: true },
    ],
    addSkillRule: async () => {
      await pause();
      return { ok: true };
    },
    listTranslations: async () => [
      { id: 't1', targetName: 'Hindi', status: 'done', statusText: 'Ready', progress: 1, resultProjectId: 'demo-hindi' },
      { id: 't2', targetName: 'Gujarati', status: 'translating', statusText: 'Translating the voice', progress: 0.4, resultProjectId: null },
    ],
  };

  const subscribe: StudioProjectSubscribe = (_projectId, onEvent) => {
    listeners.add(onEvent);
    return () => listeners.delete(onEvent);
  };
  return { api, subscribe };
}
