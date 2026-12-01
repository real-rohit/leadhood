/**
 * Exact numbers of a reference video, from ffmpeg (docs/video-studio/skills-references-review.md §2):
 * cuts (`select='gt(scene,0.3)',showinfo`), shot lengths, silence (`silencedetect`), loudness
 * (`ebur128`) and music beats (@audio/beat). The parsers are pure; `runFfmpegCapture` runs ffmpeg.
 */
import { spawn } from 'node:child_process';
import { ffmpegBin } from '../render/ffmpeg-runner.js';

export interface ShotStats {
  count: number;
  meanMs: number;
  medianMs: number;
  shortestMs: number;
  longestMs: number;
  cutsPer10s: number;
  /** Cuts inside the first 3 seconds (how fast the hook moves). */
  cutsInFirst3s: number;
}

export interface ReferenceStats {
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
  /** Cut times in ms (scene score > 0.3). */
  cutsMs: number[];
  /** Shots as [startMs, endMs). */
  shots: Array<{ startMs: number; endMs: number }>;
  shot: ShotStats;
  silence: { totalMs: number; share: number; ranges: Array<{ startMs: number; endMs: number }> };
  loudness: { integratedLufs: number | null; rangeLu: number | null };
  beats: { bpm: number | null; confidence: number | null; beatsMs: number[] };
  /** Plain warnings for the card ("few cuts: weak pacing numbers"). */
  warnings: string[];
}

/** `pts_time:12.345` values from showinfo lines of a scene-select run. */
export function parseSceneCuts(stderr: string, durationMs: number): number[] {
  const out: number[] = [];
  for (const m of String(stderr ?? '').matchAll(/Parsed_showinfo[^\n]*?pts_time:\s*([0-9.]+)/g)) {
    const ms = Math.round(Number(m[1]) * 1000);
    if (Number.isFinite(ms) && ms > 150 && (!durationMs || ms < durationMs - 150)) out.push(ms);
  }
  // Two cuts closer than 250 ms are one cut (a flash or a fast dissolve).
  const sorted = [...new Set(out)].sort((a, b) => a - b);
  return sorted.filter((ms, i) => i === 0 || ms - sorted[i - 1] >= 250);
}

export function shotsFromCuts(cutsMs: number[], durationMs: number) {
  const edges = [0, ...cutsMs.filter((c) => c > 0 && c < durationMs), durationMs];
  const shots: Array<{ startMs: number; endMs: number }> = [];
  for (let i = 0; i < edges.length - 1; i++) {
    if (edges[i + 1] > edges[i]) shots.push({ startMs: edges[i], endMs: edges[i + 1] });
  }
  return shots;
}

export function shotStats(shots: Array<{ startMs: number; endMs: number }>, durationMs: number): ShotStats {
  const lens = shots.map((s) => s.endMs - s.startMs).filter((l) => l > 0);
  if (!lens.length || durationMs <= 0) {
    return { count: 0, meanMs: 0, medianMs: 0, shortestMs: 0, longestMs: 0, cutsPer10s: 0, cutsInFirst3s: 0 };
  }
  const sorted = [...lens].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  const cuts = Math.max(0, shots.length - 1);
  return {
    count: shots.length,
    meanMs: Math.round(lens.reduce((a, b) => a + b, 0) / lens.length),
    medianMs: median,
    shortestMs: sorted[0],
    longestMs: sorted[sorted.length - 1],
    cutsPer10s: Math.round((cuts / (durationMs / 10_000)) * 10) / 10,
    cutsInFirst3s: shots.filter((s) => s.startMs > 0 && s.startMs <= 3000).length,
  };
}

/** `silence_start: 1.2` / `silence_end: 2.5` pairs. An open start runs to the end. */
export function parseSilence(stderr: string, durationMs: number) {
  const ranges: Array<{ startMs: number; endMs: number }> = [];
  let open: number | null = null;
  for (const m of String(stderr ?? '').matchAll(/silence_(start|end):\s*(-?[0-9.]+)/g)) {
    const ms = Math.max(0, Math.round(Number(m[2]) * 1000));
    if (m[1] === 'start') open = ms;
    else if (open !== null) {
      if (ms > open) ranges.push({ startMs: open, endMs: Math.min(ms, durationMs || ms) });
      open = null;
    }
  }
  if (open !== null && durationMs > open) ranges.push({ startMs: open, endMs: durationMs });
  const totalMs = ranges.reduce((a, r) => a + (r.endMs - r.startMs), 0);
  return {
    totalMs,
    share: durationMs > 0 ? Math.round((totalMs / durationMs) * 100) / 100 : 0,
    ranges: ranges.slice(0, 200),
  };
}

/** The ebur128 summary: `I: -14.2 LUFS` and `LRA: 6.1 LU`. */
export function parseLoudness(stderr: string) {
  const text = String(stderr ?? '');
  const summary = text.lastIndexOf('Summary:') >= 0 ? text.slice(text.lastIndexOf('Summary:')) : text;
  const i = /I:\s*(-?[0-9.]+)\s*LUFS/.exec(summary);
  const lra = /LRA:\s*([0-9.]+)\s*LU\b/.exec(summary);
  const n = (m: RegExpExecArray | null) => (m && Number.isFinite(Number(m[1])) ? Number(m[1]) : null);
  return { integratedLufs: n(i), rangeLu: n(lra) };
}

export function referenceWarnings(stats: Pick<ReferenceStats, 'durationMs' | 'shot' | 'hasAudio'>): string[] {
  const w: string[] = [];
  if (stats.durationMs < 8000) w.push('The video is very short, so the pacing numbers are rough.');
  if (stats.shot.count <= 2) w.push('Few cuts were found, so the pacing numbers are weak.');
  if (!stats.hasAudio) w.push('The video has no sound: music and voice could not be measured.');
  return w;
}

export function buildReferenceStats(input: {
  durationMs: number;
  width: number;
  height: number;
  hasAudio: boolean;
  sceneStderr: string;
  audioStderr: string;
  beats?: { bpm: number | null; confidence: number | null; beatsMs: number[] } | null;
}): ReferenceStats {
  const cutsMs = parseSceneCuts(input.sceneStderr, input.durationMs);
  const shots = shotsFromCuts(cutsMs, input.durationMs);
  const shot = shotStats(shots, input.durationMs);
  const base = {
    durationMs: input.durationMs,
    width: input.width,
    height: input.height,
    hasAudio: input.hasAudio,
    cutsMs,
    shots,
    shot,
    silence: input.hasAudio
      ? parseSilence(input.audioStderr, input.durationMs)
      : { totalMs: 0, share: 0, ranges: [] },
    loudness: input.hasAudio ? parseLoudness(input.audioStderr) : { integratedLufs: null, rangeLu: null },
    beats: input.beats ?? { bpm: null, confidence: null, beatsMs: [] },
  };
  return { ...base, warnings: referenceWarnings(base) };
}

/** ffmpeg with stderr kept (showinfo / silencedetect / ebur128 print there). */
export function runFfmpegCapture(args: string[], timeoutMs = 180_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegBin(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString();
      if (stderr.length > 8_000_000) stderr = stderr.slice(-4_000_000);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stderr);
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.slice(-400)}`));
    });
  });
}

/** Mono 22.05 kHz float samples of the audio, for beat detection (at most 3 minutes). */
export function readMonoSamples(path: string, timeoutMs = 120_000): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      ffmpegBin(),
      ['-v', 'error', '-i', path, '-t', '180', '-vn', '-ac', '1', '-ar', '22050', '-f', 'f32le', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= 180 * 22050 * 4 + 4096) chunks.push(c);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`ffmpeg audio read exited with ${code}`));
      const buf = Buffer.concat(chunks);
      const usable = buf.length - (buf.length % 4);
      const copy = new Float32Array(usable / 4);
      for (let i = 0; i < copy.length; i++) copy[i] = buf.readFloatLE(i * 4);
      resolve(copy);
    });
  });
}
