/**
 * Probe playable duration from call-recording bytes.
 * CallLog / telephony timestamps are often 0 or include ringing — this reads the file.
 */

/** Same ceiling used when persisting client-supplied call timing. */
export const MAX_AUDIO_DURATION_SECONDS = 6 * 60 * 60;

/** AMR-NB frame size (bytes, including header) by frame type. 3GPP TS 26.101. */
const AMR_NB_FRAME_BYTES = [
  13, 14, 16, 18, 20, 21, 27, 32, 6, 7, 6, 6, 0, 0, 0, 1,
];

/** AMR-WB frame size (bytes, including header) by frame type. 3GPP TS 26.201. */
const AMR_WB_FRAME_BYTES = [
  18, 24, 33, 37, 41, 47, 51, 59, 61, 6, 0, 0, 0, 0, 0, 1,
];

export type ProbeAudioDurationOptions = {
  mimeType?: string | null;
  fileName?: string | null;
};

export function sanitizeAudioDurationSeconds(
  raw: number | null | undefined,
): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  const rounded = Math.max(1, Math.round(raw));
  if (rounded > MAX_AUDIO_DURATION_SECONDS) return null;
  return rounded;
}

export function inferAudioMimeType(
  mimeType?: string | null,
  fileName?: string | null,
): string {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('audio/') || mime === 'video/3gpp' || mime === 'video/mp4') {
    return mime;
  }
  const name = (fileName || '').toLowerCase();
  if (name.endsWith('.mp3')) return 'audio/mpeg';
  if (name.endsWith('.wav')) return 'audio/wav';
  if (name.endsWith('.ogg') || name.endsWith('.oga')) return 'audio/ogg';
  if (name.endsWith('.aac')) return 'audio/aac';
  if (name.endsWith('.amr')) return 'audio/amr';
  if (name.endsWith('.3gp') || name.endsWith('.3gpp')) return 'audio/3gpp';
  if (name.endsWith('.m4a') || name.endsWith('.mp4')) return 'audio/mp4';
  return mime || 'audio/mpeg';
}

function looksLikeAmr(
  buffer: Buffer,
  mimeType: string,
  fileName?: string | null,
): boolean {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '#!AMR') {
    return true;
  }
  const name = (fileName || '').toLowerCase();
  if (name.endsWith('.amr')) return true;
  return mimeType === 'audio/amr' || mimeType === 'audio/amr-wb';
}

/**
 * Count 20ms AMR frames. OEM call recorders still emit AMR on some Androids;
 * music-metadata often cannot parse them.
 */
export function probeAmrDurationSeconds(buffer: Buffer): number | null {
  if (buffer.length < 8) return null;
  const head = buffer.subarray(0, 9).toString('ascii');
  let offset = 0;
  let table = AMR_NB_FRAME_BYTES;
  if (head.startsWith('#!AMR-WB\n')) {
    offset = 9;
    table = AMR_WB_FRAME_BYTES;
  } else if (head.startsWith('#!AMR\n')) {
    offset = 6;
  } else {
    return null;
  }

  let frames = 0;
  while (offset < buffer.length) {
    const ft = (buffer[offset] >> 3) & 0x0f;
    const size = table[ft] || 0;
    if (size <= 0 || offset + size > buffer.length) break;
    offset += size;
    frames += 1;
    if (frames > 6 * 60 * 50) break;
  }
  if (frames <= 0) return null;
  return sanitizeAudioDurationSeconds(frames * 0.02);
}

/** PCM / WAVE header — no extra parser needed. */
export function probeWavDurationSeconds(buffer: Buffer): number | null {
  if (
    buffer.length < 44 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return null;
  }

  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    if (id === 'fmt ' && size >= 16 && dataStart + 16 <= buffer.length) {
      channels = buffer.readUInt16LE(dataStart + 2);
      sampleRate = buffer.readUInt32LE(dataStart + 4);
      bits = buffer.readUInt16LE(dataStart + 14);
    } else if (id === 'data') {
      dataSize = size;
      break;
    }
    offset = dataStart + size + (size % 2);
  }

  const bytesPerSec = sampleRate * channels * (bits / 8);
  if (!bytesPerSec || dataSize <= 0) return null;
  return sanitizeAudioDurationSeconds(dataSize / bytesPerSec);
}

async function probeWithMusicMetadata(
  buffer: Buffer,
  mimeType: string,
): Promise<number | null> {
  const { parseBuffer } = await import('music-metadata');
  const result = await parseBuffer(
    buffer,
    { mimeType, size: buffer.length },
    { duration: true, skipCovers: true },
  );
  return sanitizeAudioDurationSeconds(result.format.duration);
}

/** Returns whole seconds, or null if the file cannot be parsed. */
export async function probeAudioDurationSeconds(
  buffer: Buffer,
  options: ProbeAudioDurationOptions = {},
): Promise<number | null> {
  if (!buffer?.length) return null;
  const mimeType = inferAudioMimeType(options.mimeType, options.fileName);

  if (looksLikeAmr(buffer, mimeType, options.fileName)) {
    const amr = probeAmrDurationSeconds(buffer);
    if (amr != null) return amr;
  }

  const wav = probeWavDurationSeconds(buffer);
  if (wav != null) return wav;

  try {
    const parsed = await probeWithMusicMetadata(buffer, mimeType);
    if (parsed != null) return parsed;
  } catch {
    // Fall through to AMR in case mime/filename was wrong.
  }

  return probeAmrDurationSeconds(buffer);
}
