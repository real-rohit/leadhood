import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { resolveScheduleSettings } from '../../vendors/capture-schedule.util.js';
import type { CaptureScheduleDevicePort, ScheduleDispatch } from '../../vendors/capture-schedule-device.port.js';
import { scheduleCommands } from './device-schedule.util.js';

type Commands = import('./device-commands.service.js').DeviceCommandsService;
type Registry = import('./device-registry.service.js').DeviceRegistryService;
type Nudges = import('./device-nudge.service.js').DeviceNudgeService;

/**
 * CAPTURE_SCHEDULE_DEVICE (vendors/capture-schedule-device.port.ts): a scheduled capture run's pages
 * go to the person's Chrome as unattended, read-only `schedule` commands on the WS8 device queue
 * (one per page address, idem key `sched:<runId>:<i>`, expiry = the run's 6 h). The extension
 * answers each one; DeviceCommandsService hands the rows to CaptureSchedulesService.saveDeviceResult.
 *
 * Bound in vendors.module.ts. The device services are resolved at call time through ModuleRef (and
 * loaded with import()): no Nest module import between vendors and AI Employees v2, and no file
 * cycle. Until the device providers are wired (R8), runs wait as `waiting_device`.
 */
@Injectable()
export class DeviceScheduleAdapter implements CaptureScheduleDevicePort {
  private readonly logger = new Logger(DeviceScheduleAdapter.name);

  constructor(
    private readonly moduleRef: ModuleRef,
    private readonly database: DatabaseService,
  ) {}

  async dispatch(input: ScheduleDispatch): Promise<{ state: 'queued' | 'waiting_device'; deviceId?: string | null; commands: string[] }> {
    const svc = await this.services();
    if (!svc) return { state: 'waiting_device', deviceId: null, commands: [] };
    // A paired, not revoked device of that person (online or not: the command waits in the queue).
    const device = await svc.registry.liveDeviceFor(input.organizationId, input.userId);
    if (!device) return { state: 'waiting_device', deviceId: null, commands: [] };
    const limits = await this.limits(input.organizationId);
    const keys: string[] = [];
    for (const c of scheduleCommands(input, limits)) {
      await svc.commands.enqueue({
        organizationId: input.organizationId,
        userId: input.userId,
        deviceId: device.id,
        idemKey: c.idemKey,
        kind: 'schedule',
        tool: c.tool,
        args: c.args,
        target: c.origin ? { origin: c.origin } : {},
        expiresAt: input.expiresAt,
      });
      keys.push(c.idemKey);
    }
    await svc.nudges.nudge(device.id, 'cmd', { n: keys.length }).catch(() => undefined);
    return { state: 'queued', deviceId: device.id, commands: keys };
  }

  async cancel(runId: string): Promise<void> {
    const svc = await this.services();
    await svc?.commands.cancelSchedule(null, runId);
  }

  /** The org's capture schedule settings the extension applies (per-site daily pages, quiet hours). */
  private async limits(organizationId: string) {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const s = resolveScheduleSettings((org?.settings as Record<string, unknown> | null)?.captureSchedules);
    return { pagesPerSitePerDay: s.pagesPerSitePerDay, quietHours: s.quietHours };
  }

  private async services(): Promise<{ commands: Commands; registry: Registry; nudges: Nudges } | null> {
    try {
      const [{ DeviceCommandsService }, { DeviceRegistryService }, { DeviceNudgeService }] = await Promise.all([
        import('./device-commands.service.js'),
        import('./device-registry.service.js'),
        import('./device-nudge.service.js'),
      ]);
      return {
        commands: this.moduleRef.get(DeviceCommandsService, { strict: false }),
        registry: this.moduleRef.get(DeviceRegistryService, { strict: false }),
        nudges: this.moduleRef.get(DeviceNudgeService, { strict: false }),
      };
    } catch (err) {
      this.logger.debug(`device queue not available: ${String(err)}`);
      return null;
    }
  }
}
