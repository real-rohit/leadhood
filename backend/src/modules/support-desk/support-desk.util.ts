import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { resolveBotReviewWorkspaces, type BotReviewOptions } from './bot-review.util.js';

/**
 * Support desk helpers shared by the group-action settings, the support agent and the desk.
 * Pure SQL on platform_settings so any module can use them without importing the desk module.
 */

/** platform_settings keys. */
export const SUPPORT_DESK_SETTINGS_KEY = 'support_desk';
export const FIXBOT_CONTROL_KEY = 'fixbot_control';
export const FIXBOT_HEARTBEAT_KEY = 'fixbot_heartbeat';

export type SupportDeskSettings = {
  /** WhatsApp group (Leadhood workspace) where FixBot asks the owners to approve a code change. */
  approvalGroupId: string | null;
  /** WhatsApp group where FixBot does the code work ("Problem & Solution"). */
  fixGroupId: string | null;
  /** Leadhood members who may approve; empty = owners and admins of the Leadhood workspace. */
  approverUserIds: string[];
  /**
   * WhatsApp numbers (digits with country code) that may also approve / ask in the approval group,
   * e.g. a founder who is not a member of the Leadhood workspace.
   */
  approverPhones: string[];
  /**
   * WhatsApp numbers that also get every approval-group post as a personal message from the group
   * number. Only a reply that quotes one of those messages counts (YES / NO / done / a question);
   * any other chat with that number is left alone. These numbers may approve.
   */
  approvalDmPhones: string[];
  /** Turn every support group's AI off at once. */
  supportPaused: boolean;
  /**
   * Support groups that also get "bot review" cards: the supported workspace's AI replies to its
   * customers (new customer, photos, rates, customer said it is wrong), so the team can reply with
   * the right answer and the support AI proposes a rule change for an owner to approve.
   */
  botReviewGroupIds: string[];
  /**
   * F3: bot review options per supported workspace (id → card action format, daily new-AI summary
   * and its Indian hour). A workspace without a row uses the defaults (numbered replies, summary on at 9).
   */
  botReviewWorkspaces: Record<string, BotReviewOptions>;
};

export const DEFAULT_SUPPORT_DESK_SETTINGS: SupportDeskSettings = {
  approvalGroupId: null,
  fixGroupId: null,
  approverUserIds: [],
  approverPhones: [],
  approvalDmPhones: [],
  supportPaused: false,
  botReviewGroupIds: [],
  botReviewWorkspaces: {},
};

export type FixbotControl = { paused: boolean; stopJobIds: string[]; updatedAt?: string | null; updatedBy?: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v.trim());
}

export function resolveSupportDeskSettings(raw: unknown): SupportDeskSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    approvalGroupId: isUuid(r.approvalGroupId) ? r.approvalGroupId.trim() : null,
    fixGroupId: isUuid(r.fixGroupId) ? r.fixGroupId.trim() : null,
    approverUserIds: [...new Set((Array.isArray(r.approverUserIds) ? r.approverUserIds : []).filter(isUuid).map((x) => x.trim()))].slice(0, 20),
    approverPhones: [
      ...new Set(
        (Array.isArray(r.approverPhones) ? r.approverPhones : [])
          .map((x) => String(x ?? '').replace(/\D/g, ''))
          .filter((x) => x.length >= 10 && x.length <= 15),
      ),
    ].slice(0, 20),
    approvalDmPhones: cleanPhones(r.approvalDmPhones).slice(0, 5),
    supportPaused: r.supportPaused === true,
    botReviewGroupIds: [...new Set((Array.isArray(r.botReviewGroupIds) ? r.botReviewGroupIds : []).filter(isUuid).map((x) => x.trim()))].slice(0, 20),
    botReviewWorkspaces: resolveBotReviewWorkspaces(r.botReviewWorkspaces),
  };
}

function cleanPhones(v: unknown): string[] {
  return [
    ...new Set(
      (Array.isArray(v) ? v : [])
        .map((x) => String(x ?? '').replace(/\D/g, ''))
        .filter((x) => x.length >= 10 && x.length <= 15),
    ),
  ];
}

/** The listed number (approvalDmPhones) this phone / JID belongs to, matched on the last 10 digits. */
export function approvalDmPhoneFor(settings: Pick<SupportDeskSettings, 'approvalDmPhones'>, phoneOrJid: string | null | undefined): string | null {
  const tail = String(phoneOrJid || '').split('@')[0].replace(/\D/g, '').slice(-10);
  if (tail.length < 10) return null;
  return settings.approvalDmPhones.find((p) => p.slice(-10) === tail) ?? null;
}

export function resolveFixbotControl(raw: unknown): FixbotControl {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    paused: r.paused === true,
    stopJobIds: (Array.isArray(r.stopJobIds) ? r.stopJobIds : [])
      .filter((x): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x))
      .slice(-50),
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : null,
    updatedBy: typeof r.updatedBy === 'string' ? r.updatedBy : null,
  };
}

type Db = Pick<DatabaseService, 'db'>;

async function rows<T>(db: Db, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.db.execute(q)) as unknown as T[];
}

export async function readPlatformSetting(db: Db, key: string): Promise<Record<string, unknown>> {
  const [row] = await rows<{ value: Record<string, unknown> }>(db, sql`SELECT value FROM platform_settings WHERE key = ${key}`);
  return row?.value ?? {};
}

export async function writePlatformSetting(db: Db, key: string, value: Record<string, unknown>, userId: string | null) {
  await db.db.execute(sql`
    INSERT INTO platform_settings (key, value, updated_by, updated_at)
    VALUES (${key}, ${JSON.stringify(value)}::jsonb, ${userId}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
}

/** The Leadhood workspace (System Console → Sales funnel), the only one that runs support groups. */
export async function platformOrgId(db: Db): Promise<string | null> {
  const v = await readPlatformSetting(db, 'sales_funnel');
  return isUuid(v.organizationId) ? v.organizationId : null;
}

export async function supportDeskSettings(db: Db): Promise<SupportDeskSettings> {
  return resolveSupportDeskSettings(await readPlatformSetting(db, SUPPORT_DESK_SETTINGS_KEY));
}

/** A group may support a workspace only in the Leadhood workspace, and only a live workspace. */
export async function assertSupportGroupAllowed(db: Db, organizationId: string, supportOrgId: string) {
  const platform = await platformOrgId(db);
  if (!platform || platform !== organizationId) {
    throw new ForbiddenException('Only the Leadhood workspace can run support groups.');
  }
  const [org] = await rows<{ id: string }>(db, sql`SELECT id FROM organizations WHERE id = ${supportOrgId} AND deleted_at IS NULL`);
  if (!org) throw new BadRequestException('Workspace not found.');
}

/** Short words that need no answer ("ok", "thanks"): no instant acknowledgement for them. */
// Common Hindi words as typed in English letters (Hinglish). Words that are also English ("me", "to",
// "so", "ho") are left out, so an English message is not taken for Hinglish.
const HINGLISH_WORDS = new Set(
  ('hai hain h nahi nahin nhi kya kyu kyun kaise kaisa kese kab kaha kahan kar karo karna krna kro krdo kardo ' +
    'karega karenge kiya kia hoga hogi hua hui gaya gya gayi gyi raha rha rahi rhi rahe bhai bhaiya abhi bhi aap ' +
    'apna apne mujhe mera meri humko yeh ye woh wo isme usme ismein kuch sab thik theek accha acha achha ' +
    'aaj kal bata batao btao batayein dikh dikha dikhao chahiye chaiye nai aur lekin ji haan ' +
    'jaldi dekho dekh samajh samjha wala wali wale liye kyunki agar toh tha thi').split(' '),
);

/**
 * The language a support message is written in, so fixed bot lines (👀, "no question found") answer
 * in the same one: Devanagari → hindi, Hindi words in English letters → hinglish, other letters →
 * english. null when there is no text to tell (a photo, a sticker): keep the group's language.
 */
export function detectMessageLang(text: string): 'hindi' | 'hinglish' | 'english' | null {
  const t = (text || '').normalize('NFC');
  const deva = (t.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (!deva && !latin) return null;
  if (deva >= latin) return 'hindi';
  const words = t.toLowerCase().match(/[a-z]+/g) || [];
  return words.some((w) => HINGLISH_WORDS.has(w)) ? 'hinglish' : 'english';
}

/** Redis key: this support-group message got the 👀 ack, so its sender waits for an answer. */
export function ackedKey(groupId: string, messageId: string): string {
  return `sd:acked:${groupId}:${messageId}`;
}

/**
 * The AI turn ended with nothing to post (NO_REPLY or empty), but someone in the batch got the 👀 ack:
 * post one short "no question / problem found" line instead of going quiet after "looking into it".
 */
export function needsNoQuestionLine(reply: string, failed: boolean, anyAcked: boolean): boolean {
  if (failed || !anyAcked) return false;
  return !reply.trim() || /^\s*NO_REPLY\s*$/i.test(reply);
}

export function isChatterText(text: string): boolean {
  const t = (text || '').trim().toLowerCase();
  if (!t) return true;
  if (/^[\p{Emoji}\s.!]+$/u.test(t) && !/\d/.test(t)) return true;
  return /^(ok+|okay|okk+|k|thik|theek|thanks?|thank you|thankyou|ty|thx|wait|ruko|haa?n?|ji|done|hmm+|ok sir|ok ji|sure|yes|no|nahi|accha|achha|good|great|nice)\s*[.!]*$/.test(t);
}

/**
 * "yes / haan / approve", "no / nahi / reject" and "done / ho gaya" (already handled outside FixBot)
 * in the approval group (short replies only). The caller takes "done" only as a reply to a request post.
 */
export function approvalDecision(text: string): 'approve' | 'reject' | 'done' | null {
  const t = (text || '').trim().toLowerCase().replace(/\uFE0F/g, '').replace(/[.!]+$/g, '');
  // A question is never a decision ("ha, lekin risk kya hai?").
  if (!t || t.length > 40 || t.includes('?')) return null;
  if (t.startsWith('\u2705') || t.startsWith('\u{1F44D}')) return 'approve';
  if (t.startsWith('\u274C') || t.startsWith('\u{1F44E}')) return 'reject';
  // A word on its own, or followed by a space / comma ("yes, but ..."), never the start of another word.
  if (/^(y|yes|yess|yes ?go|haan?|ha|ji haan|approve|approved|ok ?karo|kar ?do|karo|go ahead|do it)(?=$|[\s,:;-])/.test(t)) return 'approve';
  if (/^(n|no|nahi|nahin|na|reject|rejected|mat karo|rehne do|skip|not now)(?=$|[\s,:;-])/.test(t)) return 'reject';
  if (/^(done|mark done|mark as done|already done|ho gaya|ho gya|ho chuka|kar diya|fixed)(?=$|[\s,:;-])/.test(t)) return 'done';
  return null;
}

let approvalCache: { at: number; group: { id: string; organization_id: string; group_jid: string } | null } | null = null;

/** Forget the cached approval group (after the desk settings change). */
export function forgetApprovalGroup() {
  approvalCache = null;
}

/**
 * The approval group's id when this message's group is it, else null. Called for every group message of
 * every workspace (webhook), so the setting is cached for 30 seconds.
 */
export async function approvalGroupIdFor(db: Db, organizationId: string, groupJid: string): Promise<string | null> {
  if (!approvalCache || Date.now() - approvalCache.at > 30_000) {
    const settings = await supportDeskSettings(db);
    const [g] = settings.approvalGroupId
      ? await rows<{ id: string; organization_id: string; group_jid: string }>(
          db,
          sql`SELECT id, organization_id, group_jid FROM whatsapp_groups WHERE id = ${settings.approvalGroupId}`,
        )
      : [];
    approvalCache = { at: Date.now(), group: g ?? null };
  }
  const g = approvalCache.group;
  const norm = (j: string) => (j || '').trim().toLowerCase();
  return g && g.organization_id === organizationId && norm(g.group_jid) === norm(groupJid) ? g.id : null;
}

/** Messages the bots sent from the group number (support AI, desk, FixBot), so a person typing on that phone is told apart. */
type RedisLike = { set(key: string, value: string, ttlSeconds?: number): Promise<unknown>; get(key: string): Promise<string | null> };

export async function rememberSent(redis: RedisLike, id: unknown) {
  if (typeof id === 'string' && /^[A-Za-z0-9]{8,64}$/.test(id)) await redis.set(`sd:sent:${id}`, '1', 3 * 86400).catch(() => undefined);
}

export type ApprovalMirrorPost = { groupJid: string; messageId: string; text: string; type: 'text' | 'image' | 'video' | 'document' | 'audio' | 'other'; quotedId: string | null };

/**
 * Posts the group number sent through the API (Evolution "send.message": the support desk and
 * FixBot, never a person typing on the phone) into WhatsApp groups, for the personal copies.
 */
export function sentGroupPosts(payload: any): ApprovalMirrorPost[] {
  const ev = String(payload?.event || '').toLowerCase().replace('_', '.');
  if (ev !== 'send.message') return [];
  const data = payload?.data;
  const list = Array.isArray(data) ? data : Array.isArray(data?.message) ? data.message : [data];
  const out: ApprovalMirrorPost[] = [];
  for (const m of list) {
    const jid = String(m?.key?.remoteJid || '');
    const id = String(m?.key?.id || '');
    if (!jid.endsWith('@g.us') || !id || !m?.message) continue;
    const msg = m.message;
    const media = (['image', 'video', 'document', 'audio'] as const).find((k) => msg[`${k}Message`]);
    const text = String(
      msg.conversation || msg.extendedTextMessage?.text || (media ? msg[`${media}Message`]?.caption || '' : '') || '',
    ).trim();
    if (!text && !media) continue;
    const ctx = msg.extendedTextMessage?.contextInfo || (media ? msg[`${media}Message`]?.contextInfo : null) || m.contextInfo;
    out.push({ groupJid: jid, messageId: id, text, type: media ?? 'text', quotedId: typeof ctx?.stanzaId === 'string' ? ctx.stanzaId : null });
  }
  return out;
}

/** Personal copies of approval posts: DM message id ↔ the approval-group message it copies (30 days). */
const DM_COPY_TTL = 30 * 86400;

export async function rememberDmCopy(redis: RedisLike, dmId: unknown, groupMsgId: string, phone: string) {
  if (typeof dmId !== 'string' || !/^[A-Za-z0-9]{8,64}$/.test(dmId)) return;
  await redis.set(`sd:dm:${dmId}`, groupMsgId, DM_COPY_TTL).catch(() => undefined);
  await redis.set(`sd:dmrev:${groupMsgId}:${phone}`, dmId, DM_COPY_TTL).catch(() => undefined);
}

/** The approval-group message a quoted DM copy stands for. */
export async function groupMsgForDmCopy(redis: RedisLike, dmId: string | null): Promise<string | null> {
  if (!dmId || !/^[A-Za-z0-9]{8,64}$/.test(dmId)) return null;
  return redis.get(`sd:dm:${dmId}`).catch(() => null);
}

/** The DM copy (for one number) of an approval-group message, to quote it in that chat. */
export async function dmCopyOf(redis: RedisLike, groupMsgId: string | null, phone: string): Promise<string | null> {
  if (!groupMsgId) return null;
  return redis.get(`sd:dmrev:${groupMsgId}:${phone}`).catch(() => null);
}

/** A post the personal copies skip (the DM approver's own question, echoed into the group). */
export async function skipDmCopy(redis: RedisLike, id: unknown) {
  if (typeof id === 'string' && id) await redis.set(`sd:nomirror:${id}`, '1', 86400).catch(() => undefined);
}

export async function isDmCopySkipped(redis: RedisLike, id: string): Promise<boolean> {
  return (await redis.get(`sd:nomirror:${id}`).catch(() => null)) === '1';
}

export async function isOurSent(redis: RedisLike, id: unknown): Promise<boolean> {
  if (typeof id !== 'string' || !id) return false;
  return (await redis.get(`sd:sent:${id}`).catch(() => null)) === '1';
}

// ── CSV export of the Requests list ───────────────────────────────────────────────────────────

/** One CSV cell: quoted when needed; text that starts like a spreadsheet formula (=, +, -, @) gets a leading '. */
export function csvCell(v: string | number | boolean | null | undefined): string {
  const t = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(t) && !/^-?\d/.test(t) ? `'${t}` : t;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export type SupportRequestCsvRow = {
  id: string;
  createdAt: string | null;
  tenantName: string | null;
  supportGroupName: string | null;
  reporterName: string | null;
  reporterPhone: string | null;
  title: string;
  summary: string;
  userImpact: string | null;
  priority: string | null;
  status: string;
  decidedByName: string | null;
  decidedVia: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  fixedAt: string | null;
  fixResult: string | null;
};

export const SUPPORT_REQUESTS_CSV_HEADER = [
  'Request ID', 'Created', 'Workspace', 'Support group', 'Reporter name', 'Reporter phone', 'Title', 'Summary',
  'User impact', 'Priority', 'Status', 'Decided by', 'Decided via', 'Decided at', 'Decision note', 'Fixed at', 'Fix result',
];

/** Requests list as CSV (UTF-8 BOM so Excel shows Hindi text correctly; CRLF line ends). */
export function supportRequestsCsv(rows: SupportRequestCsvRow[]): string {
  const lines = [SUPPORT_REQUESTS_CSV_HEADER.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.id, r.createdAt, r.tenantName, r.supportGroupName, r.reporterName, r.reporterPhone, r.title, r.summary,
        r.userImpact, r.priority, r.status ? r.status.replace(/_/g, ' ') : '', r.decidedByName, r.decidedVia, r.decidedAt,
        r.decisionNote, r.fixedAt, r.fixResult,
      ].map(csvCell).join(','),
    );
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/**
 * Tools whose results the support AI must read whole to work like an engineer (full rule text,
 * the customer chat, why the AI answered that way). Everything else keeps the short compaction.
 */
export const SUPPORT_FULL_TEXT_TOOLS = new Set([
  'get_ai_rule',
  'check_rule_conflicts',
  'create_ai_rule_review',
  'update_ai_rule_review',
  'list_ai_rule_reviews',
  'get_rule_replay',
  'get_ai_decision_trace',
  'get_messages',
  'get_conversation',
  'list_ai_mistakes',
  'list_ai_reply_samples',
]);

type RuleRow = {
  id?: unknown;
  ruleName?: unknown;
  content?: unknown;
  priority?: unknown;
  isActive?: unknown;
  category?: unknown;
  isCoreRule?: unknown;
  audience?: unknown;
};

/**
 * list_ai_behavior_rules for the support AI: every active rule (id, name, priority, start of the
 * text) instead of the first 12 rules cut to 300 characters, which hid most rules (Stone eXpert has
 * 50) and made the AI say it "cannot open the full rule" and guess at clashes.
 */
export function supportRuleIndex(raw: unknown): Record<string, unknown> {
  const rows = (Array.isArray(raw) ? raw : []) as RuleRow[];
  const active = rows.filter((r) => r && r.isActive !== false);
  // A narrow list (a search hit) comes with each rule's whole text, ready to cite or change.
  const whole = active.length <= 8;
  const oneLine = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
  return {
    activeRules: active.length,
    switchedOffRules: rows.length - active.length,
    rules: active.map((r) => {
      const text = oneLine(r.content);
      return {
        id: r.id,
        name: oneLine(r.ruleName),
        priority: r.priority ?? null,
        ...(r.category ? { category: r.category } : {}),
        ...(r.isCoreRule ? { alwaysOn: true } : {}),
        ...(r.audience && r.audience !== 'all' ? { audience: r.audience } : {}),
        chars: text.length,
        ...(whole ? { text: String(r.content ?? '') } : { starts: text.length > 140 ? `${text.slice(0, 140)}…` : text }),
      };
    }),
    note: whole
      ? 'Whole text of each matching rule.'
      : 'Index of every active rule (search narrows it to whole texts). Call get_ai_rule {ruleId} for the full text of each rule you cite, judge for a clash or change: you can always open it.',
  };
}

/** Size limits for one tool result shown to the support AI. */
export function supportResultLimits(tool: string): { maxChars: number; maxString: number; maxItems: number } {
  if (tool === 'list_ai_behavior_rules') return { maxChars: 32_000, maxString: 9_000, maxItems: 120 };
  if (SUPPORT_FULL_TEXT_TOOLS.has(tool)) return { maxChars: 16_000, maxString: 9_000, maxItems: 40 };
  return { maxChars: 3_000, maxString: 300, maxItems: 12 };
}

/** A rule change applied from a support group, kept so a later "undo" finds it. */
export type AppliedRuleChange = { reviewId: string; ruleName: string; at: string };

/** Redis list of the rule changes applied from one support group (newest last). */
export const appliedRulesKey = (groupId: string) => `sd:applied-rules:${groupId}`;

/** The line the support AI reads each turn about changes it applied in this group. */
export function appliedRulesLine(raw: string[]): string {
  const items = raw
    .map((r) => {
      try {
        return JSON.parse(r) as AppliedRuleChange;
      } catch {
        return null;
      }
    })
    .filter((x): x is AppliedRuleChange => !!x?.reviewId);
  if (!items.length) return '';
  const lines = items.slice(-8).map((x) => `- ${x.ruleName} (reviewId ${x.reviewId}, applied ${x.at})`);
  return `Rule changes applied from this group (newest last; for "undo" call decide_rule_change undo with that reviewId):\n${lines.join('\n')}`;
}

const SENDER_ROLE_RANK: Record<string, number> = { agent: 0, manager: 1, admin: 2, owner: 3 };

/**
 * Who a support-group batch speaks for when several people wrote in it: the sender with the least
 * rights. Any non-member in the batch means nobody (look only); otherwise the lowest role wins, and
 * an unknown role counts as the lowest. One sender (or all equal) keeps the last sender's record.
 */
export function weakestSender<T extends { role: string }>(senders: Array<T | null>, last: T | null): T | null {
  if (!last || senders.some((s) => !s)) return null;
  const rank = (s: T) => SENDER_ROLE_RANK[String(s.role).toLowerCase()] ?? -1;
  let weakest = last;
  for (const s of senders as T[]) if (rank(s) < rank(weakest)) weakest = s;
  return weakest;
}

/**
 * The support AI sometimes wraps one of its own direct tools (propose_brain_correction,
 * decide_rule_change …) in run_tool, which only knows workspace (MCP) tools, so the call failed
 * with "not available in this support chat" and the lesson was never made. Unwrap such a call:
 * the direct tool's name and its args (run_tool's `args`, or the remaining top-level keys).
 * Returns null for a real workspace tool. find_tools / run_tool themselves never unwrap.
 */
export function unwrapDirectToolCall(
  args: Record<string, unknown>,
  directNames: Iterable<string>,
): { name: string; args: Record<string, unknown> } | null {
  const name = String(args?.name || '').trim();
  const direct = new Set(directNames);
  direct.delete('find_tools');
  direct.delete('run_tool');
  if (!name || !direct.has(name)) return null;
  if (args.args && typeof args.args === 'object' && !Array.isArray(args.args)) return { name, args: args.args as Record<string, unknown> };
  const { name: _n, args: _a, ...rest } = args;
  return { name, args: rest };
}

/**
 * What the support AI is told after propose_brain_correction. The group already got the real
 * result message (lesson made, AI training off, already known …); the model must not claim a
 * lesson was made when it was not.
 */
export function proposeCorrectionNote(outcome: unknown): string {
  const o = String(outcome || '');
  if (o === 'created' || o === 'blocked_by_authority')
    return 'The lesson message is already posted in the group (with who approves). Reply NO_REPLY or one short line; do not repeat it.';
  if (o === 'learning_off')
    return 'No lesson was made: AI training (learning v3) is switched off for this workspace, the correction is only saved. The group already got that message. Reply NO_REPLY; never say a lesson was posted or will be approved.';
  if (o === 'already_known' || o === 'already_pending' || o === 'already_rejected')
    return `No new lesson (${o.replace('_', ' ')}); the group already got that message. Reply NO_REPLY.`;
  return `The lesson could not be made (${o || 'failed'}); the group already got that message. Reply NO_REPLY; never say a lesson was posted.`;
}

// ── Duplicate escalations ─────────────────────────────────────────────────────────────────────

const TITLE_STOP_WORDS = new Set(
  'a an and are as at be but by for from get gets got has have in into is it its no not of on or some the their them then there this to up was when with new never any all only also just very after before does do did dont doesnt cant cannot'.split(' '),
);

/** Content words of an escalation title ("Signup leads get no welcome" → signup, lead, welcome). */
export function titleWords(title: string): Set<string> {
  const words = (title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !TITLE_STOP_WORDS.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
  return new Set(words);
}

/** 0..1 word overlap (Jaccard) of two escalation titles. */
export function titleSimilarity(a: string, b: string): number {
  const x = titleWords(a);
  const y = titleWords(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  return both / (x.size + y.size - both);
}

/** Titles this close are the same problem told twice (the support AI escalated again on a follow-up message). */
export const DUPLICATE_ESCALATION_SIMILARITY = 0.45;

/**
 * The open escalation the new one repeats, if any: same workspace, still open, and a close title.
 * Candidates come newest first; the closest match wins.
 */
export function findDuplicateEscalation<T extends { id: string; title: string }>(title: string, open: T[]): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const e of open) {
    const s = titleSimilarity(title, e.title);
    if (s >= DUPLICATE_ESCALATION_SIMILARITY && s > bestScore) {
      best = e;
      bestScore = s;
    }
  }
  return best;
}

/**
 * approve / reject only while the owners have not decided; done also while FixBot is on it
 * (approved / fixing), so the owners can stop FixBot when they handled it themselves.
 */
export function decisionAllowed(status: string, decision: 'approve' | 'reject' | 'done'): boolean {
  const open = ['researching', 'awaiting_approval'];
  return decision === 'done' ? [...open, 'approved', 'fixing'].includes(status) : open.includes(status);
}
