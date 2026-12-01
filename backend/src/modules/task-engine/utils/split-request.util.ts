import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

/**
 * A piece number ("11/2020-B") → its parent ("11/2020") and letter ("B").
 * Pieces follow the split naming `<parent>-<letter>` (see presetPieceSubjectKey).
 */
export function pieceOf(
  q: string,
): { parent: string; letter: string } | null {
  const m = String(q ?? '')
    .trim()
    .match(/^(.*\S)\s*-\s*([A-Za-z])$/);
  if (!m) return null;
  return { parent: m[1].trim(), letter: m[2].toUpperCase() };
}

function hasSpawnLookup(
  fields: OpsFieldDefinition[] | null | undefined,
  startFormId: string,
): boolean {
  for (const f of fields ?? []) {
    if (
      f.type === 'lookup' &&
      f.lookupSpawnPieces === true &&
      f.referenceFormId === startFormId
    )
      return true;
    if (hasSpawnLookup(f.fields, startFormId)) return true;
  }
  return false;
}

/**
 * The chain step that splits an item into pieces: the first active step whose
 * form has a lookup that makes pieces in the chain's start form. Read from the
 * owner's own forms, so any chain with any split form works.
 */
export function findSplitStep<
  S extends { key: string; active?: boolean | null; formIds?: string[] | null },
>(
  steps: S[],
  forms: { id: string; fields: OpsFieldDefinition[] | null }[],
  startFormId: string | null | undefined,
): S | null {
  if (!startFormId) return null;
  const splitting = new Set(
    forms
      .filter((f) => hasSpawnLookup(f.fields, startFormId))
      .map((f) => f.id),
  );
  return (
    steps.find(
      (s) =>
        s.active !== false && (s.formIds ?? []).some((id) => splitting.has(id)),
    ) ?? null
  );
}
