import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  clearOrgModulesCache,
  orgSettingsCached,
} from '../../../shared/utils/org-modules-gate.util.js';
import { resolveOrgTimezone } from '../../../shared/utils/org-timezone.util.js';
import { isModuleOn } from '../../admin/org-modules.registry.js';
import {
  BROWSER_HANDS_MIN_VERSION,
  compareVersions,
} from '../../vendors/capture-health.util.js';
import { AI_EMPLOYEES_V2_FLAG } from '../contracts.js';
// Pure (no Nest services): Video Studio's Google Flow switch, for pairing a Chrome just for Flow.
import { flowExtensionOk, studioFlowUsable } from '../../video-studio/flow/studio-flow.util.js';
import {
  BROWSER_EMPLOYEES_READY,
  BROWSER_HANDS_EMPLOYEES_FLAG,
  BROWSER_HANDS_FLAG,
} from './device.constants.js';
import {
  applyBrowserHandsPatch,
  normalizeBrowserHandsSettings,
  roleMayUseBrowserHands,
  type BrowserHandsPatch,
  type BrowserHandsSettings,
} from './device-settings.util.js';

/** Why the bridge refuses (an i18n key on the panel: extPanel.text.<code>). */
export type BrowserHandsOffCode =
  | 'v2_off'
  | 'module_off'
  | 'not_enabled'
  | 'role_not_allowed'
  | 'version_too_old'
  | 'not_a_member';

export class BrowserHandsOffError extends ForbiddenException {
  constructor(readonly code: BrowserHandsOffCode) {
    super({ error: 'browser_hands_off', code, message: OFF_TEXT[code] });
  }
}

const OFF_TEXT: Record<BrowserHandsOffCode, string> = {
  v2_off: 'AI Employees v2 is not switched on for this organization.',
  module_off: 'Browser hands is not switched on for this organization.',
  not_enabled: 'Browser hands is turned off in Settings → Browser hands.',
  role_not_allowed: 'Your role may not use the browser helper. Ask the owner.',
  version_too_old: 'Update the Leadhood Capture extension to use the browser helper.',
  not_a_member: 'You are not a member of this organization any more.',
};

export interface BrowserHandsOrgState {
  v2On: boolean;
  moduleOn: boolean;
  employeesModuleOn: boolean;
  settings: BrowserHandsSettings;
  /** v2 + module + settings.enabled */
  usable: boolean;
  /** AI Employees may use browser tools (module + BROWSER_EMPLOYEES_READY + settings.employees). */
  employeesUsable: boolean;
  timeZone: string;
}

/**
 * The switches and the role rule of the browser hands (WS8 plan §1): org module `browserHands`
 * (needs `aiEmployeesV2`), `settings.browserHands.enabled`, the `who` role rule and the extension
 * version. Everything fails closed.
 */
@Injectable()
export class DeviceAccessService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async orgState(organizationId: string): Promise<BrowserHandsOrgState> {
    let raw: Record<string, unknown> = {};
    try {
      raw = await orgSettingsCached(this.db, organizationId);
    } catch {
      raw = {};
    }
    const v2On = isModuleOn(raw, AI_EMPLOYEES_V2_FLAG);
    const moduleOn = v2On && isModuleOn(raw, BROWSER_HANDS_FLAG);
    const employeesModuleOn = moduleOn && isModuleOn(raw, BROWSER_HANDS_EMPLOYEES_FLAG);
    const settings = normalizeBrowserHandsSettings(raw.browserHands);
    return {
      v2On,
      moduleOn,
      employeesModuleOn,
      settings,
      usable: moduleOn && settings.enabled,
      employeesUsable: employeesModuleOn && BROWSER_EMPLOYEES_READY && settings.employees.enabled,
      timeZone: resolveOrgTimezone(raw as Record<string, any>),
    };
  }

  /** The member's live role in the org, or null when they are not a member or are blocked. */
  async memberRole(organizationId: string, userId: string): Promise<string | null> {
    return (await this.memberState(organizationId, userId)).role;
  }

  /** role is null when the person is not a live member; blocked says why (block vs. removal). */
  async memberState(
    organizationId: string,
    userId: string,
  ): Promise<{ role: string | null; blocked: boolean }> {
    const [m] = await this.db
      .select({ role: organizationMemberships.role, blockedAt: organizationMemberships.blockedAt })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.userId, userId),
        ),
      )
      .limit(1);
    if (!m) return { role: null, blocked: false };
    if (m.blockedAt) return { role: null, blocked: true };
    return { role: String(m.role), blocked: false };
  }

  /** Throws BrowserHandsOffError unless the org may use the bridge and this member may use it. */
  async assertUsable(
    organizationId: string,
    userId: string,
    opts: { extVersion?: string | null; role?: string | null } = {},
  ): Promise<{ state: BrowserHandsOrgState; role: string }> {
    const state = await this.orgState(organizationId);
    if (!state.v2On) throw new BrowserHandsOffError('v2_off');
    if (!state.moduleOn) throw new BrowserHandsOffError('module_off');
    if (!state.settings.enabled) throw new BrowserHandsOffError('not_enabled');
    const role = opts.role ?? (await this.memberRole(organizationId, userId));
    if (!role) throw new BrowserHandsOffError('not_a_member');
    if (!roleMayUseBrowserHands(state.settings.who, role))
      throw new BrowserHandsOffError('role_not_allowed');
    if (opts.extVersion !== undefined && !versionOk(opts.extVersion))
      throw new BrowserHandsOffError('version_too_old');
    return { state, role };
  }

  /**
   * May this member pair a Chrome? The browser hands rules, or else Video Studio's Google Flow
   * (module videoStudioFlow + the org's Flow switch + extension 1.10.0+): a Chrome paired only for
   * Flow gets no AI browser commands (pull answers `off` while browser hands is off).
   */
  async assertPairable(
    organizationId: string,
    userId: string,
    opts: { extVersion?: string | null; role?: string | null } = {},
  ): Promise<{ forFlowOnly: boolean }> {
    try {
      await this.assertUsable(organizationId, userId, opts);
      return { forFlowOnly: false };
    } catch (err) {
      if (!(err instanceof BrowserHandsOffError)) throw err;
      if (err.code === 'not_a_member') throw err;
      let raw: Record<string, unknown> = {};
      try {
        raw = await orgSettingsCached(this.db, organizationId);
      } catch {
        raw = {};
      }
      const role = opts.role ?? (await this.memberRole(organizationId, userId));
      if (role && studioFlowUsable(raw) && flowExtensionOk(opts.extVersion)) return { forFlowOnly: true };
      throw err;
    }
  }

  /** Saves a settings patch (web: a person on the page; MCP: never allowedOrigins). */
  async updateSettings(
    organizationId: string,
    patch: BrowserHandsPatch | Record<string, unknown>,
    caller: { web: boolean; replaceLists?: boolean },
  ): Promise<BrowserHandsSettings> {
    const state = await this.orgState(organizationId);
    const next = applyBrowserHandsPatch(state.settings, patch, {
      web: caller.web,
      replaceLists: caller.replaceLists,
      employeesReady: BROWSER_EMPLOYEES_READY,
    });
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(COALESCE(${organizations.settings}, '{}'::jsonb), '{browserHands}', ${JSON.stringify(next)}::jsonb, true)`,
        updatedAt: new Date(),
      } as never)
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return next;
  }
}

export const versionOk = (v: string | null | undefined) =>
  compareVersions(v, BROWSER_HANDS_MIN_VERSION) >= 0;

export const isOwnerAdminRole = (role: string | null | undefined) =>
  ['owner', 'admin', 'super_admin'].includes(String(role || '').toLowerCase());
