/**
 * What the browser MCP executors (mcp-browser.executor.ts, mcp-browser-admin.executor.ts) use from
 * the device module (WS8 Track A, `ai-employees/device/*`). The executors resolve those services
 * through ModuleRef (no new Nest module import) and assign them to these interfaces, so a mismatch
 * with Track A's classes is a compile error here, not a runtime surprise.
 *
 * Types only: no Nest, no runtime imports of device services.
 */
import type { BrowserTarget, DeviceResult } from '../ai-employees/contracts.js';
import type { BrowserHandsOrgState } from '../ai-employees/device/device-access.service.js';
import type {
  ApprovedStepInput,
  ApprovedStepOutcome,
} from '../ai-employees/device/device-approved-step.service.js';
import type {
  DeviceSendCommand,
  ProbeData,
} from '../ai-employees/device/device-channel.service.js';
import type { BrowserHandsPatch } from '../ai-employees/device/device-settings.util.js';
import type { TaskRequesterKind } from '../ai-employees/device/device.constants.js';

/** DeviceChannelService (W3). */
export interface DeviceChannelPort {
  isOnline(organizationId: string, userId: string): Promise<boolean>;
  deviceIdFor(organizationId: string, userId: string): Promise<string | null>;
  send(command: DeviceSendCommand): Promise<DeviceResult>;
  probe(input: {
    organizationId: string;
    userId: string;
    target: BrowserTarget;
    args: Record<string, unknown>;
    probeKey: string;
    runId?: string | null;
    stepNo?: number | null;
  }): Promise<DeviceResult & { data?: ProbeData }>;
  commandOutcome(
    idemKey: string,
  ): Promise<{ status: 'done' | 'lost' | 'none'; result?: unknown }>;
}

/** DeviceApprovedStepService (§7a): same page → run; changed → re-find; else a new linked hold. */
export interface DeviceApprovedStepPort {
  run(input: ApprovedStepInput): Promise<ApprovedStepOutcome>;
}

/** DeviceAccessService: switches, role rule, settings. */
export interface DeviceAccessPort {
  orgState(organizationId: string): Promise<BrowserHandsOrgState>;
}

/** DeviceScreenshotsService (W5): the row's owner or org owner/admin, else it throws. */
export interface DeviceScreenshotsPort {
  read(
    screenshotId: string,
    viewer: { organizationId: string; userId: string; role: string },
  ): Promise<{ buffer?: Buffer; path?: string; mimeType: string } | null>;
}

/** The caller of a management method (DeviceManageService's ManageActor). */
export interface ManageCaller {
  organizationId: string;
  userId: string;
  role: string;
  kind: TaskRequesterKind;
}

/** DeviceManageService: the web page's and the MCP tools' management surface (plan §5.2). */
export interface DeviceManagePort {
  status(actor: ManageCaller): Promise<unknown>;
  listDevices(
    actor: ManageCaller,
    input: { userId?: unknown; includeRevoked?: unknown },
  ): Promise<unknown>;
  disconnectDevice(
    actor: ManageCaller,
    input: { deviceId?: unknown },
  ): Promise<unknown>;
  requestTask(
    actor: ManageCaller,
    input: { goal?: unknown; startUrl?: unknown; userId?: unknown },
  ): Promise<unknown>;
  listTasks(
    actor: ManageCaller,
    input: { status?: unknown; days?: unknown; userId?: unknown },
  ): Promise<unknown>;
  getTask(actor: ManageCaller, input: { taskId?: unknown }): Promise<unknown>;
  stopTask(actor: ManageCaller, input: { taskId?: unknown }): Promise<unknown>;
  screenshotUrl(
    actor: ManageCaller,
    input: { screenshotId?: unknown },
  ): Promise<unknown>;
  getSettings(actor: ManageCaller): Promise<unknown>;
  updateSettings(
    actor: ManageCaller,
    patch: BrowserHandsPatch | Record<string, unknown>,
    caller: { web: boolean },
  ): Promise<unknown>;
  startPhoneLookup(
    actor: ManageCaller,
    input: {
      datasetKey?: unknown;
      nameColumn?: unknown;
      cityColumn?: unknown;
      extraColumns?: unknown;
      sources?: unknown;
      limitRows?: unknown;
      userId?: unknown;
    },
  ): Promise<unknown>;
  getPhoneLookupJobs(
    actor: ManageCaller,
    input: { status?: unknown; userId?: unknown },
  ): Promise<unknown>;
  pausePhoneLookup(actor: ManageCaller, jobId: string): Promise<unknown>;
  resumePhoneLookup(actor: ManageCaller, jobId: string): Promise<unknown>;
  cancelPhoneLookup(actor: ManageCaller, jobId: string): Promise<unknown>;
}
