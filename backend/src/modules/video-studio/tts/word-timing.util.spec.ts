import { alignToHeard, parseSilences, pauseAlignedWordTimings } from './word-timing.util.js';

describe('caption word times without provider timings', () => {
  it('reads ffmpeg silencedetect output', () => {
    const log = '[silencedetect @ 0x1] silence_start: 0\n[silencedetect @ 0x1] silence_end: 0.4 | silence_duration: 0.4\n' +
      '[silencedetect @ 0x1] silence_start: 2.1\n[silencedetect @ 0x1] silence_end: 2.6 | silence_duration: 0.5\n';
    expect(parseSilences(log, 5000)).toEqual([
      { startMs: 0, endMs: 400 },
      { startMs: 2100, endMs: 2600 },
    ]);
  });

  it('puts phrase breaks on the real pauses and skips leading silence', () => {
    // "Hello there." spoken 0.4–2.1 s, pause 2.1–2.6, "How are you today?" 2.6–5.0.
    const words = pauseAlignedWordTimings('Hello there. How are you today?', 5000, [
      { startMs: 0, endMs: 400 },
      { startMs: 2100, endMs: 2600 },
    ]);
    expect(words.map((w) => w.text)).toEqual(['Hello', 'there.', 'How', 'are', 'you', 'today?']);
    expect(words[0].startMs).toBe(400);
    expect(words[1].endMs).toBe(2100);
    expect(words[2].startMs).toBe(2600);
    expect(words[5].endMs).toBe(5000);
  });

  it('spreads by length when there are no pauses', () => {
    const words = pauseAlignedWordTimings('a longerword', 1000, []);
    expect(words[0].endMs).toBeLessThan(words[1].endMs - words[1].startMs);
  });

  it('takes the times a transcription heard, keeping the script spelling, and fills gaps', () => {
    const script = pauseAlignedWordTimings('VentaIQ पर आज ही try कीजिए।', 3000, []);
    const heard = [
      { w: 'ventaiq', start: 0.2, end: 0.8 },
      { w: 'पर', start: 0.85, end: 1.0 },
      { w: 'ही', start: 1.5, end: 1.7 },
      { w: 'try', start: 1.8, end: 2.1 },
      { w: 'कीजिए', start: 2.2, end: 2.8 },
    ];
    const out = alignToHeard(script, heard, 3000)!;
    expect(out.map((w) => w.text)).toEqual(['VentaIQ', 'पर', 'आज', 'ही', 'try', 'कीजिए।']);
    expect(out[0]).toMatchObject({ startMs: 200, endMs: 800 });
    expect(out[2].startMs).toBeGreaterThanOrEqual(1000);
    expect(out[2].endMs).toBeLessThanOrEqual(1500);
    expect(out[5].startMs).toBe(2200);
  });

  it('gives up (keeps the estimate) when most words do not match', () => {
    const script = pauseAlignedWordTimings('one two three four', 2000, []);
    expect(alignToHeard(script, [{ w: 'zzz', start: 0, end: 1 }], 2000)).toBeNull();
  });

  it('does not trust heard times too short to say the word (end-of-audio glitch)', () => {
    const text = 'अब अपने product की रील आप खुद बना सकते हैं। VentaIQ पर आज ही free में try कीजिए।';
    const script = pauseAlignedWordTimings(text, 6000, []);
    const heard = [
      { w: 'अब', start: 0.0, end: 0.15 },
      { w: 'अपने', start: 0.15, end: 0.35 },
      { w: 'product', start: 0.35, end: 0.6 },
      { w: 'की', start: 0.6, end: 0.7 },
      { w: 'रील', start: 0.7, end: 0.85 },
      { w: 'आप', start: 0.85, end: 0.95 },
      { w: 'खुद', start: 0.95, end: 1.1 },
      { w: 'बना', start: 1.1, end: 1.25 },
      { w: 'सकते', start: 1.25, end: 1.4 },
      { w: 'हैं', start: 1.4, end: 1.5 },
      { w: 'VentaIQ', start: 1.9, end: 1.95 },
      { w: 'पर', start: 1.96, end: 1.97 },
      { w: 'आज', start: 1.97, end: 1.98 },
      { w: 'ही', start: 1.98, end: 1.99 },
      { w: 'free', start: 1.99, end: 2.0 },
      { w: 'में', start: 2.0, end: 2.01 },
      { w: 'try', start: 2.01, end: 2.02 },
      { w: 'कीजिए', start: 2.02, end: 2.03 },
    ];
    const out = alignToHeard(script, heard, 6000)!;
    const last = out.slice(10);
    expect(last[0].startMs).toBeGreaterThanOrEqual(1500);
    expect(last[last.length - 1].endMs).toBe(6000);
    // Spread over the rest of the audio, not crammed into 0.1 s.
    expect(last[last.length - 1].endMs - last[0].startMs).toBeGreaterThan(3000);
  });
});
