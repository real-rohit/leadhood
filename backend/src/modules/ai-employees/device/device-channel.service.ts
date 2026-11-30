import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, or } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeRuns, aiEmployees } from '../../../core/database/schema/ai_employees.js';
import {
  browserScreenshots,
  type BrowserCommand,
} from '../../../core/database/schema/browser_hands.js';
import type {
  BrowserTarget,
  DeviceChannel,
  DeviceCommand,
  DeviceResult,
} from '../contracts.js';
import { DeviceAccessService, versionOk } from './device-access.service.js';
import { existingCommandAction, outcomeOf } from './device-commands.util.js';
import { DeviceCommandsService } from './device-commands.service.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { deviceAttended, deviceReachable } from './device-presence.util.js';
import { DeviceRegistryService } from './device-registry.service.js';
import { cmdTimeoutFor, type CommandKind } from './device.constants.js';
import { browserToolAllowedOnSite } from './site-rules.util.js';

type DeviceError = Extract<DeviceResult, { ok: false }>['error'];
const DEVICE_ERRORS: ReadonlySet<string> = new Set<DeviceError>([
  'offline',
  'timeout',
  'blocked_origin',
  'stopped',
  'failed',
  'stale',
  'unattended',
  'guide_only',
  'needs_approval',
  'origin_mismatch',
]);

/** `DeviceCommand` plus the step it belongs to (the executor and the panel fill these). */
export interface DeviceSendCommand extends DeviceCommand {
  kind?: CommandKind;
  runId?: string | null;
  stepNo?: number | null;
  callIdx?: number | null;
  holdId?: string | null;
  expectedFp?: string | null;
  expectedSnap?: string | null;
}

/** What a probe returns (WS8 plan §5.1 rule 4), inside `DeviceResult.data`. */
export interface ProbeData {
  fp: string;
  snap: string;
  origin: string;
  url: string;
  commit: { is: boolean; why?: string };
  field?: { kind?: string };
  label?: string;
  role?: string;
  name?: string;
  formFields?: string[];
  formValues?: Record<string, string>;
  rect?: { x: number; y: number; w: number; h: number };
  screenshotId?: string | null;
  found?: boolean;
  ref?: string;
}

/**
 * The bridge to a member's Chrome (WS8 plan W3): the real `DeviceChannel` the run engine and the
 * browser_* executor use. Commands go through `browser_commands` (pulled by the extension, answered
 * once per idem key); the socket only nudges.
 *
 * Every dependency is optional so this provider still boots (and stays "offline", like the S0 stub)
 * where only `DeviceChannelService` is registered, until R8 wires DEVICE_PROVIDERS.
 */
@Injectable()
export class DeviceChannelService implements DeviceChannel {
  private readonly logger = new Logger(DeviceChannelService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly registry?: DeviceRegistryService,
    @Optional() private readonly commands?: DeviceCommandsService,
    @Optional() private readonly access?: DeviceAccessService,
    @Optional() private readonly nudges?: DeviceNudgeService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private get ready(): boolean {
    return !!(this.registry && this.commands && this.access && this.nudges);
  }

  /** Attended: reachable (presence or pull < 90 s), live session, panel seen < 60 s, last click < 30 min. */
  async isOnline(organizationId: string, userId: string): Promise<boolean> {
    if (!this.ready) return false;
    try {
      const state = await this.access!.orgState(organizationId);
      if (!state.usable) return false;
      const device = await this.registry!.liveDeviceFor(organizationId, userId);
      if (!device) return false;
      return deviceAttended(await this.registry!.facts(device));
    } catch {
      return false;
    }
  }

  async deviceIdFor(organizationId: string, userId: string): Promise<string | null> {
    if (!this.registry) return null;
    return (await this.registry.liveDeviceFor(organizationId, userId).catch(() => null))?.id ?? null;
  }

  async screenshotRef(screenshotId: string): Promise<{ key: string; sha256: string } | null> {
    if (!/^[0-9a-f-]{36}$/i.test(String(screenshotId || ''))) return null;
    const [row] = await this.db
      .select({ key: browserScreenshots.r2Key, sha256: browserScreenshots.sha256 })
      .from(browserScreenshots)
      .where(and(eq(browserScreenshots.id, screenshotId), isNull(browserScreenshots.deletedAt)))
      .limit(1);
    return row ?? null;
  }

  async commandOutcome(idemKey: string): Promise<{ status: 'done' | 'lost' | 'none'; result?: unknown }> {
    if (!this.commands) return { status: 'none' };
    const row = await this.commands.get(idemKey);
    return outcomeOf(row ? { status: row.status as never, result: resultData(row) } : null);
  }

  /**
   * Sends one command and waits for its answer. Server-side checks before queuing (the extension
   * checks again and wins): switches, a live device, the version, the site rule on the target origin
   * (and the URL of open_tab), reachable, and attended for AI commands (tool / probe).
   */
  async send(command: DeviceSendCommand): Promise<DeviceResult> {
    if (!this.ready) return fail('offline');
    const kind: CommandKind = command.kind ?? 'tool';
    const state = await this.access!.orgState(command.organizationId).catch(() => null);
    if (!state?.usable) return fail('stopped', 'Browser hands is switched off for this organization.');
    const device = await this.registry!.liveDeviceFor(command.organizationId, command.userId);
    if (!device) return fail('offline');
    if (!versionOk(device.extVersion)) return fail('failed', 'version_too_old');

    const orgRules = { blockedOrigins: state.settings.blockedOrigins };
    // browser_hand_over only shows the person a "Your turn" card in the panel: nothing is done in the
    // page, and it is needed exactly on sign-in, bank and other never-touch pages (or with no tab).
    if ((kind === 'tool' || kind === 'probe') && command.tool !== 'browser_hand_over') {
      // A probe only looks; the acting tool after it is checked by the executor on the probed origin.
      const toolForRule = kind === 'probe' ? 'browser_read_page' : command.tool;
      for (const where of [command.target?.origin, kind === 'tool' && command.tool === 'browser_open_tab' ? String(command.args?.url ?? '') : null]) {
        if (where === null || where === undefined) continue;
        const site = browserToolAllowedOnSite(toolForRule, where, orgRules);
        if (!site.allowed) return fail(site.reason ?? 'blocked_origin');
      }
    }

    const facts = await this.registry!.facts(device);
    if (!deviceReachable(facts)) return fail('offline');
    if ((kind === 'tool' || kind === 'probe') && !deviceAttended(facts)) return fail('unattended');

    const idemKey = command.idemKey || `ctl:${randomUUID()}`;
    const timeoutMs = cmdTimeoutFor(command.tool, command.timeoutMs);
    const { row, created } = await this.commands!.enqueue({
      organizationId: command.organizationId,
      userId: command.userId,
      deviceId: device.id,
      sessionId: facts.sessionId ?? null,
      runId: command.runId ?? null,
      stepNo: command.stepNo ?? null,
      callIdx: command.callIdx ?? null,
      idemKey,
      kind,
      tool: command.tool,
      args: command.args,
      target: { ...(command.target?.tabId !== undefined ? { tabId: command.target.tabId } : {}), origin: command.target?.origin },
      holdId: command.holdId ?? null,
      expectedFp: command.expectedFp ?? null,
      expectedSnap: command.expectedSnap ?? null,
      timeoutMs,
    });
    if (!created) {
      const action = existingCommandAction(row.status as never);
      if (action === 'return_stored') return toResult(row, command.target);
      if (action === 'lost') return fail('failed', 'lost');
    }
    await this.nudges!.nudge(device.id, 'cmd', { n: 1 });
    const answered = (await this.commands!.waitFor(idemKey, timeoutMs)) ?? (await this.commands!.timeOut(idemKey));
    return answered ? toResult(answered, command.target) : fail('timeout');
  }

  /**
   * A T0 probe before click / type / select (idem `probe:<probeKey>`): `{fp, snap, origin, url,
   * commit, field, label, role, name, formFields, rect, screenshotId}`. With `find: {role, name}` and
   * `reload: url`, the extension reloads the page and finds the element again by role and name (§7a).
   * Each re-probe needs its own probeKey (a done probe answers with its stored result).
   */
  async probe(input: {
    organizationId: string;
    userId: string;
    target: BrowserTarget;
    args: Record<string, unknown>;
    probeKey: string;
    runId?: string | null;
    stepNo?: number | null;
  }): Promise<DeviceResult & { data?: ProbeData }> {
    return this.send({
      organizationId: input.organizationId,
      userId: input.userId,
      target: input.target,
      tool: 'browser_read_page',
      args: input.args,
      idemKey: `probe:${input.probeKey}`,
      kind: 'probe',
      runId: input.runId ?? null,
      stepNo: input.stepNo ?? null,
    }) as Promise<DeviceResult & { data?: ProbeData }>;
  }

  /** The device came back online and attended: resume this person's waiting_device runs now. */
  async wakeWaitingRuns(organizationId: string, userId: string): Promise<number> {
    const runs = await this.db
      .select({ id: aiEmployeeRuns.id })
      .from(aiEmployeeRuns)
      .innerJoin(aiEmployees, eq(aiEmployees.id, aiEmployeeRuns.employeeId))
      .where(
        and(
          eq(aiEmployeeRuns.organizationId, organizationId),
          eq(aiEmployeeRuns.status, 'waiting_device'),
          or(
            eq(aiEmployees.sponsorUserId, userId),
            and(isNull(aiEmployees.sponsorUserId), eq(aiEmployees.createdBy, userId)),
          ),
        ),
      )
      .limit(50);
    if (!runs.length) return 0;
    const engine = await this.engine();
    if (!engine) return 0;
    let n = 0;
    for (const r of runs) {
      await engine
        .resume(r.id, { reason: 'device_online' })
        .then(() => n++)
        .catch((err: unknown) => this.logger.warn(`resume ${r.id} failed: ${String(err)}`));
    }
    return n;
  }

  /** The run engine, loaded lazily: run-engine.service imports this file (no load-time cycle). */
  private async engine(): Promise<{ resume: (runId: string, cause: { reason: 'device_online' }) => Promise<void> } | null> {
    try {
      const { RunEngineService } = await import('../engine/run-engine.service.js');
      return this.moduleRef.get(RunEngineService, { strict: false });
    } catch {
      return null;
    }
  }
}

const fail = (error: DeviceError, message?: string): DeviceResult => ({
  ok: false,
  error,
  ...(message ? { message } : {}),
});

function resultData(row: BrowserCommand): unknown {
  const r = (row.result ?? {}) as { data?: unknown };
  return r && typeof r === 'object' && 'data' in r ? r.data : row.result;
}

/** A finished command row → the contract's DeviceResult. */
export function toResult(row: BrowserCommand, target?: Partial<BrowserTarget>): DeviceResult {
  const r = (row.result ?? {}) as { origin?: string | null; tabId?: number | null };
  switch (row.status) {
    case 'done':
      return {
        ok: true,
        data: resultData(row),
        origin: r.origin || target?.origin || '',
        ...(typeof r.tabId === 'number' ? { tabId: r.tabId } : {}),
      };
    case 'failed': {
      const e = String(row.error || 'failed');
      const out = DEVICE_ERRORS.has(e)
        ? fail(e as DeviceError, row.message ?? undefined)
        : fail('failed', row.message || e);
      // What the extension sent with the refusal (needs_approval: fp / snap / target / screenshotId;
      // stale: reason / reopened / screenshotId) reaches the executor too.
      const data = resultData(row);
      return data && typeof data === 'object' ? ({ ...out, data } as DeviceResult) : out;
    }
    case 'cancelled':
      return fail('stopped');
    case 'expired':
      return fail('timeout');
    case 'lost':
      return fail('failed', 'lost');
    default:
      return fail('timeout');
  }
}
