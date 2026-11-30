import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { promises as fs } from 'fs';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { describeDbError } from '../../../core/database/pg-timeout.util.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { InboxService } from '../inbox.service.js';
import { profileHasPhoneTail } from '../../../shared/utils/member-phones.util.js';

const CHECK_INTERVAL_MS = 5 * 60 * 1000;
/** A call this long before the group post can be the one the recording belongs to. */
const CALL_BEFORE_POST = '12 hours';
/** Phone and server clocks differ a little. */
const CALL_AFTER_POST = '15 minutes';
/** Upload still pending this long after the call = the phone missed it. */
const PHONE_GRACE = '2 hours';
/** No call on the agent's phone this long after the post: save it on the lead without one. */
const NO_CALL_WAIT = '6 hours';
/** Rows without an agent / lead are retried this long (a profile number or lead can be added). */
const RETRY_FOR = '3 days';
const MAX_ROWS_PER_TICK = 200;
const MAX_IMPORTS_PER_TICK = 25;
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

type Row = {
  id: string;
  organization_id: string;
  user_id: string | null;
  sender_phone: string | null;
  customer_phone: string;
  message_ids: unknown;
  storage_key: string;
  mime_type: string | null;
  file_name: string | null;
  duration_seconds: number | null;
  posted_at: string | Date;
};

type CallRow = {
  id: string;
  source_fingerprint: string;
  phone: string | null;
  direction: string | null;
  lead_id: string | null;
  conversation_id: string;
  called_at: string | Date;
  started_at: string | Date | null;
  ended_at: string | Date | null;
  duration_seconds: number | null;
};

type Outcome = {
  status: string;
  callEventId?: string | null;
  noteId?: string | null;
  leadId?: string | null;
  conversationId?: string | null;
  error?: string | null;
};

/**
 * Recordings agents post in WhatsApp groups (group_call_recordings: the save_call_recording group
 * action, and old "call recording" form entries copied in here) against the agent's phone calls:
 *  - duplicate: the phone app already sent this call's recording — nothing to do;
 *  - attached: the call is on the phone but its recording is not_found / failed / still missing
 *    PHONE_GRACE after the call — the group file becomes that call's recording;
 *  - saved: no such call on the phone NO_CALL_WAIT after the post — saved on the number's lead;
 *  - no_agent / no_lead: sender not a team member by WhatsApp number / no lead for the number.
 * Imports go through the phone's own import, so the lead's Calls tab, timeline and reports see them.
 */
@Injectable()
export class GroupRecordingRescueService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(GroupRecordingRescueService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly inbox: InboxService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.GROUP_RECORDING_RESCUE_ENABLED === 'false'
    ) {
      return;
    }
    // Interval rather than cron: a processed row is never picked again, so a duplicate tick is harmless.
    this.timer = setInterval(() => {
      void this.tick();
    }, CHECK_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const copied = await this.copyFormEntries();
      const done = await this.run();
      if (copied || done)
        this.logger.log(
          `Group call recordings: ${copied} form entries copied, ${done} matched`,
        );
    } catch (err) {
      this.logger.warn(`Group recording sweep failed: ${describeDbError(err)}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Old way: a group whose AI fills a form with an audio file field. Each saved entry is copied into
   * group_call_recordings once (the form can be deleted afterwards — the file stays).
   */
  async copyFormEntries(organizationId?: string): Promise<number> {
    const entries = (await this.db.db.execute(sql`
      -- Read each run's submissionId once and join the submission by primary key. Joining on
      -- s.id::text = r.result->>'submissionId' re-read every run's result per submission
      -- (450 × 489 jsonb reads, 8s idle, past the 30s timeout under load on 2026-11-11).
      WITH runs AS MATERIALIZED (
        SELECT r.organization_id, r.group_id, r.sender_phone, r.sender_name, r.message_ids,
               CASE WHEN r.result->>'submissionId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    THEN (r.result->>'submissionId')::uuid END AS submission_id
        FROM group_action_runs r
        WHERE r.action_type = 'fill_form' AND r.status IN ('saved', 'edited')
          ${organizationId ? sql`AND r.organization_id = ${organizationId}` : sql``}
      )
      SELECT r.organization_id, r.group_id, r.sender_phone, r.sender_name, r.message_ids,
             s.id AS submission_id, s.payload, s.form_snapshot, s.created_at
      FROM runs r
      JOIN ops_form_submissions s ON s.id = r.submission_id AND s.deleted_at IS NULL
      WHERE NOT EXISTS (
          SELECT 1 FROM group_call_recordings g
          WHERE g.organization_id = r.organization_id AND g.submission_id = s.id
        )
        AND s.payload::text LIKE '%"mimeType": "audio/%'
      ORDER BY s.created_at
      LIMIT 500`)) as unknown as Array<Record<string, any>>;
    let copied = 0;
    for (const e of entries) {
      const payload = (e.payload || {}) as Record<string, unknown>;
      const file = findAudioFile(payload);
      if (!file?.storageKey) continue;
      const phone = customerPhoneTail(payload, e.form_snapshot);
      const ids = Array.isArray(e.message_ids) ? e.message_ids.map(String) : [];
      const res = (await this.db.db.execute(sql`
        INSERT INTO group_call_recordings (organization_id, group_id, source, sender_phone, sender_name, user_id,
          customer_phone, submission_id, message_ids, storage_key, mime_type, file_name, duration_seconds, posted_at, status)
        VALUES (${e.organization_id}, ${e.group_id}, 'form', ${tail10(e.sender_phone)}, ${e.sender_name},
          ${await this.agentUserId(e.organization_id, tail10(e.sender_phone))}, ${phone}, ${e.submission_id},
          ${JSON.stringify(ids)}::jsonb, ${file.storageKey}, ${file.mimeType || null}, ${file.fileName || null},
          ${await this.groupAudioSeconds(e.organization_id, ids)}, ${toIso(e.created_at)}::timestamptz,
          ${phone ? 'waiting' : 'needs_number'})
        ON CONFLICT DO NOTHING
        RETURNING id`)) as unknown as unknown[];
      copied += res.length;
    }
    return copied;
  }

  async run(organizationId?: string): Promise<number> {
    const rows = (await this.db.db.execute(sql`
      SELECT id, organization_id, user_id, sender_phone, customer_phone, message_ids, storage_key, mime_type,
             file_name, duration_seconds, posted_at
      FROM group_call_recordings
      WHERE customer_phone IS NOT NULL
        AND (status = 'waiting'
             OR (status IN ('no_agent', 'no_lead') AND posted_at >= now() - ${sql.raw(`interval '${RETRY_FOR}'`)}))
        ${organizationId ? sql`AND organization_id = ${organizationId}` : sql``}
      -- New recordings first: retried no_agent / no_lead rows must not fill the tick and starve them.
      ORDER BY (status = 'waiting') DESC, posted_at
      LIMIT ${MAX_ROWS_PER_TICK}`)) as unknown as Row[];

    let imports = 0;
    let done = 0;
    for (const row of rows) {
      if (imports >= MAX_IMPORTS_PER_TICK) break;
      let outcome: Outcome | null;
      try {
        outcome = await this.match(row, () => imports++);
      } catch (err) {
        outcome = {
          status: 'failed',
          error: describeDbError(err).slice(0, 500),
        };
        this.logger.warn(`Group recording ${row.id} failed: ${outcome.error}`);
      }
      if (!outcome) continue;
      await this.db.db.execute(sql`
        UPDATE group_call_recordings
        SET status = ${outcome.status}, user_id = coalesce(${row.user_id}, user_id),
            call_event_id = coalesce(${outcome.callEventId ?? null}, call_event_id),
            note_id = coalesce(${outcome.noteId ?? null}, note_id),
            lead_id = coalesce(${outcome.leadId ?? null}, lead_id),
            conversation_id = coalesce(${outcome.conversationId ?? null}, conversation_id),
            error = ${outcome.error ?? null},
            processed_at = CASE WHEN ${outcome.status} IN ('duplicate', 'attached', 'saved', 'failed') THEN now() ELSE processed_at END,
            updated_at = now()
        WHERE id = ${row.id}`);
      if (['duplicate', 'attached', 'saved'].includes(outcome.status))
        done += 1;
    }
    return done;
  }

  /** What happens to one recording now; null = wait for the next tick. */
  private async match(
    row: Row,
    countImport: () => void,
  ): Promise<Outcome | null> {
    const org = row.organization_id;
    row.user_id =
      row.user_id ||
      (await this.agentUserId(org, tail10(row.sender_phone))) ||
      (await this.agentFromSender(org, row)) ||
      (await this.agentFromCalls(org, row.customer_phone, toIso(row.posted_at)!));
    if (!row.user_id)
      return {
        status: 'no_agent',
        error:
          "Sender's number is not on any team member's profile (WhatsApp number)",
      };
    const posted = toIso(row.posted_at)!;

    const recorded = await this.recordedCall(
      org,
      row.user_id,
      row.customer_phone,
      posted,
    );
    if (recorded) {
      return {
        status: 'duplicate',
        callEventId: recorded.id,
        noteId: recorded.note_id,
        leadId: recorded.lead_id,
        conversationId: recorded.conversation_id,
      };
    }

    const call = await this.missedCall(
      org,
      row.user_id,
      row.customer_phone,
      posted,
    );
    if (call?.ready) {
      countImport();
      const res = await this.importAudio(row, call.conversation_id, {
        leadId: call.lead_id || undefined,
        phone: call.phone || undefined,
        calledAt: toIso(call.called_at),
        startedAt: toIso(call.started_at),
        endedAt: toIso(call.ended_at),
        durationSeconds: call.duration_seconds ?? undefined,
        callDirection: call.direction || undefined,
        // Same fingerprint as the phone's call-log row: the import marks that call as recorded.
        sourceFingerprint: call.source_fingerprint,
      });
      return res.skipped
        ? { status: 'failed', error: res.error }
        : {
            status: 'attached',
            callEventId: call.id,
            noteId: res.noteId,
            leadId: res.leadId,
            conversationId: res.conversationId,
            error: res.error,
          };
    }
    // The phone has the call and may still upload its recording.
    if (call) return null;
    if (Date.parse(posted) > Date.now() - parseHours(NO_CALL_WAIT)) return null;

    const chat = await this.leadChat(org, row.customer_phone);
    if (!chat)
      return { status: 'no_lead', error: 'No lead / chat with this number' };
    countImport();
    const res = await this.importAudio(row, chat.conversation_id, {
      leadId: chat.lead_id || undefined,
      phone: row.customer_phone,
      calledAt: posted,
      durationSeconds: row.duration_seconds ?? undefined,
      sourceFingerprint: `group:${row.id}`,
    });
    return res.skipped
      ? { status: 'failed', error: res.error }
      : {
          status: 'saved',
          noteId: res.noteId,
          leadId: res.leadId,
          conversationId: res.conversationId,
          error: res.error,
        };
  }

  private async importAudio(
    row: Row,
    conversationId: string,
    call: {
      leadId?: string;
      phone?: string;
      calledAt?: string;
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      callDirection?: string;
      sourceFingerprint: string;
    },
  ): Promise<{
    skipped: boolean;
    noteId: string | null;
    leadId: string | null;
    conversationId: string | null;
    error: string | null;
  }> {
    const obj = await this.storage.readObject(row.storage_key);
    const buffer =
      obj?.buffer ?? (obj?.path ? await fs.readFile(obj.path) : null);
    if (!buffer?.length) throw new Error('Recording file not found in storage');
    if (buffer.length > MAX_AUDIO_BYTES)
      throw new Error('Recording is over 100 MB');
    const mimeType = row.mime_type || obj?.mimeType || 'audio/ogg';

    const res: any = await this.inbox.importCallRecording(
      row.organization_id,
      row.user_id!,
      conversationId,
      {
        // The number in the name keeps the import's phone check on this customer's chat. No
        // originalFileName: WhatsApp names (AUD-20261018-WA0012) would be read as a phone number.
        fileName: `call_${row.customer_phone}_${Date.parse(call.calledAt || toIso(row.posted_at)!)}${audioExt(mimeType, row.file_name)}`,
        mimeType,
        fileData: buffer.toString('base64'),
        transcript:
          (await this.groupTranscript(row.organization_id, row.message_ids)) ||
          undefined,
        ...call,
        matchMethod: 'whatsapp_group',
        groupRecordingId: row.id,
      },
    );
    if (res?.skipped)
      return {
        skipped: true,
        noteId: null,
        leadId: null,
        conversationId: null,
        error: `Not saved: ${res.reason || 'skipped'}`,
      };
    return {
      skipped: false,
      noteId: res?.note?.id ?? null,
      leadId: res?.leadId ?? null,
      conversationId: res?.conversationId ?? null,
      error:
        res?.isCrm === false
          ? "Kept for owner review (another agent's lead)"
          : null,
    };
  }

  /** A call of this agent to this number around the post that already has its recording. */
  private async recordedCall(
    org: string,
    userId: string,
    customer: string,
    posted: string,
  ) {
    const rows = (await this.db.db.execute(sql`
      SELECT e.id, e.note_id, e.lead_id, e.conversation_id
      FROM agent_phone_call_events e
      WHERE e.organization_id = ${org} AND e.user_id = ${userId} AND e.has_recording = true
        AND right(regexp_replace(coalesce(e.phone, ''), '[^0-9]', '', 'g'), 10) = ${customer}
        AND e.called_at >= ${posted}::timestamptz - ${sql.raw(`interval '${CALL_BEFORE_POST}'`)}
        AND e.called_at <= ${posted}::timestamptz + ${sql.raw(`interval '${CALL_AFTER_POST}'`)}
      ORDER BY abs(extract(epoch FROM (${posted}::timestamptz - e.called_at)))
      LIMIT 1`)) as unknown as Array<{
      id: string;
      note_id: string | null;
      lead_id: string | null;
      conversation_id: string | null;
    }>;
    return rows[0] ?? null;
  }

  /**
   * The agent's connected CRM call to this number, nearest before the post, with no recording.
   * ready = the phone gave up on it (not_found / failed) or PHONE_GRACE passed since the call.
   */
  private async missedCall(
    org: string,
    userId: string,
    customer: string,
    posted: string,
  ): Promise<(CallRow & { ready: boolean }) | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT e.id, e.source_fingerprint, e.phone, e.direction, e.lead_id, e.conversation_id,
             e.called_at, e.started_at, e.ended_at, e.duration_seconds,
             (e.recording_status IN ('not_found', 'failed')
              OR e.called_at < now() - ${sql.raw(`interval '${PHONE_GRACE}'`)}) AS ready
      FROM agent_phone_call_events e
      WHERE e.organization_id = ${org} AND e.user_id = ${userId}
        AND e.source = 'call_log' AND e.is_crm = true AND e.conversation_id IS NOT NULL
        AND e.has_recording = false
        AND coalesce(e.duration_seconds, 0) > 0
        AND coalesce(e.direction, '') NOT IN ('missed', 'declined')
        AND right(regexp_replace(coalesce(e.phone, ''), '[^0-9]', '', 'g'), 10) = ${customer}
        AND e.called_at >= ${posted}::timestamptz - ${sql.raw(`interval '${CALL_BEFORE_POST}'`)}
        AND e.called_at <= ${posted}::timestamptz + ${sql.raw(`interval '${CALL_AFTER_POST}'`)}
        -- The chat already holds this call's recording under another fingerprint.
        AND NOT EXISTS (
          SELECT 1 FROM messages m
          WHERE m.organization_id = e.organization_id AND m.conversation_id = e.conversation_id
            AND m.deleted_at IS NULL AND m.metadata->>'isCallRecording' = 'true'
            AND m.created_at >= e.called_at - interval '15 minutes'
            AND m.metadata->>'calledAt' ~ '^\\d{4}-\\d{2}-\\d{2}T'
            AND abs(extract(epoch FROM ((m.metadata->>'calledAt')::timestamptz - e.called_at))) < 900
        )
      ORDER BY abs(extract(epoch FROM (${posted}::timestamptz - e.called_at)))
      LIMIT 1`)) as unknown as Array<CallRow & { ready: boolean }>;
    return rows[0] ?? null;
  }

  /** The number's lead chat: an open lead first, else any CRM chat with the number. */
  private async leadChat(
    org: string,
    customer: string,
  ): Promise<{ conversation_id: string; lead_id: string | null } | null> {
    const leads = (await this.db.db.execute(sql`
      SELECT l.id AS lead_id, l.conversation_id
      FROM leads l JOIN conversations c ON c.id = l.conversation_id AND c.deleted_at IS NULL
      WHERE l.organization_id = ${org} AND l.deleted_at IS NULL
        AND right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10) = ${customer}
      ORDER BY l.is_open DESC, l.updated_at DESC
      LIMIT 1`)) as unknown as Array<{
      lead_id: string;
      conversation_id: string;
    }>;
    if (leads[0]) return leads[0];
    const chats = (await this.db.db.execute(sql`
      SELECT id AS conversation_id FROM conversations
      WHERE organization_id = ${org} AND deleted_at IS NULL
        AND coalesce(customer_phone, '') NOT LIKE 'unmatched:%'
        AND right(regexp_replace(coalesce(customer_phone, ''), '[^0-9]', '', 'g'), 10) = ${customer}
      ORDER BY updated_at DESC
      LIMIT 1`)) as unknown as Array<{ conversation_id: string }>;
    return chats[0]
      ? { conversation_id: chats[0].conversation_id, lead_id: null }
      : null;
  }

  private async agentUserId(
    org: string,
    senderTail: string | null,
  ): Promise<string | null> {
    if (!senderTail || senderTail.length !== 10) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT u.id FROM organization_memberships om JOIN users u ON u.id = om.user_id
      WHERE om.organization_id = ${org}
        AND ${profileHasPhoneTail(sql`u.profile`, senderTail)}
      LIMIT 2`)) as unknown as Array<{ id: string }>;
    // Two members on one number: the agent is a guess, so leave the recording alone.
    return rows.length === 1 ? rows[0].id : null;
  }

  /**
   * Telecallers often post from an office SIM that is not the WhatsApp number on their profile. The
   * agent this sender's other recordings were matched to, when it is always the same one.
   */
  private async agentFromSender(
    org: string,
    row: Row,
  ): Promise<string | null> {
    const sender = tail10(row.sender_phone);
    if (!sender || sender.length !== 10) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT DISTINCT user_id FROM group_call_recordings
      WHERE organization_id = ${org} AND sender_phone = ${sender} AND user_id IS NOT NULL AND id <> ${row.id}
      LIMIT 2`)) as unknown as Array<{ user_id: string }>;
    return rows.length === 1 ? rows[0].user_id : null;
  }

  /** The only team member whose phone called this customer around the post. */
  private async agentFromCalls(
    org: string,
    customer: string,
    posted: string,
  ): Promise<string | null> {
    const rows = (await this.db.db.execute(sql`
      SELECT DISTINCT e.user_id FROM agent_phone_call_events e
      WHERE e.organization_id = ${org} AND e.user_id IS NOT NULL
        AND right(regexp_replace(coalesce(e.phone, ''), '[^0-9]', '', 'g'), 10) = ${customer}
        AND e.called_at >= ${posted}::timestamptz - ${sql.raw(`interval '${CALL_BEFORE_POST}'`)}
        AND e.called_at <= ${posted}::timestamptz + ${sql.raw(`interval '${CALL_AFTER_POST}'`)}
      LIMIT 2`)) as unknown as Array<{ user_id: string }>;
    return rows.length === 1 ? rows[0].user_id : null;
  }

  /** Transcript the group bot already made of the voice note (old form entries). */
  private async groupTranscript(
    org: string,
    messageIds: unknown,
  ): Promise<string | null> {
    const ids = Array.isArray(messageIds)
      ? messageIds.map(String).filter(Boolean)
      : [];
    if (!ids.length) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT metadata->>'transcript' AS transcript FROM whatsapp_group_messages
      WHERE organization_id = ${org} AND message_type = 'audio'
        AND provider_message_id IN (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})
        AND coalesce(metadata->>'transcript', '') <> ''
      LIMIT 1`)) as unknown as Array<{ transcript: string }>;
    return rows[0]?.transcript?.trim() || null;
  }

  private async groupAudioSeconds(
    org: string,
    ids: string[],
  ): Promise<number | null> {
    if (!ids.length) return null;
    const rows = (await this.db.db.execute(sql`
      SELECT metadata->'mediaRetryPayload'->'message'->'audioMessage'->>'seconds' AS seconds
      FROM whatsapp_group_messages
      WHERE organization_id = ${org} AND message_type = 'audio'
        AND provider_message_id IN (${sql.join(
          ids.map((i) => sql`${i}`),
          sql`, `,
        )})
      LIMIT 1`)) as unknown as Array<{ seconds: string | null }>;
    const n = Number(rows[0]?.seconds);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  }
}

/** Last 10 digits of the entry's customer number: the lead-linked phone question first. */
export function customerPhoneTail(
  payload: Record<string, unknown>,
  snapshot: unknown,
): string | null {
  const fields = (Array.isArray(snapshot) ? snapshot : []) as Array<{
    key?: string;
    type?: string;
    linkToLead?: boolean;
  }>;
  const phones = fields.filter((f) => f?.type === 'phone' && f.key);
  const ordered = [
    ...phones.filter((f) => f.linkToLead),
    ...phones.filter((f) => !f.linkToLead),
  ];
  for (const f of ordered) {
    const digits = String(payload[f.key!] ?? '').replace(/\D/g, '');
    if (digits.length >= 10) return digits.slice(-10);
  }
  return null;
}

export function findAudioFile(
  payload: Record<string, unknown>,
): { storageKey?: string; fileName?: string; mimeType?: string } | null {
  for (const v of Object.values(payload)) {
    if (!Array.isArray(v)) continue;
    for (const f of v) {
      if (
        f &&
        typeof f === 'object' &&
        String((f as any).mimeType || '').startsWith('audio/')
      )
        return f as any;
    }
  }
  return null;
}

function tail10(v: unknown): string | null {
  const d = String(v ?? '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : null;
}

function parseHours(interval: string): number {
  return Number.parseInt(interval, 10) * 3600 * 1000;
}

function audioExt(mimeType: string, fileName?: string | null): string {
  const fromName = /\.[a-z0-9]{2,4}$/i.exec(fileName || '')?.[0];
  if (fromName) return fromName.toLowerCase();
  if (mimeType.includes('ogg') || mimeType.includes('opus')) return '.ogg';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return '.mp3';
  if (mimeType.includes('wav')) return '.wav';
  if (mimeType.includes('aac')) return '.aac';
  if (mimeType.includes('amr')) return '.amr';
  return '.m4a';
}

function toIso(v: unknown): string | undefined {
  if (!v) return undefined;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
