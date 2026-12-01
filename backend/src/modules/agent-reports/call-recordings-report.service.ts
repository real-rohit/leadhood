/**
 * Call Report: every call recording in one place — recordings the team's phones uploaded, and
 * recordings agents posted in WhatsApp groups (group_call_recordings), split so the owner sees what
 * the phone app misses: from the group because the phone missed the recording / had no such call,
 * copies of what the phone also sent, and group posts still waiting or stuck.
 * Totals, per agent, per day, and the list with audio + transcript.
 */
import { BadRequestException, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { addDaysToKey, loadOrgTimezone, zonedDateKey, zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';
import { memberWhatsappNumbers } from '../../shared/utils/member-phones.util.js';

export type RecordingSource = 'phone' | 'whatsapp_group';

export type CallRecordingRow = {
  id: string;
  source: RecordingSource;
  at: string;
  agentKey: string;
  agentName: string;
  customerName: string | null;
  customerPhone: string | null;
  durationSeconds: number | null;
  transcript: string | null;
  storageKey: string | null;
  fileName: string | null;
  leadId: string | null;
  conversationId: string | null;
  /** WhatsApp group recordings: the old form entry (if any) and the group. */
  submissionId: string | null;
  formId: string | null;
  groupName: string | null;
  /**
   * WhatsApp group recordings: attached (the phone missed this call's recording), saved (no such
   * call on the phone), waiting (for the phone's upload), needs_number, no_agent, no_lead, failed.
   */
  groupStatus: string | null;
  groupError: string | null;
};

type GroupRow = CallRecordingRow & { groupStatus: string };

/** Group posts not (yet) a recording on a lead. */
const GROUP_PENDING = ['waiting', 'needs_number', 'no_agent', 'no_lead', 'failed'];

export type CallRecordingsReportQuery = {
  from?: string;
  to?: string;
  source?: string;
  agent?: string;
  search?: string;
  page?: number;
  limit?: number;
};

const MAX_RANGE_DAYS = 62;
const MAX_ROWS_PER_SOURCE = 5000;

@Injectable()
export class CallRecordingsReportService {
  constructor(private readonly db: DatabaseService) {}

  async report(
    organizationId: string,
    viewer: { userId: string; role: string },
    q: CallRecordingsReportQuery,
  ) {
    const tz = await loadOrgTimezone(this.db.db, organizationId);
    const today = zonedDateKey(new Date(), tz);
    const fromKey = isDateKey(q.from) ? q.from! : today;
    const toKey = isDateKey(q.to) ? q.to! : fromKey;
    if (toKey < fromKey) throw new BadRequestException('"to" must be on or after "from"');
    if (daysBetween(fromKey, toKey) > MAX_RANGE_DAYS) {
      throw new BadRequestException(`Pick at most ${MAX_RANGE_DAYS} days`);
    }
    // Day boundaries in the org's timezone.
    const start = zonedMidnight(fromKey, tz);
    const end = zonedMidnight(addDaysToKey(toKey, 1), tz);

    const agentOnly = viewer.role === 'agent';
    const own = agentOnly ? await this.viewerPhoneKeys(organizationId, viewer.userId) : [];
    const [notes, groupAll] = await Promise.all([
      this.phoneRecordings(organizationId, start, end, agentOnly ? viewer.userId : null),
      this.groupRecordings(organizationId, start, end, agentOnly ? { userId: viewer.userId, phones: own } : null),
    ]);
    // Copies of a recording the phone sent too: counted (agents do post both), never listed.
    let duplicates = groupAll.filter((r) => r.groupStatus === 'duplicate');
    const pending = await this.linkGroupLeads(organizationId, groupAll.filter((r) => r.groupStatus !== 'duplicate'));

    let rows = [...notes, ...pending]
      .filter((r) => !q.source || q.source === 'all' || r.source === q.source)
      .sort((a, b) => b.at.localeCompare(a.at));
    const agents = summarizeAgents([...notes, ...pending], duplicates);
    if (q.agent) {
      rows = rows.filter((r) => r.agentKey === q.agent);
      duplicates = duplicates.filter((r) => r.agentKey === q.agent);
    }
    const search = (q.search || '').trim().toLowerCase();
    if (search) {
      const digits = search.replace(/\D/g, '');
      rows = rows.filter(
        (r) =>
          (r.customerName || '').toLowerCase().includes(search) ||
          r.agentName.toLowerCase().includes(search) ||
          (digits.length >= 3 && (r.customerPhone || '').replace(/\D/g, '').includes(digits)),
      );
    }

    const totals = {
      recordings: rows.length,
      phone: rows.filter((r) => r.source === 'phone').length,
      whatsappGroup: rows.filter((r) => r.source === 'whatsapp_group').length,
      /** Recordings the phone app missed that the WhatsApp group filled in. */
      fromGroup: rows.filter((r) => r.groupStatus === 'attached' || r.groupStatus === 'saved').length,
      /** …of which: the call is on the phone, only its recording was missing. */
      groupAttached: rows.filter((r) => r.groupStatus === 'attached').length,
      /** …of which: the phone has no such call at all (app off / another phone / SIM). */
      groupOnly: rows.filter((r) => r.groupStatus === 'saved').length,
      groupPending: rows.filter((r) => !!r.groupStatus && GROUP_PENDING.includes(r.groupStatus)).length,
      groupDuplicates: duplicates.length,
      talkSeconds: sum(rows.map((r) => r.durationSeconds)),
      withTranscript: rows.filter((r) => !!r.transcript).length,
      agents: new Set(rows.map((r) => r.agentKey)).size,
    };
    const byAgent = summarizeAgents(rows, duplicates);
    const byDay = new Map<string, { day: string; recordings: number; talkSeconds: number }>();
    for (const r of rows) {
      const day = zonedDateKey(new Date(r.at), tz);
      const d = byDay.get(day) || { day, recordings: 0, talkSeconds: 0 };
      d.recordings += 1;
      d.talkSeconds += r.durationSeconds || 0;
      byDay.set(day, d);
    }

    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const page = Math.max(Number(q.page) || 1, 1);
    return {
      range: { from: fromKey, to: toKey, timeZone: tz },
      totals,
      byAgent,
      byDay: [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)),
      agents: agents.map((a) => ({ key: a.agentKey, name: a.agentName })),
      items: rows.slice((page - 1) * limit, page * limit),
      pagination: { page, limit, total: rows.length },
    };
  }

  /** Recordings imported from the team's phones (call-recording notes on the conversation). */
  private async phoneRecordings(org: string, start: Date, end: Date, onlyUserId: string | null): Promise<CallRecordingRow[]> {
    const rows = (await this.db.db.execute(sql`
      SELECT m.id, m.conversation_id, m.created_at, m.metadata->>'calledAt' AS called_at,
             coalesce(c.customer_phone, '') LIKE 'unmatched:%' AS in_vault,
             CASE WHEN coalesce(c.customer_phone, '') LIKE 'unmatched:%' THEN (
               SELECT e.phone FROM agent_phone_call_events e
               WHERE e.organization_id = ${org} AND e.note_id = m.id AND e.phone IS NOT NULL LIMIT 1
             ) END AS vault_phone,
             m.metadata->>'durationSeconds' AS duration, m.metadata->>'transcript' AS transcript,
             m.metadata->>'storageKey' AS storage_key, m.metadata->>'fileName' AS file_name,
             m.metadata->>'sentBy' AS sent_by, u.name AS agent_name,
             g.id AS group_recording_id, g.status AS group_status, g.submission_id, gs.form_id,
             wg.subject AS group_name,
             c.active_lead_id AS lead_id, coalesce(l.name, cu.name) AS customer_name,
             coalesce(l.phone, cu.phone, c.customer_phone) AS customer_phone
      FROM messages m
      LEFT JOIN users u ON u.id::text = m.metadata->>'sentBy'
      LEFT JOIN conversations c ON c.id = m.conversation_id
      LEFT JOIN leads l ON l.id = c.active_lead_id
      LEFT JOIN customers cu ON cu.id = c.customer_id
      LEFT JOIN group_call_recordings g ON g.id::text = m.metadata->>'groupRecordingId'
      LEFT JOIN ops_form_submissions gs ON gs.id = g.submission_id
      LEFT JOIN whatsapp_groups wg ON wg.id = g.group_id
      WHERE m.organization_id = ${org} AND m.deleted_at IS NULL AND m.is_internal = true
        AND m.created_at >= ${start.toISOString()}::timestamptz AND m.created_at < ${end.toISOString()}::timestamptz
        AND coalesce(m.metadata->>'isCallRecording', 'false') = 'true'
        ${onlyUserId ? sql`AND m.metadata->>'sentBy' = ${onlyUserId}` : sql``}
      ORDER BY m.created_at DESC
      LIMIT ${MAX_ROWS_PER_SOURCE}`)) as unknown as Array<Record<string, any>>;
    // Recordings in the agent's hidden "unmatched" store: personal / non-customer calls stay on the
    // Calls page, but a call to a CRM customer counts here even when that customer was blocked or
    // deleted before the recording arrived (agents block "no requirement" numbers right after the
    // call, so the upload a minute later finds no lead and lands in the store).
    const vaultLeads = await this.leadsByPhoneTail(
      org,
      rows.filter((r) => r.in_vault).map((r) => phoneTail(r.vault_phone) || phoneTail(fileNamePhone(r.file_name))),
    );
    const kept = rows.flatMap((r) => {
      if (!r.in_vault) return [r];
      const lead = vaultLeads.get(phoneTail(r.vault_phone) || phoneTail(fileNamePhone(r.file_name)) || '');
      if (!lead) return [];
      return [{
        ...r,
        lead_id: lead.id,
        customer_name: lead.name,
        customer_phone: lead.phone,
        conversation_id: lead.conversation_id || r.conversation_id,
      }];
    });
    return kept.map((r) => ({
      id: `phone:${r.id}`,
      // Posted in a WhatsApp group (the phone missed it) vs uploaded by the phone app.
      source: r.group_recording_id ? 'whatsapp_group' : 'phone',
      at: toIso(r.called_at) || toIso(r.created_at)!,
      agentKey: r.sent_by ? `user:${r.sent_by}` : 'unknown',
      agentName: r.agent_name || 'Unknown agent',
      customerName: r.customer_name || null,
      customerPhone: r.customer_phone || null,
      durationSeconds: toNum(r.duration),
      transcript: r.transcript || null,
      storageKey: r.storage_key || null,
      fileName: r.file_name || null,
      leadId: r.lead_id || null,
      conversationId: r.conversation_id || null,
      submissionId: r.submission_id || null,
      formId: r.form_id || null,
      groupName: r.group_name || null,
      groupStatus: r.group_recording_id ? r.group_status : null,
      groupError: null,
    }));
  }

  /**
   * Recordings agents posted in WhatsApp groups that are not (yet) a call recording on a lead:
   * waiting for the phone, without a number / team member / lead, failed — and copies of a recording
   * the phone app also sent (duplicate; counted, not listed). Attached / saved ones are notes and
   * come with the phone rows.
   */
  private async groupRecordings(
    org: string,
    start: Date,
    end: Date,
    only: { userId: string; phones: string[] } | null,
  ): Promise<GroupRow[]> {
    const rows = (await this.db.db.execute(sql`
      SELECT r.id, r.status, r.source AS entry_source, r.sender_phone, r.sender_name, r.customer_phone,
             r.storage_key, r.file_name, r.duration_seconds, r.posted_at, r.submission_id, r.error,
             r.lead_id, r.conversation_id, s.form_id, g.subject AS group_name, u.id AS user_id, u.name AS user_name
      FROM group_call_recordings r
      LEFT JOIN whatsapp_groups g ON g.id = r.group_id
      LEFT JOIN users u ON u.id = r.user_id
      LEFT JOIN ops_form_submissions s ON s.id = r.submission_id
      WHERE r.organization_id = ${org} AND r.status NOT IN ('attached', 'saved')
        AND r.posted_at >= ${start.toISOString()}::timestamptz AND r.posted_at < ${end.toISOString()}::timestamptz
        ${only ? sql`AND (r.user_id = ${only.userId} OR r.sender_phone = ANY(${`{${only.phones.join(',')}}`}::text[]))` : sql``}
      ORDER BY r.posted_at DESC
      LIMIT ${MAX_ROWS_PER_SOURCE}`)) as unknown as Array<Record<string, any>>;

    return rows.map((r) => {
      const senderPhone = String(r.sender_phone || '').slice(-10);
      return {
        id: `group:${r.id}`,
        source: 'whatsapp_group' as const,
        at: toIso(r.posted_at)!,
        agentKey: r.user_id ? `user:${r.user_id}` : senderPhone ? `wa:${senderPhone}` : 'unknown',
        agentName: r.user_name || r.sender_name || (senderPhone ? `+91 ${senderPhone}` : 'Unknown'),
        customerName: null,
        customerPhone: r.customer_phone || null,
        durationSeconds: toNum(r.duration_seconds),
        transcript: null,
        storageKey: r.storage_key || null,
        fileName: r.file_name || null,
        leadId: r.lead_id || null,
        conversationId: r.conversation_id || null,
        submissionId: r.submission_id || null,
        formId: r.form_id || null,
        groupName: r.group_name || null,
        groupStatus: r.status,
        groupError: r.error || null,
      };
    });
  }

  /** Group recordings carry only a number: open the lead with that number, if any. */
  private async linkGroupLeads(org: string, rows: CallRecordingRow[]): Promise<CallRecordingRow[]> {
    const tails = [...new Set(rows.map((r) => phoneTail(r.customerPhone)).filter(Boolean))] as string[];
    if (!tails.length) return rows;
    const leads = (await this.db.db.execute(sql`
      SELECT DISTINCT ON (t) t, id, name, conversation_id
      FROM (
        SELECT right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) AS t, id, name, conversation_id, is_open, updated_at
        FROM leads WHERE organization_id = ${org} AND deleted_at IS NULL
      ) l
      WHERE t IN (${sql.join(tails.map((t) => sql`${t}`), sql`, `)})
      ORDER BY t, is_open DESC, updated_at DESC`)) as unknown as Array<{ t: string; id: string; name: string | null; conversation_id: string | null }>;
    const byTail = new Map(leads.map((l) => [l.t, l]));
    return rows.map((r) => {
      const lead = byTail.get(phoneTail(r.customerPhone) || '');
      return lead
        ? { ...r, leadId: lead.id, conversationId: lead.conversation_id || null, customerName: lead.name || null }
        : r;
    });
  }

  /** Lead per phone tail, blocked / deleted ones included (an open, live lead wins). */
  private async leadsByPhoneTail(
    org: string,
    tailsIn: Array<string | null>,
  ): Promise<Map<string, { id: string; name: string | null; phone: string | null; conversation_id: string | null }>> {
    const tails = [...new Set(tailsIn.filter(Boolean))] as string[];
    if (!tails.length) return new Map();
    const leads = (await this.db.db.execute(sql`
      SELECT DISTINCT ON (t) t, id, name, phone, conversation_id
      FROM (
        SELECT right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) AS t,
               id, name, phone, conversation_id, is_open, deleted_at, updated_at
        FROM leads WHERE organization_id = ${org}
      ) l
      WHERE t IN (${sql.join(tails.map((t) => sql`${t}`), sql`, `)})
      ORDER BY t, (deleted_at IS NULL) DESC, is_open DESC, updated_at DESC`)) as unknown as Array<{
      t: string; id: string; name: string | null; phone: string | null; conversation_id: string | null;
    }>;
    return new Map(leads.map((l) => [l.t, l]));
  }

  /** The viewer's WhatsApp numbers (main and extra) as last 10 digits: the group posts that are theirs. */
  private async viewerPhoneKeys(org: string, userId: string): Promise<string[]> {
    const rows = (await this.db.db.execute(sql`
      SELECT u.profile FROM organization_memberships om JOIN users u ON u.id = om.user_id
      WHERE om.organization_id = ${org} AND u.id = ${userId} LIMIT 1`)) as unknown as Array<{ profile: unknown }>;
    return memberWhatsappNumbers(rows[0]?.profile)
      .map((n) => n.replace(/\D/g, '').slice(-10))
      .filter((n) => n.length === 10);
  }
}

/** Per agent: what the phone sent, what the group had to fill in (the phone's misses), and the rest. */
function summarizeAgents(rows: CallRecordingRow[], duplicates: CallRecordingRow[] = []) {
  type Agent = {
    agentKey: string;
    agentName: string;
    recordings: number;
    phone: number;
    whatsappGroup: number;
    fromGroup: number;
    groupPending: number;
    groupDuplicates: number;
    talkSeconds: number;
    lastAt: string;
  };
  const map = new Map<string, Agent>();
  const agent = (r: CallRecordingRow) =>
    map.get(r.agentKey) || {
      agentKey: r.agentKey, agentName: r.agentName, recordings: 0, phone: 0, whatsappGroup: 0,
      fromGroup: 0, groupPending: 0, groupDuplicates: 0, talkSeconds: 0, lastAt: r.at,
    };
  for (const r of rows) {
    const a = agent(r);
    a.recordings += 1;
    if (r.source === 'phone') a.phone += 1;
    else a.whatsappGroup += 1;
    if (r.groupStatus === 'attached' || r.groupStatus === 'saved') a.fromGroup += 1;
    else if (r.groupStatus && GROUP_PENDING.includes(r.groupStatus)) a.groupPending += 1;
    a.talkSeconds += r.durationSeconds || 0;
    if (r.at > a.lastAt) a.lastAt = r.at;
    map.set(r.agentKey, a);
  }
  for (const r of duplicates) {
    const a = agent(r);
    a.groupDuplicates += 1;
    map.set(r.agentKey, a);
  }
  return [...map.values()].sort((a, b) => b.recordings - a.recordings);
}

function phoneTail(v: string | null): string | null {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : null;
}

/** "call_7206244478_20261124_110257.mp3" → "7206244478" (first 10–13 digit run). */
export function fileNamePhone(fileName: string | null | undefined): string | null {
  const m = String(fileName || '').match(/(?:^|[^0-9])(\+?\d{10,13})(?![0-9])/);
  return m ? m[1] : null;
}

function findAudioFile(payload: Record<string, unknown>): { storageKey?: string; fileName?: string } | null {
  for (const v of Object.values(payload)) {
    if (!Array.isArray(v)) continue;
    for (const f of v) {
      if (f && typeof f === 'object' && String((f as any).mimeType || '').startsWith('audio/')) return f as any;
    }
  }
  return null;
}

function isDateKey(v: unknown): boolean {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
}

/** UTC instant of 00:00 on `key` in `timeZone`. */
function zonedMidnight(key: string, timeZone: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return zonedWallToUtc(y, m, d, 0, 0, timeZone);
}

function toIso(v: unknown): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

function sum(values: Array<number | null>): number {
  return values.reduce<number>((t, v) => t + (v || 0), 0);
}
