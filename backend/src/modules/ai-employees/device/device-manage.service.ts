import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { browserTasks } from '../../../core/database/schema/browser_hands.js';
import { DeviceAccessService, isOwnerAdminRole } from './device-access.service.js';
import { DeviceLookupService, type LookupActor } from './device-lookup.service.js';
import { DevicePanelService } from './device-panel.service.js';
import { DeviceRegistryService } from './device-registry.service.js';
import { DeviceScreenshotsService } from './device-screenshots.service.js';
import { BrowserHandsSettingsError, type BrowserHandsPatch } from './device-settings.util.js';
import { SITE_RULES } from './site-rules.data.js';
import type { TaskRequesterKind } from './device.constants.js';

/**
 * Who calls a management method: a person on the web (kind human), or an MCP caller (Track B maps
 * the McpActor: mcp_key / webmcp / assistant / ai_employee). Same permissions on both paths.
 */
export interface ManageActor {
  organizationId: string;
  userId: string;
  role: string;
  kind: TaskRequesterKind;
}

/**
 * The management surface of the browser hands (WS8 plan §5.2): used by the web page
 * (/api/browser-hands/*) and by the MCP tools (Track B: list_browser_devices, disconnect_browser_device,
 * request_browser_task, get_browser_task, list_browser_tasks, stop_browser_task, get_browser_screenshot,
 * get/update_browser_hands_settings, start_phone_lookup, get_phone_lookup_jobs, pause/resume/cancel).
 * Members see their own devices and tasks; owner / admin see everyone's.
 */
@Injectable()
export class DeviceManageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly access: DeviceAccessService,
    private readonly registry: DeviceRegistryService,
    private readonly panel: DevicePanelService,
    private readonly screenshots: DeviceScreenshotsService,
    private readonly lookup: DeviceLookupService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The user whose rows a call reads: self, or anyone for owner / admin. */
  private scopeUser(actor: ManageActor, requested?: unknown): string | null {
    const want = typeof requested === 'string' && requested ? requested : null;
    if (isOwnerAdminRole(actor.role)) return want;
    if (want && want !== actor.userId) throw new ForbiddenException("You can only see your own browser.");
    return actor.userId;
  }

  async status(actor: ManageActor) {
    const s = await this.access.orgState(actor.organizationId);
    return {
      v2On: s.v2On,
      moduleOn: s.moduleOn,
      enabled: s.settings.enabled,
      usable: s.usable,
      employeesModuleOn: s.employeesModuleOn,
      employeesUsable: s.employeesUsable,
    };
  }

  async listDevices(actor: ManageActor, input: { userId?: unknown; includeRevoked?: unknown } = {}) {
    const userId = this.scopeUser(actor, input.userId);
    return { devices: await this.registry.listFor(actor.organizationId, userId, input.includeRevoked === true) };
  }

  /** disconnect_browser_device: self, or owner / admin for anyone. `confirm` is checked by the caller's tool layer. */
  async disconnectDevice(actor: ManageActor, input: { deviceId?: unknown }) {
    const device = await this.registry.get(String(input.deviceId ?? ''));
    if (!device || device.organizationId !== actor.organizationId) throw new NotFoundException('That browser was not found.');
    if (device.userId !== actor.userId && !isOwnerAdminRole(actor.role))
      throw new ForbiddenException("Only an owner or admin can disconnect another member's browser.");
    const revoked = await this.registry.revoke(device.id, { byUserId: actor.userId, reason: 'web_disconnect', actorKind: actor.kind === 'human' ? 'human' : 'system' });
    return { deviceId: device.id, disconnected: revoked || !!device.revokedAt };
  }

  async requestTask(actor: ManageActor, input: { goal?: unknown; startUrl?: unknown; userId?: unknown }) {
    return this.panel.requestTask(actor, input);
  }

  listTasks(actor: ManageActor, input: { status?: unknown; days?: unknown; userId?: unknown } = {}) {
    return this.panel.listTasks(actor, {
      status: typeof input.status === 'string' ? input.status : null,
      days: Number(input.days) || null,
      userId: typeof input.userId === 'string' ? input.userId : null,
    });
  }

  /** get_browser_task: status, steps (commands + run steps), holds, screenshot ids, result. */
  getTask(actor: ManageActor, input: { taskId?: unknown }) {
    return this.panel.getTask(actor, String(input.taskId ?? ''));
  }

  async stopTask(actor: ManageActor, input: { taskId?: unknown }) {
    const [task] = await this.db
      .select({ id: browserTasks.id, userId: browserTasks.userId })
      .from(browserTasks)
      .where(and(eq(browserTasks.id, String(input.taskId ?? '')), eq(browserTasks.organizationId, actor.organizationId)))
      .limit(1);
    if (!task || (task.userId !== actor.userId && !isOwnerAdminRole(actor.role)))
      throw new NotFoundException('That browser task was not found.');
    return this.panel.stopTask(actor.organizationId, task.id, { kind: actor.kind, userId: actor.userId });
  }

  async screenshotUrl(actor: ManageActor, input: { screenshotId?: unknown }) {
    return this.screenshots.signedUrl(String(input.screenshotId ?? ''), actor);
  }

  async getSettings(actor: ManageActor) {
    if (!isOwnerAdminRole(actor.role)) throw new ForbiddenException('Only an owner or admin can see the Browser hands settings.');
    const s = await this.access.orgState(actor.organizationId);
    return {
      settings: s.settings,
      builtIn: {
        never: SITE_RULES.never,
        guideOnly: SITE_RULES.guide_only,
        approveEveryStep: SITE_RULES.approve_every_step,
        ownApp: SITE_RULES.own_app,
        lookupSources: SITE_RULES.lookup_sources,
      },
      employeesLocked: true,
    };
  }

  /** update_browser_hands_settings / PATCH settings. `web` only for a person on the web page. */
  async updateSettings(actor: ManageActor, patch: BrowserHandsPatch | Record<string, unknown>, caller: { web: boolean }) {
    if (!isOwnerAdminRole(actor.role)) throw new ForbiddenException('Only an owner or admin can change the Browser hands settings.');
    const web = caller.web && actor.kind === 'human';
    try {
      return { settings: await this.access.updateSettings(actor.organizationId, patch, { web, replaceLists: web }) };
    } catch (err) {
      if (err instanceof BrowserHandsSettingsError) throw new BadRequestException({ error: err.code, message: err.message });
      throw err;
    }
  }

  startPhoneLookup(actor: ManageActor, input: Parameters<DeviceLookupService['start']>[1]) {
    return this.lookup.start(this.lookupActor(actor), input);
  }

  getPhoneLookupJobs(actor: ManageActor, input: { status?: unknown; userId?: unknown } = {}) {
    return this.lookup.list(this.lookupActor(actor), input).then((jobs) => ({ jobs }));
  }

  /** The web Start button (the person's own tap on their own job). */
  startPhoneLookupFromWeb(actor: ManageActor, jobId: string) {
    if (actor.kind !== 'human') throw new ForbiddenException('The person presses Start in the panel or on the web.');
    return this.lookup.begin({ organizationId: actor.organizationId, userId: actor.userId }, jobId);
  }

  pausePhoneLookup(actor: ManageActor, jobId: string) {
    return this.lookup.pause(this.lookupActor(actor), jobId, 'person');
  }

  resumePhoneLookup(actor: ManageActor, jobId: string) {
    return this.lookup.resume(this.lookupActor(actor), jobId);
  }

  cancelPhoneLookup(actor: ManageActor, jobId: string) {
    return this.lookup.cancel(this.lookupActor(actor), jobId);
  }

  private lookupActor(actor: ManageActor): LookupActor {
    return { organizationId: actor.organizationId, userId: actor.userId, role: actor.role, kind: actor.kind };
  }

  /** Erasure helper for WS4 (R9). */
  eraseFor(input: { organizationId: string; userId?: string | null }) {
    return this.screenshots.eraseFor(input);
  }
}

