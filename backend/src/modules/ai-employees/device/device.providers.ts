/**
 * WS8 browser hands providers and controllers. R8 (WS4): in ai-employees-v2.module.ts replace the
 * `DeviceChannelService` provider with `...DEVICE_PROVIDERS` and add `controllers: [...DEVICE_CONTROLLERS]`
 * (the module is @Global, so the MCP executor (Track B) injects these services directly).
 *
 * The presence sweeper is a background worker: it is left out under DISABLE_BACKGROUND_WORKERS (and in
 * tests), like the run and reaper processors.
 */
import { DeviceAccessService } from './device-access.service.js';
import { DeviceApprovedStepService } from './device-approved-step.service.js';
import { DeviceAuthGuard } from './device-auth.guard.js';
import { DeviceChannelService } from './device-channel.service.js';
import { DeviceCommandsService } from './device-commands.service.js';
import { DeviceEventsListener } from './device-events.listener.js';
import { DeviceLookupService } from './device-lookup.service.js';
import { DeviceManageService } from './device-manage.service.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { DevicePanelEmployeeService } from './device-panel-employee.service.js';
import { DevicePanelService } from './device-panel.service.js';
import { DevicePresenceSweeper } from './device-presence.sweeper.js';
import { DeviceRegistryService } from './device-registry.service.js';
import { DeviceScreenshotsService } from './device-screenshots.service.js';
import { DeviceSocketHooksService } from './device-socket-hooks.service.js';
import { DeviceWebController } from './device-web.controller.js';
import { DeviceController } from './device.controller.js';

/** Services every process needs (no timers). Exported by the v2 module for the MCP executor. */
export const DEVICE_SERVICE_PROVIDERS = [
  DeviceAccessService,
  DeviceNudgeService,
  DevicePanelEmployeeService,
  DeviceRegistryService,
  DeviceCommandsService,
  DeviceChannelService,
  DeviceScreenshotsService,
  DeviceLookupService,
  DevicePanelService,
  DeviceApprovedStepService,
  DeviceManageService,
  DeviceEventsListener,
  DeviceSocketHooksService,
  DeviceAuthGuard,
];

/** Background workers (spend nothing on AI, but change rows every minute). */
export const DEVICE_WORKER_PROVIDERS =
  process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test'
    ? []
    : [DevicePresenceSweeper];

export const DEVICE_PROVIDERS = [...DEVICE_SERVICE_PROVIDERS, ...DEVICE_WORKER_PROVIDERS];

export const DEVICE_CONTROLLERS = [DeviceController, DeviceWebController];
