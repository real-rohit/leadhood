import { BadRequestException } from '@nestjs/common';

/**
 * List arguments on settings tools MERGE into the saved list (owner 31 Oct 2026): an assistant
 * that sends 3 lead fields must not delete the other 15. Every tool that uses this takes two
 * extra arguments:
 *   listRemove  {"<arg path>": [keys to delete]}       e.g. {"holidays": ["2026-11-01"]}
 *   listReplace ["<arg path>", ...]                     the old behaviour: the sent list is the
 *                                                       whole new list (an empty list clears it)
 * Items are matched by a key (lead field key, holiday date, label text …). A sent item with a
 * key that is already saved updates it (object items: sent fields over saved ones); a new key
 * is appended. Lists of people / ids on one record (assignees, team members) are not merged —
 * those set exactly who is on it.
 */

export const LIST_MERGE_SCHEMA = {
  listRemove: {
    type: 'object',
    description:
      'Remove saved list items: {"<list argument>": [keys]} (e.g. {"holidays": ["2026-11-01"]}, {"fields": ["old_key"]}). List arguments otherwise only add / update by key.',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  },
  listReplace: {
    type: 'array',
    items: { type: 'string' },
    description:
      'List arguments to save as the WHOLE new list instead of merging (old behaviour; an empty list clears it). Use only when the user wants the list exactly as sent.',
  },
} as const;

/** Text added to a list argument's description. */
export const MERGED_LIST_NOTE = 'merged by key — listRemove deletes, listReplace replaces';

export type ListKeyFn<T> = (item: T) => string;

/** Lower-case, trimmed, single-spaced: the key of a text item. */
export function textKey(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Key of an object item from one or more of its fields ("userId|from"). */
export function fieldKey<T extends object = Record<string, unknown>>(...fields: string[]): ListKeyFn<T> {
  return (item) => fields.map((f) => textKey((item as unknown as Record<string, unknown>)?.[f])).join('|');
}

function readPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>(
    (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
    obj,
  );
}

/** The keys listRemove names for this list argument. */
export function listRemoveKeys(args: Record<string, unknown>, path: string): string[] {
  const raw = args?.listRemove;
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('listRemove must be an object: {"<list argument>": [keys]}');
  }
  const keys = (raw as Record<string, unknown>)[path];
  if (keys === undefined) return [];
  if (!Array.isArray(keys)) throw new BadRequestException(`listRemove.${path} must be a list of keys`);
  return keys.map(textKey).filter(Boolean);
}

export function listReplaceRequested(args: Record<string, unknown>, path: string): boolean {
  const raw = args?.listReplace;
  if (raw === undefined || raw === null) return false;
  if (!Array.isArray(raw)) throw new BadRequestException('listReplace must be a list of argument names');
  return raw.some((p) => String(p).trim() === path);
}

/** Does the call touch this list at all (sent items, removals or a replace)? */
export function listTouched(args: Record<string, unknown>, path: string): boolean {
  return (
    readPath(args, path) !== undefined ||
    listRemoveKeys(args, path).length > 0 ||
    listReplaceRequested(args, path)
  );
}

function mergeItem<T>(saved: T, sent: T): T {
  if (
    saved && sent &&
    typeof saved === 'object' && typeof sent === 'object' &&
    !Array.isArray(saved) && !Array.isArray(sent)
  ) {
    const defined = Object.fromEntries(
      Object.entries(sent as Record<string, unknown>).filter(([, v]) => v !== undefined),
    );
    return { ...(saved as Record<string, unknown>), ...defined } as T;
  }
  return sent;
}

/**
 * Saved list + sent items (+ listRemove / listReplace) for one list argument.
 * Returns undefined when the call does not touch the list (leave it as it is).
 */
export function mergeListArg<T>(
  args: Record<string, unknown>,
  path: string,
  saved: readonly T[] | null | undefined,
  key: ListKeyFn<T>,
): T[] | undefined {
  const sentRaw = readPath(args, path);
  if (sentRaw !== undefined && sentRaw !== null && !Array.isArray(sentRaw)) {
    throw new BadRequestException(`${path} must be a list`);
  }
  const sent = (sentRaw ?? []) as T[];
  const remove = new Set(listRemoveKeys(args, path));
  const replace = listReplaceRequested(args, path);
  if (sentRaw === undefined && !remove.size && !replace) return undefined;

  let out: T[];
  if (replace) {
    out = [...sent];
  } else {
    out = [...(saved || [])];
    const at = new Map<string, number>();
    out.forEach((item, i) => at.set(key(item), i));
    for (const item of sent) {
      const k = key(item);
      const i = k ? at.get(k) : undefined;
      if (i !== undefined) {
        out[i] = mergeItem(out[i], item);
      } else {
        if (k) at.set(k, out.length);
        out.push(item);
      }
    }
  }
  if (remove.size) out = out.filter((item) => !remove.has(key(item)));
  return out;
}

/**
 * Same as mergeListArg, written back into a copy of `args` at `path` so the existing save code
 * (which replaces the list) gets the merged list. No-op when the list is not touched.
 */
export function withMergedList<T>(
  args: Record<string, unknown>,
  path: string,
  saved: readonly T[] | null | undefined,
  key: ListKeyFn<T>,
): Record<string, unknown> {
  const merged = mergeListArg(args, path, saved, key);
  if (merged === undefined) return args;
  const parts = path.split('.');
  const copy: Record<string, unknown> = { ...args };
  let cur = copy;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = cur[parts[i]];
    cur[parts[i]] = next && typeof next === 'object' && !Array.isArray(next) ? { ...(next as object) } : {};
    cur = cur[parts[i]] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = merged;
  return copy;
}
