import type { TaskProof } from '../../../core/database/schema/tasks.js';
import type { MessageKey } from '../../task-engine/i18n/messages.js';

const MAX_FILES = 5;

/**
 * Proof given with a Done (Task Engine Phase 2 S1). A task whose proof_type is
 * photo needs at least one image the org uploaded; number needs a number.
 * Files must be this org's own uploads (ops/<orgId>/…), as for Ops Form files.
 */
export function completionProof(
  proofType: string | null | undefined,
  raw: { files?: unknown; number?: unknown; via?: string } | undefined,
  userId: string,
  orgId: string,
): { value: TaskProof | null; error: MessageKey | null } {
  const files: NonNullable<TaskProof['files']> = [];
  if (Array.isArray(raw?.files)) {
    for (const item of raw.files.slice(0, MAX_FILES)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === 'string' ? v : '');
      const storageKey = text(rec.storageKey).replace(/^\/+/, '').trim();
      if (!storageKey.startsWith(`ops/${orgId}/`))
        return {
          value: null,
          error: 'proof.photoNotUploaded',
        };
      files.push({
        storageKey,
        mimeType: text(rec.mimeType).trim().toLowerCase() || undefined,
        fileName: text(rec.fileName).trim().slice(0, 200) || undefined,
      });
    }
  }
  const n =
    raw?.number === undefined || raw?.number === null || raw?.number === ''
      ? null
      : Number(raw.number);
  if (n !== null && !Number.isFinite(n))
    return { value: null, error: 'proof.badNumber' };

  if (
    proofType === 'photo' &&
    !files.some((f) => !f.mimeType || f.mimeType.startsWith('image/'))
  )
    return { value: null, error: 'proof.photoRequired' };
  if (proofType === 'number' && n === null)
    return { value: null, error: 'proof.numberRequired' };

  if (!files.length && n === null) return { value: null, error: null };
  return {
    value: {
      ...(files.length ? { files } : {}),
      ...(n !== null ? { number: n } : {}),
      via: raw?.via === 'mcp' || raw?.via === 'whatsapp' ? raw.via : 'app',
      at: new Date().toISOString(),
      by: userId,
    },
    error: null,
  };
}
