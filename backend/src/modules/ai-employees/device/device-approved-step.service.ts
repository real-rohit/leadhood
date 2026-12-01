import { Injectable, Optional } from '@nestjs/common';
import {
  policyBlockedResult,
  textRef,
  type BrowserTarget,
  type DeviceResult,
  type HoldRequest,
  type PolicyBlockedResult,
  type TextRef,
  type Tier,
} from '../contracts.js';
import { HoldsService, argsHashOf } from '../holds/holds.service.js';
import { DeviceChannelService, type ProbeData } from './device-channel.service.js';
import { REFUSED_FIELD_KINDS, probeSealSecret } from './device.constants.js';
import { browserToolAllowedOnSite } from './site-rules.util.js';
import {
  fingerprintFromProbe,
  originOf,
  reconcileAfterRefind,
  reconcileFirst,
  reholdRequest,
  sealedProbeOf,
  targetShape,
  withSeal,
  type ProbedTarget,
  type TargetFingerprint,
} from './target-fingerprint.util.js';

export interface ApprovedStepInput {
  organizationId: string;
  /** Whose browser (the person; the sponsor for P4 employees). */
  userId: string;
  runId: string;
  stepNo: number;
  callIdx: number;
  /** stepIdemKey(runId, stepNo, callIdx): never changes, so a done step is never repeated. */
  idemKey: string;
  hold: {
    id: string;
    employeeId: string;
    tool: string;
    tier: Tier;
    args: Record<string, unknown>;
    preview?: unknown;
    stepId?: string | null;
  };
  /** The call's args (the hold's, or edited ones). */
  args: Record<string, unknown>;
  target: BrowserTarget;
  /** The org's own never-touch list (the server checks every probe against it). */
  orgRules?: { blockedOrigins: string[] };
}

export type ApprovedStepOutcome =
  | { kind: 'ran'; result: DeviceResult }
  | { kind: 'failed'; result: DeviceResult }
  /** The page changed: no click; a new self hold linked to the old one (HoldsService marks the old one stale). */
  | { kind: 'rehold'; holdId: string; result: PolicyBlockedResult & { supersedesHoldId: string } };

/** The values a step types / selects, for the fingerprint's `values` (same values = same step). */
export function stepValues(tool: string, args: Record<string, unknown>): Record<string, string> | undefined {
  if (tool === 'browser_type' && typeof args.text === 'string') return { text: args.text };
  if (tool === 'browser_select') {
    const v: Record<string, string> = {};
    if (typeof args.value === 'string') v.value = args.value;
    if (typeof args.label === 'string') v.label = args.label;
    return Object.keys(v).length ? v : undefined;
  }
  return undefined;
}

const probed = (d: ProbeData | undefined, found = true): ProbedTarget =>
  d
    ? {
        found: d.found !== false && found,
        origin: d.origin,
        url: d.url,
        role: d.role,
        name: d.name ?? d.label,
        formFields: d.formFields,
        formValues: d.formValues,
        fp: d.fp,
        snap: d.snap,
        screenshotId: d.screenshotId ?? null,
        ref: d.ref,
      }
    : { found: false };

/**
 * §7a of the WS8 plan (owner decision 2026-11-10): runs an approved browser step only on the same
 * page. The executor (Track B) calls this when `approvedHoldId` is set:
 *   probe now → same → send with the fresh fp / snap
 *   changed / gone → reload the hold's URL, find the target by role + name → same → send
 *   else → no click: a new hold linked to the old one with a fresh screenshot.
 */
@Injectable()
export class DeviceApprovedStepService {
  constructor(
    private readonly channel: DeviceChannelService,
    @Optional() private readonly holds?: HoldsService,
  ) {}

  async run(input: ApprovedStepInput): Promise<ApprovedStepOutcome> {
    const values = stepValues(input.hold.tool, input.args);
    // Only what the server itself saw counts: the hold's probe fields under the server's seal.
    const sealed = sealedProbeOf(probeSealSecret(), input.runId, input.hold.tool, input.hold.args);
    const approved = sealed?.target ? approvedFingerprint({ target: sealed.target }, values) : null;
    const base = {
      organizationId: input.organizationId,
      userId: input.userId,
      target: input.target,
      runId: input.runId,
      stepNo: input.stepNo,
    };
    // Probe keys are per hold: after a re-approval the page is probed again, never answered from an
    // earlier hold's stored probe.
    const keyBase = `${input.idemKey}:${input.hold.id}`;
    const ref = sealed?.ref ?? (typeof input.args.ref === 'string' ? input.args.ref : undefined);
    const snapshotId = sealed?.snapshotId ?? (typeof input.args.snapshotId === 'string' ? input.args.snapshotId : undefined);
    const stepArgs = probeStepArgs(input.hold.tool, input.args);

    const p1 = await this.channel.probe({
      ...base,
      args: { tabId: input.target.tabId, origin: input.target.origin, ref, snapshotId, ...stepArgs },
      probeKey: `${keyBase}:ap1`,
    });
    if (!p1.ok && !['stale', 'failed'].includes(p1.error)) return { kind: 'failed', result: p1 };
    const d1 = p1.ok ? (p1.data as ProbeData) : undefined;
    if (d1 && d1.found !== false) {
      const refused = this.probeRefusal(input, d1);
      if (refused) return { kind: 'failed', result: refused };
    }
    const now = p1.ok ? probed(d1) : { found: false };
    const shotOf = (r: DeviceResult) => {
      const id = (r as { data?: { screenshotId?: unknown } }).data?.screenshotId;
      return typeof id === 'string' && id ? id : null;
    };

    if (!approved) {
      // A hold without a sealed target: only the identical element (sealed fp) runs.
      if (p1.ok && sealed?.fp && d1?.fp === sealed.fp) return { kind: 'ran', result: await this.send(input, now, null) };
      return this.rehold(input, ['gone'], now.found ? now : null, values, null, shotOf(p1));
    }

    let step = reconcileFirst(approved, now, values);
    let lastShot = shotOf(p1);
    if (step.action === 'refind') {
      const p2 = await this.channel.probe({
        ...base,
        args: { tabId: input.target.tabId, origin: input.target.origin, reload: step.url, find: { role: step.role, name: step.name }, ...stepArgs },
        probeKey: `${keyBase}:ap2`,
      });
      if (!p2.ok && !['stale', 'failed'].includes(p2.error)) return { kind: 'failed', result: p2 };
      const d2 = p2.ok ? (p2.data as ProbeData) : undefined;
      if (d2 && d2.found !== false) {
        const refused = this.probeRefusal(input, d2);
        if (refused) return { kind: 'failed', result: refused };
      }
      lastShot = shotOf(p2) ?? lastShot;
      step = reconcileAfterRefind(approved, p2.ok ? probed(d2) : { found: false }, values);
    }
    if (step.action === 'run') return { kind: 'ran', result: await this.send(input, step.probe, approved) };
    return this.rehold(input, step.diffs, step.probe, values, approved, lastShot);
  }

  /**
   * The server's own rules on what a probe saw (the extension checks again in the same tick): the
   * tab is still on the step's origin, the page is not a never-touch / guide-only page for this tool
   * (built-in lists + the org's blocked list) and the element is not a refused field.
   */
  private probeRefusal(input: ApprovedStepInput, d: ProbeData): DeviceResult | null {
    const real = String(d.origin || originOf(d.url) || '').toLowerCase();
    if (!real || real !== String(input.target.origin || '').toLowerCase())
      return { ok: false, error: 'origin_mismatch', message: 'The tab is not on the page this step was approved for. Nothing was done.' };
    const site = browserToolAllowedOnSite(input.hold.tool, d.url || real, { blockedOrigins: input.orgRules?.blockedOrigins ?? [] });
    if (!site.allowed) return { ok: false, error: site.reason ?? 'blocked_origin' };
    const kind = String(d.field?.kind ?? '').toLowerCase();
    if (kind && REFUSED_FIELD_KINDS.has(kind))
      return { ok: false, error: 'failed', message: `Leadhood never fills ${kind} fields. Nothing was done.` };
    return null;
  }

  private send(input: ApprovedStepInput, probe: ProbedTarget, approved: TargetFingerprint | null): Promise<DeviceResult> {
    const args: Record<string, unknown> = { ...input.args, ...(probe.ref ? { ref: probe.ref } : {}) };
    // The extension re-finds by this target: only the sealed one, never one the model wrote.
    delete args.seal;
    if (approved) args.target = approved;
    else delete args.target;
    return this.channel.send({
      organizationId: input.organizationId,
      userId: input.userId,
      target: input.target,
      tool: input.hold.tool as never,
      args,
      idemKey: input.idemKey,
      kind: 'tool',
      runId: input.runId,
      stepNo: input.stepNo,
      callIdx: input.callIdx,
      holdId: input.hold.id,
      expectedFp: probe.fp ?? null,
      expectedSnap: probe.snap ?? null,
    });
  }

  private async rehold(
    input: ApprovedStepInput,
    diffs: Parameters<typeof reholdRequest>[0]['diffs'],
    probe: ProbedTarget | null,
    values: Record<string, string> | undefined,
    approved: TargetFingerprint | null,
    freshShot: string | null,
  ): Promise<ApprovedStepOutcome> {
    const rr = reholdRequest({ oldHoldId: input.hold.id, tool: input.hold.tool, args: input.args, diffs, probe, values });
    if (!probe) {
      // Nothing found now: no fp / snap from the old call; the intended target stays only when it
      // was sealed, and the card shows the fresh screenshot of the page as it is now.
      delete rr.args.fp;
      delete rr.args.snap;
      if (approved) rr.args.target = approved;
      else delete rr.args.target;
      if (freshShot) rr.args.screenshotId = freshShot;
      else delete rr.args.screenshotId;
    }
    const args = withSeal(probeSealSecret(), input.runId, input.hold.tool, rr.args);
    const reason = textRef('hold.page_changed', { diffs: diffs as string[] });
    if (!this.holds) {
      return { kind: 'failed', result: { ok: false, error: 'stale', message: 'The page changed after approval.' } };
    }
    // R3 (WS4 holds): a self hold for the person in the panel (normal v2 expiry, no phone push),
    // linked to the old hold; HoldsService.create marks the old one `stale` (journaled).
    const request: HoldRequest = {
      organizationId: input.organizationId,
      employeeId: input.hold.employeeId,
      runId: input.runId,
      stepId: input.hold.stepId ?? null,
      tool: input.hold.tool,
      tier: input.hold.tier,
      args,
      argsHash: argsHashOf(args),
      preview: browserHoldPreview(input.hold.preview, input.hold.tool, args),
      reason,
      approverIds: [input.userId],
      selfApprove: true,
      supersedesHoldId: input.hold.id,
    };
    const created = await this.holds.create(request);
    // The engine parks the run on this new hold id (same idem key): exactly the gate's hold shape.
    const blocked = policyBlockedResult({ outcome: 'hold', reason, holdId: created.holdId }, input.hold.tool);
    return { kind: 'rehold', holdId: created.holdId, result: { ...blocked, supersedesHoldId: input.hold.id } };
  }
}

/**
 * The card of a browser hold (WS5 / WS6 Approvals and the panel read `preview.params.screenshotId`,
 * fallback `args.screenshotId`): the old card's text with this hold's own screenshot. The self-hold
 * flags of an older hold are dropped (HoldsService.create sets this hold's own).
 */
export function browserHoldPreview(old: unknown, tool: string, args: Record<string, unknown>): TextRef {
  const base = old && typeof old === 'object' && typeof (old as TextRef).kind === 'string' ? (old as TextRef) : textRef('hold.browser_step', { tool });
  const params: NonNullable<TextRef['params']> = { ...(base.params ?? {}) };
  delete params.selfApprove;
  delete params.supersedesHoldId;
  const shot = typeof args.screenshotId === 'string' && args.screenshotId ? args.screenshotId : null;
  if (shot) params.screenshotId = shot;
  else delete params.screenshotId;
  return { kind: base.kind, params };
}

/** What a probe needs to know about the step after it (commit detection and target.values). */
export function probeStepArgs(tool: string, args: Record<string, unknown>): Record<string, unknown> {
  const action = tool === 'browser_type' ? 'type' : tool === 'browser_select' ? 'select' : 'click';
  const out: Record<string, unknown> = { action };
  if (action === 'type') {
    if (typeof args.text === 'string') out.text = args.text;
    if (args.submit === true) out.submit = true;
  } else if (action === 'select') {
    if (typeof args.value === 'string') out.value = args.value;
    if (typeof args.label === 'string') out.label = args.label;
  }
  return out;
}

/** The fingerprint a hold stored (`args.target`), with the step's values. */
export function approvedFingerprint(
  holdArgs: Record<string, unknown>,
  values?: Record<string, string>,
): TargetFingerprint | null {
  const t = targetShape(holdArgs.target);
  if (!t) return null;
  return t.values ? t : values ? { ...t, values } : t;
}

/** The `target` a commit / hold call should store in its args, from the first probe. */
export function holdTargetFromProbe(probe: ProbeData, tool: string, args: Record<string, unknown>): TargetFingerprint {
  return fingerprintFromProbe(probed(probe), stepValues(tool, args));
}
