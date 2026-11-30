import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { resolveActorKind, type ActorKind } from '../ai-employees/contracts.js';
import {
  DeviceAccessService,
  isOwnerAdminRole,
} from '../ai-employees/device/device-access.service.js';
import { DeviceManageService } from '../ai-employees/device/device-manage.service.js';
import { normalizeOrigin } from '../ai-employees/device/device-settings.util.js';
import type { TaskRequesterKind } from '../ai-employees/device/device.constants.js';
import { MCP_BROWSER_ADMIN_TOOLS } from './mcp-browser-admin.tools.js';
import { listRemoveKeys, listReplaceRequested } from './mcp-list-merge.util.js';
import type {
  DeviceAccessPort,
  DeviceManagePort,
  ManageCaller,
} from './mcp-browser.ports.js';
import { requireConfirm, type McpActor } from './mcp-tool.util.js';

const NAMES = new Set(MCP_BROWSER_ADMIN_TOOLS.map((t) => t.name));
const SETTINGS_KEYS = [
  'enabled',
  'who',
  'debuggerAllowed',
  'screenshots',
  'visionPerDay',
  'lookup',
  'employees',
] as const;
const LIST_KEYS = ['blockedOrigins', 'approveEveryStepOrigins'] as const;

/** browser_tasks.requested_by_kind / ManageActor.kind for an MCP caller (never `human`: no tap here). */
export function requesterKindOf(kind: ActorKind): TaskRequesterKind {
  switch (kind) {
    case 'assistant':
    case 'webmcp':
    case 'ai_employee':
    case 'extension':
      return kind;
    default:
      // mcp_key, dashboard, system, and a person's MCP connection (human / super_admin stamps):
      // an MCP call is never a person's own tap on the web page.
      return 'mcp_key';
  }
}

/**
 * MCP list rule (owner 31 Oct 2026) on a Browser hands site list: a sent list adds, listRemove deletes
 * by site, listReplace makes the sent list the whole list. Returns the settings util's {add, remove}
 * form, or undefined when the call does not touch the list.
 */
export function siteListChange(
  args: Record<string, unknown>,
  key: (typeof LIST_KEYS)[number],
  saved: readonly string[],
): { add: string[]; remove: string[] } | undefined {
  const sentRaw = args[key];
  if (sentRaw !== undefined && sentRaw !== null && !Array.isArray(sentRaw))
    throw new BadRequestException(`${key} must be a list of sites`);
  const sent = (Array.isArray(sentRaw) ? sentRaw : []).map(String);
  const remove = listRemoveKeys(args, key);
  const replace = listReplaceRequested(args, key);
  if (sentRaw === undefined && !remove.length && !replace) return undefined;
  if (replace) {
    const keep = new Set(sent.map(normalizeOrigin).filter(Boolean));
    return { add: sent, remove: saved.filter((o) => !keep.has(o)) };
  }
  return { add: sent, remove };
}

/**
 * Browser hands management over MCP (plan §5.2): devices, tasks, screenshots, phone lookups and the
 * settings, through DeviceManageService — the same service and the same own / owner-admin rules as
 * the Browser hands web page (/api/browser-hands/*). This layer adds the module check, `confirm` on
 * disconnect, the MCP list-merge arguments and the web-only allowed-sites rule. Services come through
 * ModuleRef so the MCP module needs no new imports (and no cycle).
 */
@Injectable()
export class McpBrowserAdminExecutor {
  constructor(private readonly moduleRef: ModuleRef) {}

  /** A device service, or a plain refusal while the device module is not wired (before R8). */
  private service<T>(type: abstract new (...a: never[]) => unknown): T {
    try {
      return this.moduleRef.get(type as never, { strict: false });
    } catch {
      throw new ForbiddenException(
        'Browser hands are not set up on this server yet. Nothing was done.',
      );
    }
  }

  private get manage(): DeviceManagePort {
    return this.service<DeviceManagePort>(DeviceManageService);
  }

  private get access(): DeviceAccessPort {
    return this.service<DeviceAccessPort>(DeviceAccessService);
  }

  handles(name: string): boolean {
    return NAMES.has(name);
  }

  async dispatch(actor: McpActor, name: string, args: Record<string, unknown>) {
    const caller: ManageCaller = {
      organizationId: actor.organizationId,
      userId: actor.userId,
      role: actor.role,
      kind: requesterKindOf(resolveActorKind(actor)),
    };
    const str = (k: string) =>
      typeof args[k] === 'string' ? args[k].trim() : '';
    const need = (k: string) => {
      const v = str(k);
      if (!v) throw new BadRequestException(`${k} is required`);
      return v;
    };
    const userId = () => str('userId') || undefined;

    // Same as GET /browser-hands/status: answers while the module is off.
    switch (name) {
      case 'get_browser_hands_status':
        return this.manage.status(caller);
    }

    const state = await this.access.orgState(actor.organizationId);
    if (!state.moduleOn)
      throw new ForbiddenException(
        'Browser hands are not available for this organization (module "browserHands"). A Leadhood Super Admin can turn it on.',
      );

    switch (name) {
      case 'list_browser_devices':
        return this.manage.listDevices(caller, { userId: userId() });
      case 'disconnect_browser_device':
        need('deviceId');
        requireConfirm(args, 'disconnect_browser_device');
        return this.manage.disconnectDevice(caller, {
          deviceId: str('deviceId'),
        });
      case 'request_browser_task': {
        const goal = need('goal');
        if (goal.length > 500)
          throw new BadRequestException('goal: at most 500 characters');
        const startUrl = str('startUrl') || undefined;
        if (startUrl && !/^https:\/\//i.test(startUrl))
          throw new BadRequestException('startUrl must be an https address');
        return this.manage.requestTask(caller, {
          goal,
          startUrl,
          userId: userId(),
        });
      }
      case 'get_browser_task':
        return this.manage.getTask(caller, { taskId: need('taskId') });
      case 'list_browser_tasks': {
        const days =
          typeof args.days === 'number'
            ? Math.max(1, Math.min(30, Math.round(args.days)))
            : 7;
        return this.manage.listTasks(caller, {
          status: str('status') || undefined,
          days,
          userId: userId(),
        });
      }
      case 'stop_browser_task':
        return this.manage.stopTask(caller, { taskId: need('taskId') });
      case 'get_browser_screenshot':
        return this.manage.screenshotUrl(caller, {
          screenshotId: need('screenshotId'),
        });
      case 'get_browser_hands_settings':
        return this.manage.getSettings(caller);
      case 'update_browser_hands_settings':
        if (!isOwnerAdminRole(actor.role))
          throw new ForbiddenException(
            'Only an owner or admin can change the Browser hands settings.',
          );
        return this.manage.updateSettings(
          caller,
          this.settingsPatch(args, state.settings),
          { web: false },
        );
      case 'start_phone_lookup':
        return this.manage.startPhoneLookup(caller, {
          datasetKey: need('datasetKey'),
          nameColumn: need('nameColumn'),
          cityColumn: str('cityColumn') || undefined,
          extraColumns: Array.isArray(args.extraColumns)
            ? args.extraColumns.map(String).slice(0, 5)
            : undefined,
          sources: Array.isArray(args.sources)
            ? args.sources.map(String)
            : undefined,
          limitRows:
            typeof args.limitRows === 'number' ? args.limitRows : undefined,
          userId: userId(),
        });
      case 'get_phone_lookup_jobs':
        return this.manage.getPhoneLookupJobs(caller, {
          status: str('status') || undefined,
        });
      case 'pause_phone_lookup':
        return this.manage.pausePhoneLookup(caller, need('jobId'));
      case 'resume_phone_lookup':
        return this.manage.resumePhoneLookup(caller, need('jobId'));
      case 'cancel_phone_lookup':
        return this.manage.cancelPhoneLookup(caller, need('jobId'));
    }
    throw new BadRequestException(`Unknown tool ${name}`);
  }

  /** Only the sent fields; site lists in the util's {add, remove} form; never allowedOrigins. */
  private settingsPatch(
    args: Record<string, unknown>,
    current: { blockedOrigins: string[]; approveEveryStepOrigins: string[] },
  ): Record<string, unknown> {
    // Plan rule: the org allow list is T7 and edited only by a person on the web page.
    if (
      args.allowedOrigins !== undefined ||
      listRemoveKeys(args, 'allowedOrigins').length ||
      listReplaceRequested(args, 'allowedOrigins')
    )
      throw new ForbiddenException(
        'Change the allowed sites on the Browser hands page.',
      );
    const patch: Record<string, unknown> = {};
    for (const k of SETTINGS_KEYS)
      if (args[k] !== undefined) patch[k] = args[k];
    for (const k of LIST_KEYS) {
      const change = siteListChange(args, k, current[k]);
      if (change) patch[k] = change;
    }
    if (!Object.keys(patch).length)
      throw new BadRequestException(
        'Nothing to change: give at least one setting.',
      );
    return patch;
  }
}
