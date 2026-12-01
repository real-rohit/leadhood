import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  opsForms,
  type OpsFieldDefinition,
} from '../../../core/database/schema/operations.js';
import { walkLookupFields } from '../../operations/forms/lookup-answer-pull.util.js';

/**
 * What the worker's form screen locks and hides, from data the owner already set:
 * - locked: every answer the system filled because of where the worker came from
 *   (the item lookup, the subject key, a record link, a token prefill), plus the
 *   answers a locked lookup copies in (the server re-copies them on save anyway).
 * - hidden: locked answers the item card already shows, so nothing appears twice.
 *   The lookup that points at the item is hidden when the card shows the item.
 */
export function lockedFormView(
  fields: OpsFieldDefinition[],
  base: Record<string, unknown>,
  card: { showsItem: boolean; keys: string[] },
): { locked: string[]; hidden: string[] } {
  const locked = new Set(Object.keys(base));
  const hidden = new Set<string>();
  const cardKeys = new Set(card.keys);
  walkLookupFields(fields, (field) => {
    if (!locked.has(field.key)) return;
    if (card.showsItem) hidden.add(field.key);
    for (const [dest, src] of Object.entries(field.lookupFillMap ?? {})) {
      const d = dest?.trim();
      if (!d || d === field.key) continue;
      locked.add(d);
      if (src && cardKeys.has(src.trim())) hidden.add(d);
    }
  });
  // A plain text answer holding the item number: the card header shows it.
  if (card.showsItem) {
    for (const f of fields) {
      if (f.type !== 'lookup' && locked.has(f.key) && base[f.key] !== undefined)
        hidden.add(f.key);
    }
  }
  return { locked: [...locked], hidden: [...hidden] };
}

/** Locked answers always go in as the system filled them, whatever the client sent. */
export function enforceLocked(
  values: Record<string, unknown>,
  prefill: Record<string, unknown>,
  locked: string[],
): Record<string, unknown> {
  const out = { ...values };
  for (const key of locked) {
    if (key in prefill) out[key] = prefill[key];
  }
  return out;
}

/** The forms a task may carry: this org's, not deleted (drafts too — the owner may publish later). */
export async function orgFormIds(
  db: { select: any },
  orgId: string,
  formIds: (string | null | undefined)[],
): Promise<Set<string>> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ids = [
    ...new Set(formIds.filter((x): x is string => !!x && uuid.test(x))),
  ];
  if (!ids.length) return new Set();
  const rows: { id: string }[] = await db
    .select({ id: opsForms.id })
    .from(opsForms)
    .where(
      and(
        inArray(opsForms.id, ids),
        eq(opsForms.organizationId, orgId),
        isNull(opsForms.deletedAt),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

/** A form prefill as the owner gave it: a plain object of answers, or null. */
export function cleanFormPrefill(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k.trim() && v !== undefined) out[k.trim()] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** A step form's answers that come from the item itself (its lookup, its number). */
export function blockPrefill(
  fields: OpsFieldDefinition[],
  startFormId: string | null,
  subjectKeyField: string | null,
  blockSubmissionId: string | null,
  blockNumber: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (
      f.type === 'lookup' &&
      startFormId &&
      f.referenceFormId === startFormId &&
      blockSubmissionId
    ) {
      // A split lookup carries the block number with the id (as a pick saves
      // it), so the pieces read "<block no>-A", never "<id>-A" or blank.
      out[f.key] =
        (f.lookupSpawnPieces || f.lookupRetireOnSubmit) && blockNumber
          ? { submissionId: blockSubmissionId, value: blockNumber, pullStatus: 'ok' }
          : blockSubmissionId;
      if (f.repeatFromField) out[f.repeatFromField] = 1;
    } else if (
      f.type === 'text' &&
      subjectKeyField &&
      f.key === subjectKeyField &&
      blockNumber
    ) {
      out[f.key] = blockNumber;
    }
  }
  return out;
}
