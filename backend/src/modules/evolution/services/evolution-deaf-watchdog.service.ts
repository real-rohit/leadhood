import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import {
  organizationMemberships,
  organizations,
} from '../../../core/database/schema/index.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { NotificationsService } from '../../notifications/notifications.service.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { resolveSendSafety } from '../utils/send-safety.util.js';
import {
  DEAF_MIN_AGE_MS,
  DEAF_WINDOW_MS,
  RELINK_REALERT_MS,
  SILENT_BEFORE_MS,
  SILENT_DAY_MS,
  SILENT_RECENT_MS,
  decideDeafAction,
  isDeaf,
  isQuietHours,
  isLagging,
  isSilent,
  LATE_INBOUND_MS,
  type AckHealth,
  type AckStats,
} from '../utils/deaf-number.util.js';

const RUN_EVERY_MS = 10 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 10 * 60 * 1000;
const LOCK_KEY = 'evo_deaf_watchdog_lock';

type Instance = typeof whatsappInstances.$inferSelect;

/**
 * Deaf-number watchdog (incident 2026-11-15). Evolution can keep a number "open" while WhatsApp
 * acks none of its sends (no server ack, no ticks, no customer replies). The status checks read
 * only the connection state, so nobody noticed for a day. Every 10 minutes this looks at each
 * connected WhatsApp Web number's sends from the last 30 minutes (older than 5): 5 or more and
 * none acked → deaf. First time: restart the number on Evolution and tell owners / admins. Still
 * deaf after that: "needs re-link (scan the QR again)", alert again, no more restarts. Acks back
 * → cleared on its own. Org setting whatsappSendSafety.deafWatchdog (default on).
 */
@Injectable()
export class EvolutionDeafWatchdogService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EvolutionDeafWatchdogService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private firstRun: ReturnType<typeof setTimeout> | null = null;
  /** Acks are only marked (providerAckAt) by this code; sends from before the boot are not judged. */
  private readonly bootedAt = new Date();

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolutionApi: EvolutionApiClient,
    private readonly realtime: RealtimeGateway,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    this.firstRun = setTimeout(() => void this.runOnce(), FIRST_RUN_DELAY_MS);
    this.timer = setInterval(() => void this.runOnce(), RUN_EVERY_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
  }

  /** Returns the numbers whose health changed on this run. */
  async runOnce(
    now = new Date(),
  ): Promise<Array<{ instanceId: string; action: string }>> {
    const locked = await this.redis
      .setIfNotExists(LOCK_KEY, '1', Math.floor(RUN_EVERY_MS / 1000) - 30)
      .catch(() => false);
    if (!locked) return [];
    const changes: Array<{ instanceId: string; action: string }> = [];
    try {
      const instances = await this.db.db
        .select()
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.provider, 'evolution'),
            eq(whatsappInstances.status, 'CONNECTED'),
            ne(whatsappInstances.purpose, 'status_only'),
          ),
        );
      const watched = instances.filter(
        (i) =>
          i.providerInstanceId &&
          !i.providerInstanceId.startsWith('playground_instance_'),
      );
      if (!watched.length) return [];

      const orgIds = [...new Set(watched.map((i) => i.organizationId))];
      const orgRows = await this.db.db
        .select({ id: organizations.id, settings: organizations.settings })
        .from(organizations)
        .where(inArray(organizations.id, orgIds));
      const on = new Set(
        orgRows
          .filter((o) => resolveSendSafety(o.settings).deafWatchdog)
          .map((o) => o.id),
      );

      const active = watched.filter((i) => on.has(i.organizationId));
      const stats = await this.ackStats(active, now);
      for (const inst of active) {
        const s = stats.get(inst.providerInstanceId) ?? { sent: 0, acked: 0 };
        const action = await this.apply(inst, s, now).catch((err: any) => {
          this.logger.warn(
            `Deaf check failed for ${inst.providerInstanceId}: ${err?.message || err}`,
          );
          return null;
        });
        if (action) changes.push({ instanceId: inst.id, action });
      }
    } catch (err: any) {
      this.logger.warn(`Deaf-number watchdog failed: ${err?.message || err}`);
    } finally {
      await this.redis.del(LOCK_KEY).catch(() => 0);
    }
    return changes;
  }

  /**
   * Per number: our sends Evolution took (deliveryStatus sent / delivered / read; queued and
   * failed sends say nothing about WhatsApp) and how many WhatsApp acked.
   */
  private async ackStats(
    instances: Instance[],
    now: Date,
  ): Promise<Map<string, AckStats>> {
    const out = new Map<string, AckStats>();
    if (!instances.length) return out;
    const since = new Date(
      Math.max(now.getTime() - DEAF_WINDOW_MS, this.bootedAt.getTime()),
    );
    const before = new Date(now.getTime() - DEAF_MIN_AGE_MS);
    const orgIds = [...new Set(instances.map((i) => i.organizationId))];
    const pids = instances.map((i) => i.providerInstanceId);
    // Right after a boot there are no sends we can judge yet (acks are marked by this code).
    const result: any =
      since >= before
        ? []
        : await this.db.db.execute(sql`
      SELECT metadata->>'providerInstanceId' AS pid,
             count(*)::int AS sent,
             count(*) FILTER (
               WHERE metadata->>'providerAckAt' IS NOT NULL
                  OR metadata->>'deliveryStatus' IN ('delivered', 'read')
             )::int AS acked
      FROM messages
      WHERE organization_id IN (${sql.join(
        orgIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
        AND deleted_at IS NULL
        AND created_at >= ${since.toISOString()}::timestamptz
        AND sender_type <> 'customer'
        AND is_internal = false
        AND metadata->>'providerInstanceId' IN (${sql.join(
          pids.map((p) => sql`${p}`),
          sql`, `,
        )})
        AND metadata->>'deliveryStatus' IN ('sent', 'delivered', 'read')
        AND coalesce((metadata->>'deliveryStatusAt')::timestamptz, created_at) < ${before.toISOString()}::timestamptz
      GROUP BY 1`);
    const rows: any[] = Array.isArray(result) ? result : (result?.rows ?? []);
    for (const r of rows)
      out.set(String(r.pid), {
        sent: Number(r.sent) || 0,
        acked: Number(r.acked) || 0,
      });

    // Customer messages that came in on a number prove it works (a number left on "needs
    // re-link" with nobody sending any more could otherwise never clear).
    const inbound: any = await this.db.db.execute(sql`
      SELECT metadata->>'providerInstanceId' AS pid, count(*)::int AS received
      FROM messages
      WHERE organization_id IN (${sql.join(
        orgIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
        AND deleted_at IS NULL
        AND created_at >= ${new Date(now.getTime() - DEAF_WINDOW_MS).toISOString()}::timestamptz
        AND sender_type = 'customer'
        AND metadata->>'providerInstanceId' IN (${sql.join(
          pids.map((p) => sql`${p}`),
          sql`, `,
        )})
      GROUP BY 1`);
    const inRows: any[] = Array.isArray(inbound)
      ? inbound
      : (inbound?.rows ?? []);
    for (const r of inRows) {
      const pid = String(r.pid);
      const cur = out.get(pid) ?? { sent: 0, acked: 0 };
      out.set(pid, { ...cur, received: Number(r.received) || 0 });
    }

    // Silence check: every incoming message (chats and groups) reaches the webhook log, so a busy
    // number that suddenly gets nothing is dead even when nobody sends from Leadhood.
    const recentFrom = new Date(now.getTime() - SILENT_RECENT_MS);
    const beforeFrom = new Date(recentFrom.getTime() - SILENT_BEFORE_MS);
    // A message that reaches us long after it was sent (a backlog trickling in) is not proof of a
    // live number: count it as late, not as recent.
    const lateMs = Math.round(LATE_INBOUND_MS / 1000);
    const dayFrom = new Date(recentFrom.getTime() - SILENT_DAY_MS);
    // Rows the catch-up / backup-number rescue queued (payload.catchUp) came through ANOTHER
    // number or Evolution's store, not this number's live socket: never proof that it receives.
    const hooks: any = await this.db.db.execute(sql`
      SELECT pid,
             count(*) FILTER (WHERE NOT mine AND created_at >= ${recentFrom.toISOString()}::timestamptz AND NOT late)::int AS recent,
             count(*) FILTER (WHERE NOT mine AND created_at < ${recentFrom.toISOString()}::timestamptz AND created_at >= ${beforeFrom.toISOString()}::timestamptz AND NOT late)::int AS before,
             count(*) FILTER (WHERE NOT mine AND created_at >= ${recentFrom.toISOString()}::timestamptz AND late)::int AS late,
             count(*) FILTER (WHERE NOT mine AND created_at < ${recentFrom.toISOString()}::timestamptz)::int AS day,
             count(*) FILTER (WHERE mine AND created_at >= ${recentFrom.toISOString()}::timestamptz)::int AS sent_recent
      FROM (
      SELECT provider_instance_id AS pid, created_at,
             coalesce(payload->'data'->'key'->>'fromMe', 'false') = 'true' AS mine,
             coalesce(
               CASE WHEN payload->'data'->>'messageTimestamp' ~ '^[0-9]{9,11}$'
                    THEN extract(epoch FROM created_at) - (payload->'data'->>'messageTimestamp')::bigint > ${lateMs}
               END,
               false
             ) AS late
      FROM whatsapp_webhook_logs
      WHERE created_at >= ${dayFrom.toISOString()}::timestamptz
        -- send.message = our own sends from Leadhood (fromMe), counted as sentRecent only.
        AND lower(event_type) IN ('messages.upsert', 'messages_upsert', 'send.message', 'send_message')
        AND payload->>'catchUp' IS NULL
        AND coalesce(payload->'data'->'key'->>'remoteJid', '') <> 'status@broadcast'
        AND provider_instance_id IN (${sql.join(
          pids.map((p) => sql`${p}`),
          sql`, `,
        )})
      ) h
      GROUP BY 1`);
    const hookRows: any[] = Array.isArray(hooks) ? hooks : (hooks?.rows ?? []);
    const counts = new Map(
      hookRows.map((r) => [
        String(r.pid),
        {
          recent: Number(r.recent) || 0,
          before: Number(r.before) || 0,
          late: Number(r.late) || 0,
          day: Number(r.day) || 0,
          sentRecent: Number(r.sent_recent) || 0,
        },
      ]),
    );
    const quietHours = isQuietHours(now);
    for (const pid of pids) {
      const c = counts.get(pid) ?? { recent: 0, before: 0, late: 0, day: 0, sentRecent: 0 };
      const cur = out.get(pid) ?? { sent: 0, acked: 0 };
      out.set(pid, {
        ...cur,
        inboundRecent: c.recent,
        inboundBefore: c.before,
        inboundLate: c.late,
        inboundDay: c.day,
        sentRecent: c.sentRecent,
        quietHours,
      });
    }
    return out;
  }

  private async apply(
    inst: Instance,
    stats: AckStats,
    now: Date,
  ): Promise<string | null> {
    const action = decideDeafAction(
      {
        ackHealth: inst.ackHealth ?? null,
        deafSince: inst.deafSince,
        lastAutoRestartAt: inst.lastAutoRestartAt,
      },
      stats,
      now,
    );
    const label = inst.name || inst.phoneNumber || inst.providerInstanceId;
    switch (action.kind) {
      case 'none':
      case 'wait':
        await this.save(inst.id, { ackCheckedAt: now });
        return null;
      case 'recovered':
        await this.save(inst.id, {
          ackHealth: 'ok',
          deafSince: null,
          ackCheckedAt: now,
        });
        this.logger.log(`Deaf number recovered: ${label}`);
        await this.notify(
          inst,
          'A WhatsApp number works again',
          "WhatsApp is confirming this number's messages again. Nothing more to do.",
          'recovered',
        );
        this.emit(inst, 'ok');
        return 'recovered';
      case 'restart': {
        let restarted = false;
        try {
          await this.evolutionApi.restartInstance(inst.providerInstanceId);
          restarted = true;
        } catch (err: any) {
          this.logger.warn(
            `Auto restart of deaf number ${label} failed: ${err?.message || err}`,
          );
        }
        await this.save(inst.id, {
          ackHealth: 'deaf',
          deafSince:
            inst.ackHealth === 'deaf' && inst.deafSince ? inst.deafSince : now,
          ...(restarted ? { lastAutoRestartAt: now } : {}),
          ackCheckedAt: now,
        });
        const silent = !isDeaf(stats) && (isSilent(stats) || isLagging(stats));
        this.logger.warn(
          isLagging(stats)
            ? `Lagging number ${label} (${inst.phoneNumber ?? 'no phone'}): ${stats.inboundLate} messages arrived over 30 min late, none on time in 90 min; restart ${restarted ? 'done' : 'failed'}`
            : silent
            ? `Silent number ${label} (${inst.phoneNumber ?? 'no phone'}): ${stats.inboundBefore} messages in the 3 h before, none in 90 min; restart ${restarted ? 'done' : 'failed'}`
            : `Deaf number ${label} (${inst.phoneNumber ?? 'no phone'}): ${stats.sent} sends, no WhatsApp ack; restart ${restarted ? 'done' : 'failed'}`,
        );
        // One alert per problem: a retried restart (the first one failed) stays quiet.
        if (inst.ackHealth !== 'deaf') {
          await this.notify(
            inst,
            'A WhatsApp number stopped getting messages through',
            silent
              ? 'This number shows Connected, but no message has come in for 90 minutes although it is usually busy. Leadhood restarted it. If it does not recover in 45 minutes, scan the QR again.'
              : 'This number shows Connected, but WhatsApp has confirmed none of its messages in the last 30 minutes. Leadhood restarted it. If it does not recover in 10 minutes, scan the QR again.',
            'deaf',
          );
        }
        this.emit(inst, 'deaf');
        return 'restart';
      }
      case 'retry_restart': {
        let restarted = false;
        try {
          await this.evolutionApi.restartInstance(inst.providerInstanceId);
          restarted = true;
        } catch (err: any) {
          this.logger.warn(
            `Retry restart of deaf number ${label} failed: ${err?.message || err}`,
          );
        }
        // Stamp the try even when Evolution did not answer, so it waits 6 h before the next one.
        await this.save(inst.id, { lastAutoRestartAt: now, ackCheckedAt: now });
        this.logger.warn(
          `Deaf number ${label} still needs a re-link: retry restart ${restarted ? 'done' : 'failed'}`,
        );
        // Remind once a day: the first alert went to people who may have missed it.
        const remind = await this.redis
          .setIfNotExists(
            `evo_deaf_relink_alert:${inst.id}`,
            '1',
            Math.floor(RELINK_REALERT_MS / 1000),
          )
          .catch(() => false);
        if (remind) {
          await this.notify(
            inst,
            'A WhatsApp number needs to be linked again',
            "WhatsApp still confirms none of this number's messages after a restart. Open Social Media → WhatsApp, press Link again and scan the QR with the phone.",
            'needs_relink',
          );
        }
        this.emit(inst, 'needs_relink');
        return 'retry_restart';
      }
      case 'needs_relink':
        await this.redis
          .setIfNotExists(
            `evo_deaf_relink_alert:${inst.id}`,
            '1',
            Math.floor(RELINK_REALERT_MS / 1000),
          )
          .catch(() => false);
        await this.save(inst.id, {
          ackHealth: 'needs_relink',
          deafSince: inst.deafSince ?? now,
          ackCheckedAt: now,
        });
        this.logger.warn(
          `Deaf number ${label} still gets no WhatsApp ack after a restart: needs a new QR scan`,
        );
        await this.notify(
          inst,
          'A WhatsApp number needs to be linked again',
          "WhatsApp still confirms none of this number's messages after a restart. Open Social Media → WhatsApp, press Link again and scan the QR with the phone.",
          'needs_relink',
        );
        this.emit(inst, 'needs_relink');
        return 'needs_relink';
    }
  }

  private async save(
    instanceId: string,
    set: Partial<
      Pick<
        Instance,
        'ackHealth' | 'deafSince' | 'lastAutoRestartAt' | 'ackCheckedAt'
      >
    >,
  ) {
    await this.db.db
      .update(whatsappInstances)
      .set(set)
      .where(eq(whatsappInstances.id, instanceId));
  }

  private emit(inst: Instance, ackHealth: AckHealth) {
    this.realtime.emitToOrganization(
      inst.organizationId,
      'instance.status.changed',
      {
        instanceId: inst.id,
        status: inst.status,
        phoneNumber: inst.phoneNumber,
        ackHealth,
      },
    );
  }

  private async notify(
    inst: Instance,
    title: string,
    content: string,
    state: AckHealth | 'recovered',
  ) {
    if (!this.notifications) return;
    const admins = await this.db.db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, inst.organizationId),
          inArray(organizationMemberships.role, ['owner', 'admin']),
        ),
      )
      .catch(() => [] as Array<{ userId: string }>);
    // The person whose number it is works its chats and must hear it too (2026-11-20: only
    // owners / admins were told, the agent kept replying into a dead number for two days).
    const userIds = [
      ...new Set([
        ...admins.map((a) => a.userId),
        ...(inst.ownedByUserId ? [inst.ownedByUserId] : []),
      ]),
    ];
    await Promise.all(
      userIds.map((userId) =>
        this.notifications!.createNotification(
          inst.organizationId,
          userId,
          title,
          content,
          'workflow_alert',
          {
            event: 'whatsapp_number_deaf',
            state,
            instanceId: inst.id,
            instanceName: inst.name,
            phoneNumber: inst.phoneNumber,
            link: '/dashboard/social?tab=whatsapp',
          },
        ).catch((e: any) =>
          this.logger.warn(
            `Deaf-number notification failed: ${e?.message || e}`,
          ),
        ),
      ),
    );
  }
}
