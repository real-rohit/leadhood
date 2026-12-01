/**
 * Group action save_call_recording: agents post each call's recording in a WhatsApp group with the
 * customer's number — in the file's caption, in the recorder's file name, or as a separate text just
 * before or after the file (or as a reply to it). No form and no AI: every recording becomes a row in
 * group_call_recordings, and GroupRecordingRescueService (inbox) matches it to the agent's phone call
 * — a copy of what the phone app sent, the recording the phone missed, or a call the phone never saw.
 *
 * A number and a recording from the same sender pair up in order within PAIR_WINDOW. A recording
 * still without a number after ASK_AFTER_MS gets one question in the group; replying to the recording
 * (or to that question) with the number pairs it later.
 */
import { isGroupSilent } from './group-silence.js';
import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { phoneFromRecordingFileName } from '../inbox/utils/call-recording-phone.util.js';
import { GROUP_BOT_QUEUE } from './block-bot.constants.js';
import type { GroupBotJobPayload } from './block-bot.types.js';
import { quotedMessageId } from './group-entry-change.util.js';
import {
  audioSeconds,
  isCallAudio,
  namesRecordingNumber,
  phonesInText,
  spacedPhone,
} from './group-call-recording.util.js';
import { profileHasPhoneTail } from '../../shared/utils/member-phones.util.js';
import { bt } from './group-bot-lang.js';

const PAIR_WINDOW_MS = 30 * 60_000;
const ASK_AFTER_MS = 2 * 60_000;
const NUMBER_TTL = 30 * 60;
const QUESTION_TTL = 24 * 60 * 60;
const CLAIM_TTL = 7 * 24 * 60 * 60;
const LOCK_TTL = 30;

export type CallRecordingAskJob = {
  organizationId: string;
  recordingId: string;
  providerInstanceId: string;
  groupJid: string;
  audioMessageId: string;
  participantJid: string;
};

type PendingNumber = { phone: string; messageId: string; at: number };

@Injectable()
export class GroupCallRecordingService {
  private readonly logger = new Logger(GroupCallRecordingService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    private readonly evolution: EvolutionApiClient,
    @InjectQueue(GROUP_BOT_QUEUE) private readonly queue: Queue,
  ) {}

  async handle(job: GroupBotJobPayload, senderKey: string): Promise<unknown> {
    if (!job.messageId) return;
    const groupId = await this.groupIdFor(job);
    const scope = `${job.organizationId}:${groupId || job.groupJid}:${senderKey}`;
    // One sender's number and file often arrive seconds apart: pair them one at a time.
    return this.withLock(`group-callrec:lock:${scope}`, () =>
      isCallAudio(job)
        ? this.onRecording(job, groupId, senderKey, scope)
        : this.onText(job, groupId, senderKey, scope),
    );
  }

  private async onRecording(
    job: GroupBotJobPayload,
    groupId: string | null,
    senderKey: string,
    scope: string,
  ) {
    const org = job.organizationId;
    const exists = (await this.db.db.execute(sql`
      SELECT 1 FROM group_call_recordings WHERE organization_id = ${org} AND audio_message_id = ${job.messageId} LIMIT 1`)) as unknown as unknown[];
    if (exists.length) return; // the webhook came twice

    let phone =
      phonesInText(job.content)[0] ??
      phoneFromRecordingFileName(job.fileName) ??
      null;
    let numberMessageId: string | null = null;
    if (!phone) {
      const n = await this.takeNumber(scope);
      if (n) ({ phone, messageId: numberMessageId } = n);
    }
    const media = await this.storeAudio(job);
    if (!media) {
      return this.reply(
        job,
        bt('gb.call.downloadFailed'),
        job.messageId,
      );
    }

    const id = randomUUID();
    const inserted = (await this.db.db.execute(sql`
      INSERT INTO group_call_recordings (id, organization_id, group_id, source, sender_phone, sender_name, user_id,
        customer_phone, audio_message_id, number_message_id, message_ids, storage_key, mime_type, file_name, duration_seconds, status)
      VALUES (${id}, ${org}, ${groupId}, 'group', ${senderKey}, ${await this.senderName(org, groupId, job, senderKey)},
        ${await this.userIdByPhone(org, senderKey)}, ${phone}, ${job.messageId}, ${numberMessageId},
        ${JSON.stringify([job.messageId, numberMessageId].filter(Boolean))}::jsonb, ${media.key},
        ${media.mimeType}, ${media.fileName}, ${audioSeconds(job.rawMessage)}, ${phone ? 'waiting' : 'needs_number'})
      ON CONFLICT DO NOTHING
      RETURNING id`)) as unknown as Array<{ id: string }>;
    if (!inserted.length) return;

    if (phone)
      return this.reply(job, await this.savedText(org, phone), job.messageId);
    const ask: CallRecordingAskJob = {
      organizationId: org,
      recordingId: id,
      providerInstanceId: job.providerInstanceId,
      groupJid: job.groupJid,
      audioMessageId: job.messageId,
      participantJid: job.participantJid,
    };
    await this.queue.add('call-recording-ask', ask, {
      delay: ASK_AFTER_MS,
      jobId: `callrec-ask-${id}`,
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }

  private async onText(
    job: GroupBotJobPayload,
    groupId: string | null,
    senderKey: string,
    scope: string,
  ) {
    const org = job.organizationId;
    if (!namesRecordingNumber(job)) return;
    const phones = phonesInText(job.content);
    if (!phones.length) return; // team chat, daily summaries — not for the bot
    if (
      !(await this.redis.setIfNotExists(
        `group-callrec:claim:${org}:${job.messageId}`,
        '1',
        CLAIM_TTL,
      ))
    )
      return;

    // A reply to a recording (or to the bot's question about it) names that recording's number.
    const quoted = quotedMessageId(job.rawMessage);
    if (quoted) {
      const target =
        (await this.redis.get(`group-callrec:question:${org}:${quoted}`)) ??
        (await this.recordingIdByMessage(org, quoted));
      if (target) {
        const row = await this.setNumber(
          org,
          target,
          phones[0],
          job.messageId,
          true,
        );
        if (row)
          return this.reply(
            job,
            await this.savedText(org, phones[0]),
            row.audio_message_id,
          );
        return this.reply(
          job,
          bt('gb.call.alreadySaved'),
          job.messageId,
        );
      }
    }

    // Recordings already waiting for a number take these numbers, oldest first; the rest wait for
    // the recordings that follow.
    const waiting = (await this.db.db.execute(sql`
      SELECT id FROM group_call_recordings
      WHERE organization_id = ${org} AND status = 'needs_number' AND sender_phone = ${senderKey}
        AND group_id IS NOT DISTINCT FROM ${groupId}
        AND posted_at >= ${new Date(Date.now() - PAIR_WINDOW_MS).toISOString()}::timestamptz
      ORDER BY posted_at LIMIT ${phones.length}`)) as unknown as Array<{
      id: string;
    }>;
    const lines: string[] = [];
    for (const [i, phone] of phones.entries()) {
      const row = waiting[i]
        ? await this.setNumber(org, waiting[i].id, phone, job.messageId, false)
        : null;
      if (row) lines.push(await this.savedText(org, phone));
      else
        await this.keepNumber(scope, {
          phone,
          messageId: job.messageId,
          at: Date.now(),
        });
    }
    if (lines.length) return this.reply(job, lines.join('\n'), job.messageId);
  }

  /** Delayed: the recording still has no number — ask once, quoting it. */
  async askForNumber(job: CallRecordingAskJob): Promise<void> {
    const rows = (await this.db.db.execute(sql`
      SELECT status FROM group_call_recordings WHERE id = ${job.recordingId} AND organization_id = ${job.organizationId}`)) as unknown as Array<{
      status: string;
    }>;
    if (rows[0]?.status !== 'needs_number') return;
    const botId = await this.send(
      job.providerInstanceId,
      job.groupJid,
      bt('gb.call.askNumber'),
      { id: job.audioMessageId, participant: job.participantJid },
    );
    if (botId)
      await this.redis.set(
        `group-callrec:question:${job.organizationId}:${botId}`,
        job.recordingId,
        QUESTION_TTL,
      );
  }

  /** Give a recording its number; only while nothing was done with it yet. */
  private async setNumber(
    org: string,
    id: string,
    phone: string,
    messageId: string,
    correction: boolean,
  ) {
    const rows = (await this.db.db.execute(sql`
      UPDATE group_call_recordings
      SET customer_phone = ${phone}, number_message_id = ${messageId}, status = 'waiting', updated_at = now(),
        message_ids = message_ids || ${JSON.stringify([messageId])}::jsonb
      WHERE id = ${id} AND organization_id = ${org}
        AND status IN (${correction ? sql`'needs_number', 'waiting', 'no_lead'` : sql`'needs_number'`})
      RETURNING audio_message_id`)) as unknown as Array<{
      audio_message_id: string;
    }>;
    return rows[0] ?? null;
  }

  private async recordingIdByMessage(
    org: string,
    messageId: string,
  ): Promise<string | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT id FROM group_call_recordings WHERE organization_id = ${org} AND audio_message_id = ${messageId} LIMIT 1`)) as unknown as Array<{
      id: string;
    }>;
    return rows[0]?.id ?? null;
  }

  private async keepNumber(scope: string, n: PendingNumber) {
    const list = await this.pendingNumbers(scope);
    await this.redis.set(
      `group-callrec:numbers:${scope}`,
      JSON.stringify([...list, n].slice(-20)),
      NUMBER_TTL,
    );
  }

  private async takeNumber(scope: string): Promise<PendingNumber | null> {
    const list = await this.pendingNumbers(scope);
    const [first, ...rest] = list;
    if (!first) return null;
    await this.redis.set(
      `group-callrec:numbers:${scope}`,
      JSON.stringify(rest),
      NUMBER_TTL,
    );
    return first;
  }

  private async pendingNumbers(scope: string): Promise<PendingNumber[]> {
    let list: PendingNumber[] = [];
    try {
      list = JSON.parse(
        (await this.redis.get(`group-callrec:numbers:${scope}`)) || '[]',
      );
    } catch {
      list = [];
    }
    return (Array.isArray(list) ? list : []).filter(
      (n) => n?.phone && Date.now() - Number(n.at) < PAIR_WINDOW_MS,
    );
  }

  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    for (
      let i = 0;
      i < 40 && !(await this.redis.setIfNotExists(key, token, LOCK_TTL));
      i++
    ) {
      await new Promise((r) => setTimeout(r, 500));
    }
    try {
      return await fn();
    } finally {
      if ((await this.redis.get(key)) === token) await this.redis.del(key);
    }
  }

  private async storeAudio(job: GroupBotJobPayload) {
    try {
      const data = await this.evolution.getBase64FromMediaMessage(
        job.providerInstanceId,
        job.rawMessage,
        false,
      );
      if (!data?.base64) return null;
      const b64 = data.base64.includes(',')
        ? data.base64.split(',').pop()!
        : data.base64;
      const mimeType = (data.mimetype || job.mimeType || 'audio/ogg')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const ext =
        /\.([a-z0-9]{2,4})$/i
          .exec(data.fileName || job.fileName || '')?.[1]
          ?.toLowerCase() ||
        (mimeType.includes('mpeg')
          ? 'mp3'
          : mimeType.includes('mp4') ||
              mimeType.includes('m4a') ||
              mimeType.includes('aac')
            ? 'm4a'
            : mimeType.includes('wav')
              ? 'wav'
              : mimeType.includes('amr')
                ? 'amr'
                : 'ogg');
      const base = (data.fileName || job.fileName || job.messageId)
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/[^\w.-]+/g, '_')
        .slice(0, 120);
      const fileName = `${base}.${ext}`;
      const key = `group-call-recordings/${job.organizationId}/${randomUUID()}/${fileName}`;
      await this.storage.uploadBuffer(
        key,
        Buffer.from(b64, 'base64'),
        mimeType,
      );
      return { key, mimeType, fileName };
    } catch (err: any) {
      this.logger.warn(
        `group call recording download failed: ${err?.message || err}`,
      );
      return null;
    }
  }

  /** "✅ Recording save — Venatino (98765 43210)". */
  private async savedText(org: string, phone: string): Promise<string> {
    const rows = (await this.db.db.execute(sql`
      SELECT name FROM leads
      WHERE organization_id = ${org} AND deleted_at IS NULL
        AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${phone}
      ORDER BY is_open DESC, updated_at DESC LIMIT 1`)) as unknown as Array<{
      name: string | null;
    }>;
    const lead = rows[0]?.name?.trim();
    return lead
      ? bt('gb.call.savedLead', { lead, phone: spacedPhone(phone) })
      : bt('gb.call.savedNoLead', { phone: spacedPhone(phone) });
  }

  private async userIdByPhone(
    org: string,
    phone: string,
  ): Promise<string | null> {
    if (!/^\d{10}$/.test(phone)) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT u.id FROM organization_memberships om JOIN users u ON u.id = om.user_id
      WHERE om.organization_id = ${org}
        AND ${profileHasPhoneTail(sql`u.profile`, phone)}
      LIMIT 2`)) as unknown as Array<{ id: string }>;
    return rows.length === 1 ? rows[0].id : null;
  }

  private async senderName(
    org: string,
    groupId: string | null,
    job: GroupBotJobPayload,
    phone: string,
  ): Promise<string | null> {
    if (!groupId) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT action_config FROM whatsapp_groups WHERE id = ${groupId} AND organization_id = ${org}`)) as unknown as Array<{
      action_config: any;
    }>;
    const jid = String(job.participantJid || '').toLowerCase();
    const m = (rows[0]?.action_config?.allowedMembers || []).find(
      (x: any) => (phone && x.phone === phone) || (jid && x.jid === jid),
    );
    return typeof m?.name === 'string' ? m.name.slice(0, 255) : null;
  }

  private async groupIdFor(job: GroupBotJobPayload): Promise<string | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT id FROM whatsapp_groups
      WHERE organization_id = ${job.organizationId} AND whatsapp_instance_id = ${job.instanceDbId}
        AND group_jid = ${job.groupJid} LIMIT 1`)) as unknown as Array<{
      id: string;
    }>;
    return rows[0]?.id ?? null;
  }

  private reply(job: GroupBotJobPayload, text: string, quotedId: string) {
    return this.send(job.providerInstanceId, job.groupJid, text, {
      id: quotedId,
      participant: job.participantJid,
    });
  }

  private async send(
    instance: string,
    groupJid: string,
    text: string,
    quoted?: { id: string; participant?: string },
  ) {
    if (await isGroupSilent(this.db, instance, groupJid)) return null;
    try {
      let res: any;
      try {
        res = await this.evolution.sendText(instance, groupJid, text, quoted);
      } catch (err) {
        if (!quoted) throw err;
        res = await this.evolution.sendText(instance, groupJid, text);
      }
      return typeof res?.key?.id === 'string' ? (res.key.id as string) : null;
    } catch (err: any) {
      this.logger.warn(
        `group call recording reply failed: ${err?.message || err}`,
      );
      return null;
    }
  }
}
