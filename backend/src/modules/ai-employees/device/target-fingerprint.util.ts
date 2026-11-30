/**
 * §7a of the WS8 plan (owner decision 2026-11-10): a browser hold has no 5-minute expiry. Instead it
 * stores a target fingerprint in its args, and at execution the page is checked again:
 *   1. same page and target → run
 *   2. changed or gone → reopen / reload the hold's URL and find the target again by role + name
 *      (never by position or ref): found and identical → run; else no click, a new hold linked to the
 *      old one (supersedesHoldId), the old hold marked stale.
 * The idem key of the step never changes, so a step already done is never repeated.
 *
 * Pure: the executor (Track B) and DevicePanelService call these with probe results.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** What a hold stores about the element it was approved for (`hold.args.target`). */
export interface TargetFingerprint {
  /** scheme + host (+ port) */
  origin: string;
  /** URL path (no query, no hash) */
  path: string;
  /** The hold's page address, to reopen it. */
  url?: string;
  /** ARIA role (button, link, textbox, combobox …) */
  role: string;
  /** Accessible name / visible text, whitespace-folded. */
  name: string;
  /** Field names of the element's form, sorted (empty when not in a form). */
  formFields: string[];
  /** Non-secret current values of the form's fields by name (secrets are never sent). */
  formValues?: Record<string, string>;
  /** The values this step will type / select (from the call's args). */
  values?: Record<string, string>;
}

/** What a probe (or a re-find probe) returns about the element now. */
export interface ProbedTarget {
  found: boolean;
  origin?: string;
  url?: string;
  role?: string;
  name?: string;
  formFields?: string[];
  formValues?: Record<string, string>;
  /** Element fingerprint + region snapshot hash (the extension's own). */
  fp?: string;
  snap?: string;
  screenshotId?: string | null;
  ref?: string;
}

const fold = (s: unknown) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

export function pathOf(url: string | undefined | null): string {
  try {
    return new URL(String(url)).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return '';
  }
}

export function originOf(url: string | undefined | null): string {
  try {
    const u = new URL(String(url));
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return '';
  }
}

const sortedNames = (list: unknown): string[] =>
  [...new Set((Array.isArray(list) ? list : []).map((x) => fold(x)).filter(Boolean))].sort();

function sameMap(a: Record<string, string> | undefined, b: Record<string, string> | undefined): boolean {
  const ka = Object.keys(a ?? {}).sort();
  const kb = Object.keys(b ?? {}).sort();
  if (ka.length !== kb.length) return false;
  return ka.every((k, i) => k === kb[i] && String(a![k] ?? '') === String(b![k] ?? ''));
}

/** Builds the fingerprint a hold stores, from the probe and the step's own values. */
export function fingerprintFromProbe(
  probe: ProbedTarget,
  values?: Record<string, string>,
): TargetFingerprint {
  return {
    origin: (probe.origin || originOf(probe.url)).toLowerCase(),
    path: pathOf(probe.url),
    ...(probe.url ? { url: probe.url } : {}),
    role: fold(probe.role),
    name: fold(probe.name),
    formFields: sortedNames(probe.formFields),
    ...(probe.formValues ? { formValues: { ...probe.formValues } } : {}),
    ...(values && Object.keys(values).length ? { values: { ...values } } : {}),
  };
}

/** sha256 of the fingerprint (what `seenFp` / argsHash can carry). */
export function fingerprintHash(fp: TargetFingerprint): string {
  const canonical = JSON.stringify({
    origin: fp.origin,
    path: fp.path,
    role: fp.role,
    name: fp.name,
    formFields: [...fp.formFields].sort(),
    formValues: Object.fromEntries(Object.entries(fp.formValues ?? {}).sort()),
    values: Object.fromEntries(Object.entries(fp.values ?? {}).sort()),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export type TargetDiff = 'origin' | 'path' | 'gone' | 'role' | 'name' | 'form_fields' | 'form_values' | 'values';

/** What differs between the approved target and the element now; [] = identical. */
export function diffTarget(
  approved: TargetFingerprint,
  now: ProbedTarget,
  nowValues?: Record<string, string>,
): TargetDiff[] {
  if (!now.found) return ['gone'];
  const diffs: TargetDiff[] = [];
  const nowOrigin = (now.origin || originOf(now.url)).toLowerCase();
  if (nowOrigin !== approved.origin) diffs.push('origin');
  if (pathOf(now.url) !== approved.path) diffs.push('path');
  if (fold(now.role) !== approved.role) diffs.push('role');
  if (fold(now.name) !== approved.name) diffs.push('name');
  if (JSON.stringify(sortedNames(now.formFields)) !== JSON.stringify([...approved.formFields].sort()))
    diffs.push('form_fields');
  if (approved.formValues && !sameMap(approved.formValues, now.formValues)) diffs.push('form_values');
  if ((approved.values || nowValues) && !sameMap(approved.values, nowValues ?? approved.values))
    diffs.push('values');
  return diffs;
}

export type ReconcileStep =
  /** Same page and target: run with the fresh fp/snap. */
  | { action: 'run'; probe: ProbedTarget }
  /** Changed or gone: reload the hold's URL and find the target by role + name. */
  | { action: 'refind'; url: string; role: string; name: string; diffs: TargetDiff[] }
  /** Not found again, or still different: no click, ask again with a new linked hold. */
  | { action: 'rehold'; diffs: TargetDiff[]; probe: ProbedTarget | null };

/** First check at execution (before any reload). */
export function reconcileFirst(
  approved: TargetFingerprint,
  now: ProbedTarget,
  nowValues?: Record<string, string>,
): ReconcileStep {
  const diffs = diffTarget(approved, now, nowValues);
  if (!diffs.length) return { action: 'run', probe: now };
  // A different origin or different values are never "the same step" — no reload can fix them.
  if (diffs.includes('values') || (diffs.includes('origin') && !approved.url))
    return { action: 'rehold', diffs, probe: now.found ? now : null };
  const url = approved.url || `${approved.origin}${approved.path}`;
  return { action: 'refind', url, role: approved.role, name: approved.name, diffs };
}

/** Second check, after the reload + re-find by role and name. */
export function reconcileAfterRefind(
  approved: TargetFingerprint,
  refound: ProbedTarget,
  nowValues?: Record<string, string>,
): Exclude<ReconcileStep, { action: 'refind' }> {
  const diffs = diffTarget(approved, refound, nowValues);
  return diffs.length
    ? { action: 'rehold', diffs, probe: refound.found ? refound : null }
    : { action: 'run', probe: refound };
}

/**
 * The new hold asked when the page changed: same tool and args (fresh fp/snap/screenshot), linked
 * to the old one. WS4's HoldsService (R3) stores `supersedesHoldId` and marks the old hold stale.
 */
export interface ReholdRequest {
  supersedesHoldId: string;
  tool: string;
  args: Record<string, unknown>;
  diffs: TargetDiff[];
  screenshotId: string | null;
}

export function reholdRequest(input: {
  oldHoldId: string;
  tool: string;
  args: Record<string, unknown>;
  diffs: TargetDiff[];
  probe: ProbedTarget | null;
  values?: Record<string, string>;
}): ReholdRequest {
  const args: Record<string, unknown> = { ...input.args };
  if (input.probe) {
    if (input.probe.fp) args.fp = input.probe.fp;
    if (input.probe.snap) args.snap = input.probe.snap;
    if (input.probe.ref) args.ref = input.probe.ref;
    args.target = fingerprintFromProbe(input.probe, input.values);
  }
  const screenshotId = input.probe?.screenshotId ?? null;
  if (screenshotId) args.screenshotId = screenshotId;
  delete args.approvedHoldId;
  return {
    supersedesHoldId: input.oldHoldId,
    tool: input.tool,
    args,
    diffs: input.diffs,
    screenshotId,
  };
}

// ───────────── probe seal: what a hold shows and checks is what the server saw ─────────────

/**
 * The probe fields a commit call carries back (`fp`, `snap`, `screenshotId`, `target`, `ref`,
 * `snapshotId`). The model could change any of them between the needs_approval answer and its
 * commit:true call, so the server seals them (HMAC over the run, the tool and the fields) when it
 * answers needs_approval or asks again (§7a). The approval card, the panel's seenFp check and the
 * approved step use these fields only when the seal is the server's; otherwise they count as absent
 * (no label, no screenshot, and the approved step asks again with a fresh, sealed probe).
 */
export interface SealedProbe {
  ref: string | null;
  snapshotId: string | null;
  fp: string | null;
  snap: string | null;
  screenshotId: string | null;
  target: TargetFingerprint | null;
}

const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** A stored `target` in canonical form (no values added), or null when it is not a target. */
export function targetShape(t: unknown): TargetFingerprint | null {
  if (!t || typeof t !== 'object') return null;
  const o = t as Partial<TargetFingerprint>;
  if (!o.origin || !o.role) return null;
  const strMap = (m: unknown): Record<string, string> | undefined =>
    m && typeof m === 'object' && !Array.isArray(m)
      ? Object.fromEntries(Object.entries(m as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]))
      : undefined;
  const formValues = strMap(o.formValues);
  const values = strMap(o.values);
  return {
    origin: String(o.origin).toLowerCase(),
    path: String(o.path ?? ''),
    ...(o.url ? { url: String(o.url) } : {}),
    role: String(o.role),
    name: String(o.name ?? ''),
    formFields: Array.isArray(o.formFields) ? o.formFields.map(String) : [],
    ...(formValues ? { formValues } : {}),
    ...(values ? { values } : {}),
  };
}

function sealPayload(runId: string, tool: string, p: SealedProbe): string {
  return JSON.stringify({
    v: 1,
    runId,
    tool,
    ref: p.ref,
    snapshotId: p.snapshotId,
    fp: p.fp,
    snap: p.snap,
    screenshotId: p.screenshotId,
    target: p.target ? { h: fingerprintHash(p.target), url: p.target.url ?? null } : null,
  });
}

export function probeSeal(secret: string, runId: string, tool: string, p: SealedProbe): string {
  return createHmac('sha256', secret).update(sealPayload(runId, tool, p)).digest('hex');
}

/** The probe fields of a call's / hold's args as they would be sealed. */
export function probeFieldsOf(args: Record<string, unknown>): SealedProbe {
  return {
    ref: strOrNull(args.ref),
    snapshotId: strOrNull(args.snapshotId),
    fp: strOrNull(args.fp),
    snap: strOrNull(args.snap),
    screenshotId: strOrNull(args.screenshotId),
    target: targetShape(args.target),
  };
}

/** Seals the probe fields in `args` (returns a copy with `seal`). */
export function withSeal(secret: string | null, runId: string, tool: string, args: Record<string, unknown>): Record<string, unknown> {
  const out = { ...args };
  delete out.seal;
  if (!secret || !runId) return out;
  out.seal = probeSeal(secret, runId, tool, probeFieldsOf(out));
  return out;
}

/** The probe fields of `args`, only when `args.seal` is the server's seal of them; else null. */
export function sealedProbeOf(
  secret: string | null,
  runId: string | null | undefined,
  tool: string,
  args: Record<string, unknown> | null | undefined,
): SealedProbe | null {
  if (!secret || !runId || !args) return null;
  const seal = args.seal;
  if (typeof seal !== 'string' || !/^[0-9a-f]{64}$/.test(seal)) return null;
  const fields = probeFieldsOf(args);
  const want = Buffer.from(probeSeal(secret, runId, tool, fields), 'hex');
  const got = Buffer.from(seal, 'hex');
  return want.length === got.length && timingSafeEqual(want, got) ? fields : null;
}
