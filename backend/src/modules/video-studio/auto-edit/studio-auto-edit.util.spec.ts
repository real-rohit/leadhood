import {
  autoEditCostLines,
  autoEditStateOf,
  autoEditSummary,
  backgroundBudgetUsd,
  brandKey,
  brandMismatch,
  skillThemeHint,
} from './studio-auto-edit.util';

const edit = {
  provider: 'tier',
  model: 'x',
  aiVideoUsd: 0,
  imageUsd: 0.24,
  ttsUsd: 0,
  ttsChars: 0,
  totalUsd: 0.24,
  aiVideoClips: 0,
  aiImages: 6,
  capUsd: 2,
  withinCap: true,
  notes: [],
} as never;

describe('studio auto edit util', () => {
  it('one list of every part, free parts at 0, and the total', () => {
    const out = autoEditCostLines(edit, {
      lines: [
        { item: 'matting', usd: 0.28, seconds: 28 },
        { item: 'ai_background', usd: 0.04 },
        { item: 'polish', usd: 0.01 },
      ],
      totalUsd: 0.33,
      dryRun: false,
    });
    expect(out.lines.map((l) => l.item)).toEqual(['background_cutout', 'ai_background', 'background_polish', 'ai_images', 'ai_video', 'free_parts']);
    expect(out.lines[0].count).toBe(28);
    expect(out.lines.find((l) => l.item === 'free_parts')!.usd).toBe(0);
    expect(out).toMatchObject({ editUsd: 0.24, backgroundUsd: 0.33, totalUsd: 0.57 });
  });

  it('no background: only the edit', () => {
    expect(autoEditCostLines(edit, null)).toMatchObject({ backgroundUsd: 0, totalUsd: 0.24 });
  });

  it('the background budget is what the yes leaves after the edit, never negative', () => {
    expect(backgroundBudgetUsd({ confirmedUsd: 0.6, editUsd: 0.24 })).toBe(0.36);
    expect(backgroundBudgetUsd({ confirmedUsd: 0.1, editUsd: 0.24 })).toBe(0);
  });

  it('reads the chain state from timelineMeta', () => {
    expect(autoEditStateOf({ autoEdit: { skillId: 'a', stage: 'edit' } })!.stage).toBe('edit');
    expect(autoEditStateOf({ autoEdit: { skillId: 'a', stage: 'weird' } })!.stage).toBe('upload');
    expect(autoEditStateOf({})).toBeNull();
    expect(autoEditStateOf(null)).toBeNull();
  });

  it('brand mismatch: another org of the person named more than the active one', () => {
    const active = { id: '1', name: 'Stone eXpert' };
    const others = [{ id: '2', name: 'Leadhood' }, { id: '3', name: 'Aditya Mill Colony' }];
    expect(brandMismatch('Leadhood se aapke leads kabhi miss nahi honge. Leadhood try karo', active, others)).toEqual({ id: '2', name: 'Leadhood', mentions: 2 });
    // The active brand named as often: no warning.
    expect(brandMismatch('Stone Expert aur Leadhood', active, others)).toBeNull();
    expect(brandMismatch('Italian marble ka naya stock aa gaya', active, others)).toBeNull();
    // A multi-word name matches with or without spaces.
    expect(brandMismatch('aditya mill colony ke liye', active, others)!.id).toBe('3');
    // One-word names match whole words only.
    expect(brandMismatch('ventaiqpro is different', active, others)).toBeNull();
    expect(brandKey('Stone eXpert')).toBe('stoneexpert');
  });

  it('what the AI did, by second', () => {
    const out = autoEditSummary({
      broll: [
        { kind: 'product_photo', atMs: 3000, durMs: 4000, prompt: 'confused manager' },
        { kind: 'ai_image', atMs: 7000, durMs: 3000 },
      ],
      overlays: [{ kind: 'cta', atMs: 24000, durMs: 4000, props: { text: 'Call now' } }, { kind: 'text', atMs: 0, durMs: 3000, props: { text: 'Hook' } }],
    });
    expect(out.map((i) => [i.fromSec, i.toSec, i.kind])).toEqual([
      [0, 3, 'text'],
      [3, 7, 'photo'],
      [7, 10, 'ai_image'],
      [24, 28, 'cta'],
    ]);
    expect(out[1].label).toBe('confused manager');
    expect(autoEditSummary(null)).toEqual([]);
  });

  it("keeps the skill's theme lines and its table", () => {
    const hint = skillThemeHint(
      ['# Perfect Edit', 'Cut every retake.', '## Industry theme map', '| Industry | Background | Palette |', '|---|---|---|', '| Construction | site office | amber |', '', 'Captions are karaoke.'].join('\n'),
    );
    expect(hint).toContain('Industry theme map');
    expect(hint).toContain('| Construction | site office | amber |');
    expect(hint).not.toContain('karaoke');
    expect(hint).not.toContain('retake');
  });
});
