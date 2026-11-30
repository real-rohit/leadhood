/**
 * Group actions: per WhatsApp group, what the AI does with messages —
 * create a product on EasyStone, fill an operations form, or turn voice notes / texts into
 * assigned tasks (create_task), save call recordings (save_call_recording), or add a vendor's
 * products and photos to the vendor library (vendor_intake) — and whose messages
 * it listens to.
 * Stored in whatsapp_groups.action_config. Pure functions.
 */
import { isAppLanguage, type AppLanguage } from '../../../shared/i18n/app-languages.js';
import { resolveBotReviewOptions, type BotReviewOptions } from '../../support-desk/bot-review.util.js';

export type GroupActionType =
  | 'none'
  | 'create_product'
  | 'fill_form'
  | 'create_task'
  | 'save_call_recording'
  | 'make_packing_list'
  /** Vendor suite: a team member posts a vendor's photos, products and phone → vendor library. */
  | 'vendor_intake'
  /**
   * Morning EM meeting: the daily EM report is read here and typed messages show a member's EM or
   * change the EM setup (changes only from an owner / admin). See morning-em-group.service.ts.
   */
  | 'em_meeting'
  /**
   * Leadhood workspace only: a support group for one tenant workspace (supportOrgId). Its AI answers
   * the tenant's people with that workspace's tools; a needed code change goes to the owners.
   */
  | 'provide_support'
  /**
   * F3 Bot review: cards of this workspace's own AI replies to customers are posted here; members
   * reply 1 / 2 / 3 (or vote) to mark them. Options in `botReview`. Owner / admin sets it.
   */
  | 'bot_review';
export type GroupActionMode = 'confirm' | 'auto';
export type GroupPackPiLink = 'none' | 'optional' | 'required';

export type GroupMemberPower = 'start' | 'update';

/**
 * can: start = may start new items (a fill_form entry); update = may move an open item's step
 * forward (itemUpdates). Missing = both (older saved lists).
 */
export type GroupAllowedMember = { jid?: string; phone?: string; name?: string; can?: GroupMemberPower[] };

/** Move open chain items forward from this group's messages (alongside `type`). */
export type GroupItemUpdates = {
  enabled: boolean;
  /** Chains this group may update (1–10). */
  templateIds: string[];
  /** confirm = the bot posts what it read and waits for OK; auto = saves when complete. */
  mode: GroupActionMode;
  /** Owner / admin / the chain's PCs may close someone else's step. */
  allowOnBehalf: boolean;
};

export type GroupActionConfig = {
  type: GroupActionType;
  itemUpdates: GroupItemUpdates;
  /** Operations form to fill (type fill_form). */
  formId: string | null;
  /**
   * fill_form: more forms the same group fills (max MAX_EXTRA_FORMS). Every post is read once per
   * form; a form the post has no data for is skipped quietly, so one register photo can fill
   * several forms (e.g. the fibre and the resin chemicals of a block).
   */
  extraFormIds: string[];
  /** make_packing_list: the packing list format the rows go into (null = the org's first active one). */
  templateId: string | null;
  /**
   * make_packing_list: link to a PI. none (default; the customer phone links it to a lead) = never; optional = when the
   * message names a PI number; required = ask in the group until a PI number is given.
   */
  packPiLink: GroupPackPiLink;
  /** make_packing_list: make the PDF right away and post it back in the group. */
  packSendPdf: boolean;
  /** make_packing_list: also post a CSV file (Excel) of the list in the group. */
  packSendCsv: boolean;
  /** Gemini model that reads the photos of make_packing_list and fill_form groups (null = the org's photo model). */
  packModel: string | null;
  /** confirm = bot shows a summary and waits for ✅; auto = save when complete. */
  mode: GroupActionMode;
  /**
   * Only these members' messages are read and answered (max MAX_ALLOWED_MEMBERS). Empty = nobody,
   * unless listenToAll is on.
   */
  allowedMembers: GroupAllowedMember[];
  /**
   * Read every member of the group (people who join later too), no list needed. A listed member
   * keeps the rights set on the list (e.g. update-only); everyone else may start and update.
   */
  listenToAll: boolean;
  /**
   * vendor_intake only: the person who posts is the vendor (open market group). Their own WhatsApp
   * number is the vendor phone unless another vendor number is written in the post.
   */
  senderIsVendor: boolean;
  /** Seconds of quiet after a member's last message before the AI reads the draft (photos often follow). */
  waitSeconds: number;
  /** Extra hints for the AI in this group ("rate per sqft hota hai", "gaadi no hamesha RJ…"). */
  instructions: string;
  /** Explicit manager-approved vocabulary; never learned automatically from messages. */
  aliases: Array<{ term: string; meaning: string }>;
  /**
   * The bot's own messages about entries are one line: no edit hints, no upload progress, missing
   * fields named without option lists. false = the older detailed messages (e.g. for new staff).
   */
  shortMessages: boolean;
  /**
   * fill_form: after an entry is saved (or an earlier entry with the same unique answer, e.g. the
   * block number, is filled further), the bot names the questions still empty, so they can be sent
   * later with that block number.
   */
  reportMissing: boolean;
  /**
   * fill_form: after saving (or filling an earlier entry) the bot shows every saved answer, one per
   * line, so the sender can check it and reply with a correction. Default off.
   */
  showAnswers: boolean;
  /**
   * fill_form: questions that name the same entry when the form has no unique question, e.g.
   * ["block_no", "market_block_no"]: the first one a post answers is matched against earlier
   * entries, and a match fills / corrects that entry instead of making a new one. Max 3.
   */
  sameEntryKeys: string[];
  /**
   * Shadow mode: the agent reads the group and saves entries on its own, but never posts in the
   * group (no confirmations, questions, progress or files). Runs as mode auto (the saved mode
   * comes back when it is switched off). Default off.
   */
  silent: boolean;
  /** Language of the bot's own replies in this group; null = the org default (Task Engine language). */
  replyLanguage: AppLanguage | null;
  /**
   * create_task: who gets a task when the message names nobody (e.g. the office coordinator).
   * null = the sender. Must be a member of the organization (checked when the task is made).
   */
  defaultAssigneeUserId: string | null;
  /**
   * create_task: people who get every task made in this group on WhatsApp too (e.g. the manager who
   * gets the team's work done), with who does it and by when, and the same reminders as the doer.
   * Max MAX_ALSO_TELL. Members of the organization (others are skipped when sending).
   */
  alsoTellUserIds: string[];
  /** create_task: WhatsApp reminder to the doer (and alsoTell) this many minutes before the due time. 0 = off. */
  remindBeforeMinutes: number;
  /** create_task: after the due time, a WhatsApp reminder every this many hours while still open. 0 = off. */
  remindLateEveryHours: number;
  /** create_task: work with no date, a WhatsApp reminder every this many days while still open. 0 = off. */
  remindNoDateEveryDays: number;
  /** provide_support: the workspace this group supports (may be the Leadhood workspace itself). */
  supportOrgId: string | null;
  /** bot_review: card format, reasons, cards per hour, chat picture, daily summary, approvers. */
  botReview: BotReviewOptions | null;
};

export const MAX_INSTRUCTIONS_LENGTH = 2000;

/** Most people a create_task group also tells about each task. */
export const MAX_ALSO_TELL = 5;

/** Most extra forms one fill_form group fills besides its main form. */
export const MAX_EXTRA_FORMS = 4;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Most members a group's allowlist holds; bigger groups use listenToAll. */
export const MAX_ALLOWED_MEMBERS = 100;

export const MIN_WAIT_SECONDS = 10;
export const MAX_WAIT_SECONDS = 300;

export const DEFAULT_GROUP_ACTION: GroupActionConfig = {
  type: 'none',
  itemUpdates: { enabled: false, templateIds: [], mode: 'auto', allowOnBehalf: true },
  formId: null,
  extraFormIds: [],
  templateId: null,
  packPiLink: 'none',
  packSendPdf: true,
  packSendCsv: false,
  packModel: null,
  mode: 'confirm',
  allowedMembers: [],
  listenToAll: false,
  senderIsVendor: false,
  waitSeconds: 40,
  instructions: '',
  aliases: [],
  shortMessages: true,
  reportMissing: false,
  showAnswers: false,
  sameEntryKeys: [],
  silent: false,
  replyLanguage: null,
  defaultAssigneeUserId: null,
  alsoTellUserIds: [],
  remindBeforeMinutes: 60,
  remindLateEveryHours: 24,
  remindNoDateEveryDays: 2,
  supportOrgId: null,
  botReview: null,
};

/** Last 10 digits — the same person shows up as 91XXXXXXXXXX, +91…, 0… or in a JID. */
export function phoneKey(raw: string | null | undefined): string {
  const digits = String(raw || '').split('@')[0].replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function resolveGroupActionConfig(raw: unknown): GroupActionConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const type: GroupActionType =
    r.type === 'create_product' ||
    r.type === 'fill_form' ||
    r.type === 'create_task' ||
    r.type === 'save_call_recording' ||
    r.type === 'make_packing_list' ||
    r.type === 'vendor_intake' ||
    r.type === 'em_meeting' ||
    r.type === 'provide_support' ||
    r.type === 'bot_review'
      ? r.type
      : 'none';
  const supportOrgId =
    type === 'provide_support' && typeof r.supportOrgId === 'string' && UUID_RE.test(r.supportOrgId.trim())
      ? r.supportOrgId.trim().toLowerCase()
      : null;
  const formId = typeof r.formId === 'string' && r.formId.trim() ? r.formId.trim() : null;
  const members: GroupAllowedMember[] = [];
  const seen = new Set<string>();
  for (const m of Array.isArray(r.allowedMembers) ? r.allowedMembers : []) {
    if (!m || typeof m !== 'object') continue;
    const o = m as Record<string, unknown>;
    const jid = typeof o.jid === 'string' ? o.jid.trim().toLowerCase() : '';
    // A LID's digits are not a phone number: take the phone from `phone`, or from a non-LID jid.
    const phone = phoneKey(
      typeof o.phone === 'string' && o.phone.trim() ? o.phone : jid.endsWith('@lid') ? '' : jid,
    );
    const key = phone || jid;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    members.push({
      ...(jid ? { jid } : {}),
      ...(phone ? { phone } : {}),
      ...(typeof o.name === 'string' && o.name.trim() ? { name: o.name.trim().slice(0, 120) } : {}),
      ...(Array.isArray(o.can)
        ? { can: [...new Set(o.can.filter((c): c is GroupMemberPower => c === 'start' || c === 'update'))] }
        : {}),
    });
    if (members.length >= MAX_ALLOWED_MEMBERS) break;
  }
  const iu = (r.itemUpdates && typeof r.itemUpdates === 'object' ? r.itemUpdates : {}) as Record<string, unknown>;
  const templateIds = [
    ...new Set(
      (Array.isArray(iu.templateIds) ? iu.templateIds : [])
        .filter((x): x is string => typeof x === 'string' && UUID_RE.test(x.trim()))
        .map((x) => x.trim()),
    ),
  ].slice(0, 10);
  const silent = r.silent === true;
  return {
    itemUpdates: {
      enabled: iu.enabled === true && templateIds.length > 0,
      templateIds,
      mode: iu.mode === 'confirm' ? 'confirm' : 'auto',
      allowOnBehalf: iu.allowOnBehalf !== false,
    },
    type: (type === 'fill_form' && !formId) || (type === 'provide_support' && !supportOrgId) ? 'none' : type,
    supportOrgId,
    botReview: type === 'bot_review' ? resolveBotReviewOptions(r.botReview) : null,
    formId: type === 'fill_form' ? formId : null,
    extraFormIds:
      type === 'fill_form' && formId
        ? [
            ...new Set(
              (Array.isArray(r.extraFormIds) ? r.extraFormIds : [])
                .filter((x): x is string => typeof x === 'string' && UUID_RE.test(x.trim()))
                .map((x) => x.trim().toLowerCase())
                .filter((x) => x !== formId.toLowerCase()),
            ),
          ].slice(0, MAX_EXTRA_FORMS)
        : [],
    templateId:
      type === 'make_packing_list' && typeof r.templateId === 'string' && UUID_RE.test(r.templateId.trim())
        ? r.templateId.trim()
        : null,
    packPiLink: r.packPiLink === 'optional' || r.packPiLink === 'required' ? r.packPiLink : 'none',
    packSendPdf: r.packSendPdf !== false,
    packSendCsv: r.packSendCsv === true,
    packModel:
      typeof r.packModel === 'string' && /^gemini-[\w.-]{1,60}$/.test(r.packModel.trim()) && !/embedding|transcribe|tts|image/i.test(r.packModel)
        ? r.packModel.trim()
        : null,
    mode: r.mode === 'auto' ? 'auto' : 'confirm',
    allowedMembers: members,
    // A support group answers everyone in it (the tenant's owner and staff join over time).
    // Support and bot review groups hear everyone in them (each action is checked against the members).
    listenToAll: r.listenToAll === true || (type === 'provide_support' && !!supportOrgId) || type === 'bot_review',
    senderIsVendor: type === 'vendor_intake' && r.senderIsVendor === true,
    waitSeconds: clampWait(r.waitSeconds),
    aliases: normalizeGroupAliases(r.aliases),
    shortMessages: r.shortMessages !== false,
    reportMissing: type === 'fill_form' && r.reportMissing === true,
    showAnswers: type === 'fill_form' && (r.showAnswers === true || r.showAnswers === 'true'),
    sameEntryKeys: type === 'fill_form' ? cleanEntryKeys(r.sameEntryKeys) : [],
    silent,
    replyLanguage:
      isAppLanguage(r.replyLanguage) ? r.replyLanguage : null,
    instructions:
      typeof r.instructions === 'string' ? r.instructions.trim().slice(0, MAX_INSTRUCTIONS_LENGTH) : '',
    defaultAssigneeUserId:
      typeof r.defaultAssigneeUserId === 'string' && UUID_RE.test(r.defaultAssigneeUserId.trim())
        ? r.defaultAssigneeUserId.trim()
        : null,
    alsoTellUserIds:
      type === 'create_task'
        ? [
            ...new Set(
              (Array.isArray(r.alsoTellUserIds) ? r.alsoTellUserIds : [])
                .filter((x): x is string => typeof x === 'string' && UUID_RE.test(x.trim()))
                .map((x) => x.trim().toLowerCase()),
            ),
          ].slice(0, MAX_ALSO_TELL)
        : [],
    remindBeforeMinutes: clampInt(r.remindBeforeMinutes, 0, 24 * 60, DEFAULT_GROUP_ACTION.remindBeforeMinutes),
    remindLateEveryHours: clampInt(r.remindLateEveryHours, 0, 7 * 24, DEFAULT_GROUP_ACTION.remindLateEveryHours),
    remindNoDateEveryDays: clampInt(r.remindNoDateEveryDays, 0, 30, DEFAULT_GROUP_ACTION.remindNoDateEveryDays),
  };
}

/** A whole number in [min, max]; missing or not a number = the default. */
function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Form question keys (a list, or text like '["a","b"]' / "a, b" from a client with an old tool list). */
function cleanEntryKeys(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = raw.split(',');
    }
  }
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list
        .map((k) => (typeof k === 'string' ? k.trim() : ''))
        .filter((k) => /^[A-Za-z0-9_]{1,64}$/.test(k)),
    ),
  ].slice(0, 3);
}

function clampWait(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_GROUP_ACTION.waitSeconds;
  return Math.min(MAX_WAIT_SECONDS, Math.max(MIN_WAIT_SECONDS, Math.round(n)));
}

/**
 * Does a message sent from the group's own connected number count as group data?
 * Only photos / files / videos in a Fill Form group: the phone owner posts bills there too, and the bot
 * itself only ever sends text into those groups, so its own replies are never read back as an entry.
 */
export function ownNumberPostCounts(actionType: string | null | undefined, messageType: string): boolean {
  // Support groups: a teammate types on the group number's phone; the support worker tells them from bot posts.
  if (actionType === 'provide_support') return true;
  // EM meeting groups: the owner often types on the group number's own phone. The EM service tells
  // those messages from its own replies (it remembers what it sent).
  if (actionType === 'em_meeting') return messageType === 'text' || messageType === 'audio';
  return actionType === 'fill_form' && (messageType === 'image' || messageType === 'document' || messageType === 'video');
}

/** Is this sender on the group's allowlist? Matches by phone (last 10 digits) or exact JID. */
export function isAllowedGroupSender(
  config: GroupActionConfig,
  sender: { jid?: string | null; phone?: string | null },
): boolean {
  if (config.type === 'none' && !config.itemUpdates?.enabled) return false;
  if (config.listenToAll) return true;
  if (config.allowedMembers.length === 0) return false;
  return !!findGroupMember(config, sender);
}

/**
 * May this sender start / update? A listed member keeps its own rights (memberCan); an unlisted
 * sender gets both only when the group listens to everyone.
 */
export function senderCan(
  config: GroupActionConfig,
  member: GroupAllowedMember | null,
  power: GroupMemberPower,
): boolean {
  if (member) return memberCan(member, power);
  return config.listenToAll === true;
}

export function findGroupMember(
  config: GroupActionConfig,
  sender: { jid?: string | null; phone?: string | null },
): GroupAllowedMember | null {
  const jid = String(sender.jid || '').trim().toLowerCase();
  // A LID's digits are not a phone number: never match a member's phone by them.
  const phone = phoneKey(sender.phone || (jid.endsWith('@lid') ? '' : jid));
  return config.allowedMembers.find((m) => (phone && m.phone === phone) || (jid && m.jid === jid)) ?? null;
}

/** May this member start new items / update open ones? A list without `can` = both. */
export function memberCan(member: GroupAllowedMember | null, power: GroupMemberPower): boolean {
  if (!member) return false;
  return !member.can || member.can.includes(power);
}

export function normalizeGroupAliases(raw: unknown): Array<{ term: string; meaning: string }> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((a) => {
    if (!a || typeof a.term !== 'string' || typeof a.meaning !== 'string') return [];
    const term = a.term.trim().slice(0, 80);
    const meaning = a.meaning.trim().slice(0, 200);
    if (!term || !meaning || seen.has(term.toLocaleLowerCase())) return [];
    seen.add(term.toLocaleLowerCase());
    return [{ term, meaning }];
  }).slice(0, 50);
}
