import {
  parseAvatarClipInput,
  sceneTimes,
  scenesForLines,
  spokenLines,
} from './studio-avatar-clip.util.js';
import { joinScenesArgs } from './studio-avatar-scenes.ffmpeg.js';

const studio = (lines: number, stockId = 'aarav') => ({ lines, source: 'studio' as const, lookId: null, stockId, backgroundId: 'studio' });

describe('avatar scenes (more than one avatar)', () => {
  it('reads scenes and keeps one presenter as a normal clip', () => {
    const two = parseAvatarClipInput({
      source: 'studio',
      stockId: 'aarav',
      scenes: [
        { lines: 2, source: 'studio', stockId: 'aarav' },
        { lines: 1, source: 'heygen', lookId: 'look_123' },
      ],
    });
    expect(two.ok && two.value.scenes?.map((s) => [s.lines, s.source])).toEqual([[2, 'studio'], [1, 'heygen']]);
    const same = parseAvatarClipInput({ source: 'studio', scenes: [{ lines: 2, source: 'studio' }, { lines: 1, source: 'studio' }] });
    expect(same.ok && same.value.scenes).toBeNull();
    expect(parseAvatarClipInput({ source: 'studio', scenes: [{ lines: 0, source: 'studio' }] }).ok).toBe(false);
    expect(parseAvatarClipInput({ source: 'studio', scenes: [{ lines: 1, source: 'heygen' }] }).ok).toBe(false);
    expect(parseAvatarClipInput({ source: 'studio' }).ok && (parseAvatarClipInput({ source: 'studio' }) as { value: { scenes: unknown } }).value.scenes).toBeNull();
  });

  it('cuts the scenes to the lines a test clip speaks and joins equal neighbours', () => {
    const scenes = [studio(2), studio(2, 'meera'), studio(3)];
    expect(scenesForLines(scenes, 3).map((s) => [s.lines, s.stockId])).toEqual([[2, 'aarav'], [1, 'meera']]);
    expect(scenesForLines([studio(1), studio(1, 'meera'), studio(1)], 1).map((s) => s.lines)).toEqual([1]);
    expect(scenesForLines([studio(1), studio(2)], 3).map((s) => s.lines)).toEqual([3]);
  });

  it('puts scene borders in the pause before the matching spoken word', () => {
    const words = Array.from({ length: 6 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 800 }));
    const t = sceneTimes([2, 2, 2], [{ lines: 1 }, { lines: 2 }], words, 6000);
    expect(t).toEqual([
      { startMs: 0, endMs: 1900 },
      { startMs: 1900, endMs: 6000 },
    ]);
    // No word times: the length is shared by word count.
    expect(sceneTimes([1, 3], [{ lines: 1 }, { lines: 1 }], [], 4000)).toEqual([
      { startMs: 0, endMs: 1000 },
      { startMs: 1000, endMs: 4000 },
    ]);
  });

  it('counts only the spoken lines', () => {
    expect(spokenLines({ lines: [{ text: ' Hi  there ' }, { text: '' }, { text: 'Bye' }] })).toEqual(['Hi there', 'Bye']);
    expect(spokenLines(null)).toEqual([]);
  });

  it('joins the clips over the narration at the video size', () => {
    const args = joinScenesArgs([{ path: 'a.mp4', ms: 1500 }, { path: 'b.mp4', ms: 2000 }], 'v.mp3', { width: 1080, height: 1920 }, 'out.mp4');
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[0:v]scale=1080:1920');
    expect(graph).toContain('trim=duration=1.500');
    expect(graph).toContain('[v0][v1]concat=n=2:v=1:a=0[v]');
    expect(args).toContain('2:a:0');
    expect(args[args.length - 1]).toBe('out.mp4');
  });
});
