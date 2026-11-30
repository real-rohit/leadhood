import { autoScenesStale, keptAiExtras, scenesKey } from './studio-auto-scenes.util';
import type { StudioBrollSlot } from './studio.types';

const slots: StudioBrollSlot[] = [
  { id: 's1', lineId: 'l1', kind: 'ai_image', description: 'Marble on a phone' } as StudioBrollSlot,
  { id: 's2', lineId: 'l3', kind: 'ai_video', description: 'A glide through a home' } as StudioBrollSlot,
];
const written = (quality: string | null, skillIds: string[] = []) => ({
  brollSlots: slots,
  autoScenes: { quality, skillIds, slotsKey: scenesKey(slots) },
});

describe('autoScenesStale', () => {
  it('writes the AI scenes again when High quality or a skill is picked after them', () => {
    expect(autoScenesStale(written('medium'), { quality: 'high', skillIds: [] })).toBe(true);
    expect(autoScenesStale(written('medium'), { quality: 'medium', skillIds: ['k1'] })).toBe(true);
  });

  it('keeps them when nothing changed (e.g. the default quality saved again)', () => {
    expect(autoScenesStale(written('medium', ['a', 'b']), { quality: 'medium', skillIds: ['b', 'a'] })).toBe(false);
  });

  it("writes them again when the person's own request for the video changed", () => {
    const asked = { ...written('medium'), autoScenes: { ...written('medium').autoScenes, instructions: 'Festive look' } };
    expect(autoScenesStale(asked, { quality: 'medium', skillIds: [], instructions: 'Festive look ' })).toBe(false);
    expect(autoScenesStale(asked, { quality: 'medium', skillIds: [], instructions: 'Show our new tiles' })).toBe(true);
    // Scenes written before the request existed, and still no request: nothing to redo.
    expect(autoScenesStale(written('medium'), { quality: 'medium', skillIds: [], instructions: null })).toBe(false);
    expect(autoScenesStale(written('medium'), { quality: 'medium', skillIds: [], instructions: 'Add a sale card' })).toBe(true);
  });

  it('never rewrites scenes the person changed, or scenes the AI did not write', () => {
    const edited = { ...written('medium'), brollSlots: [{ ...slots[0], description: 'My own scene' }, slots[1]] };
    expect(autoScenesStale(edited, { quality: 'high', skillIds: [] })).toBe(false);
    expect(autoScenesStale({ brollSlots: slots }, { quality: 'high', skillIds: [] })).toBe(false);
    expect(autoScenesStale({ ...written('medium'), brollSlots: [] }, { quality: 'high', skillIds: [] })).toBe(false);
  });
});

describe('autoScenesStale with reference videos', () => {
  it('writes the scenes again when an analysed reference video is added or changes', () => {
    const w = written('high');
    expect(autoScenesStale(w, { quality: 'high', skillIds: [], referenceIds: ['ref-1'] })).toBe(true);
    const withRef = { ...w, autoScenes: { ...w.autoScenes, referenceIds: ['ref-1'] } };
    expect(autoScenesStale(withRef, { quality: 'high', skillIds: [], referenceIds: ['ref-1'] })).toBe(false);
    expect(autoScenesStale(withRef, { quality: 'high', skillIds: [], referenceIds: [] })).toBe(true);
    // Not checked when the caller does not say (old callers).
    expect(autoScenesStale(w, { quality: 'high', skillIds: [] })).toBe(false);
  });
});

describe('keptAiExtras', () => {
  it('keeps cards, notes and words of lines that still exist when the person saves the script', () => {
    const before = {
      titleCards: [{ lineId: 'l1', title: 'A' }, { lineId: 'l9', title: 'gone' }],
      stickyNotes: [{ lineId: 'l3', text: 'N', color: 'yellow' as const }],
      emphasisWords: ['sach'],
      autoScenes: { quality: 'high', skillIds: [], slotsKey: '0:0' },
    };
    const out = keptAiExtras(before, { lines: [{ id: 'l1', text: 'x', estSeconds: 1 }, { id: 'l3', text: 'y', estSeconds: 1 }] });
    expect(out.titleCards).toEqual([{ lineId: 'l1', title: 'A' }]);
    expect(out.stickyNotes).toEqual([{ lineId: 'l3', text: 'N', color: 'yellow' }]);
    expect(out.emphasisWords).toEqual(['sach']);
    expect(out.autoScenes?.quality).toBe('high');
    expect(keptAiExtras(null, { lines: [] })).toEqual({});
    expect(keptAiExtras({}, { lines: [] })).toEqual({});
  });
});
