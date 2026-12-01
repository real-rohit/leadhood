/**
 * Identity keys used to recognise a call recording we have already imported.
 */
import { createHash } from 'node:crypto';

/**
 * Identity of the audio itself. OEM filenames get rewritten and device
 * fingerprints shift when the call log resolves differently on a later scan, so
 * the bytes are the only key that still matches the second time a file arrives.
 */
export function callAudioContentHash(audio: Buffer): string {
  return createHash('sha256').update(audio).digest('hex');
}

/**
 * The keys worth checking before creating another call activity, strongest
 * first. Empty keys are dropped so a missing one never matches every row.
 */
export function callImportIdentityKeys(input: {
  contentHash?: string | null;
  originalFileName?: string | null;
  sourceFingerprint?: string | null;
}): Array<{ field: 'contentHash' | 'originalFileName' | 'sourceFingerprint'; value: string }> {
  const ordered: Array<[
    'contentHash' | 'originalFileName' | 'sourceFingerprint',
    string | null | undefined,
  ]> = [
    ['contentHash', input.contentHash],
    ['originalFileName', input.originalFileName],
    ['sourceFingerprint', input.sourceFingerprint],
  ];
  return ordered
    .map(([field, raw]) => ({ field, value: String(raw || '').trim() }))
    .filter((k) => k.value.length > 0);
}
