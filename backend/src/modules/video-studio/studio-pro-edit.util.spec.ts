import {
  ProEditError,
  addGraphic,
  applyClipMotion,
  applyEffects,
  applyTransitions,
  applyVoiceEnhance,
  proEditOptions,
} from './studio-pro-edit.util';
import { validateTimelineV1 } from './studio-timeline.util';
import type { TimelineV1 } from './studio.types';

const base = (): TimelineV1 => ({
  version: 1,
  aspect: '9:16',
  fps: 30,
  look: { preset: 'natural', intensity: 0.6 },
  audio: { denoise: true, targetLufs: -14 },
  aroll: [
    {
      id: 'a1',
      takeKey: 'org/1/studio/take1.mp4',
      srcInMs: 0,
      srcOutMs: 2000,
      atMs: 0,
    },
    {
      id: 'a2',
      takeKey: 'org/1/studio/take1.mp4',
      srcInMs: 3000,
      srcOutMs: 5000,
      atMs: 2000,
    },
  ],
  broll: [
    {
      id: 'b1',
      kind: 'ai_video',
      mediaKey: 'org/1/studio/b1.mp4',
      atMs: 500,
      durMs: 1000,
      layout: 'full',
      transition: 'fade',
    },
  ],
  captions: {
    styleId: 'bold_pop',
    words: [
      { text: 'one', startMs: 0, endMs: 1000 },
      { text: 'two', startMs: 1000, endMs: 2000 },
      { text: 'three', startMs: 2500, endMs: 3000 },
    ],
  },
  overlays: [],
});

describe('pro edits for MCP', () => {
  it('lists the options', () => {
    const o = proEditOptions();
    expect(o.transitions).toContain('dip_black');
    expect(o.voicePresets).toContain('podcast');
  });

  it('sets the default, one cut and apply-to-all', () => {
    let t = applyTransitions(base(), {
      default: { type: 'crossfade', durMs: 500 },
    });
    expect(t.transitions).toEqual({
      default: { type: 'crossfade', durMs: 500 },
    });
    t = applyTransitions(t, { cuts: [{ clipId: 'a2', type: 'whip' }] });
    expect(t.aroll[1].transitionIn).toEqual({ type: 'whip' });
    t = applyTransitions(t, { applyToAll: true });
    expect(t.aroll[1].transitionIn).toBeUndefined();
    expect(applyTransitions(t, { default: null }).transitions).toBeUndefined();
    expect(() =>
      applyTransitions(t, { cuts: [{ clipId: 'nope', type: 'cut' }] }),
    ).toThrow(ProEditError);
    expect(() => applyTransitions(t, { default: { type: 'spin' } })).toThrow(
      /not a valid transition/,
    );
    expect(validateTimelineV1(t)).toEqual([]);
  });

  it('sets effects on the video, a clip and a scene, and clears them', () => {
    let t = applyEffects(base(), {
      scope: 'video',
      effects: { vignette: 0.5 },
    });
    t = applyEffects(t, {
      scope: 'aroll',
      itemId: 'a1',
      effects: { mono: true },
    });
    t = applyEffects(t, {
      scope: 'broll',
      itemId: 'b1',
      effects: { blur: 0.3 },
    });
    expect(t.effects).toEqual({ vignette: 0.5 });
    expect(t.aroll[0].effects).toEqual({ mono: true });
    expect(t.broll[0].effects).toEqual({ blur: 0.3 });
    expect(
      applyEffects(t, { scope: 'aroll', itemId: 'a1', effects: null }).aroll[0]
        .effects,
    ).toBeUndefined();
    expect(() =>
      applyEffects(t, { scope: 'video', effects: { blur: 5 } }),
    ).toThrow(/not valid/);
    expect(validateTimelineV1(t)).toEqual([]);
  });

  it('a new speed re-packs the clips and moves the caption words', () => {
    const t = applyClipMotion(base(), {
      scope: 'aroll',
      itemId: 'a1',
      speed: 2,
    });
    expect(t.aroll[0].speed).toBe(2);
    expect(t.aroll[1].atMs).toBe(1000);
    expect(t.captions!.words).toEqual([
      { text: 'one', startMs: 0, endMs: 500 },
      { text: 'two', startMs: 500, endMs: 1000 },
      { text: 'three', startMs: 1500, endMs: 2000 },
    ]);
    expect(validateTimelineV1(t)).toEqual([]);
    expect(
      applyClipMotion(t, { scope: 'aroll', itemId: 'a1', speed: null }).aroll[1]
        .atMs,
    ).toBe(2000);
    expect(() =>
      applyClipMotion(t, { scope: 'aroll', itemId: 'a1', speed: 9 }),
    ).toThrow(/0.25 and 4/);
  });

  it('adds a punch-in and keyframes; sets a PiP box on a scene', () => {
    let t = applyClipMotion(base(), {
      scope: 'aroll',
      itemId: 'a2',
      punchInAtMs: 2500,
    });
    expect(t.aroll[1].zoom).toEqual([
      { tMs: 467, scale: 1 },
      { tMs: 500, scale: 1.25 },
    ]);
    expect(() =>
      applyClipMotion(t, { scope: 'aroll', itemId: 'a2', punchInAtMs: 100 }),
    ).toThrow(/not inside/);
    t = applyClipMotion(t, {
      scope: 'broll',
      itemId: 'b1',
      pip: { x: 0.1, y: 0.2, w: 0.4 },
    });
    expect(t.broll[0]).toMatchObject({
      layout: 'pip',
      pip: { x: 0.1, y: 0.2, w: 0.4 },
    });
    expect(validateTimelineV1(t)).toEqual([]);
  });

  it('voice enhancement and graphics', () => {
    let t = applyVoiceEnhance(base(), {
      projectId: 'x',
      preset: 'podcast',
      pitch: -1,
    });
    expect(t.audio.enhance).toEqual({ preset: 'podcast', pitch: -1 });
    expect(() => applyVoiceEnhance(t, { preset: 'loud' })).toThrow(/not valid/);
    t = addGraphic(t, {
      kind: 'sticker',
      atMs: 0,
      durMs: 1000,
      props: { emoji: '🔥' },
    });
    t = addGraphic(t, { kind: 'shape', atMs: 1000, props: { shape: 'arrow' } });
    expect(t.overlays.map((o) => o.kind)).toEqual(['sticker', 'shape']);
    expect(() =>
      addGraphic(t, { kind: 'sticker', atMs: 0, props: {} }),
    ).toThrow(/emoji or a picture/);
    expect(validateTimelineV1(t)).toEqual([]);
  });
});
