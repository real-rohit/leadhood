/** Stub AMR/M4A clips from a premature upload are typically under ~20KB. */
export const CALL_RECORDING_STUB_BYTES = 20 * 1024;

/**
 * Replace a stored recording when the incoming OEM file is a later, larger
 * finalize of the same call — never keep the 9–10s stub.
 */
export function shouldReplaceImportedAudio(opts: {
  storedBytes: number;
  incomingBytes: number;
  storedContentHash?: string | null;
  incomingContentHash?: string | null;
}): boolean {
  const incoming = opts.incomingBytes;
  if (!Number.isFinite(incoming) || incoming < 1024) return false;

  const storedHash = (opts.storedContentHash || '').trim();
  const incomingHash = (opts.incomingContentHash || '').trim();
  if (storedHash && incomingHash && storedHash === incomingHash) return false;

  const stored = Number.isFinite(opts.storedBytes) ? opts.storedBytes : 0;
  if (stored <= 0) {
    return incoming >= CALL_RECORDING_STUB_BYTES;
  }
  if (incoming <= stored) return false;
  const extra = incoming - stored;
  return extra >= 8192 || incoming >= Math.round(stored * 1.25);
}

export function storedAudioBytesFromMeta(meta: unknown): number {
  if (!meta || typeof meta !== 'object') return 0;
  const n = Number((meta as Record<string, unknown>).audioBytes);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

export function storedContentHashFromMeta(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const v = (meta as Record<string, unknown>).contentHash;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
