import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { BrowserDevice } from '../../../core/database/schema/browser_hands.js';
import type { StudioFlowDevice, StudioFlowDevicePort } from '../../video-studio/flow/studio-flow-device.port.js';
import { DEVICE_SOCKET_EVENTS } from './device.constants.js';

type Registry = import('./device-registry.service.js').DeviceRegistryService;
type Nudges = import('./device-nudge.service.js').DeviceNudgeService;

/**
 * STUDIO_FLOW_DEVICE (video-studio/flow/studio-flow-device.port.ts): Video Studio's Google Flow
 * jobs go to the member's own paired Chrome. The device services are resolved at call time
 * through ModuleRef (and loaded with import()), like DeviceScheduleAdapter: no Nest module import
 * between Video Studio and AI Employees v2. Bound in video-studio.module.ts.
 */
@Injectable()
export class DeviceFlowAdapter implements StudioFlowDevicePort {
  private readonly logger = new Logger(DeviceFlowAdapter.name);

  constructor(private readonly moduleRef: ModuleRef) {}

  async deviceFor(organizationId: string, userId: string): Promise<StudioFlowDevice | null> {
    const svc = await this.services();
    if (!svc) return null;
    const device = await svc.registry.liveDeviceFor(organizationId, userId);
    return device ? this.view(svc.registry, device) : null;
  }

  async devicesOf(organizationId: string): Promise<StudioFlowDevice[]> {
    const svc = await this.services();
    if (!svc) return [];
    const rows = await svc.registry.listFor(organizationId, null, false);
    return rows.map((d) => ({
      id: d.id,
      userId: d.userId,
      name: d.name,
      extVersion: d.extVersion,
      online: d.state !== 'offline',
      lastSeenAt: d.lastSeenAt ?? d.lastPullAt ?? null,
    }));
  }

  async nudge(deviceId: string): Promise<void> {
    const svc = await this.services();
    await svc?.nudges.nudge(deviceId, DEVICE_SOCKET_EVENTS.cmd, { flow: true }).catch(() => undefined);
  }

  private async view(registry: Registry, d: BrowserDevice): Promise<StudioFlowDevice> {
    return {
      id: d.id,
      userId: d.userId,
      name: d.name,
      extVersion: d.extVersion,
      online: await registry.reachable(d).catch(() => false),
      lastSeenAt: d.lastSeenAt ?? d.lastPullAt ?? null,
    };
  }

  private async services(): Promise<{ registry: Registry; nudges: Nudges } | null> {
    try {
      const [{ DeviceRegistryService }, { DeviceNudgeService }] = await Promise.all([
        import('./device-registry.service.js'),
        import('./device-nudge.service.js'),
      ]);
      return {
        registry: this.moduleRef.get(DeviceRegistryService, { strict: false }),
        nudges: this.moduleRef.get(DeviceNudgeService, { strict: false }),
      };
    } catch (err) {
      this.logger.debug(`device registry not available: ${String(err)}`);
      return null;
    }
  }
}
