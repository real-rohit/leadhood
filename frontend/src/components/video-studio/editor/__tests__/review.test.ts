/**
 * Unit tests for the review layer: waveform slices, comment markers, safe zones, frame pins,
 * comment threads, ops in plain words, credit totals, the primary-button moment and the
 * in-memory review API used by the demo.
 * Run: npm run test:video-editor   (node:test through tsx)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  commentAt,
  framePoint,
  markerLanes,
  rangeFromDrag,
  safeZones,
  slicePeaks,
  syntheticPeaks,
} from '../review.utils';
import { MOCK_TIMELINE } from '../mockTimeline';
import { timelineReducer } from '../timelineReducer';
import {
  editorCommentsOf,
  commentTime,
  latestVersion,
  opCommentIds,
  opKind,
  opTarget,
  opText,
  openThreads,
  planTotals,
  reviewMoment,
  studioCostToConfirm,
  threadsOf,
  trackOfClip,
} from '../../../social/studio/review/review.utils';
import {
  MOCK_PLAN_OPS,
  MOCK_QA_RAW,
  createMockReviewApi,
  mockCommentRows,
  mockVersionRows,
} from '../../../social/studio/review/mockReviewApi';
import {
  normalizeApply,
  normalizeComments,
  normalizeCompare,
  normalizePlan,
  normalizeQa,
  normalizeVersions,
  type StudioVersion,
} from '../../../../services/video-studio-review.service';

/** The server nests replies under their comment (listComments). */
function commentsBody() {
  const rows = mockCommentRows();
  const top = rows.filter((c) => !c.parentId);
  return { comments: top.map((c) => ({ ...c, replies: rows.filter((r) => r.parentId === c.id) })), openCount: 3 };
}
const mockComments = () => normalizeComments(commentsBody());
const mockVersions = () => normalizeVersions({ versions: mockVersionRows(), approvedVersion: null, unsaved: false }).versions;

/* --------------------------------- waveform -------------------------------- */

test('slicePeaks takes the loudest sample of each bucket in the stretch', () => {
  const peaks = [0, 0.1, 0.9, 0.2, -0.8, 0.3, 0, 0];
  // 8 peaks over 800 ms → 100 ms each; 200..600 ms is peaks[2..5]
  assert.deepEqual(slicePeaks(peaks, 800, 200, 600, 2), [0.9, 0.8]);
  assert.deepEqual(slicePeaks(peaks, 800, 0, 800, 4), [0.1, 0.9, 0.8, 0]);
});

test('slicePeaks is empty for bad input and wraps when looping', () => {
  assert.deepEqual(slicePeaks([], 1000, 0, 100, 4), []);
  assert.deepEqual(slicePeaks([1], 0, 0, 100, 4), []);
  assert.deepEqual(slicePeaks([1, 1], 100, 50, 50, 4), []);
  const peaks = [0.5, 1];
  assert.deepEqual(slicePeaks(peaks, 200, 200, 400, 2), [0, 0]);
  assert.deepEqual(slicePeaks(peaks, 200, 200, 400, 2, true), [0.5, 1]);
});

test('syntheticPeaks is stable and stays in 0..1', () => {
  const a = syntheticPeaks('take_1', 100);
  assert.equal(a.length, 100);
  assert.deepEqual(a, syntheticPeaks('take_1', 100));
  assert.notDeepEqual(a, syntheticPeaks('take_2', 100));
  assert.ok(a.every((v) => v >= 0 && v <= 1));
});

/* ------------------------------ comment markers ----------------------------- */

test('markerLanes puts overlapping comments on separate lanes (max 3)', () => {
  const { lane, count } = markerLanes([
    { id: 'a', startMs: 0, endMs: 2000 },
    { id: 'b', startMs: 1000, endMs: 1000 },
    { id: 'c', startMs: 3000, endMs: 3000 },
  ]);
  assert.equal(lane.get('a'), 0);
  assert.equal(lane.get('b'), 1);
  assert.equal(lane.get('c'), 0);
  assert.equal(count, 2);
  const many = markerLanes(
    Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, startMs: 0, endMs: 1000 })),
  );
  assert.equal(many.count, 3);
});

test('rangeFromDrag orders, clamps, and turns a tiny drag into one moment', () => {
  assert.deepEqual(rangeFromDrag(5000, 2000, 10000), { startMs: 2000, endMs: 5000 });
  assert.deepEqual(rangeFromDrag(-100, 20000, 10000), { startMs: 0, endMs: 10000 });
  assert.deepEqual(rangeFromDrag(3000, 3100, 10000), { startMs: 3000, endMs: 3000 });
});

test('commentAt shows a moment comment for half a second', () => {
  assert.ok(commentAt({ id: 'a', startMs: 1000, endMs: 1000 }, 1400));
  assert.ok(!commentAt({ id: 'a', startMs: 1000, endMs: 1000 }, 1600));
  assert.ok(commentAt({ id: 'a', startMs: 1000, endMs: 3000 }, 2900));
});

test('safeZones: 9:16 has top, bottom 220 px and the side column; others keep the bottom', () => {
  const tall = safeZones('9:16');
  assert.deepEqual(tall.map((z) => z.key), ['top', 'bottom', 'side']);
  const bottom = tall.find((z) => z.key === 'bottom')!;
  assert.ok(Math.abs(bottom.h * 1920 - 220) < 0.001);
  assert.ok(Math.abs(bottom.y + bottom.h - 1) < 1e-9);
  for (const z of tall) assert.ok(z.x >= 0 && z.y >= 0 && z.x + z.w <= 1.0000001 && z.y + z.h <= 1.0000001);
  assert.deepEqual(safeZones('16:9').map((z) => z.key), ['bottom']);
});

test('framePoint turns a click into clamped 0..1 fractions', () => {
  const rect = { left: 100, top: 50, width: 200, height: 400 };
  assert.deepEqual(framePoint(200, 250, rect), { x: 0.5, y: 0.5 });
  assert.deepEqual(framePoint(0, 1000, rect), { x: 0, y: 1 });
});

/* ---------------------------------- threads --------------------------------- */

test('threadsOf numbers roots in time order and nests replies', () => {
  const threads = threadsOf(mockComments());
  assert.deepEqual(
    threads.map((th) => [th.number, th.root.id]),
    [
      [1, 'c4'],
      [2, 'c1'],
      [3, 'c2'],
      [4, 'c3'],
    ],
  );
  assert.deepEqual(threads[2].replies.map((r) => r.id), ['c2r']);
  assert.equal(openThreads(threads).length, 3);
  const marks = editorCommentsOf(threads);
  assert.equal(marks[1].label, '2');
  assert.equal(marks[1].x, 0.52);
  assert.equal(marks[0].status, 'resolved');
});

test('threadsOf keeps a reply whose parent is gone as a root', () => {
  const [c] = mockComments();
  const orphan = { ...c, id: 'o', parentId: 'missing' };
  assert.equal(c.authorName, null);
  assert.deepEqual(threadsOf([orphan]).map((th) => th.root.id), ['o']);
});

test('commentTime shows a moment or a range', () => {
  assert.equal(commentTime({ startMs: 4200, endMs: 4200 }), '0:04');
  assert.equal(commentTime({ startMs: 4200, endMs: 66600 }), '0:04–1:06');
});

/* ----------------------------------- ops ------------------------------------ */

test('opTarget names scenes in time order and your clips by position', () => {
  assert.deepEqual(opTarget({ type: 'trim', clipId: 'b2' }, MOCK_TIMELINE), { kind: 'scene', n: 2 });
  assert.deepEqual(opTarget({ type: 'regenerate_scene', brollId: 'b3' }, MOCK_TIMELINE), { kind: 'scene', n: 3 });
  assert.deepEqual(opTarget({ type: 'trim', targetIds: ['a3'] }, MOCK_TIMELINE), { kind: 'clip', n: 3 });
  assert.deepEqual(opTarget({ type: 'trim', clipId: 'nope' }, MOCK_TIMELINE), { kind: 'none' });
  assert.deepEqual(opTarget({ type: 'trim' }, null), { kind: 'none' });
  assert.equal(trackOfClip('b1', MOCK_TIMELINE), 'broll');
  assert.equal(trackOfClip('a1', MOCK_TIMELINE), 'aroll');
});

test('opKind maps the server op names; opText; opCommentIds', () => {
  assert.equal(opKind({ type: 'regenerate_scene' }), 'regenerateScene');
  assert.equal(opKind({ type: 'remove_clip' }), 'delete');
  assert.equal(opKind({ type: 'look' }), 'grade');
  assert.equal(opKind({ type: 'note' }), 'note');
  assert.equal(opKind({ type: 'regenerateScene' }), 'regenerateScene');
  assert.equal(opKind({ type: 'warpDrive' }), 'other');
  assert.equal(opText({ type: 'caption_text', text: ' 50+ ' }), '50+');
  assert.deepEqual(opCommentIds({ type: 'x', commentId: 'c1' }), ['c1']);
  assert.deepEqual(opCommentIds({ type: 'x', commentIds: ['a', 'b'] }), ['a', 'b']);
  assert.deepEqual(opCommentIds({ type: 'x' }), []);
});

test('normalizePlan takes each op cost from scenes by brollId', () => {
  const plan = normalizePlan({
    source: 'ai',
    ops: MOCK_PLAN_OPS,
    dropped: [{ index: 9, type: 'trim_clip', reason: 'Clip a9 is not in the video.' }],
    notes: [{ text: 'Only scene 2 is made again.', commentId: null }],
    warnings: ['A scene was trimmed.'],
    scenes: [{ brollId: 'b2', toolLabel: 'Veo 3.1 Fast', usd: 0.6, credits: 12, available: true, unavailableReason: null }],
    totalUsd: 0.6,
    totalCredits: 12,
    confirmCostUsd: 0.6,
    spendBlocked: null,
    commentIds: ['c1'],
  });
  assert.deepEqual(plan.items.map((i) => i.credits), [0, 0, 0, 12]);
  assert.equal(plan.items[3].toolLabel, 'Veo 3.1 Fast');
  assert.deepEqual(plan.notes, ['Only scene 2 is made again.', 'Clip a9 is not in the video.']);
  assert.equal(plan.confirmCostUsd, 0.6);
  assert.deepEqual(planTotals(plan.items), { credits: 12, usd: 0.6, paid: 1 });
  assert.deepEqual(planTotals(plan.items, [true, true, true, false]), { credits: 0, usd: 0, paid: 0 });
  // Junk in → safe defaults out.
  assert.deepEqual(normalizePlan(null).items, []);
});

test('normalizeApply: working while scenes generate or a preview is queued', () => {
  assert.equal(normalizeApply({ version: { id: 'v3', number: 3 }, regenerated: [{ brollId: 'b2', status: 'generating' }], previewQueued: false }).working, true);
  assert.equal(normalizeApply({ version: { id: 'v3', number: 3 }, regenerated: [], previewQueued: true }).working, true);
  const done = normalizeApply({ version: { id: 'v3', number: 3 }, regenerated: [{ brollId: 'b1', status: 'ready' }], previewQueued: false });
  assert.equal(done.working, false);
  assert.equal(done.version?.number, 3);
});

test('normalizeVersions / QA / compare read the real shapes', () => {
  const list = normalizeVersions({ versions: mockVersionRows(), approvedVersion: 1, unsaved: true });
  assert.equal(list.unsaved, true);
  assert.equal(list.versions.find((v) => v.number === 1)?.status, 'approved');
  assert.deepEqual(list.versions.find((v) => v.number === 2)?.critic?.comments, [
    { commentId: 'c4', fixed: true, note: 'The name card shows the full name.' },
  ]);
  // Critic stored under timelineMeta also counts.
  const meta = normalizeVersions({ versions: [{ id: 'x', number: 4, timelineMeta: { critic: { verdicts: [{ commentId: 'c1', done: false, note: 'no' }] } } }] });
  assert.equal(meta.versions[0].critic?.comments[0].fixed, false);
  const qa = normalizeQa(MOCK_QA_RAW);
  assert.equal(qa.items.length, 6);
  assert.equal(qa.items[5].pass, null);
  assert.equal(qa.fixOps.length, 2);
  const cmp = normalizeCompare({ a: { id: 'v1', number: 1, previewUrl: 'https://x/1.mp4' }, b: null, changes: [{ kind: 'changed', part: 'scene', id: 'b1', what: 'Scene b1 now uses another photo' }] });
  assert.equal(cmp.a?.previewUrl, 'https://x/1.mp4');
  assert.deepEqual(cmp.changes, [{ kind: 'changed', part: 'scene', id: 'b1', text: 'Scene b1 now uses another photo' }]);
});

test('reviewMoment: apply → approve → post', () => {
  const versions = mockVersions();
  assert.equal(reviewMoment(2, versions), 'apply');
  assert.equal(reviewMoment(0, versions), 'approve');
  assert.equal(reviewMoment(0, []), 'approve');
  const approved: StudioVersion[] = versions.map((v) => (v.number === 2 ? { ...v, status: 'approved' } : v));
  assert.equal(reviewMoment(0, approved), 'post');
  // An older approved version does not count once a newer draft exists.
  const older: StudioVersion[] = versions.map((v) => (v.number === 1 ? { ...v, status: 'approved' } : v));
  assert.equal(reviewMoment(0, older), 'approve');
  // Approved, but the editor holds unsaved edits: save them as a new version and approve that.
  assert.equal(reviewMoment(0, approved, true), 'approve');
  assert.equal(latestVersion(versions)?.number, 2);
});

test('studioCostToConfirm reads the refusal wherever the server nests it', () => {
  const top = { response: { data: { code: 'studio_cost_confirm_needed', estimateUsd: 0.6 } } };
  const nested = { response: { data: { message: { code: 'studio_cost_confirm_needed', estimateUsd: '1.2' } } } };
  assert.equal(studioCostToConfirm(top), 0.6);
  assert.equal(studioCostToConfirm(nested), 1.2);
  assert.equal(studioCostToConfirm({ response: { data: { code: 'other' } } }), null);
  assert.equal(studioCostToConfirm(new Error('x')), null);
});

/* ------------------------- manual edits still work -------------------------- */

test('manual edits on the review demo timeline still apply (trim, split, delete, reorder, caption text)', () => {
  const trimmed = timelineReducer(MOCK_TIMELINE, {
    type: 'trim',
    ref: { track: 'broll', id: 'b1' },
    edge: 'end',
    atMs: 4000,
  });
  assert.equal(trimmed.broll.find((c) => c.id === 'b1')!.durMs, 1500);
  const split = timelineReducer(MOCK_TIMELINE, {
    type: 'split',
    ref: { track: 'aroll', id: 'a2' },
    atMs: 6000,
    newId: 'a2b',
  });
  assert.equal(split.aroll.length, 4);
  const removed = timelineReducer(MOCK_TIMELINE, { type: 'delete', ref: { track: 'broll', id: 'b3' } });
  assert.ok(!removed.broll.some((c) => c.id === 'b3'));
  const reordered = timelineReducer(MOCK_TIMELINE, { type: 'reorderAroll', id: 'a3', toIndex: 0 });
  assert.equal(reordered.aroll.find((c) => c.id === 'a3')!.atMs, 0);
  const caption = timelineReducer(MOCK_TIMELINE, { type: 'updateWord', index: 0, patch: { text: '50+' } });
  assert.equal(caption.captions!.words[0].text, '50+');
});

/* ------------------------------ mock review API ----------------------------- */

test('mock review API: comment → plan → apply makes v3 and marks the comments', async () => {
  const { api, subscribe } = createMockReviewApi(0);
  const events: string[] = [];
  const stop = subscribe('demo-project', (e) => events.push(e.status));
  const c = await api.createComment('demo-project', { body: 'Too dark', startMs: 100, endMs: 100, x: 0.2, y: 0.3 });
  assert.equal((await api.listComments('demo-project')).length, 6);
  assert.equal(c.versionNumber, 2);

  const plan = await api.planRevision('demo-project', { commentIds: ['c1', 'c3'] });
  assert.deepEqual(plan.items.map((i) => i.op.type), ['replace_scene', 'move_overlay', 'regenerate_scene']);
  assert.equal(plan.totalCredits, 12);
  assert.equal(plan.confirmCostUsd, 0.6);

  // QA "Fix all": the given ops are priced through the plan too.
  const fix = await api.planRevision('demo-project', { ops: [MOCK_PLAN_OPS[3]] });
  assert.equal(fix.totalCredits, 12);
  assert.deepEqual(fix.commentIds, []);
  // listComments carries the author's name.
  const named = await api.listComments('demo-project');
  assert.equal(named.find((x) => x.id === 'c2r')?.authorName, 'Test Sales One');
  const ops = plan.items.map((i) => i.op);
  await assert.rejects(api.applyRevision('demo-project', { ops }), (err: unknown) => studioCostToConfirm(err) === 0.6);
  const res = await api.applyRevision('demo-project', { ops, confirmCostUsd: plan.confirmCostUsd });
  assert.equal(res.version?.number, 3);
  assert.equal(res.working, true);
  const after = await api.listComments('demo-project');
  assert.equal(after.find((x) => x.id === 'c1')!.appliedInVersion, 3);
  assert.equal(after.find((x) => x.id === 'c1')!.status, 'resolved');
  await new Promise((r) => setTimeout(r, 1000));
  stop();
  assert.equal(events.at(-1), 'editing');

  const withPreview = (await api.listVersions('demo-project')).versions.find((x) => x.number === 3);
  assert.equal(withPreview?.previewKey, 'preview_v3');
  const critic = await api.runCritic('demo-project');
  assert.equal(critic.critic?.comments.length, 2);

  const v = await api.approveVersion('v3');
  assert.equal(v.status, 'approved');
  const list = await api.listVersions('demo-project');
  assert.equal(list.approvedVersion, 3);
  assert.equal(reviewMoment(0, list.versions, list.unsaved), 'post');
});
