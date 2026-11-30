/**
 * Pro editor: preview math (effects, zoom, transitions) and the reducer actions behind it.
 * Run: npm run test:video-editor   (node:test through tsx)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TimelineSchema, arollDurMs, emptyTimeline, type Timeline } from '../timeline.types';
import { timelineReducer as reduce } from '../timelineReducer';
import { arollAt } from '../timeline.utils';
import {
  cutsOf,
  effectsCss,
  punchIn,
  transitionAt,
  transitionInto,
  transitionLook,
  vignetteCss,
  zoomAt,
} from '../pro/pro.utils';

function tl(): Timeline {
  return {
    ...emptyTimeline('9:16'),
    aroll: [
      { id: 'a1', takeKey: 't/1.mp4', srcInMs: 0, srcOutMs: 2000, atMs: 0 },
      { id: 'a2', takeKey: 't/1.mp4', srcInMs: 3000, srcOutMs: 5000, atMs: 2000 },
    ],
    captions: {
      styleId: 'bold_pop',
      words: [
        { text: 'a', startMs: 0, endMs: 1000 },
        { text: 'b', startMs: 1000, endMs: 2000 },
        { text: 'c', startMs: 2500, endMs: 3000 },
      ],
    },
  };
}

test('effects become a CSS filter and a vignette', () => {
  assert.equal(effectsCss(undefined), '');
  assert.equal(effectsCss({ brightness: 0 }), '');
  assert.match(effectsCss({ brightness: 0.5, mono: true, saturation: 1 }), /brightness\(1\.175\) grayscale\(1\)/);
  assert.equal(vignetteCss({ vignette: 0 }), null);
  assert.match(vignetteCss({ vignette: 1 }) ?? '', /radial-gradient/);
});

test('zoom eases between keyframes and a punch-in jumps and returns', () => {
  const kfs = [
    { tMs: 0, scale: 1 },
    { tMs: 1000, scale: 1.5 },
  ];
  assert.equal(zoomAt(kfs, 0).scale, 1);
  assert.ok(Math.abs(zoomAt(kfs, 500).scale - 1.25) < 1e-9);
  assert.equal(zoomAt(kfs, 5000).scale, 1.5);
  const p = punchIn([], 1000, 4000);
  assert.deepEqual(p.map((k) => [k.tMs, k.scale]), [
    [967, 1],
    [1000, 1.25],
    [2500, 1.25],
    [2533, 1],
  ]);
});

test('cuts, the transition into a clip and its preview', () => {
  const t = { ...tl(), transitions: { default: { type: 'dip_black' as const, durMs: 600 } } };
  assert.deepEqual(cutsOf(t).map((c) => c.atMs), [2000]);
  assert.deepEqual(transitionInto(t, t.aroll[1]), { type: 'dip_black', durMs: 600 });
  assert.equal(transitionInto(t, { transitionIn: { type: 'cut' } }), null);
  const at = transitionAt(t, 2000);
  assert.deepEqual(at, { type: 'dip_black', p: 0.5 });
  assert.equal(transitionAt(t, 1500), null);
  assert.deepEqual(transitionLook('dip_black', 0.5).wash, { color: 'black', opacity: 1 });
  assert.match(transitionLook('slide_left', 0.25).transform ?? '', /translateX\(-25%\)/);
  assert.match(transitionLook('wipe_left', 0.75).clipPath ?? '', /inset\(0 50% 0 0\)/);
});

test('speed stretches the clip, moves later clips and caption words, and the preview follows', () => {
  const t = reduce(tl(), { type: 'updateAroll', id: 'a1', patch: { speed: 2 } });
  assert.equal(arollDurMs(t.aroll[0]), 1000);
  assert.equal(t.aroll.find((c) => c.id === 'a2')!.atMs, 1000);
  assert.deepEqual(t.captions!.words.map((w) => [w.startMs, w.endMs]), [
    [0, 500],
    [500, 1000],
    [1500, 2000],
  ]);
  assert.equal(arollAt(t, 500)!.srcMs, 1000);
  assert.ok(TimelineSchema.safeParse(t).success);
  // undefined removes the field again (back to normal speed)
  const back = reduce(t, { type: 'updateAroll', id: 'a1', patch: { speed: undefined } });
  assert.equal('speed' in back.aroll[0], false);
  assert.equal(back.aroll.find((c) => c.id === 'a2')!.atMs, 2000);
});

test('trim and split read source time at the clip speed', () => {
  const t = reduce(tl(), { type: 'updateAroll', id: 'a1', patch: { speed: 2, zoom: [{ tMs: 200, scale: 1.2 }, { tMs: 800, scale: 1.4 }] } });
  const split = reduce(t, { type: 'split', ref: { track: 'aroll', id: 'a1' }, atMs: 500, newId: 'a3' });
  const first = split.aroll.find((c) => c.id === 'a1')!;
  const second = split.aroll.find((c) => c.id === 'a3')!;
  assert.equal(first.srcOutMs, 1000);
  assert.equal(second.srcInMs, 1000);
  assert.deepEqual(first.zoom, [{ tMs: 200, scale: 1.2 }]);
  assert.deepEqual(second.zoom, [{ tMs: 300, scale: 1.4 }]);
  const trimmed = reduce(t, { type: 'trim', ref: { track: 'aroll', id: 'a1' }, edge: 'end', atMs: 800 });
  assert.equal(trimmed.aroll.find((c) => c.id === 'a1')!.srcOutMs, 1600);
});

test('whole-video effects, default transition and apply-to-all', () => {
  let t = reduce(tl(), { type: 'setVideo', patch: { effects: { grain: 0.3 }, transitions: { default: { type: 'whip' } } } });
  assert.deepEqual(t.effects, { grain: 0.3 });
  t = reduce(t, { type: 'updateAroll', id: 'a2', patch: { transitionIn: { type: 'circle' } } });
  t = reduce(t, { type: 'transitionAll', transition: { type: 'crossfade', durMs: 500 } });
  assert.equal(t.aroll[1].transitionIn, undefined);
  assert.deepEqual(t.transitions, { default: { type: 'crossfade', durMs: 500 } });
  t = reduce(t, { type: 'setVideo', patch: { effects: undefined } });
  assert.equal('effects' in t, false);
  assert.ok(TimelineSchema.safeParse(t).success);
});
