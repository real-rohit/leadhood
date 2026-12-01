/**
 * Unit tests for the timeline reducer, undo/redo and helpers.
 * Run: npm run test:video-editor   (node:test through tsx)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOCK_TIMELINE } from '../mockTimeline';
import {
  TimelineSchema,
  arollEndMs,
  emptyTimeline,
  timelineDurationMs,
  type Timeline,
} from '../timeline.types';
import {
  MIN_CLIP_MS,
  emptyHistory,
  recordHistory,
  redoHistory,
  timelineReducer as reduce,
  undoHistory,
  HISTORY_LIMIT,
} from '../timelineReducer';
import {
  arollAt,
  brollStyle,
  captionLineAt,
  captionLines,
  snapMs,
  snapPoints,
  snapRange,
  textToWords,
} from '../timeline.utils';

const T = MOCK_TIMELINE;
const ids = (t: Timeline) =>
  [...t.aroll].sort((a, b) => a.atMs - b.atMs).map((c) => c.id);
const valid = (t: Timeline) => TimelineSchema.parse(t);
const contiguous = (t: Timeline) => {
  const s = [...t.aroll].sort((a, b) => a.atMs - b.atMs);
  for (let i = 1; i < s.length; i++)
    assert.equal(s[i].atMs, arollEndMs(s[i - 1]), `gap before ${s[i].id}`);
};

test('mock and empty timelines match the schema', () => {
  valid(T);
  valid(emptyTimeline());
  assert.throws(() => TimelineSchema.parse({ ...T, version: 2 }));
  assert.throws(() =>
    TimelineSchema.parse({ ...T, aroll: [{ ...T.aroll[0], srcOutMs: 0 }] }),
  );
});

test('duration is the last thing on screen', () => {
  assert.equal(timelineDurationMs(T), 13000);
  assert.equal(timelineDurationMs(emptyTimeline()), 0);
});

test('replace returns the given timeline', () => {
  const e = emptyTimeline('16:9');
  assert.equal(reduce(T, { type: 'replace', timeline: e }), e);
});

test('moving an A-roll clip reorders and repacks', () => {
  // a1 (0–4000) dragged past a2's middle → a2, a1, a3
  const t = reduce(T, {
    type: 'move',
    ref: { track: 'aroll', id: 'a1' },
    atMs: 3000,
  });
  assert.deepEqual(ids(t), ['a2', 'a1', 'a3']);
  contiguous(t);
  assert.equal(t.aroll.find((c) => c.id === 'a2')!.atMs, 0);
  valid(t);
  // a small nudge keeps the order and returns the same object
  assert.equal(
    reduce(T, { type: 'move', ref: { track: 'aroll', id: 'a1' }, atMs: 500 }),
    T,
  );
  // drag the last clip to the start
  assert.deepEqual(
    ids(
      reduce(T, { type: 'move', ref: { track: 'aroll', id: 'a3' }, atMs: 0 }),
    ),
    ['a3', 'a1', 'a2'],
  );
});

test('trimming A-roll ripples the clips after it', () => {
  const t = reduce(T, {
    type: 'trim',
    ref: { track: 'aroll', id: 'a1' },
    edge: 'end',
    atMs: 3000,
  });
  const a1 = t.aroll.find((c) => c.id === 'a1')!;
  assert.equal(a1.srcOutMs, 3400);
  assert.equal(t.aroll.find((c) => c.id === 'a2')!.atMs, 3000);
  contiguous(t);
  // start trim moves the in-point, clip stays in its slot
  const s = reduce(T, {
    type: 'trim',
    ref: { track: 'aroll', id: 'a2' },
    edge: 'start',
    atMs: 4500,
  });
  const a2 = s.aroll.find((c) => c.id === 'a2')!;
  assert.equal(a2.srcInMs, 1500);
  assert.equal(a2.atMs, 4000);
  contiguous(s);
  // cannot trim below the minimum or past the source start
  const tiny = reduce(T, {
    type: 'trim',
    ref: { track: 'aroll', id: 'a1' },
    edge: 'end',
    atMs: 10,
  });
  assert.equal(
    tiny.aroll.find((c) => c.id === 'a1')!.srcOutMs - 400,
    MIN_CLIP_MS,
  );
  const early = reduce(T, {
    type: 'trim',
    ref: { track: 'aroll', id: 'a1' },
    edge: 'start',
    atMs: -5000,
  });
  assert.equal(early.aroll.find((c) => c.id === 'a1')!.srcInMs, 0);
  // end trim respects the take length
  const long = reduce(T, {
    type: 'trim',
    ref: { track: 'aroll', id: 'a1' },
    edge: 'end',
    atMs: 99999,
    maxSrcOutMs: 5000,
  });
  assert.equal(long.aroll.find((c) => c.id === 'a1')!.srcOutMs, 5000);
  valid(long);
});

test('splitting A-roll makes two back-to-back clips from the same take', () => {
  const t = reduce(T, {
    type: 'split',
    ref: { track: 'aroll', id: 'a2' },
    atMs: 6000,
    newId: 'a2b',
  });
  assert.deepEqual(ids(t), ['a1', 'a2', 'a2b', 'a3']);
  const a2 = t.aroll.find((c) => c.id === 'a2')!;
  const a2b = t.aroll.find((c) => c.id === 'a2b')!;
  assert.equal(a2.srcOutMs, 3000);
  assert.equal(a2b.srcInMs, 3000);
  assert.equal(a2b.srcOutMs, 6000);
  assert.equal(a2b.atMs, 6000);
  assert.equal(a2b.takeKey, a2.takeKey);
  contiguous(t);
  assert.equal(timelineDurationMs(t), timelineDurationMs(T));
  // too close to an edge: no change
  assert.equal(
    reduce(T, {
      type: 'split',
      ref: { track: 'aroll', id: 'a2' },
      atMs: 4050,
      newId: 'x',
    }),
    T,
  );
});

test('deleting A-roll closes the gap', () => {
  const t = reduce(T, { type: 'delete', ref: { track: 'aroll', id: 'a2' } });
  assert.deepEqual(ids(t), ['a1', 'a3']);
  assert.equal(t.aroll.find((c) => c.id === 'a3')!.atMs, 4000);
  assert.equal(
    reduce(T, { type: 'delete', ref: { track: 'aroll', id: 'nope' } }),
    T,
  );
});

test('reorderAroll moves by index', () => {
  const t = reduce(T, { type: 'reorderAroll', id: 'a3', toIndex: 0 });
  assert.deepEqual(ids(t), ['a3', 'a1', 'a2']);
  contiguous(t);
  assert.equal(reduce(T, { type: 'reorderAroll', id: 'a1', toIndex: 0 }), T);
  assert.deepEqual(
    ids(reduce(T, { type: 'reorderAroll', id: 'a1', toIndex: 99 })),
    ['a2', 'a3', 'a1'],
  );
});

test('B-roll move, trim, split and delete', () => {
  const ref = { track: 'broll', id: 'b1' } as const;
  const moved = reduce(T, { type: 'move', ref, atMs: -300 });
  assert.equal(moved.broll[0].atMs, 0);
  const trimmedStart = reduce(T, {
    type: 'trim',
    ref,
    edge: 'start',
    atMs: 3000,
  });
  assert.deepEqual(
    [trimmedStart.broll[0].atMs, trimmedStart.broll[0].durMs],
    [3000, 2000],
  );
  const trimmedEnd = reduce(T, { type: 'trim', ref, edge: 'end', atMs: 2600 });
  assert.equal(trimmedEnd.broll[0].durMs, MIN_CLIP_MS);
  const split = reduce(T, { type: 'split', ref, atMs: 3500, newId: 'b1b' });
  assert.equal(split.broll.length, 4);
  assert.deepEqual(
    [split.broll[0].durMs, split.broll[1].atMs, split.broll[1].durMs],
    [1000, 3500, 1500],
  );
  assert.equal(split.broll[1].transition, 'cut');
  const del = reduce(T, { type: 'delete', ref });
  assert.deepEqual(
    del.broll.map((c) => c.id),
    ['b2', 'b3'],
  );
  valid(split);
});

test('B-roll update keeps the id; add appends', () => {
  const t = reduce(T, {
    type: 'updateBroll',
    id: 'b2',
    patch: { mediaKey: 'veo_new', kind: 'ai_video', prompt: 'p' },
  });
  assert.equal(t.broll[1].mediaKey, 'veo_new');
  assert.equal(t.broll[1].id, 'b2');
  const added = reduce(T, {
    type: 'addBroll',
    clip: {
      id: 'b9',
      kind: 'stock',
      mediaKey: '',
      atMs: 0,
      durMs: 1000,
      layout: 'full',
      transition: 'cut',
    },
  });
  assert.equal(added.broll.length, 4);
});

test('overlays by index', () => {
  const ref = { track: 'overlays', index: 1 } as const;
  const t = reduce(T, { type: 'move', ref, atMs: 2000 });
  assert.equal(t.overlays[1].atMs, 2000);
  const u = reduce(T, {
    type: 'updateOverlay',
    index: 1,
    patch: { props: { title: 'New' } },
  });
  assert.equal(u.overlays[1].props.title, 'New');
  assert.equal(u.overlays[1].props.subtitle, T.overlays[1].props.subtitle);
  const s = reduce(T, { type: 'split', ref, atMs: 2000, newId: 'unused' });
  assert.equal(s.overlays.length, 4);
  const d = reduce(T, { type: 'delete', ref });
  assert.deepEqual(
    d.overlays.map((o) => o.kind),
    ['logo', 'cta'],
  );
  const a = reduce(T, {
    type: 'addOverlay',
    overlay: { kind: 'text', atMs: 0, durMs: 1000, props: { text: 'Hi' } },
  });
  assert.equal(a.overlays.length, 4);
});

test('caption words: move, trim, edit, delete, replace', () => {
  const ref = { track: 'captions', index: 0 } as const;
  const w0 = T.captions!.words[0];
  const m = reduce(T, { type: 'move', ref, atMs: 1000 });
  assert.deepEqual(
    [m.captions!.words[0].startMs, m.captions!.words[0].endMs],
    [1000, 1000 + w0.endMs - w0.startMs],
  );
  const tr = reduce(T, { type: 'trim', ref, edge: 'end', atMs: 0 });
  assert.equal(tr.captions!.words[0].endMs, w0.startMs + 40);
  const e = reduce(T, {
    type: 'updateWord',
    index: 0,
    patch: { text: 'Searching' },
  });
  assert.equal(e.captions!.words[0].text, 'Searching');
  assert.equal(
    reduce(T, { type: 'updateWord', index: 0, patch: { endMs: 0 } }),
    T,
  );
  const d = reduce(T, { type: 'delete', ref });
  assert.equal(d.captions!.words.length, T.captions!.words.length - 1);
  assert.equal(reduce(T, { type: 'split', ref, atMs: 300, newId: 'x' }), T);
  const rep = reduce(T, {
    type: 'setCaptionWords',
    words: [
      { text: 'b', startMs: 500, endMs: 600 },
      { text: 'a', startMs: 0, endMs: 100 },
    ],
  });
  assert.deepEqual(
    rep.captions!.words.map((w) => w.text),
    ['a', 'b'],
  );
  const noCaps = { ...T, captions: undefined };
  assert.equal(
    reduce(noCaps, { type: 'setCaptionStyle', styleId: 'clean' }).captions!
      .styleId,
    'clean',
  );
  // Animated-caption fields of the Studio (options, keywords) survive a style or word change.
  const animated = {
    ...T,
    captions: { ...T.captions!, options: { font: 'anton' }, keywords: ['Statuario'] },
  } as typeof T;
  const restyled = reduce(animated, { type: 'setCaptionStyle', styleId: 'pop' })
    .captions as unknown as Record<string, unknown>;
  assert.deepEqual(restyled.options, { font: 'anton' });
  assert.deepEqual(restyled.keywords, ['Statuario']);
  const reworded = reduce(animated, { type: 'setCaptionWords', words: [] })
    .captions as unknown as Record<string, unknown>;
  assert.deepEqual(reworded.options, { font: 'anton' });
});

test('settings: aspect, look, audio, music', () => {
  assert.equal(reduce(T, { type: 'setAspect', aspect: '9:16' }), T);
  assert.equal(reduce(T, { type: 'setAspect', aspect: '1:1' }).aspect, '1:1');
  assert.equal(
    reduce(T, { type: 'setLook', patch: { intensity: 4 } }).look.intensity,
    1,
  );
  assert.equal(
    reduce(T, { type: 'setLook', patch: { preset: 'mono' } }).look.preset,
    'mono',
  );
  assert.equal(
    reduce(T, { type: 'setAudio', patch: { denoise: false } }).audio.denoise,
    false,
  );
  const noMusic = reduce(T, { type: 'setMusic', music: null });
  assert.equal(noMusic.audio.music, undefined);
  assert.equal('music' in noMusic.audio, false);
  valid(noMusic);
  // adding music needs a track; gets default volume and duck
  assert.equal(
    reduce(noMusic, { type: 'setMusic', music: { volume: 0.5 } }),
    noMusic,
  );
  const added = reduce(noMusic, {
    type: 'setMusic',
    music: { trackKey: 'calm' },
  });
  assert.deepEqual(added.audio.music, {
    trackKey: 'calm',
    volume: 0.25,
    duck: true,
  });
  assert.equal(
    reduce(T, { type: 'setMusic', music: { volume: -1 } }).audio.music!.volume,
    0,
  );
});

test('every edit leaves the input untouched', () => {
  const before = JSON.stringify(T);
  reduce(T, {
    type: 'split',
    ref: { track: 'aroll', id: 'a1' },
    atMs: 2000,
    newId: 'n',
  });
  reduce(T, {
    type: 'trim',
    ref: { track: 'broll', id: 'b1' },
    edge: 'end',
    atMs: 9000,
  });
  reduce(T, {
    type: 'updateOverlay',
    index: 0,
    patch: { props: { position: 'top_left' } },
  });
  assert.equal(JSON.stringify(T), before);
});

test('undo / redo history', () => {
  let h = emptyHistory();
  let present = T;
  const step = (a: Parameters<typeof reduce>[1]) => {
    const next = reduce(present, a);
    h = recordHistory(h, present);
    present = next;
  };
  step({ type: 'setAspect', aspect: '1:1' });
  step({ type: 'setAspect', aspect: '16:9' });
  let u = undoHistory(h, present)!;
  assert.equal(u.present.aspect, '1:1');
  u = undoHistory(u.history, u.present)!;
  assert.equal(u.present, T);
  assert.equal(undoHistory(u.history, u.present), null);
  const r1 = redoHistory(u.history, u.present)!;
  assert.equal(r1.present.aspect, '1:1');
  // a new edit after undo clears redo
  h = recordHistory(r1.history, r1.present);
  assert.equal(h.future.length, 0);
  assert.equal(redoHistory(h, T), null);
  // capped
  let big = emptyHistory();
  for (let i = 0; i < HISTORY_LIMIT + 20; i++) big = recordHistory(big, T);
  assert.equal(big.past.length, HISTORY_LIMIT);
});

test('snapping', () => {
  const pts = snapPoints(T, 7777, { track: 'broll', id: 'b1' });
  assert.ok(pts.includes(0) && pts.includes(7777) && pts.includes(4000));
  assert.ok(!pts.includes(5000)); // b1's own end is excluded
  assert.deepEqual(snapMs(3950, pts, 100), { value: 4000, snapped: true });
  assert.deepEqual(snapMs(3300, pts, 100), { value: 3300, snapped: false });
  // end snaps when it is the closer edge
  assert.equal(snapRange(1990, 2000, [0, 4000], 50), 2000);
  assert.equal(snapRange(30, 2000, [0, 4000], 50), 0);
});

test('preview helpers', () => {
  const hit = arollAt(T, 4500)!;
  assert.equal(hit.clip.id, 'a2');
  assert.equal(hit.srcMs, 1500);
  assert.equal(arollAt(T, 99999), null);
  const lines = captionLines(T.captions!.words, 4);
  assert.equal(lines[0].words.length, 4);
  assert.equal(captionLineAt(lines, 300)!.words[0].word.text, 'Looking');
  assert.equal(captionLineAt(lines, 3800), null);
  const fadeStart = brollStyle(T.broll[0], T.broll[0].atMs);
  assert.equal(fadeStart.opacity, 0);
  const mid = brollStyle(T.broll[0], T.broll[0].atMs + 1200);
  assert.equal(mid.opacity, 1);
  assert.match(mid.transform, /scale\(1\.07/);
});

test('textToWords keeps timings when the word count matches', () => {
  const old = T.captions!.words.slice(0, 3);
  const same = textToWords('Hunting for real', old);
  assert.deepEqual(
    same.map((w) => w.startMs),
    old.map((w) => w.startMs),
  );
  const more = textToWords('a b c d e f', old);
  assert.equal(more.length, 6);
  assert.equal(more[0].startMs, old[0].startMs);
  assert.equal(more[5].endMs, old[2].endMs);
  assert.deepEqual(textToWords('   ', old), []);
});
