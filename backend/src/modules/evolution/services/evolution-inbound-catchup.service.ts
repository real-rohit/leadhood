import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, eq, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import {
  whatsappInstances,
  whatsappWebhookLogs,
} from '../../../core/database/schema/whatsapp.js';
import { EvolutionApiClient } from '../providers/evolution-api.client.js';
import { MessageNormalizer } from '../normalization/message.normalizer.js';
import { EvolutionLidMapService } from './evolution-lid-map.service.js';
import {
  isBullCustomIdColonError,
  safeBullJobId,
  webhookJobPriority,
} from '../queues/inbound-priority.js';

const RUN_EVERY_MS = 10 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;
/** Only messages this old or newer: older ones would get a very late reply. */
const WINDOW_MS = 6 * 60 * 60 * 1000;
/** Leave the newest few minutes to the live webhook. */
const SETTLE_MS = 3 * 60 * 1000;
const MAX_PAGES = 15;
const SEEN_TTL_SECONDS = 7 * 60 * 60;
const RETRY_TTL_SECONDS = 15 * 60;
const LOCK_KEY = 'evo_inbound_catchup_lock';
/** Newest messages read per group on each run. */
const GROUP_PAGE = 50;

/**
 * Safety net for customer messages Evolution stored but never sent to our webhook.
 * Happens when WhatsApp can't decrypt a message at first (e.g. "AI from Meta" turned on in the
 * WhatsApp Business app): Evolution saves it later on retry, with no webhook and often no phone
 * number. Every 10 minutes we read each connected number's recent customer messages from
 * Evolution and push the ones we never processed through the normal webhook path.
 */
@Injectable()
export class EvolutionInboundCatchupService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EvolutionInboundCatchupService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private firstRun: ReturnType<typeof setTimeout> | null = null;
  private readonly aiGroupCache = new Map<
    string,
    {
      value: Awaited<ReturnType<EvolutionInboundCatchupService['aiGroupsOf']>>;
      at: number;
    }
  >();

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolutionApi: EvolutionApiClient,
    private readonly normalizer: MessageNormalizer,
    private readonly lidMap: EvolutionLidMapService,
    @InjectQueue('evolution-webhooks') private readonly webhooksQueue: Queue,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    ) {
      return;
    }
    this.firstRun = setTimeout(() => void this.runOnce(), FIRST_RUN_DELAY_MS);
    this.timer = setInterval(() => void this.runOnce(), RUN_EVERY_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.firstRun) clearTimeout(this.firstRun);
  }

  async runOnce(now = new Date()): Promise<number> {
    const locked = await this.redis
      .setIfNotExists(LOCK_KEY, '1', Math.floor(RUN_EVERY_MS / 1000) - 30)
      .catch(() => false);
    if (!locked) return 0;
    let total = 0;
    try {
      const instances = await this.db.db
        .select({ name: whatsappInstances.providerInstanceId })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.provider, 'evolution'),
            eq(whatsappInstances.status, 'CONNECTED'),
            ne(whatsappInstances.purpose, 'status_only'),
          ),
        );
      for (const inst of instances) {
        if (!inst.name || inst.name.startsWith('playground_instance_'))
          continue; // test chats, no Evolution instance
        try {
          total += await this.catchUpInstance(inst.name, now);
        } catch (err: any) {
          this.logger.warn(
            `Catch-up failed for ${inst.name}: ${err?.message || err}`,
          );
        }
      }
      if (total > 0) {
        this.logger.log(
          `Inbound catch-up re-queued ${total} missed customer message(s)`,
        );
      }
      try {
        const groups = await this.catchUpGroups(now);
        if (groups > 0)
          this.logger.log(
            `Inbound catch-up re-queued ${groups} missed group message(s)`,
          );
        total += groups;
      } catch (err: any) {
        this.logger.warn(`Group catch-up failed: ${err?.message || err}`);
      }
    } finally {
      await this.redis.del(LOCK_KEY).catch(() => 0);
    }
    return total;
  }

  async catchUpInstance(instanceName: string, now: Date): Promise<number> {
    const since = new Date(now.getTime() - WINDOW_MS);
    const until = new Date(now.getTime() - SETTLE_MS);
    const records: Record<string, unknown>[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await this.evolutionApi.findMessagesInWindow(
        instanceName,
        since,
        until,
        page,
        100,
      );
      if (!res) break;
      records.push(...res.records);
      if (page >= res.pages || res.records.length === 0) break;
    }

    // Learn LID → phone pairs from everything we read, before matching the misses.
    for (const r of records)
      await this.lidMap.remember(instanceName, (r as any).key);

    let queued = 0;
    for (const rec of pickCatchupCandidates(records)) {
      const id = String((rec as any).key.id);
      if (await this.alreadyHandled(id)) continue;

      const payload = buildUpsertPayload(instanceName, rec, now);
      const unresolved = await this.lidMap.fillMissingPhones(payload);
      if (unresolved > 0) {
        await this.markSeen(id, RETRY_TTL_SECONDS); // try again once the number is known
        continue;
      }
      if (this.normalizer.normalize(payload).length === 0) {
        await this.markSeen(id, SEEN_TTL_SECONDS); // noise (reaction, system message…)
        continue;
      }
      await this.enqueue(instanceName, payload);
      await this.markSeen(id, SEEN_TTL_SECONDS);
      queued += 1;
    }
    return queued;
  }

  /**
   * Groups where the AI works (a group action or step updates is on): a member's message that
   * Evolution has but we never stored goes through the normal webhook path, so it is saved, shown
   * and read like a live one. Without this a lost webhook loses the entry with nobody noticing.
   */
  async catchUpGroups(now: Date): Promise<number> {
    // backups = the organization's other connected numbers. When the group number misses a
    // message (Evolution restarted, or it could not decrypt it) another number in the same group
    // often has it: that copy is read as if the group number had received it.
    const groups = (await this.db.db.execute(sql`
      SELECT g.id, g.group_jid, g.provider_instance_id, i.phone_number AS group_phone,
        coalesce((
          SELECT json_agg(json_build_object('name', o.provider_instance_id, 'phone', o.phone_number, 'label', o.name))
          FROM whatsapp_instances o
          WHERE o.organization_id = i.organization_id AND o.id <> i.id
            AND o.provider = 'evolution' AND o.status = 'CONNECTED' AND o.purpose <> 'status_only'
            AND o.provider_instance_id NOT LIKE 'playground_instance_%'
        ), '[]'::json) AS backups
      FROM whatsapp_groups g
      JOIN whatsapp_instances i ON i.id = g.whatsapp_instance_id
      WHERE i.provider = 'evolution' AND i.status = 'CONNECTED' AND i.purpose <> 'status_only'
        AND i.is_default_agent_notifier
        AND (coalesce(g.action_config->>'type', 'none') <> 'none'
          OR coalesce(g.action_config->'itemUpdates'->>'enabled', 'false') = 'true')`)) as unknown as Array<{
      id: string;
      group_jid: string;
      provider_instance_id: string;
      group_phone?: string | null;
      backups?: BackupNumber[] | null;
    }>;
    let queued = 0;
    for (const g of groups) {
      try {
        queued += await this.catchUpGroup(g, now);
      } catch (err: any) {
        this.logger.warn(
          `Group catch-up failed for ${g.group_jid}: ${err?.message || err}`,
        );
      }
    }
    return queued;
  }

  private async catchUpGroup(
    g: {
      id: string;
      group_jid: string;
      provider_instance_id: string;
      group_phone?: string | null;
      backups?: BackupNumber[] | null;
    },
    now: Date,
  ): Promise<number> {
    const records = await this.evolutionApi.findMessages(
      g.provider_instance_id,
      g.group_jid,
      GROUP_PAGE,
    );
    const all: unknown[] = [...(records || [])];
    // Ids the group number itself has (its own posts included): never re-read through a backup.
    const ownIds = new Set(
      (records || []).map((r: any) => String(r?.key?.id || '')),
    );
    for (const b of g.backups || []) {
      try {
        const extra = await this.evolutionApi.findMessages(
          b.name,
          g.group_jid,
          GROUP_PAGE,
        );
        all.push(
          ...asGroupNumberCopies(extra || [], b, {
            groupPhone: g.group_phone,
            skipIds: ownIds,
          }),
        );
      } catch (err: any) {
        this.logger.warn(
          `Group catch-up via ${b.name} failed for ${g.group_jid}: ${err?.message || err}`,
        );
      }
    }
    const fresh = pickGroupCatchupCandidates(all, g.group_jid, now);
    if (!fresh.length) return 0;
    const ids = fresh.map((r) => String((r as any).key.id));
    const stored = (await this.db.db.execute(sql`
      SELECT provider_message_id FROM whatsapp_group_messages
      WHERE group_id = ${g.id} AND provider_message_id IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})`)) as unknown as Array<{
      provider_message_id: string;
    }>;
    const have = new Set(stored.map((r) => r.provider_message_id));
    let queued = 0;
    // Oldest first, so entries are read in the order they were posted.
    for (const rec of fresh.reverse()) {
      const id = String((rec as any).key.id);
      if (have.has(id) || (await this.redis.get(`evo_catchup_seen:${id}`)))
        continue;
      const payload = buildUpsertPayload(g.provider_instance_id, rec, now);
      await this.markSeen(id, SEEN_TTL_SECONDS);
      if (this.normalizer.normalizeGroups(payload).length === 0) continue; // noise (reaction, system message…)
      await this.enqueue(g.provider_instance_id, payload);
      queued += 1;
    }
    return queued;
  }

  /**
   * JIDs of the organization's AI groups (group action or step updates on) on its group number,
   * with that number. null = no connected Evolution group number. Cached for a minute.
   */
  async aiGroupsOf(organizationId: string): Promise<{
    groupInstance: { name: string; phone: string | null };
    groups: Map<string, string>; // jid → whatsapp_groups.id
  } | null> {
    const hit = this.aiGroupCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const rows = (await this.db.db.execute(sql`
      SELECT g.id, g.group_jid, i.provider_instance_id, i.phone_number
      FROM whatsapp_instances i
      LEFT JOIN whatsapp_groups g ON g.whatsapp_instance_id = i.id
        AND (coalesce(g.action_config->>'type', 'none') <> 'none'
          OR coalesce(g.action_config->'itemUpdates'->>'enabled', 'false') = 'true')
      WHERE i.organization_id = ${organizationId} AND i.is_default_agent_notifier
        AND i.provider = 'evolution' AND i.status = 'CONNECTED' AND i.purpose <> 'status_only'`)) as unknown as Array<{
      id: string | null;
      group_jid: string | null;
      provider_instance_id: string;
      phone_number: string | null;
    }>;
    const value = rows.length
      ? {
          groupInstance: {
            name: rows[0].provider_instance_id,
            phone: rows[0].phone_number,
          },
          groups: new Map(
            rows
              .filter((r) => r.id && r.group_jid)
              .map((r) => [String(r.group_jid).toLowerCase(), String(r.id)]),
          ),
        }
      : null;
    this.aiGroupCache.set(organizationId, { value, at: Date.now() });
    return value;
  }

  /**
   * Live path for a group message another of our numbers received (the webhook queues this a
   * minute later): if the group number still has not stored it — its connection can stop
   * receiving after an Evolution restart while it still sends — this copy goes through the normal
   * webhook path as the group number's, so the AI reads it within about a minute instead of at
   * the next 10-minute catch-up.
   */
  async rescueFromBackup(
    organizationId: string,
    backup: BackupNumber,
    payload: any,
    now = new Date(),
  ): Promise<number> {
    const ai = await this.aiGroupsOf(organizationId);
    if (!ai || ai.groupInstance.name === backup.name) return 0;
    const data = payload?.data;
    const raw: any[] = Array.isArray(data?.message) ? data.message : [data];
    let queued = 0;
    for (const rec of raw) {
      const jid = String(rec?.key?.remoteJid || '').toLowerCase();
      const groupId = ai.groups.get(jid);
      const id = typeof rec?.key?.id === 'string' ? rec.key.id : '';
      if (!groupId || !id) continue;
      if (await this.redis.get(`evo_catchup_seen:${id}`)) continue;
      const stored = (await this.db.db.execute(sql`
        SELECT 1 FROM whatsapp_group_messages
        WHERE group_id = ${groupId} AND provider_message_id = ${id} LIMIT 1`)) as unknown as unknown[];
      if (stored.length) continue;
      // Claim it atomically: a check from another of our numbers may run at the same moment.
      const claimed = await this.redis
        .setIfNotExists(`evo_backup_claim:${id}`, '1', SEEN_TTL_SECONDS)
        .catch(() => true);
      if (!claimed) continue;
      const [copy] = asGroupNumberCopies([rec], backup, {
        groupPhone: ai.groupInstance.phone,
      });
      if (!copy) continue;
      const out = buildUpsertPayload(ai.groupInstance.name, copy, now);
      await this.markSeen(id, SEEN_TTL_SECONDS);
      if (this.normalizer.normalizeGroups(out).length === 0) continue;
      await this.enqueue(ai.groupInstance.name, out);
      queued += 1;
    }
    if (queued)
      this.logger.log(
        `Group message(s) the group number missed read via ${backup.name}: ${queued}`,
      );
    return queued;
  }

  private async alreadyHandled(id: string): Promise<boolean> {
    const [processed, seen] = await Promise.all([
      this.redis.get(`processed_message:${id}`),
      this.redis.get(`evo_catchup_seen:${id}`),
    ]);
    return !!processed || !!seen;
  }

  private async markSeen(id: string, ttl: number) {
    await this.redis
      .set(`evo_catchup_seen:${id}`, '1', ttl)
      .catch(() => undefined);
  }

  private async enqueue(instanceName: string, payload: any) {
    const [log] = await this.db.db
      .insert(whatsappWebhookLogs)
      .values({
        providerInstanceId: instanceName,
        eventType: payload.event,
        payload,
      })
      .returning();
    const jobData = { logId: log.id, payload };
    const jobOpts = {
      jobId: safeBullJobId('evo', log.id),
      priority: webhookJobPriority(payload.event),
      removeOnComplete: { count: 2000 },
      removeOnFail: { count: 2000 },
    };
    try {
      await this.webhooksQueue.add('process-webhook', jobData, jobOpts);
    } catch (err) {
      if (!isBullCustomIdColonError(err)) throw err;
      const { jobId: _ignored, ...withoutId } = jobOpts;
      await this.webhooksQueue.add('process-webhook', jobData, withoutId);
    }
  }
}

/** Customer (not our own) 1:1 messages, one per WhatsApp id. Pure: exported for tests. */
export function pickCatchupCandidates(
  records: unknown[],
): Record<string, unknown>[] {
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const r of records || []) {
    const rec = r as any;
    const key = rec?.key;
    const id = typeof key?.id === 'string' ? key.id : '';
    const jid = String(key?.remoteJid || '').toLowerCase();
    if (!id || key?.fromMe === true || !rec?.message) continue;
    if (!jid.endsWith('@lid') && !jid.endsWith('@s.whatsapp.net')) continue; // groups, channels, status
    if (rec.messageType === 'protocolMessage') continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(rec);
  }
  return out;
}

/** Seconds since 1970 of a stored message (Evolution keeps seconds; some builds send ms or a Long). */
function recordSeconds(rec: any): number {
  const raw = rec?.messageTimestamp;
  const n = Number(
    typeof raw === 'object' && raw ? (raw.low ?? raw.toString?.()) : raw,
  );
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e11 ? Math.floor(n / 1000) : n;
}

/**
 * Members' (not our own) messages of one group inside the catch-up window, one per WhatsApp id,
 * newest first. Pure: exported for tests.
 */
export function pickGroupCatchupCandidates(
  records: unknown[],
  groupJid: string,
  now: Date,
): Record<string, unknown>[] {
  const from = (now.getTime() - WINDOW_MS) / 1000;
  const to = (now.getTime() - SETTLE_MS) / 1000;
  const jid = String(groupJid || '').toLowerCase();
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const r of records || []) {
    const rec = r as any;
    const key = rec?.key;
    const id = typeof key?.id === 'string' ? key.id : '';
    if (!id || key?.fromMe === true || !rec?.message) continue;
    if (String(key?.remoteJid || '').toLowerCase() !== jid) continue;
    if (rec.messageType === 'protocolMessage') continue;
    const at = recordSeconds(rec);
    if (at < from || at > to) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(rec);
  }
  return out.sort((a, b) => recordSeconds(b) - recordSeconds(a));
}

/** Another connected number of the same organization (Evolution instance name, phone, label). */
export type BackupNumber = {
  name: string;
  phone?: string | null;
  label?: string | null;
};

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

/**
 * Group messages another of our numbers received, rewritten as the group number would see them:
 * that number's own posts become a member's post (its phone as the sender), and the group
 * number's own posts (by id or by sender phone) are dropped so the bot never reads itself.
 * Pure: exported for tests.
 */
export function asGroupNumberCopies(
  records: unknown[],
  backup: BackupNumber,
  opts: { groupPhone?: string | null; skipIds?: Set<string> } = {},
): Record<string, unknown>[] {
  const groupPhone = digits(opts.groupPhone);
  const backupPhone = digits(backup.phone);
  const out: Record<string, unknown>[] = [];
  for (const r of records || []) {
    const rec = r as any;
    const key = rec?.key;
    const id = typeof key?.id === 'string' ? key.id : '';
    if (!id || !rec?.message || opts.skipIds?.has(id)) continue;
    if (key.fromMe === true) {
      if (!backupPhone) continue; // can't name the sender
      const jid = `${backupPhone}@s.whatsapp.net`;
      out.push({
        ...rec,
        key: {
          ...key,
          fromMe: false,
          participant: jid,
          participantAlt: jid,
        },
        participant: jid,
        pushName: backup.label || rec.pushName,
      });
      continue;
    }
    const senderPhones = [
      key.participantAlt,
      key.participantPn,
      key.participant,
      rec.participant,
    ].map((v) =>
      String(v || '').endsWith('@lid') ? '' : digits(String(v || '').split('@')[0].split(':')[0]),
    );
    if (groupPhone && senderPhones.includes(groupPhone)) continue;
    out.push(rec);
  }
  return out;
}

/** An Evolution `messages.upsert` webhook body for one stored message. Pure: exported for tests. */
export function buildUpsertPayload(
  instanceName: string,
  rec: Record<string, unknown>,
  now: Date,
) {
  const r = rec as any;
  return {
    event: 'messages.upsert',
    instance: instanceName,
    date_time: now.toISOString(),
    catchUp: true,
    data: {
      key: { ...r.key },
      ...(r.participant ? { participant: r.participant } : {}),
      pushName: r.pushName,
      message: r.message,
      messageType: r.messageType,
      messageTimestamp: r.messageTimestamp,
      source: r.source,
      contextInfo: r.contextInfo ?? undefined,
      status: 'DELIVERY_ACK',
    },
  };
}
