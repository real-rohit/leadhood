/**
 * Studio render helpers: output sizes, media-key rules and the ffmpeg argument builders of the
 * fallback engine (studio-render-fallback.ts). Pure: no disk, no network, no clock.
 * Plan: docs/video-studio/plan.md §0 Revision 2.
 */
import {
  STUDIO_ASPECT_SIZE,
  type StudioAspect,
  type TimelineFaceBox,
  type TimelineTransition,
} from './studio.types.js';
import type { StudioRenderQuality } from './studio-render-engine.port.js';

/** One render (preview or final) may take this long at most. */
export const STUDIO_RENDER_TIMEOUT_MS = 15 * 60 * 1000;
/** Longest video the studio renders (3 minutes of talking plus an end card). */
export const STUDIO_RENDER_MAX_MS = 190 * 1000;
export const STUDIO_RENDER_FPS = 30;
/** Short side of the preview render. */
export const STUDIO_PREVIEW_SHORT_SIDE = 480;

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif']);
const SAFE_EXT_RE = /^[a-z0-9]{1,5}$/;

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));
/** Milliseconds as ffmpeg seconds ("1.500"). */
export const ffSeconds = (ms: number) =>
  (Math.max(0, Math.round(ms)) / 1000).toFixed(3);

/** Output frame: 1080p for the final file, 480p (short side) for the preview. Always even. */
export function renderOutputSize(
  aspect: StudioAspect,
  quality: StudioRenderQuality,
): { width: number; height: number } {
  const full = STUDIO_ASPECT_SIZE[aspect];
  if (!full) throw new Error(`Unknown aspect ${String(aspect)}`);
  if (quality === 'final') return { ...full };
  const scale = STUDIO_PREVIEW_SHORT_SIDE / Math.min(full.width, full.height);
  return { width: even(full.width * scale), height: even(full.height * scale) };
}

/**
 * A render only reads this organization's own files: takes and generated clips under
 * `studio/{org}/`, product and library media, logo and music under `products/{org}/`.
 */
export function isRenderMediaKeyOfOrg(key: unknown, orgId: string): boolean {
  if (typeof key !== 'string' || !orgId) return false;
  const clean = key.replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return false;
  return (
    clean.startsWith(`studio/${orgId}/`) ||
    clean.startsWith(`products/${orgId}/`)
  );
}

/** File extension of a key, lower case, only when it is a plain short one ("mp4"); else "". */
export function mediaKeyExtension(key: string): string {
  const name = key.split(/[?#]/)[0].split('/').pop() ?? '';
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : '';
  const lower = ext.toLowerCase();
  return SAFE_EXT_RE.test(lower) ? lower : '';
}

/** Local file name for the n-th downloaded key: no part of the key but its extension is kept. */
export function renderMediaFileName(key: string, index: number): string {
  const ext = mediaKeyExtension(key);
  return `media-${index}${ext ? `.${ext}` : ''}`;
}

/** True when a B-roll file is a still picture (by extension, else by its timeline kind). */
export function isStillMedia(fileOrKey: string, kind?: string): boolean {
  const ext = mediaKeyExtension(fileOrKey);
  if (ext) return IMAGE_EXT.has(ext);
  return kind === 'product_photo' || kind === 'ai_image';
}

/** Escapes a file path used as a filter option value inside single quotes. */
export function escapeFilterPath(path: string): string {
  return path
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\\\\\''");
}

/** Breaks a line of text into lines of at most `maxChars` (words are never split). */
export function wrapText(text: string, maxChars: number): string {
  const words = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line && line.length + 1 + word.length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

/**
 * Fill the frame and crop the rest. With a face box the crop keeps the face in the frame
 * (centred sideways, a little above the middle).
 */
export function coverCropFilter(
  width: number,
  height: number,
  faceBox?: TimelineFaceBox | null,
): string {
  const scale = `scale=${width}:${height}:force_original_aspect_ratio=increase`;
  if (!faceBox) return `${scale},crop=${width}:${height}`;
  const cx = clamp(faceBox.x + faceBox.w / 2, 0, 1).toFixed(4);
  const cy = clamp(faceBox.y + faceBox.h / 2, 0, 1).toFixed(4);
  const x = `'max(0,min(iw-${width},${cx}*iw-${width}/2))'`;
  const y = `'max(0,min(ih-${height},${cy}*ih-${height}*0.42))'`;
  return `${scale},crop=${width}:${height}:${x}:${y}`;
}

// ---------------- Step 1: one A-roll clip -> one segment file ----------------

export interface FallbackSegmentInput {
  /** Local take file. */
  file: string;
  srcInMs: number;
  srcOutMs: number;
  /** False for a voice-only file (faceless narration): the picture is black. */
  hasVideo: boolean;
  /** False for a silent clip: the sound is silence. */
  hasAudio: boolean;
  faceBox?: TimelineFaceBox | null;
  width: number;
  height: number;
  outPath: string;
}

/**
 * Cuts one A-roll clip out of its take and brings it to the output frame (30 fps, H.264, stereo
 * 48 kHz AAC), so that all segments can be joined without another encode. Seeking is on the
 * input, so only the part that is used is decoded.
 */
export function arollSegmentArgs(input: FallbackSegmentInput): string[] {
  const { width, height } = input;
  const durMs = Math.max(1, Math.round(input.srcOutMs - input.srcInMs));
  const dur = ffSeconds(durMs);
  const args = [
    '-y',
    '-ss',
    ffSeconds(input.srcInMs),
    '-t',
    dur,
    '-i',
    input.file,
  ];
  let videoMap = '0:v:0';
  let audioMap = '0:a:0';
  if (!input.hasVideo) {
    args.push(
      '-f',
      'lavfi',
      '-t',
      dur,
      '-i',
      `color=c=black:s=${width}x${height}:r=${STUDIO_RENDER_FPS}`,
    );
    videoMap = '1:v:0';
  } else if (!input.hasAudio) {
    args.push('-f', 'lavfi', '-t', dur, '-i', 'anullsrc=r=48000:cl=stereo');
    audioMap = '1:a:0';
  }
  const vf = input.hasVideo
    ? `${coverCropFilter(width, height, input.faceBox)},setsar=1,fps=${STUDIO_RENDER_FPS},format=yuv420p`
    : 'setsar=1,format=yuv420p';
  args.push(
    '-map',
    videoMap,
    '-map',
    audioMap,
    '-vf',
    vf,
    '-af',
    'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '18',
    '-pix_fmt',
    'yuv420p',
    '-video_track_timescale',
    '90000',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-t',
    dur,
    input.outPath,
  );
  return args;
}

// ---------------- Step 2: join the segments ----------------

/** The list file for ffmpeg's concat demuxer. */
export function concatListFile(segmentFiles: string[]): string {
  return (
    segmentFiles.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n') +
    '\n'
  );
}

/** Joins the segment files without another encode. */
export function concatArgs(listFile: string, outPath: string): string[] {
  return [
    '-y',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listFile,
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    outPath,
  ];
}

// ---------------- Step 3: B-roll, logo, end card, sound ----------------

export interface FallbackBrollInput {
  file: string;
  isImage: boolean;
  atMs: number;
  durMs: number;
  layout: 'full' | 'pip';
  transition: TimelineTransition;
}

export interface FallbackEndCard {
  /** Extra time after the talking track, on a dark card. */
  durMs: number;
  /** Text lines top to bottom; each one is a small text file (no escaping problems). */
  lines: Array<{ textFile: string; sizePct: number }>;
  /** A .ttf / .otf file; unset = the system default font. */
  fontFile?: string | null;
}

export interface FallbackComposeInput {
  /** The joined A-roll (step 2). */
  baseFile: string;
  /** Length of the joined A-roll. */
  talkMs: number;
  width: number;
  height: number;
  quality: StudioRenderQuality;
  broll: FallbackBrollInput[];
  logo?: {
    file: string;
    corner: string;
    atMs: number;
    durMs: number;
  } | null;
  endCard?: FallbackEndCard | null;
  audio: { denoise: boolean; targetLufs: number };
  music?: { file: string; volume: number; duck: boolean } | null;
  outPath: string;
}

const END_CARD_COLOR = '0x14161A';
const BROLL_FADE_MS = 300;

function brollFilter(
  b: FallbackBrollInput,
  inputIndex: number,
  label: string,
  width: number,
  height: number,
): string {
  const durMs = Math.max(1, Math.round(b.durMs));
  const parts: string[] = [];
  if (b.layout === 'pip') {
    parts.push(`scale=${even(width * 0.4)}:-2`);
  } else {
    parts.push(coverCropFilter(width, height));
  }
  parts.push('setsar=1', `fps=${STUDIO_RENDER_FPS}`, 'format=yuva420p');
  if (b.transition !== 'cut') {
    // The fallback knows one transition: a short fade in and out.
    const fadeMs = Math.min(BROLL_FADE_MS, Math.floor(durMs / 3));
    if (fadeMs > 0) {
      parts.push(
        `fade=t=in:st=0:d=${ffSeconds(fadeMs)}:alpha=1`,
        `fade=t=out:st=${ffSeconds(durMs - fadeMs)}:d=${ffSeconds(fadeMs)}:alpha=1`,
      );
    }
  }
  parts.push(`setpts=PTS-STARTPTS+${ffSeconds(b.atMs)}/TB`);
  return `[${inputIndex}:v]${parts.join(',')}[${label}]`;
}

function overlayPosition(
  layout: 'full' | 'pip',
  width: number,
  height: number,
): string {
  if (layout === 'full') return 'x=0:y=0';
  const margin = even(width * 0.04);
  // Bottom right, above the caption area.
  return `x=W-w-${margin}:y=H-h-${even(height * 0.24)}`;
}

function logoPosition(corner: string, width: number): string {
  const margin = even(width * 0.04);
  const left = `x=${margin}`;
  const right = `x=W-w-${margin}`;
  const top = `y=${margin}`;
  const bottom = `y=H-h-${margin}`;
  switch (corner) {
    case 'top_left':
      return `${left}:${top}`;
    case 'bottom_left':
      return `${left}:${bottom}`;
    case 'bottom_right':
      return `${right}:${bottom}`;
    default:
      return `${right}:${top}`;
  }
}

/** Where the end-card lines sit (share of the height), for 1 to 3 lines. */
function endCardY(count: number, index: number): number {
  const rows =
    count <= 1 ? [0.46] : count === 2 ? [0.4, 0.54] : [0.34, 0.48, 0.6];
  return rows[Math.min(index, rows.length - 1)];
}

/**
 * The last ffmpeg run of the fallback: B-roll over the talking track (full frame or a small
 * window, with a fade), the logo, a dark end card with text, a cleaned and levelled voice and the
 * music under it. Looks, Ken Burns, other transitions and word captions are left to the real
 * engine.
 */
export function composeArgs(input: FallbackComposeInput): string[] {
  const { width, height } = input;
  const talkMs = Math.max(1, Math.round(input.talkMs));
  const endMs = Math.max(0, Math.round(input.endCard?.durMs ?? 0));
  const totalMs = talkMs + endMs;
  const total = ffSeconds(totalMs);

  const args: string[] = ['-y', '-i', input.baseFile];
  const filters: string[] = [];
  let next = 1;

  // Picture: the talking track, then the end card colour.
  let video = 'v0';
  filters.push(
    endMs > 0
      ? `[0:v]tpad=stop_mode=add:stop_duration=${ffSeconds(endMs)}:color=${END_CARD_COLOR}[v0]`
      : '[0:v]null[v0]',
  );

  const broll = [...input.broll]
    .filter((b) => b.durMs > 0 && b.atMs < talkMs)
    .sort((a, b) => a.atMs - b.atMs);
  broll.forEach((b, i) => {
    const durMs = Math.min(Math.round(b.durMs), talkMs - Math.round(b.atMs));
    const clip = { ...b, durMs };
    if (b.isImage) {
      args.push('-loop', '1', '-framerate', String(STUDIO_RENDER_FPS));
    }
    args.push('-t', ffSeconds(durMs), '-i', b.file);
    const index = next++;
    filters.push(brollFilter(clip, index, `b${i}`, width, height));
    const out = `vb${i}`;
    filters.push(
      `[${video}][b${i}]overlay=${overlayPosition(b.layout, width, height)}:eof_action=pass:enable='between(t,${ffSeconds(b.atMs)},${ffSeconds(b.atMs + durMs)})'[${out}]`,
    );
    video = out;
  });

  if (input.logo && input.logo.durMs > 0) {
    args.push(
      '-loop',
      '1',
      '-framerate',
      String(STUDIO_RENDER_FPS),
      '-t',
      total,
      '-i',
      input.logo.file,
    );
    const index = next++;
    const from = ffSeconds(input.logo.atMs);
    const to = ffSeconds(Math.min(totalMs, input.logo.atMs + input.logo.durMs));
    filters.push(
      `[${index}:v]scale=${even(width * 0.18)}:-2,format=rgba[lg]`,
      `[${video}][lg]overlay=${logoPosition(input.logo.corner, width)}:eof_action=pass:enable='between(t,${from},${to})'[vlogo]`,
    );
    video = 'vlogo';
  }

  const lines = endMs > 0 ? (input.endCard?.lines ?? []) : [];
  if (lines.length) {
    const font = input.endCard?.fontFile
      ? `fontfile='${escapeFilterPath(input.endCard.fontFile)}':`
      : '';
    const window = `enable='between(t,${ffSeconds(talkMs)},${total})'`;
    const draws = lines.map((line, i) => {
      const size = Math.max(12, Math.round((height * line.sizePct) / 100));
      const y = Math.round(height * endCardY(lines.length, i));
      return `drawtext=${font}textfile='${escapeFilterPath(line.textFile)}':fontcolor=white:fontsize=${size}:line_spacing=${Math.round(size * 0.25)}:x=(w-text_w)/2:y=${y}:${window}`;
    });
    filters.push(`[${video}]${draws.join(',')}[vtext]`);
    video = 'vtext';
  }

  // Sound: clean and level the voice, then the music under it.
  const lufs = clamp(Number(input.audio.targetLufs) || -14, -24, -10);
  const voice = [
    'highpass=f=80',
    ...(input.audio.denoise ? ['afftdn=nf=-25'] : []),
    `loudnorm=I=${lufs}:TP=-1.5:LRA=11`,
    'aresample=48000',
    'aformat=sample_fmts=fltp:channel_layouts=stereo',
    ...(endMs > 0 ? [`apad=pad_dur=${ffSeconds(endMs)}`] : []),
  ];
  filters.push(`[0:a]${voice.join(',')}[voice]`);
  let audio = 'voice';
  if (input.music && input.music.volume > 0) {
    args.push('-stream_loop', '-1', '-t', total, '-i', input.music.file);
    const index = next++;
    const volume = clamp(input.music.volume, 0, 1).toFixed(3);
    const fadeMs = Math.min(1500, Math.floor(totalMs / 4));
    filters.push(
      `[${index}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${volume},afade=t=out:st=${ffSeconds(totalMs - fadeMs)}:d=${ffSeconds(fadeMs)}[mus]`,
    );
    if (input.music.duck) {
      filters.push(
        '[voice]asplit=2[vo][sc]',
        '[mus][sc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=500[mduck]',
        '[vo][mduck]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]',
      );
    } else {
      filters.push(
        '[voice][mus]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]',
      );
    }
    audio = 'aout';
  }

  const final = input.quality === 'final';
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    `[${video}]`,
    '-map',
    `[${audio}]`,
    '-t',
    total,
    '-r',
    String(STUDIO_RENDER_FPS),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    final ? '22' : '28',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    final ? '160k' : '96k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    input.outPath,
  );
  return args;
}

/**
 * Reads ffmpeg's `-progress` output. Returns the newest position as 0..100 of `totalMs`, or null
 * when the text has no position yet.
 */
export function parseFfmpegProgress(
  text: string,
  totalMs: number,
): number | null {
  // `out_time_us` and (despite its name) `out_time_ms` are both microseconds.
  const matches = [...text.matchAll(/out_time_(?:us|ms)=(\d+)/g)];
  if (!matches.length || totalMs <= 0) return null;
  const micros = Number(matches[matches.length - 1][1]);
  if (!Number.isFinite(micros)) return null;
  return clamp(Math.round((micros / 1000 / totalMs) * 100), 0, 100);
}
