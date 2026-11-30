import { parseAvatarClipInput, trimScriptForTest } from './studio-avatar-clip.util';

describe('avatar test clip', () => {
  it('takes 5 or 10 seconds only', () => {
    const ok = parseAvatarClipInput({ source: 'studio', stockId: 'aarav', testSeconds: 10 });
    expect(ok.ok && ok.value.testSeconds).toBe(10);
    const full = parseAvatarClipInput({ source: 'studio', stockId: 'aarav' });
    expect(full.ok && full.value.testSeconds).toBeNull();
    expect(parseAvatarClipInput({ source: 'studio', testSeconds: 30 }).ok).toBe(false);
  });

  it('cuts the script to its first seconds of speech, in whole words', () => {
    const script = {
      lines: [
        { id: 'l1', text: 'one two three four five six seven eight' },
        { id: 'l2', text: 'nine ten eleven twelve thirteen fourteen fifteen' },
        { id: 'l3', text: 'never spoken in a five second test' },
      ],
    };
    const cut = trimScriptForTest(script, 5);
    const words = cut.lines!.flatMap((l) => l.text.split(' '));
    expect(words).toHaveLength(13);
    expect(cut.lines!.map((l) => l.id)).toEqual(['l1', 'l2']);
    expect(trimScriptForTest(null, 5)).toBeNull();
  });
});
