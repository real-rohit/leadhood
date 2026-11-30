/**
 * FR-28 (India IT Amendment Rules 2026, in force 20 Feb 2026): a Studio export that holds
 * AI-made people, scenes or voice carries a visible label for its whole length, plus metadata
 * (a unique generation id and the tool name) and a `studio_generations` provenance row.
 *
 * Plain camera / upload edits (the person's own takes, product photos, uploads) get no label.
 * The label cannot be switched off by an org: there is no setting for it on purpose.
 *
 * C2PA: no maintained Node signer that works without native binaries and a paid signing
 * certificate today, so provenance = MP4 metadata + the provenance row (sha256 of the file).
 */
import {
  STUDIO_SYNTHETIC_TAKE_DEVICES,
  type TimelineV1,
} from './studio.types.js';
import type { StudioBuild } from './studio.types.js';
import { DEFAULT_FONT, assTime } from './render/ass-subtitles.js';

/** The burnt-in label text (wording fixed by the PRD, FR-28). */
export const STUDIO_AI_LABEL_TEXT = 'AI se bana · Leadhood';
/**
 * The small brand mark every Studio video carries (bottom-right) until the person pays to remove
 * it for that video (settings.watermarkRemoved). Separate from the AI label, which always stays.
 */
export const STUDIO_WATERMARK_TEXT = 'Made by ventaiq.ai';
/** Price of removing the mark from one video, in US dollars (shown as credits). */
export function studioWatermarkRemoveUsd(): number {
  const raw = (process.env.VIDEO_STUDIO_WATERMARK_REMOVE_USD ?? '').trim();
  const v = raw ? Number(raw) : NaN;
  return Number.isFinite(v) && v >= 0 ? v : 0.5;
}
/** True when this video's mark was paid off. */
export function watermarkRemoved(settings: unknown): boolean {
  return !!settings && typeof settings === 'object' && (settings as Record<string, unknown>).watermarkRemoved === true;
}

/** Tool name written into the file's metadata and the provenance row. */
export const STUDIO_AI_TOOL_NAME = 'Leadhood Video Studio';

/** What in a video was made by AI. */
export type StudioAiPart =
  | 'avatar'
  | 'ai_voice'
  | 'ai_video'
  | 'ai_image'
  | 'ai_audio'
  | 'ai_background';

export interface StudioAiPartsInput {
  /** The project's build (presenter + voice), from projectPipeline(). */
  build: Pick<StudioBuild, 'presenter' | 'voice'>;
  /** The timeline being rendered. */
  timeline: Pick<TimelineV1, 'aroll' | 'broll'> & {
    background?: { fill?: { kind?: string } } | null;
  };
  /** Takes of the project (storage / proxy key + device), to spot synthetic A-roll. */
  takes?: Array<{
    storageKey?: string | null;
    proxyKey?: string | null;
    device?: string | null;
  }>;
}

const SYNTHETIC = STUDIO_SYNTHETIC_TAKE_DEVICES as readonly string[];

/** The AI-made parts of a video (sorted, no repeats). Empty = a plain camera / upload edit. */
export function studioAiParts(input: StudioAiPartsInput): StudioAiPart[] {
  const parts = new Set<StudioAiPart>();
  const { build, timeline } = input;
  if (build.presenter === 'avatar') {
    parts.add('avatar');
    parts.add('ai_voice');
  }
  if (build.voice === 'ai_voice' && build.presenter !== 'camera')
    parts.add('ai_voice');

  // Synthetic A-roll (TTS narration track or an avatar clip) used as a "take".
  const takeDevice = new Map<string, string>();
  for (const t of input.takes ?? []) {
    const device = String(t.device ?? '');
    if (t.storageKey) takeDevice.set(t.storageKey, device);
    if (t.proxyKey) takeDevice.set(t.proxyKey, device);
  }
  for (const a of timeline.aroll ?? []) {
    const device = takeDevice.get(a.takeKey);
    if (!device || !SYNTHETIC.includes(device)) continue;
    parts.add(device === 'avatar' ? 'avatar' : 'ai_voice');
    if (device === 'avatar') parts.add('ai_voice');
  }

  let aiClipWithSound = false;
  for (const b of timeline.broll ?? []) {
    if (b.kind === 'ai_video') {
      parts.add('ai_video');
      if ((b.audio ?? 0) > 0) aiClipWithSound = true;
    } else if (b.kind === 'ai_image') {
      parts.add('ai_image');
    }
  }
  if (
    aiClipWithSound ||
    (build.voice === 'veo_audio' && parts.has('ai_video'))
  ) {
    parts.add('ai_audio');
  }
  if (timeline.background?.fill?.kind === 'ai') parts.add('ai_background');
  return [...parts].sort();
}

/** FR-28 "needs label?": any AI-made person, scene or voice. */
export function studioNeedsAiLabel(parts: readonly StudioAiPart[]): boolean {
  return parts.length > 0;
}

/** Label size + margins for a frame, readable on a 9:16 phone screen (marginTop: below the status bar). */
export function aiLabelLayout(width: number, height: number) {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(2, Math.round(height));
  const short = Math.min(w, h);
  // 4% of the short side: 43 px on 1080x1920, 19 px on a 480p preview.
  const fontSize = Math.max(14, Math.round(short * 0.04));
  const margin = Math.max(8, Math.round(short * 0.035));
  // Below the phone's status bar / app header on a vertical video.
  const marginTop = h > w ? Math.max(margin, Math.round(h * 0.045)) : margin;
  return { w, h, fontSize, margin, marginTop };
}

/**
 * The ASS file of the label: one event over the whole video (and one second past it, so the
 * last frame keeps it): plain white text with a thin outline, bottom-right where the brand mark
 * was. The "Made by" mark is drawn only on videos without the label (the label names Leadhood).
 */
export function aiLabelAss(
  width: number,
  height: number,
  durationMs: number,
  font = DEFAULT_FONT,
  marks: { label?: boolean; watermark?: boolean } = { label: true },
): string {
  const { w, h, fontSize, margin } = aiLabelLayout(width, height);
  // The brand mark: bottom-right, a little see-through, above the phone's bottom bar on a vertical
  // video. As big as the label (team request 2026-11-19: it was too small to read on light stone).
  const markSize = Math.max(16, Math.round(fontSize));
  const markBottom = h > w ? Math.max(margin, Math.round(h * 0.03)) : margin;
  const end = assTime(Math.max(1000, Math.round(durationMs)) + 1000);
  const safeFont = String(font || DEFAULT_FONT).replace(/[,\r\n]/g, ' ');
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${w}`,
    `PlayResY: ${h}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    // Team request 2026-11-20: the label sits where the brand mark was (bottom-right), as plain
    // text with a thin outline, no dark box. It already names Leadhood, so it stands in for the
    // "Made by" mark on AI videos. Still on screen for the whole video (FR-28).
    `Style: AiLabel,${safeFont},${markSize},&H10FFFFFF,&H10FFFFFF,&H80000000,&H80000000,1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(markSize * 0.12))},0,3,${margin},${margin},${markBottom},1`,
    `Style: Watermark,${safeFont},${markSize},&H40FFFFFF,&H40FFFFFF,&H80000000,&H80000000,1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(markSize * 0.12))},0,3,${margin},${margin},${markBottom},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...(marks.label !== false ? [`Dialogue: 9,${assTime(0)},${end},AiLabel,,0,0,0,,${STUDIO_AI_LABEL_TEXT}`] : []),
    ...(marks.watermark && marks.label === false ? [`Dialogue: 9,${assTime(0)},${end},Watermark,,0,0,0,,${STUDIO_WATERMARK_TEXT}`] : []),
    '',
  ].join('\n');
}

export const AI_LABEL_ASS_FILE = 'ai-label.ass';

/** Metadata tags of a labelled export (needs `-movflags use_metadata_tags` for the custom ones). */
export function aiLabelMetadata(
  generationId: string,
  parts: readonly StudioAiPart[],
): Record<string, string> {
  const id = String(generationId).replace(/[^\w-]/g, '');
  return {
    comment: `AI-generated content (${STUDIO_AI_TOOL_NAME}). generation_id=${id}; ai_parts=${parts.join(',')}`,
    description: 'Contains synthetically generated content (IT Rules 2026).',
    encoded_by: STUDIO_AI_TOOL_NAME,
    synthetic_content: 'true',
    ai_tool: STUDIO_AI_TOOL_NAME,
    generation_id: id,
    ai_parts: parts.join(','),
  };
}

const SAFE_DIR = /^[\w./:\\-]+$/;

/**
 * ffmpeg arguments that burn the label into `input` and write `output` with the metadata.
 * Run in the folder that holds AI_LABEL_ASS_FILE. Filters work on ffmpeg 5.1 (libass `ass`).
 */
export function aiLabelArgs(opts: {
  input: string;
  output: string;
  generationId: string;
  parts: readonly StudioAiPart[];
  fontsDir?: string;
  x264Preset?: string;
  threads?: number;
}): string[] {
  const fontsDir =
    opts.fontsDir && SAFE_DIR.test(opts.fontsDir)
      ? `:fontsdir=${opts.fontsDir}`
      : '';
  // The AI metadata only on a video that holds AI parts (the brand mark alone needs none).
  const meta = opts.parts.length ? aiLabelMetadata(opts.generationId, opts.parts) : {};
  return [
    '-y',
    '-hide_banner',
    '-nostats',
    '-progress',
    'pipe:1',
    '-i',
    opts.input,
    '-map',
    '0:v:0',
    '-map',
    '0:a?',
    '-vf',
    `ass=filename=${AI_LABEL_ASS_FILE}${fontsDir},format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    opts.x264Preset || 'veryfast',
    '-crf',
    '19',
    ...(opts.threads ? ['-threads', String(opts.threads)] : []),
    '-c:a',
    'copy',
    '-map_metadata',
    '-1',
    ...Object.entries(meta).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]),
    '-movflags',
    '+faststart+use_metadata_tags',
    opts.output,
  ];
}

/** A known AI part name (for rows read back from the database). */
export function isAiPart(v: unknown): v is StudioAiPart {
  return [
    'avatar',
    'ai_voice',
    'ai_video',
    'ai_image',
    'ai_audio',
    'ai_background',
  ].includes(String(v));
}
