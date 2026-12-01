import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import {
  isLoggedOutReason,
  statusFromEvolutionInstance,
} from '../utils/evolution-connection-state.util.js';
import { connectionMetaSql } from '../utils/connection-meta.sql.js';
import { DomainEventsService } from '../../ai-employees/events/domain-events.service.js';
import { WrongNumberGuardService } from './wrong-number-guard.service.js';
import { linkedNumberFromEvolutionRow } from '../utils/linked-number.util.js';

const RUN_EVERY_MS = 10 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 3 * 60 * 1000;
const LOCK_KEY = 'evo_status_reconcile_lock';
/** A number must look down on two runs in a row before we mark it down (skips reconnect blips). */
const SUSPECT_PREFIX = 'evo_status_suspect:';
const SUSPECT_TTL_SECONDS = Math.floor((RUN_EVERY_MS * 2.5) / 1000);

/**
 * Safety net for the saved WhatsApp number status. The status normally follows Evolution's
 * connection webhooks, but those get lost when Evolution or its server is down, and a number
 * WhatsApp logged out then kept showing "Connected" in the CRM while every send failed.
 * Every 10 minutes we read all instances from Evolution once and correct the saved status.
 */
@Injectable()
export class EvolutionStatusReconcileService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EvolutionStatusReconcileService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private firstRun: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolutionApi: EvolutionApiClient,
    private readonly realtime: RealtimeGateway,
    /** AI Employees v2 outbox; a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
    @Optional() private readonly wrongNumberGuard?: WrongNumberGuardService,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') {
      return;
    }
    this.firstRun = setTimeout(() => void this.runOnce(), FIRST_RUN_DELAY_MS);
    this.timer = setInterval(() => void this.runOnce(), RUN_EVERY_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
  }

  /** Returns how many saved statuses were changed. */
  async runOnce(): Promise<number> {
    const locked = await this.redis
      .setIfNotExists(LOCK_KEY, '1', Math.floor(RUN_EVERY_MS / 1000) - 30)
      .catch(() => false);
    if (!locked) return 0;
    let changed = 0;
    try {
      const rows: any[] = await this.evolutionApi.fetchInstances();
      // Empty = Evolution unreachable (the client returns [] on error): change nothing.
      if (!Array.isArray(rows) || rows.length === 0) return 0;
      const byName = new Map<string, any>(rows.map((r) => [r?.name, r]));

      const instances = await this.db.db
        .select()
        .from(whatsappInstances)
        .where(eq(whatsappInstances.provider, 'evolution'));

      for (const inst of instances) {
        const name = inst.providerInstanceId;
        if (!name || name.startsWith('playground_instance_')) continue;
        const row = byName.get(name);
        if (!row) continue; // not on Evolution: leave as is

        // Enforce alwaysOnline: true to prevent idle WhatsApp WebSocket disconnects
        if (row.Setting && row.Setting.alwaysOnline !== true) {
          this.logger.log(`Enforcing alwaysOnline: true on ${name}`);
          void this.evolutionApi
            .applyDefaultSettings(name, { groupsIgnore: inst.purpose === 'status_only' })
            .catch((e) => this.logger.warn(`Failed to set alwaysOnline on ${name}: ${e.message}`));
        }

        // Auto-heal: If an authenticated number dropped into close/connecting due to a network blip
        // (not a permanent 401 device_removed/logout), trigger an automatic background reconnect.
        const isLoggedOut = isLoggedOutReason(row.disconnectionReasonCode);
        const hasSession = Boolean(row.ownerJid || inst.phoneNumber);
        if (row.connectionStatus !== 'open' && !isLoggedOut && hasSession) {
          const autoReconnectKey = `evo_auto_reconnect_cooldown:${name}`;
          const inCooldown = await this.redis.get(autoReconnectKey).catch(() => null);
          if (!inCooldown) {
            this.logger.warn(
              `Auto-reconnecting dropped instance ${name} (${inst.phoneNumber ?? 'unknown'}) - state: ${row.connectionStatus}`,
            );
            await this.redis.set(autoReconnectKey, '1', 600).catch(() => undefined); // 10 min cooldown
            void this.evolutionApi.connectInstance(name).catch((err) =>
              this.logger.warn(`Auto-reconnect call failed for ${name}: ${err.message}`),
            );
          }
        }

        // Linked with a different phone than the saved number (QR scanned by the wrong phone,
        // or the webhook carried no wuid): unlink it before more messages go out from it.
        if (
          row.connectionStatus === 'open' &&
          this.wrongNumberGuard &&
          (await this.wrongNumberGuard.checkOpen(inst, linkedNumberFromEvolutionRow(row))) ===
            'blocked'
        ) {
          changed++;
          continue;
        }

        const target = statusFromEvolutionInstance(row);
        const suspectKey = `${SUSPECT_PREFIX}${name}`;
        if (!target || target === inst.status) {
          await this.redis.del(suspectKey).catch(() => 0);
          continue;
        }

        if (target !== 'CONNECTED') {
          // Confirm on the next run before marking a number down.
          const seen = await this.redis.get(suspectKey).catch(() => null);
          if (!seen) {
            await this.redis.set(suspectKey, '1', SUSPECT_TTL_SECONDS).catch(() => undefined);
            continue;
          }
        }
        await this.redis.del(suspectKey).catch(() => 0);

        const loggedOut =
          target === 'DISCONNECTED' && isLoggedOutReason(row.disconnectionReasonCode);
        await this.db.db
          .update(whatsappInstances)
          .set({
            status: target,
            metadata: connectionMetaSql(new Date().toISOString(), loggedOut),
            updatedAt: new Date(),
          })
          .where(eq(whatsappInstances.id, inst.id));
        changed++;
        this.logger.warn(
          `Status fix ${name} (${inst.phoneNumber ?? 'no phone'}): ${inst.status} -> ${target}` +
            (loggedOut ? ' (logged out, needs a new QR scan)' : ''),
        );
        if (target === 'DISCONNECTED')
          void this.domainEvents?.whatsappNumberDisconnected({ organizationId: inst.organizationId, instanceId: inst.id, provider: 'evolution', loggedOut });
        this.realtime.emitToOrganization(inst.organizationId, 'instance.status.changed', {
          instanceId: inst.id,
          status: target,
          phoneNumber: inst.phoneNumber,
        });
      }
    } catch (err: any) {
      this.logger.warn(`Status reconcile failed: ${err?.message || err}`);
    } finally {
      await this.redis.del(LOCK_KEY).catch(() => 0);
    }
    return changed;
  }
}
