import {
  MockAvatarSpeechProvider,
  alignmentToWords,
  cleanWordTimings,
  countSyllables,
  estimateWordTimings,
  synthBabbleWav,
} from './avatar-speech.util.js';

describe('avatar speech utils', () => {
  it('groups ElevenLabs character timestamps into words', () => {
    const text = 'Hi, marble!';
    const chars = [...text];
    const start = chars.map((_, i) => i * 0.1);
    const end = chars.map((_, i) => i * 0.1 + 0.1);
    const words = alignmentToWords({
      characters: chars,
      character_start_times_seconds: start,
      character_end_times_seconds: end,
    });
    expect(words).toEqual([
      { text: 'Hi,', startMs: 0, endMs: 300 },
      { text: 'marble!', startMs: 400, endMs: 1100 },
    ]);
  });

  it('ignores lone punctuation and mismatched arrays', () => {
    const words = alignmentToWords({
      characters: ['a', ' ', '-', ' ', 'b', 'c'],
      character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4],
      character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
    });
    expect(words.map((w) => w.text)).toEqual(['a', 'b']);
  });

  it('cleans provider timings: drops bad, sorts, removes overlap', () => {
    const out = cleanWordTimings([
      { text: 'two', startMs: 500, endMs: 900 },
      { text: 'one', startMs: 0, endMs: 600 },
      { text: '', startMs: 1000, endMs: 1100 },
      { text: 'bad', startMs: 1200, endMs: 1100 },
      { text: 'nan', startMs: Number.NaN, endMs: 1 },
    ]);
    expect(out).toEqual([
      { text: 'one', startMs: 0, endMs: 500 },
      { text: 'two', startMs: 500, endMs: 900 },
    ]);
  });

  it('estimates ordered timings with punctuation pauses', () => {
    const w = estimateWordTimings('One, two. Three');
    expect(w).toHaveLength(3);
    expect(w[1].startMs - w[0].endMs).toBeGreaterThan(150);
    expect(w[2].startMs - w[1].endMs).toBeGreaterThan(
      w[1].startMs - w[0].endMs,
    );
  });

  it('counts syllables for English and Hindi', () => {
    expect(countSyllables('marble')).toBe(2);
    expect(countSyllables('beautiful')).toBe(3);
    expect(countSyllables('नमस्ते')).toBeGreaterThanOrEqual(2);
  });

  it('writes a WAV sized to the duration', () => {
    const wav = synthBabbleWav(
      [{ text: 'hi', startMs: 0, endMs: 200 }],
      1000,
      8000,
    );
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.length).toBe(44 + 8000 * 2);
  });

  it('mock provider returns audio and timings, costs nothing', async () => {
    const r = await new MockAvatarSpeechProvider().getSpeech(
      'Namaste, yeh naya marble hai.',
      'mock-a',
    );
    expect(r.provider).toBe('mock');
    expect(r.words.length).toBe(5);
    expect(r.durationMs).toBeGreaterThan(r.words[4].endMs);
    expect(r.audio?.length).toBeGreaterThan(44);
  });
});
