import { normalizeScript } from '../studio-script.util.js';
import { applyAssetToTimeline } from '../studio-broll-plan.util.js';
import {
  applyPlacements,
  assetPlacePrompt,
  cleanFocus,
  cleanPlacements,
  cleanPoint,
  evenPlacements,
  isAssetKeyLike,
  onlyOwnScenes,
  ownAssetKind,
  videoMimeOf,
} from './studio-assets.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const KEY1 = `studio/${ORG}/assets/p1/a.png`;
const KEY2 = `studio/${ORG}/assets/p1/b.mp4`;

const script = () =>
  normalizeScript({
    title: 'How it works',
    lines: [
      { id: 'l1', text: 'Make a reel in two minutes.' },
      { id: 'l2', text: 'Type what you want in one box.' },
      { id: 'l3', text: 'Pick a skill and a style to copy.' },
      { id: 'l4', text: 'Comment on the timeline and the AI fixes it.' },
      { id: 'l5', text: 'Try it today.' },
    ],
    brollSlots: [{ id: 's1', lineId: 'l2', kind: 'ai_image', description: 'a typing hand' }],
  });

describe('own pictures: focus and click point', () => {
  it('reads shares or percent, clips into the picture and keeps a minimum size', () => {
    expect(cleanFocus([0.1, 0.2, 0.3, 0.4])).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    expect(cleanFocus({ x: 10, y: 20, w: 30, h: 40 })).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    expect(cleanFocus([0.9, 0.9, 0.3, 0.3])).toEqual({ x: 0.7, y: 0.7, w: 0.3, h: 0.3 });
    expect(cleanFocus([0.5, 0.5, 0.01, 0.01])!.w).toBeGreaterThanOrEqual(0.12);
    expect(cleanFocus([0, 0, 1, 1])).toBeNull();
    expect(cleanFocus('nope')).toBeNull();
    expect(cleanPoint([0.5, 0.25])).toEqual({ x: 0.5, y: 0.25 });
    expect(cleanPoint([150, 20])).toBeNull();
  });

  it('accepts only org storage keys without tricks', () => {
    expect(isAssetKeyLike(KEY1)).toBe(true);
    expect(isAssetKeyLike(`studio/${ORG}/../x.png`)).toBe(false);
    expect(isAssetKeyLike('https://evil/x.png')).toBe(false);
    expect(ownAssetKind({ kind: 'video' }, KEY1)).toBe('product_video');
    expect(ownAssetKind(null, KEY2)).toBe('product_video');
    expect(ownAssetKind(null, KEY1)).toBe('product_photo');
  });

  it('knows video files by their first bytes', () => {
    const mp4 = Buffer.from('00000018667479706d703432', 'hex');
    expect(videoMimeOf(mp4)).toBe('video/mp4');
    expect(videoMimeOf(Buffer.from('hello world!'))).toBeNull();
  });
});

describe('own pictures: placement', () => {
  it('keeps real lines and files only, one file per line, a click point only inside the focus', () => {
    const out = cleanPlacements(
      {
        placements: [
          { lineId: 'l2', asset: 'a1', focus: [0.5, 0.2, 0.3, 0.2], pointer: [0.6, 0.3] },
          { lineId: 'l2', asset: 'A2' },
          { lineId: 'l9', asset: 'A2' },
          { lineId: 'l3', asset: 'A7' },
          { lineId: 'l4', asset: 'A2', focus: [0, 0, 0.5, 0.5], pointer: [0.9, 0.9] },
        ],
      },
      ['l1', 'l2', 'l3', 'l4', 'l5'],
      { A1: KEY1, A2: KEY2 },
    );
    expect(out.map((p) => [p.lineId, p.assetKey])).toEqual([
      ['l2', KEY1],
      ['l4', KEY2],
    ]);
    expect(out[0].pointer).toEqual({ x: 0.6, y: 0.3 });
    expect(out[1].pointer).toBeNull();
  });

  it('puts the files over the body lines in order without the AI', () => {
    const out = evenPlacements(script(), [KEY1, KEY2]);
    expect(out.map((p) => p.lineId)).toEqual(['l2', 'l3']);
  });

  it('turns placements into own-file slots, keeping slot ids and other slots', () => {
    const placed = applyPlacements(
      script(),
      [
        { lineId: 'l2', assetKey: KEY1, focus: { x: 0.5, y: 0.2, w: 0.3, h: 0.2 }, pointer: { x: 0.6, y: 0.3 }, description: 'Start box' },
        { lineId: 'l4', assetKey: KEY2, focus: null, pointer: null, description: '' },
      ],
      { [KEY2]: { kind: 'video' } },
    );
    const s1 = placed.brollSlots.find((s) => s.id === 's1')!;
    expect(s1).toMatchObject({ lineId: 'l2', kind: 'product_photo', assetKey: KEY1, pointer: { x: 0.6, y: 0.3 } });
    const a4 = placed.brollSlots.find((s) => s.lineId === 'l4')!;
    expect(a4).toMatchObject({ id: 'a_l4', kind: 'product_video', assetKey: KEY2 });
    // Placing again without l4 takes its own-file slot off.
    const again = applyPlacements(placed, [{ lineId: 'l2', assetKey: KEY1, focus: null, pointer: null, description: '' }]);
    expect(again.brollSlots.some((s) => s.lineId === 'l4')).toBe(false);
  });

  it('survives a script edit (normalizeScript keeps the own file, focus and click)', () => {
    const placed = applyPlacements(script(), [
      { lineId: 'l3', assetKey: KEY1, focus: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 }, pointer: { x: 0.2, y: 0.2 }, description: 'Skills' },
    ]);
    const again = normalizeScript(placed);
    expect(again.brollSlots.find((s) => s.lineId === 'l3')).toMatchObject({
      kind: 'product_photo',
      assetKey: KEY1,
      productId: null,
      focus: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 },
      pointer: { x: 0.2, y: 0.2 },
    });
  });

  it('builds a prompt that names every file and line', () => {
    const { prompt, system } = assetPlacePrompt({
      lines: [{ id: 'l1', text: 'Hello' }],
      assets: [{ ref: 'A1', kind: 'image', note: 'Home screen', width: 1440, height: 900 }],
    });
    expect(prompt).toContain('A1: picture 1440x900 - Home screen');
    expect(prompt).toContain('l1: Hello');
    expect(system).toMatch(/focus/);
  });
});

describe('scenes "upload": own files only', () => {
  it('turns an AI picture slot into the nearest own file, and drops it when there is none', () => {
    const placed = applyPlacements(script(), [
      { lineId: 'l3', assetKey: KEY1, focus: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 }, pointer: null, description: 'Skills' },
    ]);
    // l2 still has the AI picture slot s1 from the AI script; l4 gets one too.
    const withAi = { ...placed, brollSlots: [...placed.brollSlots, { id: 's9', lineId: 'l4', kind: 'ai_image' as const, description: 'an app screen' }] };
    const out = onlyOwnScenes(withAi);
    expect(out.brollSlots.every((s) => s.kind !== 'ai_image')).toBe(true);
    expect(out.brollSlots.find((s) => s.lineId === 'l4')).toMatchObject({ assetKey: KEY1, kind: 'product_photo' });
    // Before the first own file: the one after it.
    expect(out.brollSlots.find((s) => s.lineId === 'l2')?.assetKey).toBe(KEY1);
    const none = onlyOwnScenes(script());
    expect(none.brollSlots).toEqual([]);
  });
});

describe('own pictures on the timeline', () => {
  const timeline = {
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'none', intensity: 0 },
    audio: { denoise: false, targetLufs: -14 },
    aroll: [],
    broll: [
      { id: 'b_s1', kind: 'product_photo', mediaKey: KEY1, atMs: 0, durMs: 2000, layout: 'full', transition: 'cut', focus: { x: 0, y: 0, w: 0.5, h: 0.5 }, pointer: { x: 0.2, y: 0.2 } },
    ],
    overlays: [],
  } as any;

  it('a new file brings its own focus, or none', () => {
    const swapped = applyAssetToTimeline(timeline, { brollAssets: { b_s1: { assetId: 'x', slotId: 's1' } } }, {
      slotId: 's1',
      assetId: 'y',
      kind: 'product_photo',
      mediaKey: `products/${ORG}/p.jpg`,
    })!;
    expect(swapped.timeline.broll[0].focus).toBeUndefined();
    expect(swapped.timeline.broll[0].pointer).toBeUndefined();
    const own = applyAssetToTimeline(timeline, null, {
      slotId: 's1',
      assetId: 'z',
      kind: 'product_photo',
      mediaKey: KEY1,
      focus: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
      pointer: { x: 0.2, y: 0.2 },
    })!;
    expect(own.timeline.broll[0]).toMatchObject({ focus: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, pointer: { x: 0.2, y: 0.2 } });
  });
});
