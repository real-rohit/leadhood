/**
 * FR-33 "WhatsApp / Status pe bhejo": a 9:16 MP4 of at most 16 MB (WhatsApp's video limit),
 * re-encoded only when the render is bigger or not vertical. Filters work on ffmpeg 5.1.
 */

/** WhatsApp's limit for a video in a chat or Status. */
export const WHATSAPP_MAX_BYTES = 16 * 1024 * 1024;
/** What the re-encode aims for (room for the MP4 header and bitrate overshoot). */
export const WHATSAPP_TARGET_BYTES = 15 * 1024 * 1024;
export const WHATSAPP_AUDIO_KBPS = 96;
export const WHATSAPP_WIDTH = 720;
export const WHATSAPP_HEIGHT = 1280;

/** The render can be sent as it is: vertical and small enough. */
export function whatsappReady(input: {
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  aspect?: string | null;
}): boolean {
  const vertical =
    input.aspect === '9:16' ||
    (!!input.width &&
      !!input.height &&
      Math.abs(input.width / input.height - 9 / 16) < 0.02);
  return (
    vertical && input.sizeBytes > 0 && input.sizeBytes <= WHATSAPP_MAX_BYTES
  );
}

/**
 * Video bitrate (kbit/s) that keeps a video of `durationMs` under the target with the audio,
 * between 300 and 4000. `shrink` (0..1) lowers it for a second try.
 */
export function whatsappVideoKbps(durationMs: number, shrink = 1): number {
  const seconds = Math.max(1, durationMs / 1000);
  const totalKbps = (WHATSAPP_TARGET_BYTES * 8) / 1000 / seconds;
  const video = Math.floor(
    (totalKbps - WHATSAPP_AUDIO_KBPS) * Math.max(0.3, Math.min(1, shrink)),
  );
  return Math.max(300, Math.min(4000, video));
}

/** ffmpeg arguments: fit inside 720x1280 (black bars when not vertical), H.264 + AAC, metadata kept. */
export function whatsappArgs(
  input: string,
  output: string,
  durationMs: number,
  shrink = 1,
): string[] {
  const kbps = whatsappVideoKbps(durationMs, shrink);
  return [
    '-y',
    '-hide_banner',
    '-nostats',
    '-progress',
    'pipe:1',
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a?',
    '-vf',
    `scale=${WHATSAPP_WIDTH}:${WHATSAPP_HEIGHT}:force_original_aspect_ratio=decrease,pad=${WHATSAPP_WIDTH}:${WHATSAPP_HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-profile:v',
    'main',
    '-b:v',
    `${kbps}k`,
    '-maxrate',
    `${Math.round(kbps * 1.2)}k`,
    '-bufsize',
    `${kbps * 2}k`,
    '-r',
    '30',
    '-c:a',
    'aac',
    '-b:a',
    `${WHATSAPP_AUDIO_KBPS}k`,
    '-ac',
    '2',
    // Keep the provenance tags of the render (FR-28 generation id, tool name).
    '-map_metadata',
    '0',
    '-movflags',
    '+faststart+use_metadata_tags',
    output,
  ];
}

/** wa.me link with the video link as text (the fallback when the phone cannot share the file). */
export function whatsappLink(videoUrl: string, text?: string | null): string {
  const body = [text?.trim(), videoUrl].filter(Boolean).join('\n');
  return `https://wa.me/?text=${encodeURIComponent(body)}`;
}

export const STUDIO_SHARE_METHODS = [
  'web_share',
  'wa_link',
  'download',
] as const;
export type StudioShareMethod = (typeof STUDIO_SHARE_METHODS)[number];
