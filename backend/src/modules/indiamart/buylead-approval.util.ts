import { createHash, randomBytes } from 'crypto';

/**
 * A person's Buy press on an IndiaMART BuyLead, proven on the server: the Leadhood Capture
 * extension asks for this token only after a person pressed Buy in its own confirm window, and
 * only the extension's sign-in (client type "capture") can get one (never an AI connection, never
 * a web page). reserve_buylead_purchase takes it once, for that card, within two minutes.
 */
export const BUY_APPROVAL_TTL_S = 120;

export type ApprovalStore = {
  set(key: string, value: string, ttlSeconds?: number): Promise<unknown>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
};

type Approval = { organizationId: string; userId: string; cardKey: string };

const storeKey = (token: string) =>
  `buylead:approval:${createHash('sha256').update(token).digest('hex')}`;

export async function issueBuyApproval(
  store: ApprovalStore,
  a: Approval,
): Promise<string> {
  const token = `viq_buy_${randomBytes(24).toString('base64url')}`;
  await store.set(storeKey(token), JSON.stringify(a), BUY_APPROVAL_TTL_S);
  return token;
}

/** True once for a live token of this org, person and card; the token is gone afterwards. */
export async function consumeBuyApproval(
  store: ApprovalStore,
  token: string | undefined | null,
  want: Approval,
): Promise<boolean> {
  if (!token || typeof token !== 'string' || token.length > 200) return false;
  const k = storeKey(token);
  const raw = await store.get(k);
  if (!raw) return false;
  let a: Approval;
  try {
    a = JSON.parse(raw) as Approval;
  } catch {
    return false;
  }
  if (
    a.organizationId !== want.organizationId ||
    a.userId !== want.userId ||
    a.cardKey !== want.cardKey
  )
    return false;
  // del() returning 1 is the claim: two calls with one token cannot both pass.
  return (await store.del(k)) === 1;
}
