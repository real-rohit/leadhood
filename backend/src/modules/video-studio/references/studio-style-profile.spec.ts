import {
  buildReferenceStats,
  parseLoudness,
  parseSceneCuts,
  parseSilence,
  shotStats,
  shotsFromCuts,
} from './studio-reference-stats.util.js';
import {
  NEVER_COPY_RULE,
  buildStyleProfile,
  claudeProfilePrompt,
  pacingLabel,
  snapToCuts,
} from './studio-style-profile.util.js';

const showinfo = (times: number[]) =>
  times
    .map((t) => `[Parsed_showinfo_1 @ 0x55] n:   0 pts:  12345 pts_time:${t}  duration_time:0.033 fmt:yuv420p`)
    .join('\n');

const AUDIO = `
[silencedetect @ 0x1] silence_start: 0
[silencedetect @ 0x1] silence_end: 0.6 | silence_duration: 0.6
[silencedetect @ 0x1] silence_start: 14.2
[Parsed_ebur128_0 @ 0x2] Summary:

  Integrated loudness:
    I:         -13.8 LUFS
    Threshold: -24.0 LUFS

  Loudness range:
    LRA:         5.4 LU
`;

function stats() {
  return buildReferenceStats({
    durationMs: 15000,
    width: 1080,
    height: 1920,
    hasAudio: true,
    sceneStderr: showinfo([1.2, 1.3, 2.4, 4.0, 6.5, 9.0, 12.1]),
    audioStderr: AUDIO,
    beats: { bpm: 120, confidence: 0.8, beatsMs: [1200, 2400, 4000, 6500, 9000, 12000] },
  });
}

describe('reference stats (ffmpeg numbers)', () => {
  it('reads cuts and merges cuts closer than 250 ms', () => {
    expect(parseSceneCuts(showinfo([1.2, 1.3, 2.4, 0.05, 14.95]), 15000)).toEqual([1200, 2400]);
  });

  it('builds shots and their stats', () => {
    const shots = shotsFromCuts([3000, 5000], 10000);
    expect(shots).toEqual([
      { startMs: 0, endMs: 3000 },
      { startMs: 3000, endMs: 5000 },
      { startMs: 5000, endMs: 10000 },
    ]);
    const s = shotStats(shots, 10000);
    expect(s).toMatchObject({ count: 3, medianMs: 3000, shortestMs: 2000, longestMs: 5000, cutsPer10s: 2, cutsInFirst3s: 1 });
  });

  it('reads silence (an open start runs to the end) and loudness', () => {
    const sil = parseSilence(AUDIO, 15000);
    expect(sil.ranges).toEqual([
      { startMs: 0, endMs: 600 },
      { startMs: 14200, endMs: 15000 },
    ]);
    expect(sil.share).toBeCloseTo(0.09, 2);
    expect(parseLoudness(AUDIO)).toEqual({ integratedLufs: -13.8, rangeLu: 5.4 });
  });

  it('warns when the numbers are weak', () => {
    const s = buildReferenceStats({ durationMs: 5000, width: 1, height: 1, hasAudio: false, sceneStderr: '', audioStderr: '' });
    expect(s.warnings.join(' ')).toMatch(/short/);
    expect(s.warnings.join(' ')).toMatch(/Few cuts/);
    expect(s.warnings.join(' ')).toMatch(/no sound/);
    expect(s.loudness.integratedLufs).toBeNull();
  });
});

describe('buildStyleProfile', () => {
  it('works from the numbers alone (dry run / no AI)', () => {
    const p = buildStyleProfile(stats());
    expect(p.source).toBe('stats');
    expect(p.aspect).toBe('9:16');
    expect(p.pacing.label).toBe('fast');
    expect(p.pacing.beatSynced).toBe(true);
    expect(p.music.bpm).toBe(120);
    expect(p.captions.position).toBe('none');
    expect(p.rules[p.rules.length - 1]).toBe(NEVER_COPY_RULE);
    expect(p.warnings.join(' ')).toMatch(/Only the measured numbers/);
  });

  it('Claude decides over Gemini, ffmpeg numbers win, times snap to cuts and bad times are dropped', () => {
    const p = buildStyleProfile(
      stats(),
      {
        hookType: 'Question',
        beats: [
          { startSec: 0, endSec: 2.3, label: 'hook', description: 'A question to camera' },
          { startSec: 40, endSec: 50, label: 'cta', description: 'outside' },
        ],
        captionPosition: 'middle',
        musicEnergy: 'high',
        transitions: ['whip pan'],
        ctaType: 'follow',
        brollShare: 1.7,
      },
      {
        structure: [
          { startSec: 0, endSec: 2.5, label: 'Hook', description: 'Bold question' },
          { startSec: 2.5, endSec: 12.0, label: 'demo', description: 'Shows the product' },
          { startSec: 9, endSec: 3, label: 'bad', description: 'backwards' },
        ],
        captionPosition: 'bottom',
        captionCasing: 'upper',
        rules: ['Keep text out of the bottom 220 px.'],
      },
    );
    expect(p.source).toBe('gemini_claude');
    expect(p.hook.type).toBe('question');
    expect(p.structure).toEqual([
      { label: 'hook', startSec: 0, endSec: 2.4, description: 'Bold question' },
      { label: 'demo', startSec: 2.4, endSec: 12.1, description: 'Shows the product' },
    ]);
    expect(p.warnings.join(' ')).toMatch(/1 structure beat/);
    expect(p.captions).toMatchObject({ position: 'bottom', casing: 'upper' });
    expect(p.music.energy).toBe('high');
    expect(p.brollShare).toBe(1);
    expect(p.rules).toContain('Keep text out of the bottom 220 px.');
    expect(p.rules.join(' ')).toMatch(/question hook/);
  });

  it('snaps and labels', () => {
    expect(snapToCuts(4.3, [4000, 9000], 15000)).toBe(4);
    expect(snapToCuts(7, [4000, 9000], 15000)).toBe(7);
    expect(snapToCuts(99, [], 15000)).toBe(15);
    expect(pacingLabel(5000, 1)).toBe('slow');
    expect(pacingLabel(3000, 2.5)).toBe('medium');
  });

  it('the Claude prompt carries the numbers and the never-copy rule', () => {
    const prompt = claudeProfilePrompt(stats(), null, [1, 3]);
    expect(prompt).toContain(NEVER_COPY_RULE);
    expect(prompt).toMatch(/median shot/);
    expect(prompt).toMatch(/key frames only/);
  });
});
