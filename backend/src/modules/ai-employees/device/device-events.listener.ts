import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiEmployeeRuns } from '../../../core/database/schema/ai_employees.js';
import { browserDevices, browserTasks } from '../../../core/database/schema/browser_hands.js';
import { users } from '../../../core/database/schema/users.js';
import { HOLD_CREATED_EVENT, type HoldCreatedEvent } from '../contracts.js';
import { RUN_STOPPED_EVENT, STOP_ALL_EVENT } from '../engine/run-engine.service.js';
import { HOLD_DECIDED_EVENT, type HoldDecidedEvent } from '../holds/holds.service.js';
import { DeviceChannelService } from './device-channel.service.js';
import { DeviceCommandsService } from './device-commands.service.js';
import { DeviceLookupService } from './device-lookup.service.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { DevicePanelService } from './device-panel.service.js';
import { DEVICE_ONLINE_EVENT } from './device.constants.js';

/**
 * R4 event STOP_ALL_EVENT (engine StopAllEvent): Stop all (no employeeId) or Pause one employee.
 * Read loosely: `by.name` is filled here from the member when the engine gives only the user id.
 */
export interface StopAllEvent {
  organizationId: string;
  employeeId?: string | null;
  by?: { kind?: string; userId?: string | null; name?: string | null };
}
/** R4 event RUN_STOPPED_EVENT (engine RunStoppedEvent), read loosely. */
export interface RunStoppedEvent {
  runId: string;
  organizationId?: string;
}
export interface DeviceOnlineEvent {
  organizationId: string;
  userId: string;
  deviceId: string;
}

/**
 * Engine and hold events → the browser (WS8 plan W4 / §8):
 * - HOLD_CREATED (a new hold on a panel run, e.g. a self hold or §7a's linked hold) → nudge `hold:update`
 * - HOLD_DECIDED → nudge `hold:update` + `task:update` to the task's device
 * - stop all / pause employee → cancel commands, end sessions (stop_all), stop tasks, pause lookups,
 *   nudge `stop {scope:'all'}` to every device of the org
 * - one run stopped → cancel its commands, stop its task, nudge `stop {scope:'run'}`
 * - a device came online → resume that person's waiting_device runs
 */
@Injectable()
export class DeviceEventsListener {
  private readonly logger = new Logger(DeviceEventsListener.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly commands: DeviceCommandsService,
    private readonly panel: DevicePanelService,
    private readonly lookup: DeviceLookupService,
    private readonly nudges: DeviceNudgeService,
    private readonly channel: DeviceChannelService,
  ) {}

  private get db() {
    return this.database.db;
  }

  @OnEvent(HOLD_DECIDED_EVENT)
  async onHoldDecided(e: HoldDecidedEvent): Promise<void> {
    if (!e?.runId) return;
    try {
      const [task] = await this.db
        .select({ id: browserTasks.id, userId: browserTasks.userId, organizationId: browserTasks.organizationId })
        .from(browserTasks)
        .where(eq(browserTasks.runId, e.runId))
        .limit(1);
      if (!task) return;
      await this.panel.nudgeUser(task.organizationId, task.userId, 'hold:update', { holdId: e.holdId, status: e.status });
      await this.panel.nudgeUser(task.organizationId, task.userId, 'task:update', { taskId: task.id });
    } catch (err) {
      this.logger.warn(`hold nudge failed: ${String(err)}`);
    }
  }

  /** A new hold on a panel task's run (self holds are never pushed to the phone): the panel pulls now. */
  @OnEvent(HOLD_CREATED_EVENT)
  async onHoldCreated(e: HoldCreatedEvent): Promise<void> {
    if (!e?.runId || !e.tool?.startsWith('browser_')) return;
    try {
      const [task] = await this.db
        .select({ id: browserTasks.id, userId: browserTasks.userId, organizationId: browserTasks.organizationId })
        .from(browserTasks)
        .where(eq(browserTasks.runId, e.runId))
        .limit(1);
      if (!task || !e.approverIds?.includes(task.userId)) return;
      await this.panel.nudgeUser(task.organizationId, task.userId, 'hold:update', { holdId: e.holdId, status: 'pending' });
    } catch (err) {
      this.logger.warn(`hold-created nudge failed: ${String(err)}`);
    }
  }

  @OnEvent(STOP_ALL_EVENT)
  async onStopAll(e: StopAllEvent): Promise<{ commands: number; sessions: number; tasks: number; lookups: number }> {
    const out = { commands: 0, sessions: 0, tasks: 0, lookups: 0 };
    if (!e?.organizationId) return out;
    try {
      const runIds = e.employeeId
        ? (
            await this.db
              .select({ id: aiEmployeeRuns.id })
              .from(aiEmployeeRuns)
              .where(and(eq(aiEmployeeRuns.organizationId, e.organizationId), eq(aiEmployeeRuns.employeeId, e.employeeId)))
              .limit(5000)
          ).map((r) => r.id)
        : undefined;
      const affected = await this.commands.cancelFor({ organizationId: e.organizationId, ...(runIds ? { runIds } : {}) });
      out.commands = affected.length;
      if (!runIds || runIds.length) {
        const tasks = await this.db
          .update(browserTasks)
          .set({ status: 'stopped', finishedAt: new Date() })
          .where(
            and(
              eq(browserTasks.organizationId, e.organizationId),
              inArray(browserTasks.status, ['running', 'awaiting_start']),
              ...(runIds ? [inArray(browserTasks.runId, runIds)] : []),
            ),
          )
          .returning({ id: browserTasks.id });
        out.tasks = tasks.length;
      }
      // Stop all ends every session and pauses lookups; pausing one employee touches only its runs.
      if (!e.employeeId) {
        out.sessions = await this.panel.endSessionsFor({ organizationId: e.organizationId }, 'stop_all');
        out.lookups = await this.lookup.pauseFor({ organizationId: e.organizationId }, 'person');
      }
      const devices = await this.db
        .select({ id: browserDevices.id })
        .from(browserDevices)
        .where(and(eq(browserDevices.organizationId, e.organizationId), isNull(browserDevices.revokedAt)));
      await this.nudges.nudgeMany(
        e.employeeId ? affected : devices.map((d) => d.id),
        'stop',
        { scope: e.employeeId ? 'employee' : 'all', byName: e.by?.name ?? (await this.memberName(e.by?.userId)) },
      );
    } catch (err) {
      this.logger.warn(`browser stop-all failed: ${String(err)}`);
    }
    return out;
  }

  @OnEvent(RUN_STOPPED_EVENT)
  async onRunStopped(e: RunStoppedEvent): Promise<void> {
    if (!e?.runId) return;
    try {
      const [task] = await this.db
        .select()
        .from(browserTasks)
        .where(eq(browserTasks.runId, e.runId))
        .limit(1);
      if (!task) return;
      const devices = await this.commands.cancelFor({ organizationId: task.organizationId, runIds: [e.runId] });
      if (task.status === 'running')
        await this.db
          .update(browserTasks)
          .set({ status: 'stopped', finishedAt: new Date() })
          .where(and(eq(browserTasks.id, task.id), eq(browserTasks.status, 'running')));
      await this.nudges.nudgeMany(devices, 'stop', { scope: 'run', taskId: task.id });
      await this.panel.nudgeUser(task.organizationId, task.userId, 'task:update', { taskId: task.id });
    } catch (err) {
      this.logger.warn(`browser run-stopped failed: ${String(err)}`);
    }
  }

  /** "Stopped by <name>": the engine's event carries only the user id. */
  private async memberName(userId?: string | null): Promise<string | null> {
    if (!userId) return null;
    try {
      const [u] = await this.db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
      return u?.name ?? null;
    } catch {
      return null;
    }
  }

  @OnEvent(DEVICE_ONLINE_EVENT)
  async onDeviceOnline(e: DeviceOnlineEvent): Promise<void> {
    if (!e?.organizationId || !e.userId) return;
    if (!(await this.channel.isOnline(e.organizationId, e.userId))) return;
    await this.channel.wakeWaitingRuns(e.organizationId, e.userId).catch(() => 0);
  }
}
