/**
 * "Always allow like this" bounds (plan §3 Approvals, D6). Pure: no Nest, no database.
 *
 * - T1-T2: the call stays inside the arguments of the approved hold. Every id-like argument
 *   (`…Id`, `…Ids`, stage / status / role / priority) must equal the approved value (lists: a
 *   subset); free text (a note, a title) may differ.
 * - T3: a template send only: the template must be one of `templateIds`, the lead one of
 *   `leadIds` (when set), and the call may carry no free text.
 * - T5: an amount at or under `amountCeilingInr`.
 * - Never T4, T6, T7 or T8.
 * A call outside the bounds is not covered: the tier's normal mode (a hold) applies.
 */
import { HOLD_DEFAULTS, type Limits, type Tier } from '../contracts.js';

const ID_KEY =
  /(Id|Ids|^id|^ids)$|^(stage|status|role|priority|channel|instanceId)$/;
/** Argument keys that carry free text a person would want to read before it goes to a customer. */
export const FREE_TEXT_KEYS = [
  'content',
  'text',
  'message',
  'body',
  'plannedMessage',
  'caption',
  'note',
  'subject',
] as const;

export function hasFreeText(args: Record<string, unknown>): boolean {
  return FREE_TEXT_KEYS.some(
    (k) => typeof args[k] === 'string' && args[k].trim() !== '',
  );
}

/** A scalar argument as text (objects never count as an id). */
export const scalarText = (v: unknown): string | null =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? String(v)
    : null;

const asList = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [v])
    .map(scalarText)
    .filter((x): x is string => x != null && x !== '');

/** Amount in rupees a money call carries (proforma total, quote, payment). */
export function amountInrOf(args: Record<string, unknown>): number | null {
  for (const k of ['amountInr', 'total', 'amount', 'grandTotal', 'totalInr']) {
    const n = Number(args[k]);
    if (args[k] != null && args[k] !== '' && Number.isFinite(n)) return n;
  }
  return null;
}

/** T1-T2: every id-like argument of the call matches the approved one (lists: subset). */
export function withinArgBounds(
  bounds: Record<string, unknown>,
  args: Record<string, unknown>,
): boolean {
  for (const [key, value] of Object.entries(args)) {
    if (key === 'confirm' || !ID_KEY.test(key)) continue;
    if (!(key in bounds)) return false;
    const allowed = new Set(asList(bounds[key]));
    if (!asList(value).every((v) => allowed.has(v))) return false;
  }
  return true;
}

/** Does this standing "always allow" grant cover this exact call? */
export function alwaysAllowCovers(
  limits: Limits,
  tier: Tier,
  args: Record<string, unknown>,
): boolean {
  if ((HOLD_DEFAULTS.alwaysAllowNeverTiers as readonly number[]).includes(tier))
    return false;
  if (tier === 3) {
    if (hasFreeText(args)) return false;
    const template = scalarText(args.templateId ?? args.templateName);
    if (!limits.templateIds?.length || template == null) return false;
    if (!limits.templateIds.includes(template)) return false;
    if (limits.leadIds?.length) {
      const leads = [...asList(args.leadId), ...asList(args.leadIds)];
      if (!leads.length || !leads.every((l) => limits.leadIds!.includes(l)))
        return false;
    } else return false; // a segment-wide grant needs the segment check (not built): never covers
    return true;
  }
  if (tier === 5) {
    const amount = amountInrOf(args);
    return (
      limits.amountCeilingInr != null &&
      amount != null &&
      amount <= limits.amountCeilingInr
    );
  }
  if (tier === 1 || tier === 2) {
    if (!limits.argBounds) return false;
    return withinArgBounds(limits.argBounds, args);
  }
  return false;
}
