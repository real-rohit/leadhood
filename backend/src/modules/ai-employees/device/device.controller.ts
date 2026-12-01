import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  HttpCode,
  HttpException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { BrowserHandsOffError, DeviceAccessService } from './device-access.service.js';
import { DeviceAuthGuard, DevicePairing, type DeviceRequestContext } from './device-auth.guard.js';
import { DeviceCommandsService, type PostedResult } from './device-commands.service.js';
import { DeviceLookupService } from './device-lookup.service.js';
import { DevicePanelService, type DeviceCaller } from './device-panel.service.js';
import { attendedMinutesLeft } from './device-presence.util.js';
import { DeviceRegistryService, type PairInput } from './device-registry.service.js';
import { DeviceScreenshotsService } from './device-screenshots.service.js';
import { DEVICE_GATE_READY, PANEL_HEARTBEAT_MS } from './device.constants.js';

/** The guard's context (DeviceAuthGuard sets `req.deviceAuth`). */
const DeviceCtx = createParamDecorator((_: unknown, ctx: ExecutionContext): DeviceRequestContext => {
  const req = ctx.switchToHttp().getRequest<{ deviceAuth?: DeviceRequestContext }>();
  if (!req.deviceAuth) throw new HttpException({ error: 'device_auth' }, 401);
  return req.deviceAuth;
});

const caller = (ctx: DeviceRequestContext): DeviceCaller => {
  if (!ctx.device) throw new HttpException({ error: 'device_auth' }, 401);
  return { organizationId: ctx.organizationId, userId: ctx.userId, role: ctx.role, device: ctx.device };
};

const header = (req: { headers: Record<string, unknown> }, name: string) => {
  const v = req.headers[name];
  return Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : '';
};

const sid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

/**
 * The Capture extension's browser bridge (WS8 plan §6). Every route is POST and signed (DeviceAuthGuard);
 * the socket only nudges. Request and response shapes: docs/ai-agent/ws8-browser-hands-api.md.
 */
@Controller('device')
@UseGuards(DeviceAuthGuard)
export class DeviceController {
  constructor(
    private readonly access: DeviceAccessService,
    private readonly registry: DeviceRegistryService,
    private readonly commands: DeviceCommandsService,
    private readonly panel: DevicePanelService,
    private readonly screenshots: DeviceScreenshotsService,
    private readonly lookup: DeviceLookupService,
  ) {}

  /** "Connect this browser": {publicKey, name, extVersion, capabilities, grantedOrigins} + x-viq-pair-sig / x-viq-ts. */
  @Post('pair')
  @DevicePairing()
  @HttpCode(200)
  pair(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    return this.registry.pair(
      { organizationId: ctx.organizationId, userId: ctx.userId, role: ctx.role, apiKeyId: ctx.apiKeyId },
      { publicKey: undefined, ...(body ?? {}) } as PairInput,
      ctx.pairProof!,
    );
  }

  /** Who this device is, the switches and the panel language source. */
  @Post('me')
  @HttpCode(200)
  async me(@DeviceCtx() ctx: DeviceRequestContext) {
    const c = caller(ctx);
    const state = await this.access.orgState(c.organizationId);
    const facts = await this.registry.facts(c.device);
    return {
      deviceId: c.device.id,
      name: c.device.name,
      userId: c.userId,
      role: c.role,
      organizationId: c.organizationId,
      usable: state.usable,
      gateReady: DEVICE_GATE_READY,
      lookupEnabled: state.settings.lookup.enabled,
      debuggerAllowed: state.settings.debuggerAllowed,
      screenshots: state.settings.screenshots,
      sessionId: facts.sessionId ?? null,
      attendedMinutesLeft: attendedMinutesLeft(facts.session?.lastClickAt),
      heartbeatMs: PANEL_HEARTBEAT_MS,
    };
  }

  /**
   * {panelOpen, sessionId?, extVersion, grantedOrigins?, capabilities?} → {commands (leased, at most 5),
   * holds (nonce on first issue), tasks, lookup, siteRules (org additions; they only restrict)}.
   */
  @Post('pull')
  @HttpCode(200)
  async pull(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    await this.registry.touchPull(c.device.id, body ?? {});
    const sessionId = sid(body?.sessionId);
    if (body?.panelOpen === true) await this.registry.touchSession(c.device.id, sessionId);
    const state = await this.access.orgState(c.organizationId);
    if (!state.usable) return { off: true, commands: [], holds: [], tasks: [], lookup: null };
    const leased = await this.commands.lease(c.device.id);
    const facts = await this.registry.facts(c.device);
    const liveSession = facts.sessionId ?? null;
    return {
      off: false,
      commands: await this.commands.envelopes(leased),
      holds: await this.panel.pendingHolds(c, liveSession),
      tasks: await this.panel.taskViews(c, liveSession),
      lookup: await this.lookup.liveFor({ id: c.device.id, organizationId: c.organizationId, userId: c.userId }),
      session: liveSession ? { sessionId: liveSession, attendedMinutesLeft: attendedMinutesLeft(facts.session?.lastClickAt) } : null,
      siteRules: {
        blockedOrigins: state.settings.blockedOrigins,
        approveEveryStepOrigins: state.settings.approveEveryStepOrigins,
      },
    };
  }

  /** {ok, data?, error?, message?, origin, tabId?, fp?, durationMs, screenshotId?} → 200 | 200 {duplicate} | 409 {state}. */
  @Post('commands/:idemKey/result')
  @HttpCode(200)
  async result(
    @DeviceCtx() ctx: DeviceRequestContext,
    @Param('idemKey') idemKey: string,
    @Body() body: PostedResult,
  ) {
    const c = caller(ctx);
    const out = await this.commands.postResult(c.device.id, decodeURIComponent(String(idemKey || '')).slice(0, 300), {
      ok: body?.ok === true,
      data: body?.data,
      error: body?.error ?? null,
      message: body?.message ?? null,
      origin: body?.origin ?? null,
      tabId: typeof body?.tabId === 'number' ? body.tabId : null,
      fp: typeof body?.fp === 'string' ? body.fp.slice(0, 64) : null,
      durationMs: typeof body?.durationMs === 'number' ? body.durationMs : null,
      screenshotId: body?.screenshotId ?? null,
    });
    if (out.http !== 200) throw new HttpException(out.body, out.http);
    return out.body;
  }

  /** Raw JPEG (Content-Type application/octet-stream); headers x-viq-idem, x-viq-sha256, x-viq-blurred. */
  @Post('screenshots')
  @HttpCode(200)
  async screenshot(@DeviceCtx() ctx: DeviceRequestContext, @Req() req: { body?: unknown; headers: Record<string, unknown> }) {
    const c = caller(ctx);
    // Only while Browser hands is on, only for a command of this device that is still open, and no
    // after-step pictures when the org keeps screenshots for approvals only.
    const state = await this.access.orgState(c.organizationId);
    if (!state.usable) throw new BrowserHandsOffError(!state.v2On ? 'v2_off' : !state.moduleOn ? 'module_off' : 'not_enabled');
    if (state.settings.screenshots === 'holds_only' && header(req, 'x-viq-purpose') === 'step')
      throw new HttpException({ error: 'screenshots_holds_only', message: 'Screenshots are kept for approvals only.' }, 403);
    const cmd = await this.commands.get(header(req, 'x-viq-idem'));
    if (!cmd || cmd.deviceId !== c.device.id || !['queued', 'leased'].includes(cmd.status))
      throw new HttpException({ error: 'no_open_command', message: 'This picture does not belong to an open step.' }, 409);
    return this.screenshots.upload({ id: c.device.id, organizationId: c.organizationId, userId: c.userId }, req.body, {
      idemKey: header(req, 'x-viq-idem'),
      sha256: header(req, 'x-viq-sha256'),
      blurred: header(req, 'x-viq-blurred'),
      width: header(req, 'x-viq-width'),
      height: header(req, 'x-viq-height'),
      origin: header(req, 'x-viq-origin'),
    });
  }

  /** {tabId, origin, clickAt}: start or extend the attended session (a local click). */
  @Post('sessions')
  @HttpCode(200)
  session(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    return this.panel.startSession(caller(ctx), body ?? {});
  }

  /** {reason}: panel closed or "Done". */
  @Post('sessions/:id/end')
  @HttpCode(200)
  endSession(@DeviceCtx() ctx: DeviceRequestContext, @Param('id') id: string, @Body() body: Record<string, unknown>) {
    const reason = body?.reason === 'signed_out' ? 'signed_out' : 'closed';
    return this.panel.endSession(caller(ctx), id, reason);
  }

  /** {sessionId, goal, startUrl?, tab?} starts a task; {taskId, accept:true|false, sessionId} answers a request. */
  @Post('tasks')
  @HttpCode(200)
  tasks(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    const tab = body?.tab && typeof body.tab === 'object' ? (body.tab as { origin?: string; url?: string; title?: string }) : undefined;
    if (typeof body?.taskId === 'string') {
      if (body.accept === true) return this.panel.acceptTask(c, { taskId: body.taskId, sessionId: body.sessionId, tab });
      return this.panel.declineTask(c, body.taskId);
    }
    return this.panel.startTask(c, { sessionId: body?.sessionId, goal: body?.goal, startUrl: body?.startUrl, continueOf: body?.continueOf, tab });
  }

  /** Rotates a hold's nonce (after a panel reload). */
  @Post('holds/:holdId/nonce')
  @HttpCode(200)
  nonce(@DeviceCtx() ctx: DeviceRequestContext, @Param('holdId') holdId: string) {
    return this.panel.rotateNonce(caller(ctx), holdId);
  }

  /** {action:'approve'|'reject', nonce, seenFp?, forSession?} → HoldDecisionResult. */
  @Post('holds/:holdId/decide')
  @HttpCode(200)
  decide(@DeviceCtx() ctx: DeviceRequestContext, @Param('holdId') holdId: string, @Body() body: Record<string, unknown>) {
    return this.panel.decide(caller(ctx), holdId, body ?? {});
  }

  /** Panel Stop {sessionId?}. */
  @Post('stop')
  @HttpCode(200)
  stop(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    return this.panel.stop(caller(ctx), sid(body?.sessionId));
  }

  /** Extension kill switch: the device is revoked (extension_disconnect). Works with the module off. */
  @Post('disconnect')
  @HttpCode(200)
  async disconnect(@DeviceCtx() ctx: DeviceRequestContext) {
    const c = caller(ctx);
    await this.registry.revoke(c.device.id, { byUserId: c.userId, reason: 'extension_disconnect', actorKind: 'extension' });
    return { disconnected: true };
  }

  /** {jobId}: the person's Start (trusted click; the popup / panel asks host permissions first). */
  @Post('lookup/start')
  @HttpCode(200)
  lookupStart(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    return this.lookup.begin({ organizationId: c.organizationId, userId: c.userId, deviceId: c.device.id }, String(body?.jobId ?? ''));
  }

  @Post('lookup/pause')
  @HttpCode(200)
  lookupPause(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    return this.lookup.pause({ organizationId: c.organizationId, userId: c.userId, role: c.role, kind: 'extension' }, String(body?.jobId ?? ''));
  }

  @Post('lookup/resume')
  @HttpCode(200)
  lookupResume(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    // The panel's Resume button: the person's own click in their own browser.
    return this.lookup.resume({ organizationId: c.organizationId, userId: c.userId, role: c.role, kind: 'extension' }, String(body?.jobId ?? ''), {
      personsOwnClick: true,
    });
  }

  /** {jobId} → {state:'lookup', rowId, query, source, url, leaseUntil} | {state:'wait', waitSec} | {state:'paused', reason} | {state:'done'|'stopped'|'not_running'}. */
  @Post('lookup/next')
  @HttpCode(200)
  lookupNext(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    return this.lookup.next({ id: c.device.id, organizationId: c.organizationId, userId: c.userId }, String(body?.jobId ?? ''));
  }

  /** {jobId, rowId, phone?, sourceUrl?, source, status: found|not_found|failed|try_next|challenge}. */
  @Post('lookup/result')
  @HttpCode(200)
  lookupResult(@DeviceCtx() ctx: DeviceRequestContext, @Body() body: Record<string, unknown>) {
    const c = caller(ctx);
    return this.lookup.result({ id: c.device.id, organizationId: c.organizationId, userId: c.userId }, body ?? {});
  }
}

