import type { TimelineV1 } from '../studio.types.js';
import { validateTimelineV1 } from '../studio-timeline.util.js';
import {
  StudioRevisionBatchError,
  applyRevisionOps,
  compareTimelines,
  deterministicQa,
  heuristicRevisionOps,
  normalizeRevisionOps,
  qaFixOps,
  revisionPlanPrompt,
  revisionRulesFromSkills,
  sameTimeline,
  summarizeTimeline,
  validateRevisionOps,
  varietyPicksOf,
  withOverlayIds,
  type StudioRevisionComment,
} from './studio-revision.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const PRODUCT = '22222222-2222-4222-8222-222222222222';
const take = `studio/${ORG}/p1/takes/t1.mp4`;

/** 20 s of talking in two clips, three scenes, captions, logo + end card, music. */
function timeline(): TimelineV1 {
  return {
    version: 1,
    aspect: '9:16',
    fps: 30,
    look: { preset: 'natural', intensity: 0.5 },
    audio: { denoise: true, targetLufs: -14, music: { trackKey: `studio/${ORG}/music/a.mp3`, volume: 0.18, duck: true } },
    aroll: [
      { id: 'a1', takeKey: take, srcInMs: 0, srcOutMs: 10_000, atMs: 0 },
      { id: 'a2', takeKey: take, srcInMs: 12_000, srcOutMs: 22_000, atMs: 10_000 },
    ],
    broll: [
      { id: 'b1', kind: 'ai_video', mediaKey: `studio/${ORG}/p1/b1.mp4`, atMs: 2000, durMs: 3000, layout: 'full', transition: 'cut', prompt: 'A kitchen' },
      { id: 'b2', kind: 'product_photo', mediaKey: `products/${ORG}/x.jpg`, atMs: 8000, durMs: 2000, layout: 'full', transition: 'fade', motion: 'kenburns_in' },
      { id: 'b3', kind: 'ai_image', mediaKey: `studio/${ORG}/p1/b3.png`, atMs: 14_000, durMs: 3000, layout: 'full', transition: 'cut', prompt: 'A floor' },
    ],
    captions: {
      styleId: 'pop',
      words: [
        { text: 'Hello', startMs: 0, endMs: 400 },
        { text: 'friends', startMs: 400, endMs: 900 },
        { text: 'this', startMs: 11_000, endMs: 11_300 },
        { text: 'granite', startMs: 11_300, endMs: 11_900 },
        { text: 'shines', startMs: 15_000, endMs: 15_600 },
      ],
    },
    overlays: [
      { kind: 'logo', atMs: 0, durMs: 23_000, props: { mediaKey: `studio/${ORG}/logo.png`, position: 'top-right' } },
      { kind: 'cta', atMs: 20_000, durMs: 3000, props: { title: 'Visit us', subtitle: '', button: 'Call' } },
    ],
  };
}
const slots = { brollSlots: { b1: 's1', b2: 's2', b3: 's3' } };

const comment = (body: string, startMs: number, endMs = startMs + 1000, extra: Partial<StudioRevisionComment> = {}): StudioRevisionComment => ({
  id: `c-${startMs}`,
  body,
  startMs,
  endMs,
  ...extra,
});

describe('overlay ids', () => {
  it('gives every overlay a stable id and keeps ids already there', () => {
    const t = timeline();
    t.overlays[1].id = 'ov_1';
    const out = withOverlayIds(t);
    expect(out.overlays.map((o) => o.id)).toEqual(['ov_2', 'ov_1']);
    expect(withOverlayIds(out)).toBe(out);
  });

  it('a timeline with overlay ids is still a valid Timeline v1', () => {
    expect(validateTimelineV1(withOverlayIds(timeline()))).toEqual([]);
  });

  it('rejects two overlays with the same id', () => {
    const t = withOverlayIds(timeline());
    t.overlays[1].id = t.overlays[0].id;
    expect(validateTimelineV1(t).join(' ')).toMatch(/used twice/);
  });

  it('compares timelines without caring about key order', () => {
    const a = timeline();
    const b = JSON.parse(JSON.stringify({ ...a, look: { intensity: 0.5, preset: 'natural' } }));
    expect(sameTimeline(a, b)).toBe(true);
    expect(sameTimeline(a, { ...a, look: { preset: 'warm', intensity: 0.5 } })).toBe(false);
  });
});

describe('heuristicRevisionOps (dry-run planner)', () => {
  const t = withOverlayIds(timeline());

  it('turns "remove" on a scene into remove_clip of the scene under the comment', () => {
    expect(heuristicRevisionOps([comment('Please remove this shot', 2500)], t)).toEqual([
      expect.objectContaining({ type: 'remove_clip', clipId: 'b1', commentId: 'c-2500' }),
    ]);
  });

  it('removes an overlay when the comment is about the logo', () => {
    const ops = heuristicRevisionOps([comment('remove the logo here', 500)], t);
    expect(ops).toEqual([expect.objectContaining({ type: 'remove_overlay', overlayId: 'ov_1' })]);
  });

  it('shorter → trim_clip that keeps the scene at least 0.8 s', () => {
    const [op] = heuristicRevisionOps([comment('a bit shorter', 8500)], t);
    expect(op).toMatchObject({ type: 'trim_clip', clipId: 'b2', cutEndMs: 600 });
  });

  it('music louder / quieter / off', () => {
    expect(heuristicRevisionOps([comment('music louder please', 0)], t)[0]).toMatchObject({ type: 'music', volume: 0.28 });
    expect(heuristicRevisionOps([comment('the music is too loud, quieter', 0)], t)[0]).toMatchObject({ type: 'music', volume: 0.1 });
    expect(heuristicRevisionOps([comment('no music at all', 0)], t)[0]).toMatchObject({ type: 'music', remove: true });
  });

  it('warmer / cooler look', () => {
    expect(heuristicRevisionOps([comment('make it warmer', 0, 0, { track: 'aroll' })], t)[0]).toMatchObject({ type: 'look', preset: 'warm' });
    expect(heuristicRevisionOps([comment('cooler colours', 0, 0, { track: 'aroll' })], t)[0]).toMatchObject({ type: 'look', preset: 'cool' });
  });

  it('caption with quoted words → caption_text over the comment range', () => {
    const [op] = heuristicRevisionOps([comment('caption should say "this marble"', 11_000, 12_000)], t);
    expect(op).toMatchObject({ type: 'caption_text', fromMs: 11_000, toMs: 12_000, text: 'this marble' });
  });

  it('@product mention → replace_scene with that product as the reference', () => {
    const [op] = heuristicRevisionOps([comment(`use @[Alaska White](product:${PRODUCT}) here in a kitchen`, 14_500)], t);
    expect(op).toMatchObject({ type: 'replace_scene', brollId: 'b3', productId: PRODUCT, productScene: 'room' });
    expect((op as { prompt: string }).prompt).toMatch(/Alaska White/);
  });

  it('@product close-up → texture scene', () => {
    const [op] = heuristicRevisionOps([comment(`close-up of @[Alaska White](product:${PRODUCT})`, 2500)], t);
    expect(op).toMatchObject({ type: 'replace_scene', brollId: 'b1', productScene: 'texture' });
  });

  it('regenerate → regenerate_scene with the comment as the prompt', () => {
    const [op] = heuristicRevisionOps([comment('make this a 3D cutaway of the dashboard', 2500)], t);
    expect(op).toMatchObject({ type: 'regenerate_scene', brollId: 'b1', prompt: 'make this a 3D cutaway of the dashboard' });
  });

  it('speed asks become a speed op (shown as a note)', () => {
    expect(heuristicRevisionOps([comment('slow motion here', 2500)], t)[0]).toMatchObject({ type: 'speed' });
  });

  it('anything else is a note, so every comment gets an answer', () => {
    expect(heuristicRevisionOps([comment('I love it', 3000)], t)).toEqual([expect.objectContaining({ type: 'note', text: 'I love it' })]);
  });
});

describe('validateRevisionOps (atomic batch)', () => {
  it('rejects the whole batch when one op points at a missing id', () => {
    const problems = validateRevisionOps(timeline(), [
      { type: 'look', preset: 'warm' },
      { type: 'remove_clip', clipId: 'b9' },
    ]);
    expect(problems).toEqual([expect.objectContaining({ index: 1, reason: expect.stringMatching(/No clip with id "b9"/) })]);
    expect(() => applyRevisionOps(timeline(), [{ type: 'look', preset: 'warm' }, { type: 'remove_clip', clipId: 'b9' }])).toThrow(StudioRevisionBatchError);
  });

  it('keeps the skill rules: the logo stays, only allowed looks, no music', () => {
    const rules = revisionRulesFromSkills([
      { name: 'Brand reel', brandRules: ['Always show the logo in the corner', 'Keep the look natural or warm only'], qaChecklist: ['No music, voice only'] },
    ]);
    expect(rules).toMatchObject({ keepLogo: true, noMusic: true });
    const t = withOverlayIds(timeline());
    expect(validateRevisionOps(t, [{ type: 'remove_overlay', overlayId: 'ov_1' }], rules)[0].reason).toMatch(/logo must stay.*Brand reel/);
    expect(validateRevisionOps(t, [{ type: 'music', trackKey: `studio/${ORG}/music/b.mp3` }], rules)[0].reason).toMatch(/without music/);
    expect(validateRevisionOps(t, [{ type: 'look', preset: 'vivid' }], { allowedLooks: ['natural', 'warm'] })[0].reason).toMatch(/not allowed/);
  });

  it('a scene without a script slot cannot be made again', () => {
    expect(validateRevisionOps(timeline(), [{ type: 'regenerate_scene', brollId: 'b1', prompt: 'x' }])[0].reason).toMatch(/not linked/);
  });

  it('a move that makes scenes overlap breaks the timeline and is refused', () => {
    const problems = validateRevisionOps(timeline(), [{ type: 'move_clip', clipId: 'b2', toMs: 3000 }]);
    expect(problems.some((p) => /overlap/.test(p.reason))).toBe(true);
  });

  it('an empty batch is refused', () => {
    expect(validateRevisionOps(timeline(), [])[0].reason).toMatch(/no changes/);
  });
});

describe('applyRevisionOps', () => {
  it('trims a scene and changes music + look in one batch', () => {
    const { timeline: out } = applyRevisionOps(timeline(), [
      { type: 'trim_clip', clipId: 'b1', cutEndMs: 1000 },
      { type: 'music', volume: 0.3 },
      { type: 'look', preset: 'warm', intensity: 0.7 },
    ]);
    expect(out.broll[0]).toMatchObject({ id: 'b1', atMs: 2000, durMs: 2000 });
    expect(out.audio.music).toMatchObject({ volume: 0.3, duck: true });
    expect(out.look).toEqual({ preset: 'warm', intensity: 0.7 });
    expect(validateTimelineV1(out)).toEqual([]);
  });

  it('never changes the timeline it was given', () => {
    const t = timeline();
    applyRevisionOps(t, [{ type: 'remove_clip', clipId: 'b1' }]);
    expect(t.broll).toHaveLength(3);
  });

  it('removing a talking clip packs the rest and moves captions, scenes and the end card with them', () => {
    const { timeline: out } = applyRevisionOps(timeline(), [{ type: 'remove_clip', clipId: 'a1' }]);
    expect(out.aroll).toEqual([expect.objectContaining({ id: 'a2', atMs: 0 })]);
    // "this" sat at 11.0 s (1 s into a2): now at 1.0 s; the words of a1 are gone.
    expect(out.captions!.words.map((w) => [w.text, w.startMs])).toEqual([
      ['this', 1000],
      ['granite', 1300],
      ['shines', 5000],
    ]);
    expect(out.broll.find((b) => b.id === 'b3')).toMatchObject({ atMs: 4000 });
    const cta = out.overlays.find((o) => o.kind === 'cta')!;
    expect(cta.atMs).toBe(10_000);
    expect(out.overlays.find((o) => o.kind === 'logo')!.durMs).toBe(13_000);
    expect(validateTimelineV1(out)).toEqual([]);
  });

  it('splits a scene into two with a fresh id', () => {
    const res = applyRevisionOps(timeline(), [{ type: 'split_clip', clipId: 'b1', atMs: 3500 }]);
    expect(res.timeline.broll.slice(0, 2)).toEqual([
      expect.objectContaining({ id: 'b1', atMs: 2000, durMs: 1500 }),
      expect.objectContaining({ id: 'b1_2', atMs: 3500, durMs: 1500 }),
    ]);
    expect(res.splits).toEqual([{ from: 'b1', to: 'b1_2' }]);
  });

  it('swaps two scenes', () => {
    const { timeline: out } = applyRevisionOps(timeline(), [{ type: 'reorder_scene', clipId: 'b1', withClipId: 'b3' }]);
    expect(out.broll.find((b) => b.id === 'b1')).toMatchObject({ atMs: 14_000, durMs: 3000 });
    expect(out.broll.find((b) => b.id === 'b3')).toMatchObject({ atMs: 2000, durMs: 3000 });
  });

  it('regenerate_scene → a regenerate job for the scene slot, with the new prompt in the timeline', () => {
    const res = applyRevisionOps(timeline(), [{ type: 'regenerate_scene', brollId: 'b1', prompt: '3D dashboard', tool: 'flow:veo-3', commentId: 'c1' }], slots);
    expect(res.regenerate).toEqual([
      { brollId: 'b1', slotId: 's1', prompt: '3D dashboard', tool: 'flow:veo-3', productId: null, productScene: null, commentId: 'c1' },
    ]);
    expect(res.timeline.broll[0].prompt).toBe('3D dashboard');
  });

  it('replace_scene with a product → regenerate with the product; a texture scene uses own media', () => {
    const res = applyRevisionOps(timeline(), [{ type: 'replace_scene', brollId: 'b3', productId: PRODUCT, productScene: 'texture' }], slots);
    expect(res.regenerate[0]).toMatchObject({ slotId: 's3', productId: PRODUCT, productScene: 'texture', tool: 'own_media' });
    expect(res.regenerate[0].prompt).toMatch(/real colour/);
  });

  it('replace_scene with a file puts it on the scene at once (no AI)', () => {
    const res = applyRevisionOps(timeline(), [{ type: 'replace_scene', brollId: 'b1', productId: PRODUCT, mediaKey: `products/${ORG}/y.jpg` }], slots);
    expect(res.regenerate).toEqual([]);
    expect(res.timeline.broll[0]).toMatchObject({ kind: 'product_photo', mediaKey: `products/${ORG}/y.jpg` });
  });

  it('the same scene cannot be changed twice in one batch', () => {
    expect(() =>
      applyRevisionOps(timeline(), [
        { type: 'regenerate_scene', brollId: 'b1', prompt: 'a' },
        { type: 'regenerate_scene', brollId: 'b1', prompt: 'b' },
      ], slots),
    ).toThrow(/already changed/);
  });

  it('two parts of a split scene share their script scene: only one is made again per batch', () => {
    const ctx = { brollSlots: { ...slots.brollSlots, b1_2: 's1' } };
    const t = applyRevisionOps(timeline(), [{ type: 'split_clip', clipId: 'b1', atMs: 3500 }]).timeline;
    expect(() =>
      applyRevisionOps(t, [
        { type: 'regenerate_scene', brollId: 'b1', prompt: 'a' },
        { type: 'regenerate_scene', brollId: 'b1_2', prompt: 'b' },
      ], ctx),
    ).toThrow(/shares its script scene/);
    expect(applyRevisionOps(t, [{ type: 'regenerate_scene', brollId: 'b1_2', prompt: 'b' }], ctx).regenerate[0].slotId).toBe('s1');
  });

  it('replaces caption words in a range and keeps the rest', () => {
    const { timeline: out } = applyRevisionOps(timeline(), [{ type: 'caption_text', fromMs: 11_000, toMs: 12_000, text: 'this marble' }]);
    expect(out.captions!.words.map((w) => w.text)).toEqual(['Hello', 'friends', 'this', 'marble', 'shines']);
    expect(out.captions!.words[3]).toMatchObject({ startMs: 11_450, endMs: 11_900 });
  });

  it('caption style + position, overlay move and remove', () => {
    const t = withOverlayIds(timeline());
    const { timeline: out } = applyRevisionOps(t, [
      { type: 'caption_style', styleId: 'karaoke', position: 'top' },
      { type: 'move_overlay', overlayId: 'ov_1', position: 'top-left' },
      { type: 'remove_overlay', overlayId: 'ov_2' },
    ]);
    expect(out.captions).toMatchObject({ styleId: 'karaoke', options: { position: 'top' } });
    expect(out.overlays).toEqual([expect.objectContaining({ id: 'ov_1', props: expect.objectContaining({ position: 'top-left' }) })]);
  });

  it('speed and note are kept as notes and change nothing', () => {
    const res = applyRevisionOps(timeline(), [
      { type: 'speed', clipId: 'b1', factor: 2, commentId: 'c1' },
      { type: 'note', text: 'Re-record line 2', commentId: 'c2' },
    ]);
    expect(res.notes.map((n) => n.commentId)).toEqual(['c1', 'c2']);
    expect(sameTimeline(res.timeline, withOverlayIds(timeline()))).toBe(true);
  });
});

describe('normalizeRevisionOps', () => {
  it('keeps known ops, drops unknown ones and broken fields', () => {
    const ops = normalizeRevisionOps([
      { type: 'look', preset: 'warm', commentId: 'c1', reason: 'warmer' },
      { type: 'explode' },
      { type: 'note', text: '' },
      { type: 'music', volume: 0.3 },
      'nope',
    ]);
    expect(ops).toEqual([
      { type: 'look', preset: 'warm', intensity: null, commentId: 'c1', reason: 'warmer' },
      { type: 'music', trackKey: null, volume: 0.3, remove: false },
    ]);
  });
});

describe('AI planner prompt', () => {
  it('lists every stable id, the comments and the rules', () => {
    const prompt = revisionPlanPrompt({
      timeline: timeline(),
      comments: [comment('warmer', 0)],
      rules: ['Always show the logo'],
      products: [{ id: PRODUCT, name: 'Alaska White' }],
    });
    for (const id of ['a1', 'a2', 'b1', 'b2', 'b3', 'ov_1', 'ov_2', 'c-0', 'Always show the logo', 'Alaska White']) {
      expect(prompt).toContain(id);
    }
    expect(summarizeTimeline(timeline())).toMatch(/Captions: style pop/);
  });
});

describe('versions and QA helpers', () => {
  it('compareTimelines lists what changed', () => {
    const a = timeline();
    const { timeline: b } = applyRevisionOps(a, [
      { type: 'remove_clip', clipId: 'b2' },
      { type: 'music', volume: 0.3 },
      { type: 'look', preset: 'warm' },
    ]);
    const what = compareTimelines(a, b).map((c) => c.what);
    expect(what).toEqual(expect.arrayContaining(['Scene b2 removed', 'Music volume 0.18 → 0.3', 'Look natural (0.5) → warm (0.5)']));
    expect(compareTimelines(a, a)).toEqual([]);
  });

  it('varietyPicksOf takes the look, caption style + colours, music and scene prompts', () => {
    const t = timeline();
    t.captions!.options = { colors: { text: '#fff', active: '#f00' } };
    expect(varietyPicksOf(t)).toEqual({
      theme: 'natural',
      captionStyle: 'pop',
      captionColours: ['#fff', '#f00'],
      music: `studio/${ORG}/music/a.mp3`,
      prompts: ['A kitchen', 'A floor'],
    });
  });

  it('deterministic QA passes a good timeline and offers a fix for loud music', () => {
    const good = deterministicQa(timeline(), { cta: 'Call us' });
    expect(good.every((r) => r.pass === true)).toBe(true);
    const t = timeline();
    t.audio.music!.volume = 0.6;
    const res = deterministicQa(t, null);
    expect(res.find((r) => r.item.startsWith('Music'))!.pass).toBe(false);
    expect(qaFixOps(res)).toEqual([expect.objectContaining({ type: 'music', volume: 0.18 })]);
  });
});
