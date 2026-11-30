import { snapWordsToSpeech, speechSpansFromSilences, type SpeechSpan } from './studio-takes.util';

// ffmpeg silencedetect output of a real 23.1 s take ("Profit 4X ka simple plan", 18 Nov 2026).
const STDERR = `
[silencedetect @ 0x1] silence_start: -0.000208333
[silencedetect @ 0x1] silence_end: 0.698708 | silence_duration: 0.698917
[silencedetect @ 0x1] silence_start: 0.708125
[silencedetect @ 0x1] silence_end: 1.18594 | silence_duration: 0.477812
[silencedetect @ 0x1] silence_start: 4.6271
[silencedetect @ 0x1] silence_end: 5.12988 | silence_duration: 0.502771
[silencedetect @ 0x1] silence_start: 5.1366
[silencedetect @ 0x1] silence_end: 5.46352 | silence_duration: 0.326917
[silencedetect @ 0x1] silence_start: 6.40842
[silencedetect @ 0x1] silence_end: 6.73392 | silence_duration: 0.3255
[silencedetect @ 0x1] silence_start: 7.0474
[silencedetect @ 0x1] silence_end: 7.58879 | silence_duration: 0.541396
[silencedetect @ 0x1] silence_start: 14.5766
[silencedetect @ 0x1] silence_end: 15.9897 | silence_duration: 1.41312
[silencedetect @ 0x1] silence_start: 17.2351
[silencedetect @ 0x1] silence_end: 17.6975 | silence_duration: 0.462333
[silencedetect @ 0x1] silence_start: 19.3863
[silencedetect @ 0x1] silence_end: 23.0595 | silence_duration: 3.67323
`;

const inSilence = (t: number, spans: SpeechSpan[]) => !spans.some((s) => t >= s.start - 0.05 && t <= s.end + 0.05);

describe('word times snapped to the real speech', () => {
  const spans = speechSpansFromSilences(STDERR, 23.1);

  it('reads the spoken stretches between the pauses', () => {
    expect(spans[0].start).toBeCloseTo(1.19, 1);
    expect(spans[spans.length - 1].end).toBeCloseTo(19.39, 1);
    expect(spans.some((s) => s.start < 15 && s.end > 15)).toBe(false); // 14.6–16.0 is a pause
  });

  it('spreads guessed times (42 words squeezed into 0–15.5 s) over the real 1.2–19.4 s speech', () => {
    const guessed = Array.from({ length: 42 }, (_, i) => ({ w: `w${i}`, start: (i * 15.5) / 42, end: ((i + 1) * 15.5) / 42 }));
    const out = snapWordsToSpeech(guessed, spans);
    expect(out).toHaveLength(42);
    expect(out[0].start).toBeGreaterThanOrEqual(1.1);
    expect(out[out.length - 1].end).toBeGreaterThan(18.8);
    expect(out[out.length - 1].end).toBeLessThanOrEqual(19.4);
    for (let i = 1; i < out.length; i++) expect(out[i].start).toBeGreaterThanOrEqual(out[i - 1].start);
    expect(out.filter((w) => inSilence((w.start + w.end) / 2, spans))).toHaveLength(0);
    expect(out.map((w) => w.w)).toEqual(guessed.map((w) => w.w));
  });

  it('keeps heard times that already fit the speech', () => {
    const good = [
      { w: 'a', start: 1.2, end: 2.0 }, { w: 'b', start: 2.1, end: 4.5 }, { w: 'c', start: 5.5, end: 6.3 },
      { w: 'd', start: 6.8, end: 7.0 }, { w: 'e', start: 7.6, end: 14.5 }, { w: 'f', start: 16.0, end: 17.2 },
      { w: 'g', start: 17.7, end: 19.3 },
    ];
    expect(snapWordsToSpeech(good, spans)).toEqual(good);
  });

  it('leaves words alone when no pauses could be read', () => {
    const words = [{ w: 'a', start: 0, end: 1 }, { w: 'b', start: 1, end: 2 }];
    expect(snapWordsToSpeech(words, [])).toEqual(words);
  });
});
