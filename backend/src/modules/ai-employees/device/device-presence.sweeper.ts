import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, isNull, lt, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { browserCommands, browserDevices, browserSessions } from '../../../core/database/schema/browser_hands.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { DeviceCommandsService } from './device-commands.service.js';
import { DeviceLookupService } from './device-lookup.service.js';
import { DeviceNudgeService } from './device-nudge.service.js';
import { DevicePanelEmployeeService } from './device-panel-employee.service.js';
import { DevicePanelService } from './device-panel.service.js';
import { deviceReachable } from './device-presence.util.js';
import { DeviceRegistryService } from './device-registry.service.js';
import { DeviceScreenshotsService } from './device-screenshots.service.js';
import {
  ATTENDED_MS,
  DEVICE_ONLINE_EVENT,
  SWEEP_EVERY_MS,
  retentionLockKey,
  sweepLockKey,
} from './device.constants.js';

const stateKey = (deviceId: string) => `device:state:${deviceId}`;
const STATE_TTL_S = 2 * 86_400;

export type PresenceTransition = 'went_offline' | 'came_online' | null;

/** online → offline / offline → online from the last stored state. First sight is not a transition. */
export function presenceTransition(prev: string | null, reachable: boolean): PresenceTransition {
  if (prev === 'online' && !reachable) return 'went_offline';
  if (prev === 'offline' && reachable) return 'came_online';
  return null;
}

/**
 * Every minute (one process per minute through a Redis lock; not started under
 * DISABLE_BACKGROUND_WORKERS — device.providers.ts drops it, and it checks again):
 * - presence transitions: online → offline ends sessions (`offline`), cancels queued commands,
 *   pauses lookups (`device_offline`) and writes the journal `device` line; offline → online writes
 *   the line and wakes waiting runs
 * - sessions idle 30 min end (`timeout`); command timeouts; requested tasks expire after 1 h; task
 *   status mirrors finished runs; lookup leases return; devices of removed or blocked members are revoked
 * - once a day: screenshots older than 30 days are deleted
 */
@Injectable()
export class DevicePresenceSweeper implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DevicePresenceSweeper.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly registry: DeviceRegistryService,
    private readonly commands: DeviceCommandsService,
    private readonly panel: DevicePanelService,
    private readonly lookup: DeviceLookupService,
    private readonly screenshots: DeviceScreenshotsService,
    private readonly panelEmployee: DevicePanelEmployeeService,
    private readonly nudges: DeviceNudgeService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.database.db;
  }

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), SWEEP_EVERY_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now = new Date()): Promise<void> {
    if (this.running) return;
    const minute = Math.floor(now.getTime() / 60_000);
    if (this.redis && !(await this.redis.setIfNotExists(sweepLockKey(minute), String(process.pid), 70).catch(() => false))) return;
    this.running = true;
    try {
      await this.presence(now);
      await this.idleSessions(now);
      await this.commands.expireDue(now);
      await this.panel.expireTasks(now);
      await this.panel.mirrorRunning();
      await this.lookup.sweep(now);
      await this.removedMembers();
      const day = now.toISOString().slice(0, 10);
      if (!this.redis || (await this.redis.setIfNotExists(retentionLockKey(day), '1', 26 * 3600).catch(() => false)))
        await this.screenshots.retention(now);
    } catch (err) {
      this.logger.warn(`device sweep failed: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  async presence(now: Date): Promise<{ offline: number; online: number }> {
    const since = new Date(now.getTime() - 86_400_000);
    const devices = await this.db
      .select()
      .from(browserDevices)
      .where(
        and(
          isNull(browserDevices.revokedAt),
          sql`greatest(coalesce(${browserDevices.lastPullAt}, 'epoch'), coalesce(${browserDevices.lastSeenAt}, 'epoch')) > ${since.toISOString()}::timestamptz`,
        ),
      )
      .limit(5000);
    let offline = 0;
    let online = 0;
    for (const d of devices) {
      const facts = await this.registry.facts(d);
      const reachable = deviceReachable(facts, now.getTime());
      const prev = this.redis ? await this.redis.get(stateKey(d.id)).catch(() => null) : null;
      await this.redis?.set(stateKey(d.id), reachable ? 'online' : 'offline', STATE_TTL_S).catch(() => undefined);
      const t = presenceTransition(prev, reachable);
      if (t === 'went_offline') {
        offline++;
        await this.panel.endSessionsFor({ organizationId: d.organizationId, deviceIds: [d.id] }, 'offline');
        await this.db
          .update(browserCommands)
          .set({ status: 'cancelled', error: 'offline', finishedAt: now })
          // Scheduled capture reads wait for the device until their run's own expiry.
          .where(and(eq(browserCommands.deviceId, d.id), eq(browserCommands.status, 'queued'), ne(browserCommands.kind, 'schedule')));
        await this.lookup.pauseFor({ organizationId: d.organizationId, deviceIds: [d.id] }, 'device_offline');
        await this.panelEmployee.journalDevice({
          organizationId: d.organizationId,
          userId: d.userId,
          text: 'diary.device_offline',
          params: { name: d.name },
          deviceId: d.id,
        });
      } else if (t === 'came_online') {
        online++;
        await this.panelEmployee.journalDevice({
          organizationId: d.organizationId,
          userId: d.userId,
          text: 'diary.device_online',
          params: { name: d.name },
          deviceId: d.id,
        });
        this.events?.emit(DEVICE_ONLINE_EVENT, { organizationId: d.organizationId, userId: d.userId, deviceId: d.id });
      }
    }
    return { offline, online };
  }

  /** Sessions whose last local click is over 30 min old end with `timeout`. */
  async idleSessions(now: Date): Promise<number> {
    const rows = await this.db
      .update(browserSessions)
      .set({ endedAt: now, endReason: 'timeout' })
      .where(and(isNull(browserSessions.endedAt), lt(browserSessions.lastClickAt, new Date(now.getTime() - ATTENDED_MS))))
      .returning({ deviceId: browserSessions.deviceId, id: browserSessions.id });
    for (const r of rows) await this.nudges.nudge(r.deviceId, 'session:end', { reason: 'timeout', sessionId: r.id });
    return rows.length;
  }

  /**
   * Devices whose member left the org (or was deleted) are revoked with `member_removed`; devices
   * of a blocked member with `member_blocked`.
   */
  async removedMembers(): Promise<number> {
    const rows = (await this.db.execute(sql`
      SELECT d.id,
             EXISTS (SELECT 1 FROM organization_memberships m
                      WHERE m.organization_id = d.organization_id AND m.user_id = d.user_id) AS member
        FROM browser_devices d
       WHERE d.revoked_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM organization_memberships m
                          WHERE m.organization_id = d.organization_id AND m.user_id = d.user_id
                            AND m.blocked_at IS NULL)
       LIMIT 200
    `)) as unknown as Array<{ id: string; member: boolean }>;
    const list = Array.isArray(rows)
      ? rows
      : ((rows as { rows?: Array<{ id: string; member: boolean }> }).rows ?? []);
    let n = 0;
    for (const r of list) {
      const reason = r.member ? 'member_blocked' : 'member_removed';
      if (await this.registry.revoke(r.id, { reason, actorKind: 'system' })) n++;
    }
    return n;
  }
}
