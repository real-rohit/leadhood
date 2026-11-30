import { Injectable, Logger, Optional } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  and,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { DatabaseService } from '../../core/database/database.service.js';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { customers } from '../../core/database/schema/customers.js';
import { leadActivities, leads } from '../../core/database/schema/leads.js';
import { users } from '../../core/database/schema/users.js';
import { isOrgInternalCustomerPhone } from '../leads/utils/org-internal-phone.util.js';
import { loadOrgInternalPhones } from '../leads/utils/org-internal-phones.loader.js';
import {
  looksLikeMobileTail,
  phoneTail10,
} from '../inbox/utils/call-recording-phone.util.js';
import {
  asTimestamptz,
  phoneCallOccurredAtSql,
  recordingLedgerOnlySql,
} from './agent-reports-advanced.metrics.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { callSyncEnabled } from '../../shared/policies/call-sync.policy.js';
import { parseMembershipSettings } from '../../shared/utils/membership-settings.util.js';

export type CallDirection =
  'incoming' | 'outgoing' | 'missed' | 'declined' | 'unknown';

export interface UpsertPhoneCallEventInput {
  organizationId: string;
  userId: string;
  sourceFingerprint: string;
  phone?: string | null;
  direction?: CallDirection | string | null;
  isCrm?: boolean;
  leadId?: string | null;
  conversationId?: string | null;
  calledAt?: Date | string | null;
  startedAt?: Date | string | null;
  endedAt?: Date | string | null;
  durationSeconds?: number | null;
  fileName?: string | null;
  hasRecording?: boolean;
  /** found | pending | uploading | failed | not_found — recording state. */
  recordingStatus?: string | null;
  activityId?: string | null;
  noteId?: string | null;
  source?: 'recording' | 'call_log' | string | null;
  reasonCode?: string | null;
  fileFingerprint?: string | null;
  agentReason?: string | null;
  correctedLeadId?: string | null;
  correctedPhone?: string | null;
  matchMethod?: string | null;
  matchAmbiguous?: boolean;
  matchCandidates?: number | null;
  /**
   * For a CallLog row: the hangup ("live") fingerprint the phone sent for the
   * same call. The phone knows which call it just hung up, so this links the
   * two exactly (app build 30+).
   */
  liveFingerprint?: string | null;
}

const LIVE_FP_PREFIX = 'calllog:live:';

/**
 * Compatibility for app builds <= 29, which do not send liveFingerprint:
 * a CallLog row takes the first live row of the same number that starts
 * within this window after it, with no other call started in between.
 * Remove once every phone runs build 30+ (future-tasks/2026-10-14-...).
 */
const COMPAT_LIVE_BEFORE_SECONDS = 2;
const COMPAT_LIVE_AFTER_SECONDS = 10;

function normalizeDirection(raw?: string | null): CallDirection {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'incoming' || v === 'outgoing' || v === 'missed') return v;
  if (v === 'declined' || v === 'rejected') return 'declined';
  return 'unknown';
}

const RECORDING_STATUSES = new Set([
  'found',
  'pending',
  'uploading',
  'failed',
  'not_found',
  // Call never connected (0 s talk time): no recording can exist.
  'not_needed',
]);

function normalizeRecordingStatus(raw?: string | null): string | null {
  const v = (raw || '').trim().toLowerCase();
  return RECORDING_STATUSES.has(v) ? v : null;
}

function asDate(value?: Date | string | null): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function phoneLooksLike(column: any, tail: string) {
  // A full 10-digit tail is a plain equality on the indexed expression
  // (leads/conversations *_import_phone_tail_idx). The LIKE fallback cannot
  // use an index, so it is kept only for short numbers.
  if (tail.length >= 10) {
    return sql`right(regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g'), 10) = ${tail}`;
  }
  return sql`(
    right(regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g'), 10) = ${tail}
    OR regexp_replace(coalesce(${column}, ''), '[^0-9]', '', 'g') LIKE ${'%' + tail}
  )`;
}

/** How long a phone with no CRM match is not looked up again. */
const NO_MATCH_TTL_MS = 10 * 60 * 1000;

export function samePhysicalCallStart(
  a: Date | string | null | undefined,
  b: Date | string | null | undefined,
  toleranceSeconds = 5,
): boolean {
  const left = asDate(a);
  const right = asDate(b);
  return (
    !!left &&
    !!right &&
    Math.abs(left.getTime() - right.getTime()) <= toleranceSeconds * 1000
  );
}

/** Same physical call start; proximity to another hangup is not identity. */
const RECORDING_MATCH_SECONDS = 5;

/** `at` shifted by `seconds`: the edges of the recording match window as plain timestamps. */
export function recordingWindowEdge(at: Date, seconds: number): Date {
  return new Date(at.getTime() + seconds * 1000);
}

function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  return digits.length > 32 ? digits.slice(-32) : digits;
}

/** Calls dashboard: how long a request waits for the CRM link pass, and how often it re-runs. */
const LINK_WAIT_MS = 1500;
const LINK_REFRESH_MS = 2 * 60 * 1000;
const JOURNAL_SEEN_TTL_MS = 30 * 60 * 1000;
const JOURNAL_SEEN_MAX = 50_000;

@Injectable()
export class PhoneCallEventsService {
  private readonly logger = new Logger(PhoneCallEventsService.name);
  /** Dashboard link runs per org + range + scope: in flight, or when the last one finished. */
  /** org:phoneTail → when a CRM lookup last found nothing. */
  private readonly noMatchAt = new Map<string, number>();
  private readonly linkRuns = new Map<
    string,
    { promise: Promise<void> | null; finishedAt: number }
  >();

  /** Team numbers per org, cached briefly — the journal upserts rows in bulk. */
  private readonly internalPhonesCache = new Map<
    string,
    { at: number; phones: string[] }
  >();

  /**
   * org|user|fingerprint → payload hash of the journal row last saved. Phones resend their
   * whole recent journal every few seconds; an identical row needs no re-upsert (later lead or
   * recording matches are the periodic link sweep's job, not the upsert's).
   */
  private readonly journalSeen = new Map<string, { hash: string; at: number }>();

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly redis?: RedisService,
  ) {}

  /**
   * Phones change hands (or an owner signs in as an agent). The Android call
   * log belongs to the phone, so when a different account starts syncing from
   * a device, calls before that moment are not that account's. Returns the
   * cutoff (ms) for this account on this device, or null. Works for every app
   * build: all send X-Device-Id.
   */
  async deviceCallFloor(
    organizationId: string,
    userId: string,
    deviceId?: string | null,
  ): Promise<number | null> {
    const device = (deviceId || '').trim().slice(0, 64);
    if (!device || !this.redis) return null;
    const ttl = 60 * 24 * 60 * 60;
    const lastKey = `calldev:last:${organizationId}:${device}`;
    const floorKey = `calldev:floor:${userId}:${device}`;
    try {
      const last = await this.redis.get(lastKey);
      if (last && last !== userId) {
        await this.redis.set(floorKey, String(Date.now()), ttl);
      }
      if (last !== userId) await this.redis.set(lastKey, userId, ttl);
      const floor = Number(await this.redis.get(floorKey));
      return Number.isFinite(floor) && floor > 0 ? floor : null;
    } catch (err: any) {
      this.logger.warn(`device call floor failed: ${err?.message || err}`);
      return null;
    }
  }

  /** A call that started before this account took over the phone. */
  static beforeDeviceFloor(
    floor: number | null,
    at?: string | Date | null,
  ): boolean {
    if (!floor || !at) return false;
    const ms = new Date(at).getTime();
    return Number.isFinite(ms) && ms < floor - 60_000;
  }

  journalRowUnchanged(organizationId: string, userId: string, fingerprint: string, hash: string) {
    const seen = this.journalSeen.get(`${organizationId}|${userId}|${fingerprint}`);
    return !!seen && seen.hash === hash && Date.now() - seen.at < JOURNAL_SEEN_TTL_MS;
  }

  markJournalRowSaved(organizationId: string, userId: string, fingerprint: string, hash: string) {
    if (this.journalSeen.size >= JOURNAL_SEEN_MAX) {
      // Map keeps insertion order: drop the oldest tenth.
      let drop = Math.ceil(JOURNAL_SEEN_MAX / 10);
      for (const k of this.journalSeen.keys()) {
        this.journalSeen.delete(k);
        if (--drop <= 0) break;
      }
    }
    const key = `${organizationId}|${userId}|${fingerprint}`;
    this.journalSeen.delete(key);
    this.journalSeen.set(key, { hash, at: Date.now() });
  }

  private async isTeamNumber(
    organizationId: string,
    phone: string | null,
  ): Promise<boolean> {
    if (!phone) return false;
    const cached = this.internalPhonesCache.get(organizationId);
    let phones =
      cached && Date.now() - cached.at < 60_000 ? cached.phones : null;
    if (!phones) {
      phones = await loadOrgInternalPhones(this.db.db, organizationId);
      this.internalPhonesCache.set(organizationId, { at: Date.now(), phones });
    }
    return isOrgInternalCustomerPhone(phone, phones);
  }

  /**
   * Accept the write immediately; persist in the background.
   * Mobile only needs HTTP success to clear the local queue.
   */
  enqueue(input: UpsertPhoneCallEventInput) {
    const fingerprint = (input.sourceFingerprint || '').trim();
    if (!fingerprint) {
      throw new Error('sourceFingerprint is required');
    }
    void this.upsert(input).catch((err: any) =>
      this.logger.warn(
        `background phone-call-event upsert failed: ${err?.message || err}`,
      ),
    );
    return { ok: true as const, sourceFingerprint: fingerprint };
  }

  /**
   * Idempotent upsert by (organizationId, userId, sourceFingerprint).
   * CRM re-attach upgrades isCrm / links without creating a duplicate row.
   */
  /** Live update for the phone's Calls screen and the web (call-realtime.listener). */
  private notifyCallChanged(
    organizationId: string,
    userId: string,
    conversationId?: string | null,
  ) {
    this.events?.emit('call.changed', { organizationId, userId, conversationId });
  }

  async upsert(input: UpsertPhoneCallEventInput) {
    const row = await this.upsertRow(input);
    this.notifyCallChanged(
      input.organizationId,
      input.userId,
      (row as { conversationId?: string | null } | null)?.conversationId ??
        input.conversationId,
    );
    this.notifyConnectedLeadCall(input.organizationId, input.userId, row);
    return row;
  }

  /** A talked call with a known lead closes that lead's due owner / MCP tasks (EscalationTaskService). */
  private notifyConnectedLeadCall(organizationId: string, userId: string, row: unknown) {
    const r = row as {
      leadId?: string | null;
      correctedLeadId?: string | null;
      direction?: string | null;
      durationSeconds?: number | null;
      calledAt?: Date | null;
    } | null;
    const leadId = r?.correctedLeadId || r?.leadId;
    if (!leadId || !(Number(r?.durationSeconds) > 0)) return;
    if (r?.direction !== 'incoming' && r?.direction !== 'outgoing') return;
    this.events?.emit('call.connected_with_lead', {
      organizationId,
      userId,
      leadId,
      calledAt: r?.calledAt ?? new Date(),
    });
  }

  private async upsertRow(input: UpsertPhoneCallEventInput) {
    let fingerprint = (input.sourceFingerprint || '').trim();
    if (!fingerprint) {
      throw new Error('sourceFingerprint is required');
    }

    const direction = normalizeDirection(input.direction);
    const phone = normalizePhone(input.phone);
    // Calls with teammates / our own WhatsApp numbers are not CRM activity.
    if (await this.isTeamNumber(input.organizationId, phone)) {
      return null;
    }
    let calledAt =
      asDate(input.calledAt) ||
      asDate(input.endedAt) ||
      asDate(input.startedAt);
    const startedAt = asDate(input.startedAt);
    const endedAt = asDate(input.endedAt);
    let durationSeconds: number | null = null;
    if (
      typeof input.durationSeconds === 'number' &&
      Number.isFinite(input.durationSeconds) &&
      input.durationSeconds >= 0
    ) {
      durationSeconds = Math.round(input.durationSeconds);
      if (durationSeconds > 6 * 60 * 60) durationSeconds = null;
    }

    const now = new Date();
    const isCrm = input.isCrm === true;
    const hasRecording = input.hasRecording === true;
    const source = input.source === 'call_log' ? 'call_log' : 'recording';

    if (source === 'call_log' && phone && calledAt) {
      if (fingerprint.startsWith(LIVE_FP_PREFIX)) {
        // Already part of a CallLog row (re-sent, or its CallLog came first):
        // the CallLog row is the record of this call.
        const owner =
          (await this.callLogOwningLive(input.organizationId, input.userId, fingerprint)) ||
          (await this.attachLiveToEarlierCallLog({
            organizationId: input.organizationId,
            userId: input.userId,
            phone,
            calledAt,
            liveFingerprint: fingerprint,
          }));
        if (owner) return owner;
      } else {
        await this.absorbLiveIntoCallLog({
          organizationId: input.organizationId,
          userId: input.userId,
          phone,
          calledAt,
          fingerprint,
          liveFingerprint: input.liveFingerprint,
        });
      }
      const nearby = await this.findNearbyDuplicate({
        organizationId: input.organizationId,
        userId: input.userId,
        phone,
        direction,
        durationSeconds,
        calledAt,
        fingerprint,
      });
      if (nearby) {
        fingerprint = nearby.sourceFingerprint;
        if (nearby.calledAt && calledAt.getTime() > nearby.calledAt.getTime()) {
          // Keep the earlier wall time — OEM restamps are later ("now").
          calledAt = nearby.calledAt;
        }
      }
    }

    const values = {
      organizationId: input.organizationId,
      userId: input.userId,
      sourceFingerprint: fingerprint.slice(0, 256),
      phone,
      direction,
      isCrm,
      leadId: input.leadId || null,
      conversationId: input.conversationId || null,
      calledAt,
      startedAt,
      endedAt,
      durationSeconds,
      fileName: input.fileName?.trim()?.slice(0, 512) || null,
      hasRecording,
      recordingStatus: hasRecording
        ? 'found'
        : source === 'call_log' && durationSeconds === 0
          ? 'not_needed'
          : normalizeRecordingStatus(input.recordingStatus),
      activityId: input.activityId || null,
      noteId: input.noteId || null,
      source,
      reasonCode: input.reasonCode?.trim()?.slice(0, 64) || null,
      fileFingerprint: input.fileFingerprint?.trim()?.slice(0, 256) || null,
      agentReason: input.agentReason?.trim()?.slice(0, 64) || null,
      correctedLeadId: input.correctedLeadId || null,
      correctedPhone: normalizePhone(input.correctedPhone),
      reportedAt: input.agentReason ? now : null,
      matchMethod: input.matchMethod?.trim()?.slice(0, 48) || null,
      matchAmbiguous: input.matchAmbiguous === true,
      matchCandidates:
        typeof input.matchCandidates === 'number' &&
        Number.isFinite(input.matchCandidates)
          ? Math.max(0, Math.round(input.matchCandidates))
          : null,
      updatedAt: now,
    };

    try {
      const [row] = await this.db.db
        .insert(agentPhoneCallEvents)
        .values({
          ...values,
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: [
            agentPhoneCallEvents.organizationId,
            agentPhoneCallEvents.userId,
            agentPhoneCallEvents.sourceFingerprint,
          ],
          set: {
            phone: sql`coalesce(excluded.phone, ${agentPhoneCallEvents.phone})`,
            direction: sql`case
              when excluded.direction in ('incoming', 'outgoing', 'missed', 'declined') then excluded.direction
              else ${agentPhoneCallEvents.direction}
            end`,
            // Once CRM, stay CRM; otherwise take new value.
            isCrm: sql`${agentPhoneCallEvents.isCrm} OR excluded.is_crm`,
            leadId: sql`coalesce(excluded.lead_id, ${agentPhoneCallEvents.leadId})`,
            conversationId: sql`coalesce(excluded.conversation_id, ${agentPhoneCallEvents.conversationId})`,
            calledAt: sql`case
              when ${agentPhoneCallEvents.calledAt} is null then excluded.called_at
              when excluded.called_at is null then ${agentPhoneCallEvents.calledAt}
              when excluded.called_at < ${agentPhoneCallEvents.calledAt} then excluded.called_at
              else ${agentPhoneCallEvents.calledAt}
            end`,
            startedAt: sql`coalesce(excluded.started_at, ${agentPhoneCallEvents.startedAt})`,
            endedAt: sql`coalesce(excluded.ended_at, ${agentPhoneCallEvents.endedAt})`,
            // Never let a 9–10s stub overwrite CallLog talk time.
            durationSeconds:
              source === 'call_log' &&
              !input.sourceFingerprint.startsWith('calllog:live:') &&
              durationSeconds != null
                ? sql`excluded.duration_seconds`
                : sql`GREATEST(${agentPhoneCallEvents.durationSeconds}, excluded.duration_seconds)`,
            fileName: sql`coalesce(excluded.file_name, ${agentPhoneCallEvents.fileName})`,
            // Never let a call-log resync wipe a recording that was attached later.
            hasRecording: sql`(${agentPhoneCallEvents.hasRecording} OR excluded.has_recording)`,
            // An attached recording always wins over a later not_found; a
            // recording-side "pending" must not undo the call log's 0 s.
            recordingStatus: sql`case
              when ${agentPhoneCallEvents.hasRecording} OR excluded.has_recording then 'found'
              when excluded.recording_status = 'not_needed' then 'not_needed'
              when ${agentPhoneCallEvents.recordingStatus} = 'not_needed'
                AND coalesce(excluded.duration_seconds, 0) = 0 then 'not_needed'
              else coalesce(excluded.recording_status, ${agentPhoneCallEvents.recordingStatus})
            end`,
            activityId: sql`coalesce(excluded.activity_id, ${agentPhoneCallEvents.activityId})`,
            noteId: sql`coalesce(excluded.note_id, ${agentPhoneCallEvents.noteId})`,
            source: sql`case
              when excluded.source = 'call_log' then excluded.source
              else ${agentPhoneCallEvents.source}
            end`,
            reasonCode: sql`coalesce(excluded.reason_code, ${agentPhoneCallEvents.reasonCode})`,
            fileFingerprint: sql`coalesce(excluded.file_fingerprint, ${agentPhoneCallEvents.fileFingerprint})`,
            agentReason: sql`coalesce(excluded.agent_reason, ${agentPhoneCallEvents.agentReason})`,
            correctedLeadId: sql`coalesce(excluded.corrected_lead_id, ${agentPhoneCallEvents.correctedLeadId})`,
            correctedPhone: sql`coalesce(excluded.corrected_phone, ${agentPhoneCallEvents.correctedPhone})`,
            reportedAt: sql`coalesce(excluded.reported_at, ${agentPhoneCallEvents.reportedAt})`,
            updatedAt: now,
          },
        })
        .returning();
      if (row && source === 'call_log' && !row.isCrm && row.phone) {
        try {
          await this.attachCrmToCallLog(row);
        } catch (err: any) {
          this.logger.warn(
            `CRM attach after journal failed: ${err?.message || err}`,
          );
        }
      }
      return row;
    } catch (err: any) {
      this.logger.warn(
        `upsert phone-call-event failed: ${err?.message || err}`,
      );
      throw err;
    }
  }

  private async attachCrmToCallLog(row: {
    id: string;
    organizationId: string;
    userId: string;
    phone?: string | null;
    isCrm?: boolean | null;
    leadId?: string | null;
  }) {
    if (row.isCrm || row.leadId) return;
    let match: Awaited<
      ReturnType<PhoneCallEventsService['findCrmMatchForPhone']>
    >;
    try {
      match = await this.findCrmMatchForPhone(
        row.organizationId,
        row.userId,
        row.phone,
      );
    } catch (err: any) {
      this.logger.warn(`CRM match lookup failed: ${err?.message || err}`);
      return;
    }
    if (!match) return;
    await this.db.db
      .update(agentPhoneCallEvents)
      .set({
        isCrm: true,
        leadId: match.leadId,
        conversationId: match.conversationId,
        matchMethod: match.method,
        matchAmbiguous: match.ambiguous,
        matchCandidates: match.candidates,
        updatedAt: new Date(),
      })
      .where(eq(agentPhoneCallEvents.id, row.id));
    // A number that was not a lead when called now is: bring its stored
    // recordings onto the lead (NonCrmCallLinkListener).
    this.events?.emit('call.crm_linked', {
      organizationId: row.organizationId,
      leadId: match.leadId,
    });
    this.notifyCallChanged(row.organizationId, row.userId, match.conversationId);
    try {
      await this.copyRecordingOntoCallLog({
        ...row,
        leadId: match.leadId,
      });
    } catch (err: any) {
      this.logger.warn(
        `copy recording after CRM attach failed: ${err?.message || err}`,
      );
    }
  }

  private async findCrmMatchForPhone(
    organizationId: string,
    userId: string,
    phone?: string | null,
  ): Promise<{
    leadId: string | null;
    conversationId: string | null;
    method: string;
    ambiguous: boolean;
    candidates: number;
  } | null> {
    const tail = phoneTail10(phone);
    if (tail.length < 8) return null;
    // Personal (non-CRM) numbers come back on every journal sync and Calls
    // load; each look is a scan of leads + conversations. Skip known misses.
    const missKey = `${organizationId}:${tail}`;
    const missedAt = this.noMatchAt.get(missKey);
    if (missedAt && Date.now() - missedAt < NO_MATCH_TTL_MS) return null;
    const match = await this.lookupCrmMatchForPhone(organizationId, userId, tail);
    if (match) {
      this.noMatchAt.delete(missKey);
    } else {
      if (this.noMatchAt.size > 20000) this.noMatchAt.clear();
      this.noMatchAt.set(missKey, Date.now());
    }
    return match;
  }

  private async lookupCrmMatchForPhone(
    organizationId: string,
    userId: string,
    tail: string,
  ): Promise<{
    leadId: string | null;
    conversationId: string | null;
    method: string;
    ambiguous: boolean;
    candidates: number;
  } | null> {
    const convos = await this.db.db
      .select({
        id: conversations.id,
        assignedUserId: conversations.assignedUserId,
        activeLeadId: conversations.activeLeadId,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          sql`${conversations.customerPhone} NOT LIKE 'unmatched:%'`,
          phoneLooksLike(conversations.customerPhone, tail),
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(8);

    const convoIds = convos.map((c) => c.id);
    const activeLeadIds = convos
      .map((c) => c.activeLeadId)
      .filter((id): id is string => !!id);
    // One OR across leads, customers and chats defeats every index (a full
    // scan per call). Each source is its own indexed lookup, merged here.
    const customerRows = await this.db.db
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, organizationId),
          phoneLooksLike(customers.phone, tail),
        ),
      )
      .limit(8);
    const customerIds = customerRows.map((c) => c.id);
    const leadSources = [
      phoneLooksLike(leads.phone, tail),
      customerIds.length ? inArray(leads.customerId, customerIds) : undefined,
      convoIds.length ? inArray(leads.conversationId, convoIds) : undefined,
      activeLeadIds.length ? inArray(leads.id, activeLeadIds) : undefined,
    ].filter((c): c is NonNullable<typeof c> => !!c);
    const leadBatches = await Promise.all(
      leadSources.map((cond) =>
        this.db.db
          .select({
            id: leads.id,
            conversationId: leads.conversationId,
            assignedUserId: leads.assignedUserId,
            updatedAt: leads.updatedAt,
          })
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, organizationId),
              isNull(leads.deletedAt),
              cond,
            ),
          )
          .orderBy(desc(leads.updatedAt))
          .limit(12),
      ),
    );
    const leadRows = [
      ...new Map(leadBatches.flat().map((l) => [l.id, l])).values(),
    ]
      .sort(
        (a, b) =>
          (b.updatedAt?.getTime?.() ?? 0) - (a.updatedAt?.getTime?.() ?? 0),
      )
      .slice(0, 12);

    if (leadRows.length === 0 && convos.length === 0) return null;

    const scored = leadRows
      .map((lead) => {
        const convo =
          convos.find((c) => c.id === lead.conversationId) ||
          convos.find((c) => c.activeLeadId === lead.id) ||
          null;
        let score = 0;
        if (lead.assignedUserId === userId) score += 8;
        if (convo?.assignedUserId === userId) score += 4;
        if (lead.conversationId) score += 2;
        if (convo?.activeLeadId === lead.id) score += 2;
        return { lead, convo, score };
      })
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        const at = a.lead.updatedAt?.getTime?.() ?? 0;
        const bt = b.lead.updatedAt?.getTime?.() ?? 0;
        return bt - at;
      });

    if (scored.length > 0) {
      const best = scored[0];
      return {
        leadId: best.lead.id,
        conversationId: best.lead.conversationId || best.convo?.id || null,
        method: best.convo ? 'phone_tail_chat' : 'phone_tail',
        ambiguous: scored.length > 1,
        candidates: scored.length,
      };
    }

    const assignedChat =
      convos.find((c) => c.assignedUserId === userId && c.activeLeadId) ||
      convos.find((c) => c.activeLeadId) ||
      convos[0];
    if (!assignedChat) return null;
    return {
      leadId: assignedChat.activeLeadId,
      conversationId: assignedChat.id,
      method: 'phone_tail_chat',
      ambiguous: convos.length > 1,
      candidates: convos.length,
    };
  }

  private async copyRecordingOntoCallLog(row: {
    id: string;
    organizationId: string;
    userId: string;
    phone?: string | null;
    leadId?: string | null;
    calledAt?: Date | string | null;
  }) {
    const calledAt = asDate(row.calledAt);
    const tail = phoneTail10(row.phone);
    if (calledAt && tail.length >= 8) {
      const recConds = [
        eq(agentPhoneCallEvents.organizationId, row.organizationId),
        eq(agentPhoneCallEvents.userId, row.userId),
        // Literals (not bound params) so agent_phone_call_events_recording_start_idx (partial) applies.
        sql`${agentPhoneCallEvents.hasRecording} = true`,
        sql`${agentPhoneCallEvents.source} = 'recording'`,
        sql`${agentPhoneCallEvents.id} <> ${row.id}`,
        phoneLooksLike(agentPhoneCallEvents.phone, tail),
        sql`${agentPhoneCallEvents.startedAt} is not null`,
        // Same window as the abs() check below, as a range the index can seek; without it every
        // recording of the agent was read for each call (up to 400 calls per link pass).
        gte(agentPhoneCallEvents.startedAt, recordingWindowEdge(calledAt, -RECORDING_MATCH_SECONDS)),
        lte(agentPhoneCallEvents.startedAt, recordingWindowEdge(calledAt, RECORDING_MATCH_SECONDS)),
        sql`abs(extract(epoch from (${agentPhoneCallEvents.startedAt} - ${asTimestamptz(calledAt)}))) <= ${RECORDING_MATCH_SECONDS}`,
      ];
      // A stored non-CRM recording never goes onto a CRM call (agents see
      // those); attachNonCrmCallsToLead moves it into the lead's chat instead.
      if (row.leadId) recConds.push(eq(agentPhoneCallEvents.isCrm, true));
      const [rec] = await this.db.db
        .select({
          startedAt: agentPhoneCallEvents.startedAt,
          activityId: agentPhoneCallEvents.activityId,
          noteId: agentPhoneCallEvents.noteId,
          fileName: agentPhoneCallEvents.fileName,
          leadId: agentPhoneCallEvents.leadId,
          isCrm: agentPhoneCallEvents.isCrm,
          conversationId: agentPhoneCallEvents.conversationId,
        })
        .from(agentPhoneCallEvents)
        .where(and(...recConds))
        .orderBy(
          sql`abs(extract(epoch from (${agentPhoneCallEvents.startedAt} - ${asTimestamptz(calledAt)})))`,
        )
        .limit(1);

      if (rec && samePhysicalCallStart(rec.startedAt, calledAt)) {
        await this.db.db
          .update(agentPhoneCallEvents)
          .set({
            hasRecording: true,
            recordingStatus: 'found',
            activityId: rec.activityId,
            noteId: rec.noteId,
            fileName: rec.fileName,
            leadId: row.leadId || rec.leadId,
            isCrm: Boolean(row.leadId || rec.isCrm),
            updatedAt: new Date(),
            ...(rec.conversationId
              ? { conversationId: rec.conversationId }
              : {}),
          })
          .where(eq(agentPhoneCallEvents.id, row.id));
        this.notifyCallChanged(row.organizationId, row.userId, rec.conversationId);
        return;
      }
    }

    const leadId = row.leadId;
    if (!leadId || !calledAt) return;
    const [activity] = await this.db.db
      .select({
        id: leadActivities.id,
        startedAt: sql<
          string | null
        >`nullif(${leadActivities.metadata}->>'startedAt', '')`,
        fileName: sql<
          string | null
        >`nullif(${leadActivities.metadata}->>'fileName', '')`,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, row.organizationId),
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.type, 'call'),
          eq(leadActivities.performedById, row.userId),
          sql`(
            coalesce(${leadActivities.metadata}->>'mediaUrl', '') <> ''
            OR coalesce(${leadActivities.metadata}->>'storageKey', '') <> ''
          )`,
          sql`abs(extract(epoch from (
            nullif(${leadActivities.metadata}->>'startedAt', '')::timestamptz - ${asTimestamptz(calledAt)}
          ))) <= ${RECORDING_MATCH_SECONDS}`,
        ),
      )
      .orderBy(
        sql`abs(extract(epoch from (
          nullif(${leadActivities.metadata}->>'startedAt', '')::timestamptz - ${asTimestamptz(calledAt)}
        )))`,
      )
      .limit(1);
    if (!activity || !samePhysicalCallStart(activity.startedAt, calledAt))
      return;
    await this.db.db
      .update(agentPhoneCallEvents)
      .set({
        hasRecording: true,
        recordingStatus: 'found',
        activityId: activity.id,
        fileName: activity.fileName,
        updatedAt: new Date(),
      })
      .where(eq(agentPhoneCallEvents.id, row.id));
    this.notifyCallChanged(row.organizationId, row.userId);
  }

  /**
   * For the Calls dashboard: the same link pass for the summary and the list, at most once per
   * LINK_REFRESH_MS for the same org + range + scope, and the request waits at most `waitMs`
   * (the rest finishes in the background and shows on the next refresh). Without this every
   * page load re-checked every non-CRM call of the range one by one, twice (40 s+ on prod).
   */
  async linkCallLogsForDashboard(
    input: Parameters<PhoneCallEventsService['linkCallLogsToCrm']>[0],
    waitMs = LINK_WAIT_MS,
  ): Promise<void> {
    const key = [
      'link',
      input.organizationId,
      input.from.toISOString(),
      input.to.toISOString(),
      input.userId || '',
      (input.userIds || []).slice().sort().join(','),
    ].join('|');
    await this.throttledDashboardPass(key, () => this.linkCallLogsToCrm(input), waitMs);
  }

  /**
   * Same throttle for the timestamp-cluster pass: it loads every call log of the range into
   * memory, and the phone app's Calls tab polls page 1 every few seconds per agent.
   */
  async flagImpossibleTimestampClustersForDashboard(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: { agentId?: string; allowedUserIds?: string[] },
    waitMs = LINK_WAIT_MS,
  ): Promise<void> {
    const key = [
      'flag',
      organizationId,
      from.toISOString(),
      to.toISOString(),
      opts?.agentId || '',
      (opts?.allowedUserIds || []).slice().sort().join(','),
    ].join('|');
    await this.throttledDashboardPass(
      key,
      () => this.flagImpossibleTimestampClusters(organizationId, from, to, opts),
      waitMs,
    );
  }

  /** Runs `pass` at most once per LINK_REFRESH_MS per key; the caller waits at most `waitMs`. */
  private async throttledDashboardPass(
    key: string,
    pass: () => Promise<unknown>,
    waitMs: number,
  ): Promise<void> {
    const now = Date.now();
    let run = this.linkRuns.get(key);
    if (!run?.promise) {
      if (run && now - run.finishedAt < LINK_REFRESH_MS) return;
      if (this.linkRuns.size > 500) {
        for (const [k, v] of this.linkRuns)
          if (!v.promise && now - v.finishedAt >= LINK_REFRESH_MS)
            this.linkRuns.delete(k);
      }
      const entry: { promise: Promise<void> | null; finishedAt: number } = {
        promise: null,
        finishedAt: 0,
      };
      entry.promise = pass()
        .then(() => undefined)
        .catch((err: any) =>
          this.logger.warn(`Dashboard pass ${key.split('|')[0]} failed: ${err?.message || err}`),
        )
        .finally(() => {
          entry.promise = null;
          entry.finishedAt = Date.now();
        });
      this.linkRuns.set(key, entry);
      run = entry;
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      run.promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
  }

  /**
   * Call-log rows are stored before anyone looks up the lead. Match the
   * phone's last 10 digits to a CRM chat or lead, then copy a recording
   * that landed on the same number within 45 minutes.
   */
  async linkCallLogsToCrm(input: {
    organizationId: string;
    from: Date;
    to: Date;
    userId?: string;
    userIds?: string[];
  }) {
    try {
      const conditions = [
        eq(agentPhoneCallEvents.organizationId, input.organizationId),
        eq(agentPhoneCallEvents.source, 'call_log'),
        eq(agentPhoneCallEvents.isCrm, false),
        isNull(agentPhoneCallEvents.leadId),
        gte(
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
          asTimestamptz(input.from),
        ),
        lt(
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
          asTimestamptz(input.to),
        ),
      ];
      if (input.userId) {
        conditions.push(eq(agentPhoneCallEvents.userId, input.userId));
      } else if (input.userIds?.length) {
        conditions.push(inArray(agentPhoneCallEvents.userId, input.userIds));
      }
      // Keyset batches by id: numbers that never match stay in this set, so an unordered
      // LIMIT 200 re-read the same 200 rows five times and never reached the rest.
      let afterId: string | null = null;
      for (let batch = 0; batch < 5; batch += 1) {
        const unmatched: Array<{
          id: string;
          organizationId: string;
          userId: string;
          phone: string | null;
          isCrm: boolean;
          leadId: string | null;
          calledAt: Date | null;
          hasRecording: boolean;
        }> = await this.db.db
          .select({
            id: agentPhoneCallEvents.id,
            organizationId: agentPhoneCallEvents.organizationId,
            userId: agentPhoneCallEvents.userId,
            phone: agentPhoneCallEvents.phone,
            isCrm: agentPhoneCallEvents.isCrm,
            leadId: agentPhoneCallEvents.leadId,
            calledAt: agentPhoneCallEvents.calledAt,
            hasRecording: agentPhoneCallEvents.hasRecording,
          })
          .from(agentPhoneCallEvents)
          .where(
            and(
              ...conditions,
              afterId ? gt(agentPhoneCallEvents.id, afterId) : undefined,
            ),
          )
          .orderBy(agentPhoneCallEvents.id)
          .limit(200);
        if (unmatched.length === 0) break;
        for (const row of unmatched) {
          await this.attachCrmToCallLog(row);
        }
        if (unmatched.length < 200) break;
        afterId = unmatched[unmatched.length - 1].id;
      }

      const pendingAudio = [
        eq(agentPhoneCallEvents.organizationId, input.organizationId),
        eq(agentPhoneCallEvents.source, 'call_log'),
        or(
          eq(agentPhoneCallEvents.hasRecording, false),
          and(isNull(agentPhoneCallEvents.noteId), isNull(agentPhoneCallEvents.activityId)),
        ),
        gte(
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
          asTimestamptz(input.from),
        ),
        lt(
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
          asTimestamptz(input.to),
        ),
      ];
      if (input.userId) {
        pendingAudio.push(eq(agentPhoneCallEvents.userId, input.userId));
      } else if (input.userIds?.length) {
        pendingAudio.push(inArray(agentPhoneCallEvents.userId, input.userIds));
      }
      const audioRows = await this.db.db
        .select({
          id: agentPhoneCallEvents.id,
          organizationId: agentPhoneCallEvents.organizationId,
          userId: agentPhoneCallEvents.userId,
          phone: agentPhoneCallEvents.phone,
          leadId: agentPhoneCallEvents.leadId,
          calledAt: agentPhoneCallEvents.calledAt,
        })
        .from(agentPhoneCallEvents)
        .where(and(...pendingAudio))
        // Most calls never get audio and stay in this set; unordered, the cap kept picking the
        // same old rows. Newest first checks the calls whose recording can still arrive, and
        // walks agent_phone_call_events_org_source_occurred_idx instead of sorting.
        .orderBy(
          desc(
            sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
          ),
        )
        .limit(400);
      for (const row of audioRows) {
        try {
          await this.copyRecordingOntoCallLog(row);
        } catch (err: any) {
          this.logger.warn(
            `copy recording onto journal failed: ${err?.message || err}`,
          );
        }
      }
    } catch (err: any) {
      this.logger.warn(`link call logs to CRM failed: ${err?.message || err}`);
    }
  }

  async findByFingerprint(
    organizationId: string,
    userId: string,
    sourceFingerprint: string,
  ) {
    const fingerprint = (sourceFingerprint || '').trim().slice(0, 256);
    if (!fingerprint) return null;
    const [row] = await this.db.db
      .select()
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, organizationId),
          eq(agentPhoneCallEvents.userId, userId),
          eq(agentPhoneCallEvents.sourceFingerprint, fingerprint),
        ),
      )
      .limit(1);
    return row || null;
  }

  /** Does this user's phone upload calls to the CRM? (call-sync.policy) */
  async isCallSyncEnabled(organizationId: string, userId: string): Promise<boolean> {
    const [row] = await this.db.db
      .select({
        stored: users.callSyncEnabled,
        role: organizationMemberships.role,
        settings: organizationMemberships.settings,
        allowedNavSections: organizationMemberships.allowedNavSections,
      })
      .from(users)
      .leftJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.userId, users.id),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .where(eq(users.id, userId))
      .limit(1);
    // Owner's choice and the per-org own choice on the membership; rows from
    // before the per-org choice follow the user's.
    return callSyncEnabled({
      role: row?.role,
      allowedNavSections: row?.allowedNavSections,
      settings: parseMembershipSettings(row?.settings),
      storedCallSync: row?.stored,
    });
  }

  /**
   * Is this phone already syncing its Android CallLog? Then a pre-32 build's
   * live hangup row adds nothing but risk: on OPPO it carries the previous
   * call's number. See future-tasks/2026-10-25-remove-legacy-live-row-drop.md.
   */
  async syncsCallLog(organizationId: string, userId: string): Promise<boolean> {
    const [row] = await this.db.db
      .select({ id: agentPhoneCallEvents.id })
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, organizationId),
          eq(agentPhoneCallEvents.userId, userId),
          sql`${agentPhoneCallEvents.sourceFingerprint} LIKE 'calllog:%'`,
          sql`${agentPhoneCallEvents.sourceFingerprint} NOT LIKE 'calllog:live:%'`,
          sql`${agentPhoneCallEvents.createdAt} > now() - interval '1 day'`,
        ),
      )
      .limit(1);
    return !!row;
  }

  private async callLogOwningLive(
    organizationId: string,
    userId: string,
    liveFingerprint: string,
  ) {
    const [row] = await this.db.db
      .select()
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, organizationId),
          eq(agentPhoneCallEvents.userId, userId),
          eq(agentPhoneCallEvents.liveFingerprint, liveFingerprint.slice(0, 256)),
        ),
      )
      .limit(1);
    return row || null;
  }

  /**
   * One physical call reaches us twice: a live row at hangup, then the
   * Android CallLog row. Fold the live row into the CallLog fingerprint so the
   * call stays one row, keeping any lead / chat / recording the live row got.
   */
  private async absorbLiveIntoCallLog(input: {
    organizationId: string;
    userId: string;
    phone: string;
    calledAt: Date;
    fingerprint: string;
    liveFingerprint?: string | null;
  }): Promise<void> {
    const fp = input.fingerprint.slice(0, 256);
    const base = [
      eq(agentPhoneCallEvents.organizationId, input.organizationId),
      eq(agentPhoneCallEvents.userId, input.userId),
    ];
    let live: typeof agentPhoneCallEvents.$inferSelect | undefined;
    const explicit = (input.liveFingerprint || '').trim();
    if (explicit.startsWith(LIVE_FP_PREFIX)) {
      [live] = await this.db.db
        .select()
        .from(agentPhoneCallEvents)
        .where(and(...base, eq(agentPhoneCallEvents.sourceFingerprint, explicit.slice(0, 256))))
        .limit(1);
    } else {
      live = await this.compatLiveForCallLog(input);
    }
    if (!live) return;

    const [existing] = await this.db.db
      .select({ id: agentPhoneCallEvents.id })
      .from(agentPhoneCallEvents)
      .where(and(...base, eq(agentPhoneCallEvents.sourceFingerprint, fp)))
      .limit(1);
    if (!existing) {
      try {
        await this.db.db
          .update(agentPhoneCallEvents)
          .set({
            sourceFingerprint: fp,
            liveFingerprint: live.sourceFingerprint,
            updatedAt: new Date(),
          })
          .where(eq(agentPhoneCallEvents.id, live.id));
        return;
      } catch (err: any) {
        // The CallLog row was inserted concurrently: merge into it below.
        if (err?.code !== '23505') throw err;
      }
    }
    await this.mergeLiveRowInto(input.organizationId, input.userId, fp, live);
  }

  /** Copy what the live row learned onto the CallLog row, then drop it. */
  private async mergeLiveRowInto(
    organizationId: string,
    userId: string,
    callLogFingerprint: string,
    live: typeof agentPhoneCallEvents.$inferSelect,
  ): Promise<void> {
    const t = agentPhoneCallEvents;
    await this.db.db.transaction(async (tx) => {
      await tx
        .update(t)
        .set({
          liveFingerprint: live.sourceFingerprint,
          isCrm: sql`${t.isCrm} OR ${live.isCrm}`,
          leadId: sql`coalesce(${t.leadId}, ${live.leadId})`,
          conversationId: sql`coalesce(${t.conversationId}, ${live.conversationId})`,
          noteId: sql`coalesce(${t.noteId}, ${live.noteId})`,
          activityId: sql`coalesce(${t.activityId}, ${live.activityId})`,
          fileName: sql`coalesce(${t.fileName}, ${live.fileName})`,
          hasRecording: sql`${t.hasRecording} OR ${live.hasRecording}`,
          recordingStatus: sql`case when ${t.hasRecording} OR ${live.hasRecording} then 'found'
            else coalesce(${t.recordingStatus}, ${live.recordingStatus}) end`,
          matchMethod: sql`coalesce(${t.matchMethod}, ${live.matchMethod})`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(t.organizationId, organizationId),
            eq(t.userId, userId),
            eq(t.sourceFingerprint, callLogFingerprint),
          ),
        );
      await tx.delete(t).where(eq(t.id, live.id));
    });
  }

  /**
   * Builds <= 29 only (no liveFingerprint): the first live row of this number
   * starting just after the CallLog start, with no other call of the number
   * started in between — two calls seconds apart stay two calls.
   */
  private async compatLiveForCallLog(input: {
    organizationId: string;
    userId: string;
    phone: string;
    calledAt: Date;
    fingerprint: string;
  }) {
    const tail = phoneTail10(input.phone);
    if (tail.length < 8) return undefined;
    const t = agentPhoneCallEvents;
    const from = new Date(input.calledAt.getTime() - COMPAT_LIVE_BEFORE_SECONDS * 1000);
    const to = new Date(input.calledAt.getTime() + COMPAT_LIVE_AFTER_SECONDS * 1000);
    const [live] = await this.db.db
      .select()
      .from(t)
      .where(
        and(
          eq(t.organizationId, input.organizationId),
          eq(t.userId, input.userId),
          eq(t.source, 'call_log'),
          sql`${t.sourceFingerprint} LIKE ${LIVE_FP_PREFIX + '%'}`,
          phoneLooksLike(t.phone, tail),
          gte(t.calledAt, asTimestamptz(from)),
          lt(t.calledAt, asTimestamptz(to)),
          sql`NOT EXISTS (
            SELECT 1 FROM agent_phone_call_events other
            WHERE other.organization_id = ${t.organizationId}
              AND other.user_id = ${t.userId}
              AND other.source = 'call_log'
              AND other.source_fingerprint NOT LIKE ${LIVE_FP_PREFIX + '%'}
              AND other.source_fingerprint <> ${input.fingerprint.slice(0, 256)}
              AND right(regexp_replace(coalesce(other.phone, ''), '[^0-9]', '', 'g'), 10) = ${tail}
              AND other.called_at > ${asTimestamptz(input.calledAt)}
              AND other.called_at <= ${t.calledAt}
          )`,
        ),
      )
      .orderBy(t.calledAt)
      .limit(1);
    return live;
  }

  /**
   * Builds <= 29 only: a live row that arrives after its CallLog row joins
   * that row — the latest unpaired CallLog start just before it, provided no
   * other live call of the number started in between.
   */
  private async attachLiveToEarlierCallLog(input: {
    organizationId: string;
    userId: string;
    phone: string;
    calledAt: Date;
    liveFingerprint: string;
  }) {
    const tail = phoneTail10(input.phone);
    if (tail.length < 8) return null;
    const t = agentPhoneCallEvents;
    const from = new Date(input.calledAt.getTime() - COMPAT_LIVE_AFTER_SECONDS * 1000);
    const to = new Date(input.calledAt.getTime() + COMPAT_LIVE_BEFORE_SECONDS * 1000);
    const [callLog] = await this.db.db
      .select()
      .from(t)
      .where(
        and(
          eq(t.organizationId, input.organizationId),
          eq(t.userId, input.userId),
          eq(t.source, 'call_log'),
          sql`${t.sourceFingerprint} NOT LIKE ${LIVE_FP_PREFIX + '%'}`,
          isNull(t.liveFingerprint),
          phoneLooksLike(t.phone, tail),
          gte(t.calledAt, asTimestamptz(from)),
          lte(t.calledAt, asTimestamptz(to)),
          sql`NOT EXISTS (
            SELECT 1 FROM agent_phone_call_events other
            WHERE other.organization_id = ${t.organizationId}
              AND other.user_id = ${t.userId}
              AND other.source = 'call_log'
              AND other.source_fingerprint LIKE ${LIVE_FP_PREFIX + '%'}
              AND other.source_fingerprint <> ${input.liveFingerprint.slice(0, 256)}
              AND right(regexp_replace(coalesce(other.phone, ''), '[^0-9]', '', 'g'), 10) = ${tail}
              AND other.called_at >= ${t.calledAt} - interval '${sql.raw(String(COMPAT_LIVE_BEFORE_SECONDS))} seconds'
              AND other.called_at < ${asTimestamptz(input.calledAt)}
          )`,
        ),
      )
      .orderBy(desc(t.calledAt))
      .limit(1);
    if (!callLog) return null;
    const [row] = await this.db.db
      .update(t)
      .set({ liveFingerprint: input.liveFingerprint.slice(0, 256), updatedAt: new Date() })
      .where(and(eq(t.id, callLog.id), isNull(t.liveFingerprint)))
      .returning();
    return row || null;
  }

  /**
   * Same dial written twice: live hangup + CallLog, or OEM DATE rewrite
   * (new fingerprint, same phone/duration, dump time near createdAt).
   */
  private async findNearbyDuplicate(input: {
    organizationId: string;
    userId: string;
    phone: string;
    direction: CallDirection;
    durationSeconds: number | null;
    calledAt: Date;
    fingerprint: string;
  }) {
    const tail = input.phone.replace(/\D/g, '').slice(-10);
    if (tail.length < 8) return null;
    // Live rows are paired by absorbLiveIntoCallLog, never by proximity.
    if (input.fingerprint.startsWith(LIVE_FP_PREFIX)) return null;
    const from = new Date(input.calledAt.getTime() - 24 * 60 * 60 * 1000);
    const to = new Date(input.calledAt.getTime() + 24 * 60 * 60 * 1000);
    const rows = await this.db.db
      .select({
        sourceFingerprint: agentPhoneCallEvents.sourceFingerprint,
        calledAt: agentPhoneCallEvents.calledAt,
        createdAt: agentPhoneCallEvents.createdAt,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        direction: agentPhoneCallEvents.direction,
        phone: agentPhoneCallEvents.phone,
        reasonCode: agentPhoneCallEvents.reasonCode,
      })
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, input.organizationId),
          eq(agentPhoneCallEvents.userId, input.userId),
          eq(agentPhoneCallEvents.source, 'call_log'),
          sql`${agentPhoneCallEvents.sourceFingerprint} NOT LIKE ${LIVE_FP_PREFIX + '%'}`,
          sql`right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10) = ${tail}`,
          gte(
            sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
            asTimestamptz(from),
          ),
          lt(
            sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
            asTimestamptz(to),
          ),
        ),
      )
      // Nearest first: a busy number has many rows a day.
      .orderBy(
        sql`abs(extract(epoch from (coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt}) - ${asTimestamptz(input.calledAt)})))`,
      )
      .limit(40);

    const fp = input.fingerprint.slice(0, 256);
    for (const row of rows) {
      if (row.sourceFingerprint === fp) continue;
      const dirOk =
        row.direction === input.direction ||
        row.direction === 'unknown' ||
        input.direction === 'unknown';
      if (!dirOk) continue;
      const durOk =
        input.durationSeconds == null ||
        row.durationSeconds == null ||
        Math.abs(row.durationSeconds - input.durationSeconds) <= 2;
      const rowAt = row.calledAt || row.createdAt;
      if (!rowAt) continue;
      // OEM DATE rewrite of the same call: same start and talk time.
      if (samePhysicalCallStart(rowAt, input.calledAt, 1) && durOk) return row;
    }
    return null;
  }

  /**
   * Mark impossible clusters (e.g. 40 calls at 06:00 with hours of talk time)
   * so dashboard totals do not treat an OEM restamp dump as real dials.
   */
  async flagImpossibleTimestampClusters(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: { agentId?: string; allowedUserIds?: string[] },
  ) {
    const conditions = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      eq(agentPhoneCallEvents.source, 'call_log'),
      gte(
        sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
        asTimestamptz(from),
      ),
      lt(
        sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
        asTimestamptz(to),
      ),
    ];
    if (opts?.agentId) {
      conditions.push(eq(agentPhoneCallEvents.userId, opts.agentId));
    } else if (opts?.allowedUserIds?.length) {
      conditions.push(
        inArray(agentPhoneCallEvents.userId, opts.allowedUserIds),
      );
    }

    const rows = await this.db.db
      .select({
        id: agentPhoneCallEvents.id,
        userId: agentPhoneCallEvents.userId,
        calledAt: agentPhoneCallEvents.calledAt,
        createdAt: agentPhoneCallEvents.createdAt,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        reasonCode: agentPhoneCallEvents.reasonCode,
      })
      .from(agentPhoneCallEvents)
      .where(and(...conditions));

    const byUser = new Map<string, typeof rows>();
    for (const row of rows) {
      const list = byUser.get(row.userId) || [];
      list.push(row);
      byUser.set(row.userId, list);
    }

    const suspectIds = new Set<string>();
    for (const list of byUser.values()) {
      const timed = list
        .filter((r) => (r.durationSeconds ?? 0) >= 5)
        .map((r) => ({ ...r, at: (r.calledAt || r.createdAt)?.getTime() ?? 0 }))
        .filter((r) => r.at > 0)
        .sort((a, b) => a.at - b.at);
      let active: typeof timed = [];
      for (const row of timed) {
        active = active.filter((r) => r.at + (r.durationSeconds ?? 0) * 1000 > row.at);
        active.push(row);
        // Fast calls and recent syncs are legitimate. Eight connected calls
        // overlapping at one instant are evidence of an OEM timestamp dump.
        if (active.length >= 8) active.forEach((r) => suspectIds.add(r.id));
      }
    }
    const newlySuspect = rows.filter((r) => suspectIds.has(r.id) && r.reasonCode !== 'timestamp_suspect');
    const recovered = rows.filter((r) => !suspectIds.has(r.id) && r.reasonCode === 'timestamp_suspect');
    if (newlySuspect.length) {
      await this.db.db.update(agentPhoneCallEvents)
        .set({ reasonCode: 'timestamp_suspect', updatedAt: new Date() })
        .where(inArray(agentPhoneCallEvents.id, newlySuspect.map((r) => r.id)));
    }
    // Reevaluate old heuristic flags too; otherwise the fix leaves real calls hidden.
    for (const connected of [true, false]) {
      const group = recovered.filter((r) => ((r.durationSeconds ?? 0) >= 5) === connected);
      if (!group.length) continue;
      await this.db.db.update(agentPhoneCallEvents)
        .set({ reasonCode: connected ? 'connected' : 'not_connected', updatedAt: new Date() })
        .where(inArray(agentPhoneCallEvents.id, group.map((r) => r.id)));
    }
  }

  /** Aggregate direction / CRM splits for calls dashboard + activity KPIs. */
  async summarizeCounts(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: {
      agentId?: string;
      allowedUserIds?: string[];
      minDurationSeconds?: number | null;
    },
  ): Promise<{
    nonCrmCallsCount: number;
    incomingCallsCount: number;
    outgoingCallsCount: number;
    byAgent: Map<
      string,
      {
        nonCrmCallsCount: number;
        incomingCallsCount: number;
        outgoingCallsCount: number;
      }
    >;
  }> {
    const conditions = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      gte(
        sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
        asTimestamptz(from),
      ),
      lt(
        sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
        asTimestamptz(to),
      ),
      recordingLedgerOnlySql(),
    ];
    if (opts?.agentId) {
      conditions.push(eq(agentPhoneCallEvents.userId, opts.agentId));
    } else if (opts?.allowedUserIds?.length) {
      conditions.push(
        inArray(agentPhoneCallEvents.userId, opts.allowedUserIds),
      );
    }
    if (opts?.minDurationSeconds != null && opts.minDurationSeconds > 0) {
      conditions.push(
        gte(agentPhoneCallEvents.durationSeconds, opts.minDurationSeconds),
      );
    }

    const rows = await this.db.db
      .select({
        userId: agentPhoneCallEvents.userId,
        isCrm: agentPhoneCallEvents.isCrm,
        direction: agentPhoneCallEvents.direction,
      })
      .from(agentPhoneCallEvents)
      .where(and(...conditions));

    let nonCrmCallsCount = 0;
    let incomingCallsCount = 0;
    let outgoingCallsCount = 0;
    const byAgent = new Map<
      string,
      {
        nonCrmCallsCount: number;
        incomingCallsCount: number;
        outgoingCallsCount: number;
      }
    >();

    for (const row of rows) {
      const agentKey = row.userId;
      let agg = byAgent.get(agentKey);
      if (!agg) {
        agg = {
          nonCrmCallsCount: 0,
          incomingCallsCount: 0,
          outgoingCallsCount: 0,
        };
        byAgent.set(agentKey, agg);
      }
      if (!row.isCrm) {
        nonCrmCallsCount += 1;
        agg.nonCrmCallsCount += 1;
      }
      if (row.direction === 'incoming') {
        incomingCallsCount += 1;
        agg.incomingCallsCount += 1;
      } else if (row.direction === 'outgoing') {
        outgoingCallsCount += 1;
        agg.outgoingCallsCount += 1;
      }
    }

    return {
      nonCrmCallsCount,
      incomingCallsCount,
      outgoingCallsCount,
      byAgent,
    };
  }

  /**
   * Phone CallLog spine (source=call_log). Dialed count and gap reasons.
   * Not included in Non-CRM totals.
   */
  async summarizeJournal(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: { agentId?: string; allowedUserIds?: string[] },
  ): Promise<{
    callsDialedCount: number;
    agentConfirmedCount: number;
    callGap: Record<string, number>;
    recordingFoundCount: number;
    recordingNotFoundCount: number;
    recordingFromGroupCount: number;
    byAgent: Map<
      string,
      {
        callsDialedCount: number;
        agentConfirmedCount: number;
        callGap: Record<string, number>;
        recordingFoundCount: number;
        recordingNotFoundCount: number;
        recordingFromGroupCount: number;
      }
    >;
  }> {
    const conditions = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      eq(agentPhoneCallEvents.source, 'call_log'),
      gte(
        sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
        asTimestamptz(from),
      ),
      lt(
        sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt})`,
        asTimestamptz(to),
      ),
    ];
    if (opts?.agentId) {
      conditions.push(eq(agentPhoneCallEvents.userId, opts.agentId));
    } else if (opts?.allowedUserIds?.length) {
      conditions.push(
        inArray(agentPhoneCallEvents.userId, opts.allowedUserIds),
      );
    }

    const rows = await this.db.db
      .select({
        userId: agentPhoneCallEvents.userId,
        reasonCode: agentPhoneCallEvents.reasonCode,
        agentReason: agentPhoneCallEvents.agentReason,
        n: sql<number>`count(*)::int`,
        // CRM calls only: non-CRM recordings are stored for owner review and
        // must not show up in counts agents see (non-crm-recordings.policy).
        found: sql<number>`(count(*) filter (where ${agentPhoneCallEvents.isCrm} AND (${agentPhoneCallEvents.hasRecording} OR ${agentPhoneCallEvents.recordingStatus} = 'found')))::int`,
        notFound: sql<number>`(count(*) filter (where ${agentPhoneCallEvents.isCrm} AND NOT ${agentPhoneCallEvents.hasRecording} AND ${agentPhoneCallEvents.recordingStatus} = 'not_found'))::int`,
        // The phone never sent the recording; an agent posted it in a WhatsApp group instead.
        fromGroup: sql<number>`(count(*) filter (where ${agentPhoneCallEvents.isCrm} AND EXISTS (
          SELECT 1 FROM group_call_recordings g
          -- Qualified: inside the subquery a bare "id" would be g.id.
          WHERE g.call_event_id = "agent_phone_call_events"."id" AND g.status = 'attached')))::int`,
      })
      .from(agentPhoneCallEvents)
      .where(and(...conditions))
      .groupBy(
        agentPhoneCallEvents.userId,
        agentPhoneCallEvents.reasonCode,
        agentPhoneCallEvents.agentReason,
      );

    const callGap: Record<string, number> = {};
    const byAgent = new Map<
      string,
      {
        callsDialedCount: number;
        agentConfirmedCount: number;
        callGap: Record<string, number>;
        recordingFoundCount: number;
        recordingNotFoundCount: number;
        recordingFromGroupCount: number;
      }
    >();
    let callsDialedCount = 0;
    let agentConfirmedCount = 0;
    let recordingFoundCount = 0;
    let recordingNotFoundCount = 0;
    let recordingFromGroupCount = 0;

    for (const row of rows) {
      const n = Number(row.n) || 0;
      const reason = (row.reasonCode || 'unknown').trim() || 'unknown';
      // Phone health: a call the group filled in is a recording the phone did not find.
      const fromGroup = Number(row.fromGroup) || 0;
      const found = (Number(row.found) || 0) - fromGroup;
      const notFound = (Number(row.notFound) || 0) + fromGroup;
      callsDialedCount += n;
      recordingFoundCount += found;
      recordingNotFoundCount += notFound;
      recordingFromGroupCount += fromGroup;
      callGap[reason] = (callGap[reason] || 0) + n;
      if (row.agentReason) agentConfirmedCount += n;

      let agg = byAgent.get(row.userId);
      if (!agg) {
        agg = {
          callsDialedCount: 0,
          agentConfirmedCount: 0,
          callGap: {},
          recordingFoundCount: 0,
          recordingNotFoundCount: 0,
          recordingFromGroupCount: 0,
        };
        byAgent.set(row.userId, agg);
      }
      agg.callsDialedCount += n;
      agg.recordingFoundCount += found;
      agg.recordingNotFoundCount += notFound;
      agg.recordingFromGroupCount += fromGroup;
      agg.callGap[reason] = (agg.callGap[reason] || 0) + n;
      if (row.agentReason) agg.agentConfirmedCount += n;
    }

    return {
      callsDialedCount,
      agentConfirmedCount,
      callGap,
      recordingFoundCount,
      recordingNotFoundCount,
      recordingFromGroupCount,
      byAgent,
    };
  }

  /**
   * Connected / unique-phone splits from the CallLog spine.
   * Connected = incoming|outgoing and duration >= 5s (same as mobile matcher).
   */
  async summarizeDispositions(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: {
      agentId?: string;
      allowedUserIds?: string[];
      minDurationSeconds?: number | null;
    },
  ): Promise<{
    journalCallsCount: number;
    connectedCallsCount: number;
    notConnectedCallsCount: number;
    uniquePhonesCount: number;
    incomingCallsCount: number;
    outgoingCallsCount: number;
    nonCrmCallsCount: number;
    crmCallsCount: number;
    recordingsCount: number;
    crmWithoutRecordingCount: number;
    totalDurationSeconds: number;
    timedCallsCount: number;
    byAgent: Map<
      string,
      {
        journalCallsCount: number;
        connectedCallsCount: number;
        notConnectedCallsCount: number;
        uniquePhonesCount: number;
        incomingCallsCount: number;
        outgoingCallsCount: number;
        nonCrmCallsCount: number;
        crmCallsCount: number;
        recordingsCount: number;
        crmWithoutRecordingCount: number;
        leadsContactedCount: number;
        totalDurationSeconds: number;
        timedCallsCount: number;
      }
    >;
  }> {
    await this.flagImpossibleTimestampClustersForDashboard(organizationId, from, to, opts);

    const conditions = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      eq(agentPhoneCallEvents.source, 'call_log'),
      sql`coalesce(${agentPhoneCallEvents.reasonCode}, '') <> 'timestamp_suspect'`,
      gte(phoneCallOccurredAtSql(), asTimestamptz(from)),
      lt(phoneCallOccurredAtSql(), asTimestamptz(to)),
    ];
    if (opts?.agentId) {
      conditions.push(eq(agentPhoneCallEvents.userId, opts.agentId));
    } else if (opts?.allowedUserIds?.length) {
      conditions.push(
        inArray(agentPhoneCallEvents.userId, opts.allowedUserIds),
      );
    }
    if (opts?.minDurationSeconds != null && opts.minDurationSeconds > 0) {
      conditions.push(
        sql`coalesce(${agentPhoneCallEvents.durationSeconds}, 0) >= ${opts.minDurationSeconds}`,
      );
    }

    const rows = await this.db.db
      .select({
        userId: agentPhoneCallEvents.userId,
        direction: agentPhoneCallEvents.direction,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        phone: agentPhoneCallEvents.phone,
        isCrm: agentPhoneCallEvents.isCrm,
        hasRecording: agentPhoneCallEvents.hasRecording,
        leadId: agentPhoneCallEvents.leadId,
      })
      .from(agentPhoneCallEvents)
      .where(and(...conditions));

    const uniquePhones = new Set<string>();
    const byAgent = new Map<
      string,
      {
        journalCallsCount: number;
        connectedCallsCount: number;
        notConnectedCallsCount: number;
        incomingCallsCount: number;
        outgoingCallsCount: number;
        nonCrmCallsCount: number;
        crmCallsCount: number;
        recordingsCount: number;
        crmWithoutRecordingCount: number;
        phones: Set<string>;
        leads: Set<string>;
        totalDurationSeconds: number;
        timedCallsCount: number;
      }
    >();
    let connectedCallsCount = 0;
    let notConnectedCallsCount = 0;
    let incomingCallsCount = 0;
    let outgoingCallsCount = 0;
    let nonCrmCallsCount = 0;
    let crmCallsCount = 0;
    let recordingsCount = 0;
    let crmWithoutRecordingCount = 0;
    let totalDurationSeconds = 0;
    let timedCallsCount = 0;

    for (const row of rows) {
      const duration = row.durationSeconds ?? 0;
      const connected =
        (row.direction === 'incoming' || row.direction === 'outgoing') &&
        duration >= 5;
      if (connected) connectedCallsCount += 1;
      else notConnectedCallsCount += 1;
      if (row.direction === 'incoming') incomingCallsCount += 1;
      else if (row.direction === 'outgoing') outgoingCallsCount += 1;
      if (row.isCrm) crmCallsCount += 1;
      else nonCrmCallsCount += 1;
      if (row.hasRecording) recordingsCount += 1;
      else if (row.isCrm) crmWithoutRecordingCount += 1;
      if (row.durationSeconds != null && Number.isFinite(row.durationSeconds)) {
        totalDurationSeconds += Math.round(row.durationSeconds);
        timedCallsCount += 1;
      }
      const phone = (row.phone || '').replace(/\D/g, '').slice(-10);
      if (phone.length >= 8) uniquePhones.add(phone);

      let agg = byAgent.get(row.userId);
      if (!agg) {
        agg = {
          journalCallsCount: 0,
          connectedCallsCount: 0,
          notConnectedCallsCount: 0,
          incomingCallsCount: 0,
          outgoingCallsCount: 0,
          nonCrmCallsCount: 0,
          crmCallsCount: 0,
          recordingsCount: 0,
          crmWithoutRecordingCount: 0,
          phones: new Set<string>(),
          leads: new Set<string>(),
          totalDurationSeconds: 0,
          timedCallsCount: 0,
        };
        byAgent.set(row.userId, agg);
      }
      agg.journalCallsCount += 1;
      if (connected) agg.connectedCallsCount += 1;
      else agg.notConnectedCallsCount += 1;
      if (row.direction === 'incoming') agg.incomingCallsCount += 1;
      else if (row.direction === 'outgoing') agg.outgoingCallsCount += 1;
      if (row.isCrm) agg.crmCallsCount += 1;
      else agg.nonCrmCallsCount += 1;
      if (row.hasRecording) agg.recordingsCount += 1;
      else if (row.isCrm) agg.crmWithoutRecordingCount += 1;
      if (row.durationSeconds != null && Number.isFinite(row.durationSeconds)) {
        agg.totalDurationSeconds += Math.round(row.durationSeconds);
        agg.timedCallsCount += 1;
      }
      if (phone.length >= 8) agg.phones.add(phone);
      if (row.leadId) agg.leads.add(row.leadId);
    }

    return {
      journalCallsCount: rows.length,
      connectedCallsCount,
      notConnectedCallsCount,
      uniquePhonesCount: uniquePhones.size,
      incomingCallsCount,
      outgoingCallsCount,
      nonCrmCallsCount,
      crmCallsCount,
      recordingsCount,
      crmWithoutRecordingCount,
      totalDurationSeconds,
      timedCallsCount,
      byAgent: new Map(
        [...byAgent.entries()].map(([id, agg]) => [
          id,
          {
            journalCallsCount: agg.journalCallsCount,
            connectedCallsCount: agg.connectedCallsCount,
            notConnectedCallsCount: agg.notConnectedCallsCount,
            uniquePhonesCount: agg.phones.size,
            incomingCallsCount: agg.incomingCallsCount,
            outgoingCallsCount: agg.outgoingCallsCount,
            nonCrmCallsCount: agg.nonCrmCallsCount,
            crmCallsCount: agg.crmCallsCount,
            recordingsCount: agg.recordingsCount,
            crmWithoutRecordingCount: agg.crmWithoutRecordingCount,
            leadsContactedCount: agg.leads.size,
            totalDurationSeconds: agg.totalDurationSeconds,
            timedCallsCount: agg.timedCallsCount,
          },
        ]),
      ),
    };
  }

  /** Stamp an agent-confirmed mistake onto an existing call-log row. */
  async reportJournalIssue(input: {
    organizationId: string;
    userId: string;
    sourceFingerprint: string;
    agentReason: string;
    correctedLeadId?: string | null;
    correctedPhone?: string | null;
    reportNote?: string | null;
  }) {
    const fingerprint = (input.sourceFingerprint || '').trim();
    if (!fingerprint) throw new Error('sourceFingerprint is required');
    const now = new Date();
    const [row] = await this.db.db
      .update(agentPhoneCallEvents)
      .set({
        agentReason: input.agentReason.slice(0, 64),
        correctedLeadId: input.correctedLeadId || null,
        correctedPhone: normalizePhone(input.correctedPhone),
        reportedAt: now,
        reportNote: input.reportNote?.trim()?.slice(0, 500) || null,
        // Re-reporting a resolved row reopens it.
        reportStatus: 'open',
        resolvedBy: null,
        resolvedAt: null,
        resolutionNote: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, input.organizationId),
          eq(agentPhoneCallEvents.userId, input.userId),
          eq(agentPhoneCallEvents.sourceFingerprint, fingerprint.slice(0, 256)),
          eq(agentPhoneCallEvents.source, 'call_log'),
        ),
      )
      .returning();
    return row ?? null;
  }

  /**
   * Agent-reported call problems for owners / managers.
   * `allowedUserIds` restricts a manager to their own team.
   */
  async listReports(input: {
    organizationId: string;
    status?: 'open' | 'resolved' | 'dismissed' | 'all';
    allowedUserIds?: string[];
    userId?: string;
    limit?: number;
  }) {
    const status = input.status || 'open';
    const limit = Math.min(Math.max(input.limit || 100, 1), 300);

    const filters = [
      eq(agentPhoneCallEvents.organizationId, input.organizationId),
      isNotNull(agentPhoneCallEvents.agentReason),
    ];
    if (status !== 'all') {
      filters.push(eq(agentPhoneCallEvents.reportStatus, status));
    }
    if (input.userId) {
      filters.push(eq(agentPhoneCallEvents.userId, input.userId));
    } else if (input.allowedUserIds) {
      if (input.allowedUserIds.length === 0) return [];
      filters.push(inArray(agentPhoneCallEvents.userId, input.allowedUserIds));
    }

    const resolver = alias(users, 'resolver');
    return this.db.db
      .select({
        id: agentPhoneCallEvents.id,
        userId: agentPhoneCallEvents.userId,
        agentName: users.name,
        phone: agentPhoneCallEvents.phone,
        direction: agentPhoneCallEvents.direction,
        calledAt: agentPhoneCallEvents.calledAt,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        fileName: agentPhoneCallEvents.fileName,
        hasRecording: agentPhoneCallEvents.hasRecording,
        reasonCode: agentPhoneCallEvents.reasonCode,
        agentReason: agentPhoneCallEvents.agentReason,
        reportNote: agentPhoneCallEvents.reportNote,
        reportedAt: agentPhoneCallEvents.reportedAt,
        reportStatus: agentPhoneCallEvents.reportStatus,
        correctedPhone: agentPhoneCallEvents.correctedPhone,
        correctedLeadId: agentPhoneCallEvents.correctedLeadId,
        resolvedAt: agentPhoneCallEvents.resolvedAt,
        resolutionNote: agentPhoneCallEvents.resolutionNote,
        resolvedByName: resolver.name,
        matchMethod: agentPhoneCallEvents.matchMethod,
        matchAmbiguous: agentPhoneCallEvents.matchAmbiguous,
      })
      .from(agentPhoneCallEvents)
      .leftJoin(users, eq(users.id, agentPhoneCallEvents.userId))
      .leftJoin(resolver, eq(resolver.id, agentPhoneCallEvents.resolvedBy))
      .where(and(...filters))
      .orderBy(desc(agentPhoneCallEvents.reportedAt))
      .limit(limit);
  }

  /** Close out an agent report. Managers only; scope is enforced by the caller. */
  async resolveReport(input: {
    organizationId: string;
    id: string;
    resolvedBy: string;
    status: 'resolved' | 'dismissed' | 'open';
    resolutionNote?: string | null;
    allowedUserIds?: string[];
  }) {
    const now = new Date();
    const filters = [
      eq(agentPhoneCallEvents.organizationId, input.organizationId),
      eq(agentPhoneCallEvents.id, input.id),
      isNotNull(agentPhoneCallEvents.agentReason),
    ];
    if (input.allowedUserIds) {
      if (input.allowedUserIds.length === 0) return null;
      filters.push(inArray(agentPhoneCallEvents.userId, input.allowedUserIds));
    }

    const reopening = input.status === 'open';
    const [row] = await this.db.db
      .update(agentPhoneCallEvents)
      .set({
        reportStatus: input.status,
        resolvedBy: reopening ? null : input.resolvedBy,
        resolvedAt: reopening ? null : now,
        resolutionNote: reopening
          ? null
          : input.resolutionNote?.trim()?.slice(0, 500) || null,
        updatedAt: now,
      })
      .where(and(...filters))
      .returning();
    return row ?? null;
  }

  /** Open report count for a range, so dashboards can badge the gap card. */
  async countOpenReports(input: {
    organizationId: string;
    allowedUserIds?: string[];
    userId?: string;
  }) {
    const filters = [
      eq(agentPhoneCallEvents.organizationId, input.organizationId),
      eq(agentPhoneCallEvents.reportStatus, 'open'),
    ];
    if (input.userId) {
      filters.push(eq(agentPhoneCallEvents.userId, input.userId));
    } else if (input.allowedUserIds) {
      if (input.allowedUserIds.length === 0) return 0;
      filters.push(inArray(agentPhoneCallEvents.userId, input.allowedUserIds));
    }
    const [row] = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(agentPhoneCallEvents)
      .where(and(...filters));
    return Number(row?.n) || 0;
  }
}
