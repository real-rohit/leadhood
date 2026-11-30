/**
 * Avatar mode core: viseme timing, lip-sync sampling, blinks, gestures, layout and Timeline v1.
 * Run: npm run test:avatar   (from frontend/)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { wordToVisemes } from '../core/visemes';
import {
  BLEND_MS,
  MIN_VISEME_MS,
  buildVisemeTrack,
  envelopeFromSamples,
  mouthFromVisemes,
  sampleEnvelope,
  sampleVisemes,
} from '../core/schedule';
import {
  BLINK_MAX_GAP_MS,
  BLINK_MIN_GAP_MS,
  MAX_HEAD_YAW,
  blinkAmount,
  buildBlinks,
  buildGestures,
  gestureEnvelope,
  headPose,
} from '../core/motion';
import { TAIL_MS, buildPerformance, frameAt } from '../core/performance';
import { outputSize, presenterLayout } from '../core/layout';
import { appendAvatarTake, buildAvatarTimeline, snapToFrame } from '../core/timeline';
import { MockSpeechProvider, countSyllables, encodeWav, estimateWordTimings } from '../core/speech';
import type { WordTiming } from '../core/types';

const vis = (w: string) => wordToVisemes(w).map((u) => u.viseme);
const sum = (o: Record<string, number | undefined>) => Object.values(o).reduce<number>((a, b) => a + (b ?? 0), 0);

describe('text to visemes', () => {
  it('maps English letters and digraphs', () => {
    assert.deepEqual(vis('marble'), ['PP', 'aa', 'RR', 'PP', 'nn']);
    assert.deepEqual(vis('the'), ['TH', 'E']);
    assert.deepEqual(vis('shop'), ['CH', 'O', 'PP']);
    assert.deepEqual(vis('stone'), ['SS', 'DD', 'O', 'nn']); // silent final e
    assert.deepEqual(vis('city'), ['SS', 'I', 'DD', 'I']); // soft c, y as vowel
  });

  it('handles romanised Hinglish', () => {
    assert.deepEqual(vis('dekhiye'), ['DD', 'E', 'kk', 'I', 'I', 'E']);
    assert.deepEqual(vis('bahut'), ['PP', 'aa', 'U', 'DD']);
  });

  it('handles Devanagari with inherent vowel and schwa drop', () => {
    // मार्बल: म + ा, र + ्, ब (inherent a), ल (last: schwa dropped)
    assert.deepEqual(vis('मार्बल'), ['PP', 'aa', 'RR', 'PP', 'aa', 'nn']);
    // पत्थर: प (a), त + ्, थ (a), र (dropped)
    assert.deepEqual(vis('पत्थर'), ['PP', 'aa', 'DD', 'DD', 'aa', 'RR']);
    // ज़ (with nukta) is "z", not "j"; ड़ is a flap r
    assert.equal(vis('ज़रा')[0], 'SS');
    assert.equal(vis('बड़ा')[2], 'RR');
  });

  it('speaks digits', () => {
    assert.ok(vis('2026').length >= 4);
  });
});

describe('viseme track', () => {
  const words: WordTiming[] = [
    { text: 'Italian', startMs: 100, endMs: 600 },
    { text: 'marble', startMs: 650, endMs: 1050 },
  ];
  const track = buildVisemeTrack(words);

  it('stays inside each word and is in order without overlaps', () => {
    for (let i = 0; i < track.length; i += 1) {
      const k = track[i];
      assert.ok(k.endMs > k.startMs, 'positive length');
      if (i > 0) assert.ok(k.startMs >= track[i - 1].endMs - 0.001, 'no overlap');
      assert.ok(words.some((w) => k.startMs >= w.startMs - 0.001 && k.endMs <= w.endMs + 0.001), 'inside a word');
    }
    assert.equal(track[0].startMs, 100);
    assert.equal(track[track.length - 1].endMs, 1050);
  });

  it('gives vowels more time than consonants', () => {
    const k = buildVisemeTrack([{ text: 'pa', startMs: 0, endMs: 1000 }]);
    assert.deepEqual(k.map((x) => x.viseme), ['PP', 'aa']);
    assert.ok(k[1].endMs - k[1].startMs > k[0].endMs - k[0].startMs);
  });

  it('drops consonants (never vowels) when a word is too short to show them all', () => {
    const k = buildVisemeTrack([{ text: 'strengths', startMs: 0, endMs: 100 }]);
    assert.ok(k.length <= Math.floor(100 / MIN_VISEME_MS));
    assert.ok(k.some((x) => x.viseme === 'E'));
  });

  it('merges repeated visemes', () => {
    const k = buildVisemeTrack([{ text: 'mama', startMs: 0, endMs: 400 }]);
    for (let i = 1; i < k.length; i += 1) assert.notEqual(k[i].viseme, k[i - 1].viseme);
  });
});

describe('lip-sync sampling', () => {
  const track = buildVisemeTrack([
    { text: 'ma', startMs: 0, endMs: 400 },
    { text: 'oo', startMs: 1000, endMs: 1400 },
  ]);

  it('weights never exceed 1 and silence is closed', () => {
    for (let t = -100; t < 1600; t += 7) assert.ok(sum(sampleVisemes(track, t)) <= 1.000001, `t=${t}`);
    assert.equal(sum(sampleVisemes(track, 700)), 0);
    assert.equal(mouthFromVisemes(sampleVisemes(track, 700)).open, 0);
  });

  it('holds the current viseme mid-key and crossfades at the boundary', () => {
    const aa = track.find((k) => k.viseme === 'aa')!;
    const mid = (aa.startMs + aa.endMs) / 2;
    assert.equal(sampleVisemes(track, mid).aa, 1);
    const pp = track.find((k) => k.viseme === 'PP')!;
    const atBoundary = sampleVisemes(track, pp.endMs - 1);
    assert.ok((atBoundary.PP ?? 0) > 0 && (atBoundary.aa ?? 0) > 0, 'both shapes at the boundary');
  });

  it('eases out into silence within the blend time', () => {
    assert.ok((sampleVisemes(track, 400 + BLEND_MS / 4).aa ?? 0) > 0);
    assert.equal(sum(sampleVisemes(track, 400 + BLEND_MS)), 0);
  });

  it('mouth opens on "aa" and closes on "PP"', () => {
    const aa = track.find((k) => k.viseme === 'aa')!;
    const open = mouthFromVisemes(sampleVisemes(track, (aa.startMs + aa.endMs) / 2));
    assert.ok(open.open > 0.7);
    const closed = mouthFromVisemes({ PP: 1 });
    assert.equal(closed.closed, 1);
    assert.equal(closed.open, 0);
  });

  it('energy envelope fallback follows loudness', () => {
    const sr = 1000;
    const s = new Float32Array(1000);
    for (let i = 200; i < 500; i += 1) s[i] = Math.sin(i);
    const env = envelopeFromSamples(s, sr, 10);
    assert.equal(env.length, 100);
    assert.equal(sampleEnvelope(env, 10, 50), 0);
    assert.ok(sampleEnvelope(env, 10, 350) > 0.8);
    assert.equal(sampleEnvelope(env, 10, 800), 0);
  });
});

describe('blinks, head and gestures', () => {
  it('blinks are seeded, spaced naturally and short', () => {
    const a = buildBlinks(30000, 42);
    assert.deepEqual(a, buildBlinks(30000, 42));
    assert.notDeepEqual(a, buildBlinks(30000, 43));
    assert.ok(a.length >= 5 && a.length <= 14, `${a.length} blinks in 30 s`);
    const singles = a.filter((b, i) => i === 0 || b.startMs - a[i - 1].startMs > 1000);
    for (let i = 1; i < singles.length; i += 1) {
      const gap = singles[i].startMs - singles[i - 1].startMs;
      assert.ok(gap >= BLINK_MIN_GAP_MS && gap <= BLINK_MAX_GAP_MS + 500, `gap ${gap}`);
    }
    for (const b of a) assert.ok(b.durationMs >= 100 && b.durationMs <= 180);
  });

  it('a blink closes fully and reopens', () => {
    const b = [{ startMs: 1000, durationMs: 150 }];
    assert.equal(blinkAmount(b, 990), 0);
    assert.ok(Math.abs(blinkAmount(b, 1060) - 1) < 1e-9);
    assert.equal(blinkAmount(b, 1151), 0);
  });

  it('gesture envelope eases in and out', () => {
    assert.equal(gestureEnvelope(0), 0);
    assert.equal(gestureEnvelope(0.5), 1);
    assert.equal(gestureEnvelope(1), 0);
    assert.ok(gestureEnvelope(0.1) < gestureEnvelope(0.2));
  });

  it('script cues make the right gestures', () => {
    const words = estimateWordTimings('Hello friends, dekhiye this beautiful Italian marble. Do you like it?');
    const g = buildGestures(words, 10000, 1);
    const kinds = new Set(g.map((x) => x.kind));
    for (const k of ['wave', 'tilt', 'point', 'nod', 'browRaise', 'open'] as const) assert.ok(kinds.has(k), k);
    for (let i = 1; i < g.length; i += 1) assert.ok(g[i].startMs >= g[i - 1].startMs);
    for (const e of g) assert.ok(e.startMs >= 0 && e.endMs <= 10000);
  });

  it('head motion stays small and smooth', () => {
    let prev = headPose(0, 7, true, []);
    for (let t = 33; t < 20000; t += 33) {
      const p = headPose(t, 7, true, []);
      assert.ok(Math.abs(p.yaw) <= MAX_HEAD_YAW && Math.abs(p.pitch) < 0.2 && Math.abs(p.roll) < 0.15);
      assert.ok(Math.abs(p.yaw - prev.yaw) < 0.01, 'no jumps between frames');
      prev = p;
    }
  });
});

describe('performance', () => {
  it('builds from speech and renders a frame at any time', async () => {
    const speech = await new MockSpeechProvider({ withAudio: false }).getSpeech('Namaste! Yeh hai hamara naya marble.', 'v1');
    const perf = buildPerformance(speech, { seed: 5 });
    const last = speech.words[speech.words.length - 1];
    assert.ok(perf.durationMs >= last.endMs + TAIL_MS);
    assert.ok(perf.visemes.length > 10);
    const f = frameAt(perf, (speech.words[1].startMs + speech.words[1].endMs) / 2);
    assert.equal(f.speaking, true);
    const after = frameAt(perf, perf.durationMs);
    assert.equal(after.speaking, false);
    assert.ok(after.smile > f.smile);
    assert.deepEqual(frameAt(perf, 1234), frameAt(perf, 1234), 'deterministic');
    assert.deepEqual(frameAt(perf, -50).tMs, 0);
  });

  it('prefers visemes given by the TTS', () => {
    const perf = buildPerformance({
      durationMs: 1000,
      words: [{ text: 'hi', startMs: 0, endMs: 500 }],
      visemes: [{ viseme: 'O', startMs: 0, endMs: 500 }],
    });
    assert.deepEqual(perf.visemes.map((v) => v.viseme), ['O']);
  });

  it('uses the energy envelope when there are no words', () => {
    const perf = buildPerformance({ durationMs: 1000, words: [] }, { envelope: [0, 1, 1, 0], envelopeStepMs: 250 });
    assert.ok(frameAt(perf, 375).mouth.open > 0.5);
  });
});

describe('speech mock', () => {
  it('estimates timings in order with pauses after punctuation', () => {
    const w = estimateWordTimings('One, two. Three');
    assert.equal(w.length, 3);
    assert.ok(w[1].startMs - w[0].endMs > 150);
    assert.ok(w[2].startMs - w[1].endMs > w[1].startMs - w[0].endMs);
    for (let i = 1; i < w.length; i += 1) assert.ok(w[i].startMs >= w[i - 1].endMs);
  });

  it('a 150 wpm script lasts about the right time', () => {
    const text = Array.from({ length: 150 }, () => 'marble').join(' ');
    const w = estimateWordTimings(text, { wpm: 150 });
    const ms = w[w.length - 1].endMs;
    assert.ok(ms > 50000 && ms < 70000, `${ms}`);
  });

  it('counts syllables', () => {
    assert.equal(countSyllables('marble'), 2);
    assert.equal(countSyllables('beautiful'), 3);
    assert.ok(countSyllables('नमस्ते') >= 2);
  });

  it('writes a valid WAV header', () => {
    const wav = encodeWav(new Float32Array(100), 22050);
    assert.equal(new TextDecoder().decode(wav.slice(0, 4)), 'RIFF');
    assert.equal(wav.length, 44 + 200);
  });

  it('mock returns audio sized to the duration', async () => {
    const r = await new MockSpeechProvider().getSpeech('Hello there', 'voice');
    assert.ok(r.audio && r.audio.size > 44);
    assert.equal(r.provider, 'mock');
  });
});

describe('layout and Timeline v1', () => {
  it('sizes per aspect', () => {
    assert.deepEqual(outputSize('9:16'), { width: 720, height: 1280 });
    assert.deepEqual(outputSize('16:9', 'fullhd'), { width: 1920, height: 1080 });
    assert.deepEqual(outputSize('1:1'), { width: 720, height: 720 });
  });

  it('face box is inside the frame for every aspect', () => {
    for (const a of ['9:16', '1:1', '16:9'] as const) {
      const { width, height } = outputSize(a);
      const { faceBox: f } = presenterLayout(a, width, height);
      assert.ok(f.x >= 0 && f.y >= 0 && f.x + f.w <= 1 && f.y + f.h <= 1 && f.w > 0.1 && f.h > 0.1, a);
    }
  });

  it('builds an A-roll entry with takeKey and frame-snapped times', () => {
    const tl = buildAvatarTimeline({
      takeKey: 'products/org/video-studio/avatar-takes/a.webm',
      durationMs: 3010,
      aspect: '9:16',
      words: [{ text: 'Hi', startMs: 101, endMs: 400 }],
      faceBox: { x: 0.3, y: 0.2, w: 0.4, h: 0.3 },
    });
    assert.equal(tl.version, 1);
    assert.equal(tl.fps, 30);
    assert.equal(tl.aroll.length, 1);
    assert.equal(tl.aroll[0].takeKey, 'products/org/video-studio/avatar-takes/a.webm');
    assert.equal(tl.aroll[0].srcInMs, 0);
    assert.equal(tl.aroll[0].srcOutMs, snapToFrame(3010));
    assert.equal(tl.captions?.words[0].startMs, 100);
    assert.deepEqual(tl.broll, []);
    assert.deepEqual(tl.overlays, []);
  });

  it('appends a second take after the first, shifting its captions', () => {
    const tl = buildAvatarTimeline({ takeKey: 'a', durationMs: 2000, aspect: '1:1', words: [] });
    const two = appendAvatarTake(tl, { takeKey: 'b', durationMs: 1000, words: [{ text: 'next', startMs: 0, endMs: 300 }] });
    assert.equal(two.aroll[1].atMs, 2000);
    assert.equal(two.captions?.words[0].startMs, 2000);
  });

  it('snaps to the 30 fps grid', () => {
    assert.equal(snapToFrame(0), 0);
    assert.equal(snapToFrame(1000), 1000);
    assert.equal(snapToFrame(50), 67);
  });
});
