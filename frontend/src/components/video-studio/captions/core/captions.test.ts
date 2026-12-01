/**
 * Unit tests for the caption core: word cleanup, grouping, line breaking, timing, keywords,
 * resolver. Run: `npm run test:captions` (node:test via tsx).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  breakLines,
  emphasisMask,
  emojiFor,
  groupWords,
  isNumberish,
  normalizeWords,
  planZooms,
  PRESET_IDS,
  PRESETS,
  CAPTION_LOOKS,
  FAMILY_IDS,
  LOOK_IDS,
  getPreset,
  parseStyleId,
  presetIdFor,
  resolveCaptionSpec,
  safeAreaFor,
  safeColor,
  safeImageSrc,
  withAlpha,
  wordWidthEm,
  type TimelineWord,
} from './index';
import { VIDEO } from './palette';
import { DEMO_WORDS, demoTimeline } from '../demo-data';

const w = (text: string, startMs: number, endMs: number): TimelineWord => ({ text, startMs, endMs });

// ------------------------------------------------------------------ normalizeWords

test('normalizeWords drops empty and bad words, sorts, removes overlaps, enforces min length', () => {
  const out = normalizeWords([
    w('world', 500, 900),
    w('  ', 0, 100),
    w('hello', 0, 600),
    { text: 'nan', startMs: Number.NaN, endMs: 10 },
    w('x', 900, 905),
  ]);
  assert.deepEqual(
    out.map((x) => x.text),
    ['hello', 'world', 'x'],
  );
  assert.equal(out[0].endMs, 500, 'hello is cut where world starts');
  assert.ok(out[2].endMs - out[2].startMs >= 80, 'tiny word stretched to the minimum');
  for (let i = 1; i < out.length; i++) assert.ok(out[i].startMs >= out[i - 1].endMs, 'no overlap');
});

test('normalizeWords splits a multi-word entry by character share', () => {
  const out = normalizeWords([w('Italian marble', 1000, 2400)]);
  assert.deepEqual(out.map((x) => x.text), ['Italian', 'marble']);
  assert.equal(out[0].startMs, 1000);
  assert.equal(out[1].endMs, 2400);
  assert.ok(out[0].endMs <= out[1].startMs);
});

test('normalizeWords: same start keeps order by pushing the later word', () => {
  const out = normalizeWords([w('a', 100, 200), w('b', 120, 300)]);
  assert.equal(out[1].startMs, 200);
  assert.ok(out[1].endMs >= 280);
});

test('normalizeWords handles undefined / non-array', () => {
  assert.deepEqual(normalizeWords(undefined), []);
  assert.deepEqual(normalizeWords('x' as unknown as TimelineWord[]), []);
});

// ------------------------------------------------------------------ grouping

const seq = (texts: string[], step = 300, gap = 0) => {
  let t = 0;
  return texts.map((text) => {
    const word = w(text, t, t + step);
    t += step + gap;
    return word;
  });
};

test('groupWords respects maxWords', () => {
  const pages = groupWords(seq(['a', 'b', 'c', 'd', 'e', 'f', 'g']), { maxWords: 3, maxPageEm: 100, avgWidth: 0.6 });
  assert.deepEqual(pages.map((p) => p.length), [3, 3, 1]);
});

test('groupWords breaks at sentence ends and long pauses', () => {
  const words = [w('Hello', 0, 300), w('there.', 300, 600), w('Big', 700, 900), w('sale', 900, 1100), w('today', 2000, 2300)];
  const pages = groupWords(words, { maxWords: 6, maxPageEm: 100, avgWidth: 0.6 });
  assert.deepEqual(pages.map((p) => p.map((x) => x.text).join(' ')), ['Hello there.', 'Big sale', 'today']);
});

test('groupWords breaks at a comma once the page is half full', () => {
  const pages = groupWords(seq(['One,', 'two', 'three,', 'four', 'five']), { maxWords: 4, maxPageEm: 100, avgWidth: 0.6 });
  assert.deepEqual(pages.map((p) => p.map((x) => x.text).join(' ')), ['One, two three,', 'four five']);
});

test('groupWords respects width and max page time', () => {
  const wide = groupWords(seq(['extraordinarily', 'magnificent', 'granite']), { maxWords: 6, maxPageEm: 10, avgWidth: 0.6 });
  assert.ok(wide.length >= 2);
  const slow = groupWords(seq(['a', 'b', 'c', 'd'], 1000), { maxWords: 6, maxPageEm: 100, avgWidth: 0.6, maxPageMs: 2600 });
  assert.ok(slow.every((p) => p[p.length - 1].endMs - p[0].startMs <= 2600));
});

test('groupWords keeps every word exactly once and in order', () => {
  const words = normalizeWords(DEMO_WORDS);
  const pages = groupWords(words, { maxWords: 3, maxPageEm: 14, avgWidth: 0.6 });
  assert.deepEqual(pages.flat(), words);
});

// ------------------------------------------------------------------ line breaking

test('breakLines keeps one line when it fits', () => {
  assert.deepEqual(breakLines([2, 2, 2], 2, 10, 0.5), [[0, 1, 2]]);
});

test('breakLines balances two lines (smallest widest line)', () => {
  const runs = breakLines([3, 3, 3, 3], 2, 8, 0.5);
  assert.deepEqual(runs, [
    [0, 1],
    [2, 3],
  ]);
});

test('breakLines never makes more lines than words or maxLines', () => {
  assert.equal(breakLines([20], 3, 5, 0.5).length, 1);
  assert.ok(breakLines([4, 4, 4, 4, 4, 4], 2, 5, 0.5).length <= 2);
  assert.deepEqual(breakLines([], 2, 5, 0.5), []);
});

test('wordWidthEm: wide letters cost more, Devanagari matras cost nothing', () => {
  assert.ok(wordWidthEm('MMM', 0.6) > wordWidthEm('iii', 0.6));
  assert.ok(wordWidthEm('कि', 0.6) < wordWidthEm('कक', 0.6));
});

// ------------------------------------------------------------------ keywords

test('isNumberish finds prices, numbers and percents', () => {
  for (const t of ['₹999', '1,250', '50%', '2x', '12mm', 'Rs.450', '३००', '₹1,200/-']) assert.ok(isNumberish(t), t);
  for (const t of ['marble', 'rs', 'x']) assert.ok(!isNumberish(t), t);
});

test('emphasisMask matches phrases case-insensitively, ignores punctuation, adds currency words', () => {
  const words = ['Our', 'ITALIAN', 'marble,', 'only', 'Rs', '450', 'per', 'sqft!'].map((t, i) => w(t, i * 100, i * 100 + 90));
  const mask = emphasisMask(words, ['italian marble']);
  assert.deepEqual(mask, [false, true, true, false, true, true, false, false]);
  assert.deepEqual(emphasisMask(words, [], false), words.map(() => false));
});

test('emojiFor maps sales words', () => {
  assert.equal(emojiFor('Marble!'), '💎');
  assert.equal(emojiFor('₹999'), '💰');
  assert.equal(emojiFor('table'), undefined);
});

// ------------------------------------------------------------------ resolver

test('every preset resolves the demo timeline into in-bounds, ordered pages', () => {
  for (const id of PRESET_IDS) {
    const spec = resolveCaptionSpec(demoTimeline(id));
    assert.equal(spec.presetId, id);
    assert.ok(spec.pages.length > 0, id);
    const all = spec.pages.flatMap((p) => p.lines.flatMap((l) => l.words));
    assert.equal(all.length, DEMO_WORDS.length, `${id}: every word on a page`);
    for (let i = 0; i < spec.pages.length; i++) {
      const p = spec.pages[i];
      assert.ok(p.endMs > p.startMs, `${id}: page has time`);
      assert.ok(p.lines.length <= Math.max(1, getPreset(id).maxLines), `${id}: line count`);
      assert.ok(p.lines.reduce((n, l) => n + l.words.length, 0) <= getPreset(id).maxWords, `${id}: word count`);
      assert.ok(p.scale > 0 && p.scale <= 1);
      if (i > 0) assert.ok(p.startMs >= spec.pages[i - 1].endMs, `${id}: pages never overlap`);
    }
    assert.ok(spec.pages[spec.pages.length - 1].endMs <= spec.durationMs);
  }
});

test('resolver: options override preset; bad values clamp', () => {
  const t = demoTimeline('pop');
  t.captions!.options = { size: 9, speed: -1, position: 'top', uppercase: true, maxWords: 1, font: 'anton', colors: { text: 'javascript:alert(1)', active: VIDEO.captionNeon } };
  const s = resolveCaptionSpec(t);
  assert.equal(s.fontPx, Math.round(PRESETS.pop.fontSize * 1.6));
  assert.equal(s.speed, 0.5);
  assert.equal(s.position, 'top');
  assert.equal(s.font.id, 'anton');
  assert.ok(s.pages.every((p) => p.lines.flat().length === 1 && p.lines[0].words.length === 1));
  assert.ok(s.pages[0].lines[0].words[0].text === s.pages[0].lines[0].words[0].text.toUpperCase());
  assert.equal(s.palette.active, VIDEO.captionNeon);
  assert.notEqual(s.palette.text, 'javascript:alert(1)');
});

test('resolver: frame size per aspect and safe area', () => {
  assert.deepEqual([resolveCaptionSpec({ aspect: '16:9' }).width, resolveCaptionSpec({ aspect: '16:9' }).height], [1920, 1080]);
  const safe = safeAreaFor(1080, 1920);
  assert.ok(safe.bottom > safe.top && safe.right > safe.left, 'Reels UI is bottom + right');
  const s = resolveCaptionSpec({ aspect: '1:1' }, { width: 540, height: 540 });
  assert.equal(s.fontPx, Math.round(PRESETS.pop.fontSize * 0.5));
});

test('resolver: old style ids map to presets; unknown → pop', () => {
  assert.equal(presetIdFor('bold_pop'), 'pop');
  assert.equal(presetIdFor('clean_line'), 'minimal');
  assert.equal(presetIdFor('KARAOKE'), 'karaoke');
  assert.equal(presetIdFor('nope'), 'pop');
  assert.equal(presetIdFor(undefined), 'pop');
  assert.equal(presetIdFor('Pop__Sunset'), 'pop__sunset');
  assert.equal(presetIdFor('pop__classic'), 'pop');
  assert.equal(presetIdFor('pop__nope'), 'pop');
  assert.equal(presetIdFor('boxed'), 'boxed_bold');
});

test('catalog: 22 families x 10 looks, unique ids, every look recolours from tokens', () => {
  assert.equal(FAMILY_IDS.length, 22);
  assert.equal(LOOK_IDS.length, 10);
  assert.equal(PRESET_IDS.length, 220);
  assert.equal(new Set(PRESET_IDS).size, 220);
  for (const id of PRESET_IDS) {
    const p = parseStyleId(id);
    assert.ok(p, id);
    const preset = getPreset(id);
    assert.equal(preset.id, id);
    assert.equal(preset.family, p!.family);
    if (p!.look !== 'classic') assert.equal(preset.colors?.active, CAPTION_LOOKS[p!.look].active, id);
  }
  assert.equal(getPreset('pop'), PRESETS.pop);
  assert.equal(parseStyleId('pop__sunset__x'), null);
  assert.equal(parseStyleId('nope'), null);
});

test('resolver: page holds until the next one across short gaps, lingers at the end', () => {
  const s = resolveCaptionSpec({
    aspect: '9:16',
    captions: { styleId: 'pop', words: [w('One.', 0, 400), w('Two.', 600, 900)] },
  });
  assert.equal(s.pages.length, 2);
  assert.equal(s.pages[0].endMs, 600);
  assert.equal(s.pages[1].endMs, 900 + 450);
  assert.equal(s.durationMs, 1350);
});

test('resolver: duration covers overlays; overlays clamp and validate', () => {
  const s = resolveCaptionSpec({
    aspect: '9:16',
    captions: { styleId: 'pop', words: [w('Hi', 0, 300)] },
    overlays: [
      { kind: 'cta', atMs: 4000, durMs: 3000, props: { title: 'Visit us', button: 'Call now' } },
      { kind: 'lower_third', atMs: 0, durMs: 2000, props: {} },
      { kind: 'bogus' as never, atMs: 0, durMs: 100 },
    ],
  });
  assert.equal(s.durationMs, 7000);
  assert.deepEqual(s.overlays.map((o) => o.kind), ['cta'], 'lower third without a title and unknown kinds are dropped');
});

test('resolver: polish toggles switch overlays and cues off', () => {
  const t = demoTimeline('hormozi');
  const on = resolveCaptionSpec(t);
  assert.ok(on.zoomCues.length > 0);
  assert.equal(on.sfxCues.length, 0, 'sfx defaults off');
  t.captions!.options = { polish: { punchIn: false, lowerThirds: false, ctaCard: false, sfx: true } };
  const off = resolveCaptionSpec(t);
  assert.equal(off.zoomCues.length, 0);
  assert.ok(off.overlays.every((o) => o.kind !== 'lower_third' && o.kind !== 'cta' && o.kind !== 'logo'));
  assert.ok(off.sfxCues.length > 0 && off.sfxCues.every((c) => c.name === 'pop'));
});

test('planZooms: one per page, with a cooldown', () => {
  const s = resolveCaptionSpec(demoTimeline('pop'));
  const cues = planZooms(s.pages, 1.1);
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].atMs - cues[i - 1].atMs >= 1400);
  assert.ok(cues.every((c) => c.durMs >= 420 && c.durMs <= 900 && c.scale === 1.1));
});

test('emoji only on emoji preset emphasis words', () => {
  const e = resolveCaptionSpec(demoTimeline('emoji_emphasis'));
  const words = e.pages.flatMap((p) => p.lines.flatMap((l) => l.words));
  assert.ok(words.some((x) => x.emoji));
  assert.ok(words.filter((x) => x.emoji).every((x) => x.emphasis));
  const p = resolveCaptionSpec(demoTimeline('pop'));
  assert.ok(p.pages.flatMap((x) => x.lines.flatMap((l) => l.words)).every((x) => !x.emoji));
});

// ------------------------------------------------------------------ safety helpers

test('safeColor / withAlpha / safeImageSrc', () => {
  const mixedCase = VIDEO.captionHot.toLowerCase().replace(/^#f/, '#F');
  assert.equal(safeColor(mixedCase, 'x'), mixedCase);
  assert.equal(safeColor('red; background:url(x)', 'x'), 'x');
  assert.equal(withAlpha(VIDEO.captionStroke, 0.5), `${VIDEO.captionStroke}80`);
  assert.equal(safeImageSrc('javascript:alert(1)'), undefined);
  assert.equal(safeImageSrc('logo.png'), 'logo.png');
  assert.equal(safeImageSrc('../etc/passwd.png'), undefined);
  assert.ok(safeImageSrc('data:image/png;base64,iVBORw0KGgo='));
});
