/**
 * An org can connect several Instagram accounts. Callers that know which account they mean pass
 * its instance id or Instagram account id; only when none is named does the default account
 * (else the first connected one) answer.
 */
export type InstagramAccountRef = {
  /** instagram_instances.id */
  instanceId?: string | null;
  /** Instagram account id (also matched against the Page id and the stored IG user id). */
  instagramAccountId?: string | null;
};

type PickableInstance = {
  id: string;
  instagramAccountId?: string | null;
  pageId?: string | null;
  isDefault?: boolean | null;
  createdAt?: Date | string | null;
  metadata?: Record<string, any> | null;
};

const clean = (v: unknown) => String(v ?? '').trim();

export function hasInstagramAccountRef(ref: InstagramAccountRef | null | undefined): boolean {
  return Boolean(clean(ref?.instanceId) || clean(ref?.instagramAccountId));
}

function matches(row: PickableInstance, ref: InstagramAccountRef): boolean {
  const instanceId = clean(ref.instanceId);
  if (instanceId) return row.id === instanceId;
  const accountId = clean(ref.instagramAccountId);
  return [row.instagramAccountId, row.metadata?.igUserId, row.pageId].some(
    (v) => clean(v) !== '' && clean(v) === accountId,
  );
}

/** Default account first, then the oldest: the order "first account" means everywhere. */
export function orderInstagramInstances<T extends PickableInstance>(rows: T[]): T[] {
  const time = (r: T) => (r.createdAt ? new Date(r.createdAt).getTime() : 0);
  return [...rows].sort(
    (a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)) || time(a) - time(b),
  );
}

/**
 * The accounts a read covers: the named one (nothing when it is not this org's), or every
 * account when none is named.
 */
export function filterInstagramInstances<T extends PickableInstance>(
  rows: T[],
  ref?: InstagramAccountRef | null,
): T[] {
  if (!ref || !hasInstagramAccountRef(ref)) return orderInstagramInstances(rows);
  return rows.filter((r) => matches(r, ref));
}

/**
 * One account: the named one, or null when a name was given and no account matches (never a
 * different account). With no name: the default account, else the first connected one.
 */
export function pickInstagramInstance<T extends PickableInstance>(
  rows: T[],
  ref?: InstagramAccountRef | null,
): T | null {
  if (ref && hasInstagramAccountRef(ref)) return rows.find((r) => matches(r, ref)) ?? null;
  return orderInstagramInstances(rows)[0] ?? null;
}
