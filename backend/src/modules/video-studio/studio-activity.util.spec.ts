import { buildActivityFeed, musicName, nextActivityMark, type StudioActivityMark } from './studio-activity.util.js';

const at = (s: number) => new Date(Date.UTC(2026, 10, 20, 12, 0, s));

describe('studio activity feed', () => {
  it('notes a new step once, ignores repeats, and starts fresh on a new AI edit', () => {
    const first = nextActivityMark(null, { status: 'processing', stage: 'narrate', progress: 0 }, at(0));
    expect(first?.reset).toBe(false);
    expect(nextActivityMark(first!.mark, { status: 'processing', stage: 'narrate', progress: 4 }, at(2))).toBeNull();
    const cut = nextActivityMark(first!.mark, { status: 'processing', stage: 'cut', progress: 30 }, at(5));
    expect(cut?.mark.stage).toBe('cut');
    const done = nextActivityMark(cut!.mark, { status: 'editing', stage: null, progress: 100 }, at(9));
    expect(done?.mark.status).toBe('editing');
    // The render after the edit carries on in the same feed; a new edit starts a fresh one.
    expect(nextActivityMark(done!.mark, { status: 'rendering', stage: 'preparing', progress: 0 }, at(10))?.reset).toBe(false);
    expect(nextActivityMark(done!.mark, { status: 'processing', stage: 'narrate', progress: 0 }, at(10))?.reset).toBe(true);
    // A plain save (no run before it) is not news.
    expect(nextActivityMark(null, { status: 'editing', stage: null, progress: 100 }, at(0))).toBeNull();
    expect(nextActivityMark(done!.mark, { status: 'editing', stage: 'x', progress: 100 }, at(12))).toBeNull();
  });

  it('lists steps with their time, the clips of this run with thumbnails, then done', () => {
    const marks: StudioActivityMark[] = [
      { at: at(0).toISOString(), status: 'processing', stage: 'narrate', pct: 0 },
      { at: at(20).toISOString(), status: 'processing', stage: 'generate', pct: 50 },
      { at: at(80).toISOString(), status: 'processing', stage: 'timeline', pct: 95 },
      { at: at(85).toISOString(), status: 'rendering', stage: 'rendering', pct: 10 },
    ];
    const items = buildActivityFeed({
      marks,
      assets: [
        { id: 'a', kind: 'ai_video', status: 'ready', prompt: 'Marble slab close-up', error: null, createdAt: at(21), updatedAt: at(60), previewUrl: 'https://x/a.mp4' },
        { id: 'old', kind: 'ai_image', status: 'ready', prompt: null, error: null, createdAt: at(-900), updatedAt: at(-800), previewUrl: 'https://x/old.png' },
        { id: 'p', kind: 'ai_image', status: 'generating', prompt: 'Office', error: null, createdAt: at(30), updatedAt: at(30), previewUrl: null },
      ],
      background: { url: 'https://x/bg.png', kind: 'image', at: at(1) },
      music: { name: 'calm piano' },
      now: at(100),
    });
    expect(items.map((i) => i.id)).toEqual(['step-0', 'background', 'step-1', 'asset-p', 'asset-a', 'step-2', 'music', 'step-3']);
    expect(items[0].durationSec).toBe(20);
    expect(items.find((i) => i.id === 'asset-a')).toMatchObject({ kind: 'clip', durationSec: 39, thumbUrl: 'https://x/a.mp4', state: 'done' });
    expect(items.find((i) => i.id === 'asset-p')).toMatchObject({ kind: 'picture', state: 'running', thumbUrl: null });
    expect(items[items.length - 1]).toMatchObject({ key: 'rendering', state: 'running', durationSec: 15 });
  });

  it('ends with the error of a failed run', () => {
    const items = buildActivityFeed({
      marks: [
        { at: at(0).toISOString(), status: 'processing', stage: 'proxy', pct: 0 },
        { at: at(30).toISOString(), status: 'failed', stage: null, pct: 20 },
      ],
      assets: [],
      error: 'The takes could not be read.',
      now: at(40),
    });
    expect(items.map((i) => [i.kind, i.state, i.durationSec])).toEqual([
      ['step', 'done', 30],
      ['failed', 'failed', 30],
    ]);
    expect(items[1].note).toBe('The takes could not be read.');
  });

  it('names the music from its file', () => {
    expect(musicName('library/music/calm-piano_01.mp3')).toBe('calm piano 01');
  });
});
