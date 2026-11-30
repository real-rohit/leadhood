/**
 * Bot review feed: a workspace's AI replies to customers, posted as cards in its WhatsApp support
 * group so the team can reply with the right answer. The support AI then turns that correction into
 * a rule review (edit / merge the rule that already covers it, conflict check, replay test) that an
 * owner approves with "yes" — never a direct rule change.
 */

export type BotReviewReason =
  | 'complaint'
  /** v3 (F3): the gate blocked the reply and nothing could be sent. */
  | 'gate_blocked'
  /** v3 (F3): the gate still blocked after the retry; code sent the safe form. */
  | 'safe_form'
  /** v3 (F3): the AI handed the chat to a person. */
  | 'handover'
  /** v3 (F3): the new brain failed on this turn and the old path answered. */
  | 'fallback'
  | 'new_chat'
  | 'photos'
  | 'rate';

/** Reasons that bypass the per-chat gap and get extra room per hour (complaints and gate blocks first). */
export const URGENT_REVIEW_REASONS: readonly BotReviewReason[] = ['complaint', 'gate_blocked', 'safe_form', 'fallback', 'handover'];

/** The customer pushed back on the bot ("galat", "ye nahi", "wrong photo"). */
const COMPLAINT_RE =
  /(\bgalat\b|\bglt\b|\bwrong\b|\bye\s+nahi\b|\byeh\s+nahi\b|\bnahi\s+chahiye\b|\bnot\s+this\b|\bnot\s+what\b|\bsamajh\s+nahi\b|\bsamjh\s+nahi\b|\bbekar\b|\bbakwas\b|\bmistake\b|\bmaine\s+(?:to\s+)?(?:kuch\s+)?aur\b|\bdusra\s+bheja\b|\bdoosra\s+bheja\b)/i;
/** A price in the reply. */
const RATE_RE = /(₹\s?\d|\brs\.?\s?\d|\b\d+\s?(?:\/|per\s+)(?:sq\.?\s?ft|sqft|sft)\b)/i;

export function botReviewReasons(o: { customerText: string | null; replyText: string; photoCount: number; firstAiReply: boolean }): BotReviewReason[] {
  const out: BotReviewReason[] = [];
  if (o.customerText && COMPLAINT_RE.test(o.customerText)) out.push('complaint');
  if (o.firstAiReply) out.push('new_chat');
  if (o.photoCount > 0) out.push('photos');
  if (RATE_RE.test(o.replyText)) out.push('rate');
  return out;
}

/** AI reply content is either plain text or JSON like {"message": "..."}. */
export function replyTextOf(content: string | null | undefined): string {
  const raw = String(content ?? '').trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.message === 'string') return parsed.message.trim();
      if (parsed && typeof parsed.text === 'string') return parsed.text.trim();
    } catch {
      /* plain text that starts with "{" */
    }
  }
  return raw;
}

/**
 * Who the customer is, so the team can open the chat: the full WhatsApp number (owner 2026-11-22:
 * the team must be able to call / find the customer), or the channel and name for Instagram /
 * Messenger chats, whose "phone" is only a platform id.
 */
export function customerLabel(name: string | null | undefined, phone: string | null | undefined, channel?: string | null): string {
  const n = String(name ?? '').trim().slice(0, 40);
  const ch = String(channel ?? 'whatsapp').toLowerCase();
  if (ch === 'instagram' || ch === 'messenger' || ch === 'facebook') {
    const label = ch === 'instagram' ? 'Instagram' : 'Messenger';
    return n ? `${n} (${label})` : `${label} customer`;
  }
  const digits = String(phone ?? '').replace(/\D/g, '');
  const num = digits.length >= 8 && digits.length <= 15 ? `+${digits}` : '';
  return [n, num].filter(Boolean).join(' ') || 'Customer';
}

/**
 * Links on the card so the team can check the whole chat (owner 2026-11-22): the chat in the
 * Leadhood Inbox (web, and the phone app opens the same link) and, for WhatsApp, a wa.me link.
 */
export function chatLinks(o: {
  appUrl: string;
  conversationId: string;
  phone: string | null | undefined;
  channel?: string | null;
  /** The chat's organization: web and app switch to it first (owner in several orgs, Ankit 2026-11-25). */
  organizationId?: string | null;
}): { chat: string; wa: string | null } {
  const base = String(o.appUrl || '').replace(/\/+$/, '');
  const org = String(o.organizationId ?? '').trim();
  const chat =
    `${base}/dashboard/inbox?conversation=${encodeURIComponent(o.conversationId)}` +
    (org ? `&org=${encodeURIComponent(org)}` : '');
  const ch = String(o.channel ?? 'whatsapp').toLowerCase();
  const digits = String(o.phone ?? '').replace(/\D/g, '');
  const wa = ch === 'whatsapp' && digits.length >= 8 && digits.length <= 15 ? `https://wa.me/${digits}` : null;
  return { chat, wa };
}

/** A photo / video the customer sent just before the AI reply (stored in Leadhood storage). */
export type CustomerMedia = { kind: 'image' | 'video'; storageKey: string | null; mimeType: string | null };

export function customerMediaOf(metadata: Record<string, any> | null | undefined): CustomerMedia | null {
  const m = metadata || {};
  const type = String(m.mediaType || '').toLowerCase();
  if (type !== 'image' && type !== 'video') return null;
  const key = typeof m.storageKey === 'string' && m.storageKey.trim() ? m.storageKey.trim() : null;
  return { kind: type, storageKey: key, mimeType: typeof m.mimeType === 'string' ? m.mimeType : null };
}

/**
 * The Indian calendar day (YYYY-MM-DD) a "send today's cards" request means: "today" / empty,
 * "yesterday", or an explicit date (not in the future, at most 30 days back). Null when invalid.
 */
export function onDemandDate(input: string | null | undefined, now: Date = new Date()): string | null {
  const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10);
  const raw = String(input ?? '').trim().toLowerCase();
  if (!raw || raw === 'today' || raw === 'aaj') return ist(now);
  if (raw === 'yesterday' || raw === 'kal') return ist(new Date(now.getTime() - 86400_000));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) return null;
  const today = ist(now);
  const oldest = ist(new Date(now.getTime() - 30 * 86400_000));
  return raw > today || raw < oldest ? null : raw;
}

export function clip(text: string | null | undefined, max: number): string {
  const t = String(text ?? '').replace(/\s+\n/g, '\n').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * Throttle: at most one card per chat per {chatGapHours} unless the customer complained, and at most
 * {perHour} cards per group per hour (complaints get a little extra room).
 */
export const BOT_REVIEW_LIMITS = { perHour: 10, complaintExtraPerHour: 10, chatGapHours: 3, maxPerTick: 6, photosPerCard: 4 } as const;

export function botReviewAllowed(o: {
  reasons: BotReviewReason[];
  postedThisHour: number;
  chatPostedRecently: boolean;
  /** A card with the bot's photos was already posted for this chat within the gap. */
  chatPhotosPostedRecently?: boolean;
  /** F3: the group's cards-per-hour setting (default 10). */
  perHour?: number;
}): boolean {
  if (!o.reasons.length) return false;
  const complaint = o.reasons.some((r) => URGENT_REVIEW_REASONS.includes(r));
  // The photos the bot sends usually come a reply or two after the "new customer" card; the owner
  // must still see them (2026-11-22, "photos show nahi ho rahe"), once per chat per gap.
  const firstPhotos = o.reasons.includes('photos') && !o.chatPhotosPostedRecently;
  if (o.chatPostedRecently && !complaint && !firstPhotos) return false;
  const perHour = o.perHour ?? BOT_REVIEW_LIMITS.perHour;
  const cap = perHour + (complaint ? (o.perHour ?? BOT_REVIEW_LIMITS.complaintExtraPerHour) : 0);
  return o.postedThisHour < cap;
}

/** What the support AI is told when a member replies to a card. */
export type BotReviewRef = {
  tenantOrgId: string;
  conversationId: string;
  messageId: string;
  customer: string;
  customerText: string;
  reply: string;
  photos: string[];
  /** F3: which engine wrote the reply ('v3' = chat brain v3; absent = old pipeline, as before). */
  engine?: 'v3' | 'old';
  /** F3: brain_v3_turns.id of a v3 reply. */
  turnRowId?: string | null;
  /** F3: the customer message the reply answered. */
  customerMessageId?: string | null;
  /** F3: the readable v3 turn lines the card showed (move, used, checks, hand-over). */
  v3Lines?: string[];
  /** F3: this ref belongs to the "what should it have said?" question: a reply is the right answer. */
  expect?: 'right_answer';
};

export function reviewRefLine(r: BotReviewRef): string {
  return [
    `replying to a BOT REVIEW card: the workspace AI's reply to customer ${r.customer}`,
    `(conversationId ${r.conversationId}, AI messageId ${r.messageId})`,
    `customer wrote: "${clip(r.customerText, 300)}"`,
    `AI replied: "${clip(r.reply, 500)}"`,
    r.photos.length ? `AI sent photos of: ${r.photos.slice(0, 5).join(', ')}` : '',
    r.engine === 'v3'
      ? `this reply came from the NEW chat brain (v3, brain_v3_turns ${r.turnRowId || '?'}); read its trace with get_ai_decision_trace {messageId}; a correction becomes a learning candidate through propose_brain_correction, never create_ai_rule_review${r.v3Lines?.length ? `; card showed: ${r.v3Lines.join(' | ')}` : ''}`
      : '',
  ]
    .filter(Boolean)
    .join('; ');
}

export function isUuidLike(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim());
}

// ───────────────────────────── Options (per supported workspace) ─────────────────────────────

/**
 * numbered = "reply 1 / 2 / 3" under the card (always works); poll = a WhatsApp poll after the card
 * (Evolution 2.3.7 sends polls to groups and decrypts the votes; see the F3 tracker block); buttons =
 * experimental (Evolution 2.3.7 sends them, but WhatsApp does not show buttons from WhatsApp Web
 * numbers today), always with the numbered line too.
 */
export const BOT_REVIEW_ACTION_FORMATS = ['numbered', 'poll', 'buttons'] as const;
export type BotReviewActionFormat = (typeof BOT_REVIEW_ACTION_FORMATS)[number];

/** Every reason a card can go out for (the per-group setting picks a subset). */
export const BOT_REVIEW_REASONS: readonly BotReviewReason[] = ['complaint', 'gate_blocked', 'safe_form', 'fallback', 'handover', 'new_chat', 'photos', 'rate'];

export type BotReviewOptions = {
  actionFormat: BotReviewActionFormat;
  /** One card a day with yesterday's new-AI numbers (only when the workspace had v3 turns). */
  dailySummary: boolean;
  /** Indian hour (0 – 23) the daily summary goes out. */
  dailySummaryHour: number;
  /** The picture of the chat on every card (owner 2026-11-25: one message never shows if a reply was right). */
  screenshot: boolean;
  /** Most messages on the picture, 6 – 30 (it reaches back to the customer's first message of the episode, at least 12). */
  screenshotMessages: number;
  /** "What the AI knew" box on the picture (customer file, handbook topics, products). */
  knowBox: boolean;
  /** Reasons that send a card (default all). */
  reasons: BotReviewReason[];
  /** Cards per hour per group, 1 – 60 (complaints and gate blocks get the same again on top). */
  perHour: number;
  /** Who may approve lessons from the group; both empty = the workspace's owners and admins. */
  approverUserIds: string[];
  approverPhones: string[];
};

export const DEFAULT_BOT_REVIEW_OPTIONS: BotReviewOptions = {
  actionFormat: 'numbered',
  dailySummary: true,
  dailySummaryHour: 9,
  screenshot: true,
  screenshotMessages: 20,
  knowBox: true,
  reasons: [...BOT_REVIEW_REASONS],
  perHour: 10,
  approverUserIds: [],
  approverPhones: [],
};

function intIn(v: unknown, min: number, max: number, dflt: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : dflt;
}

export function resolveBotReviewOptions(raw: unknown): BotReviewOptions {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const fmt = String(r.actionFormat ?? '');
  const d = DEFAULT_BOT_REVIEW_OPTIONS;
  const reasons = Array.isArray(r.reasons) ? [...new Set(r.reasons.map(String).filter((x) => (BOT_REVIEW_REASONS as readonly string[]).includes(x)))] : null;
  return {
    actionFormat: (BOT_REVIEW_ACTION_FORMATS as readonly string[]).includes(fmt) ? (fmt as BotReviewActionFormat) : d.actionFormat,
    dailySummary: typeof r.dailySummary === 'boolean' ? r.dailySummary : d.dailySummary,
    dailySummaryHour: intIn(r.dailySummaryHour, 0, 23, d.dailySummaryHour),
    screenshot: typeof r.screenshot === 'boolean' ? r.screenshot : d.screenshot,
    screenshotMessages: intIn(r.screenshotMessages, 6, 30, d.screenshotMessages),
    knowBox: typeof r.knowBox === 'boolean' ? r.knowBox : d.knowBox,
    reasons: (reasons ?? [...d.reasons]) as BotReviewReason[],
    perHour: intIn(r.perHour, 1, 60, d.perHour),
    approverUserIds: [...new Set((Array.isArray(r.approverUserIds) ? r.approverUserIds : []).filter(isUuidLike).map((x) => x.trim().toLowerCase()))].slice(0, 20),
    approverPhones: [
      ...new Set(
        (Array.isArray(r.approverPhones) ? r.approverPhones : []).map((x) => String(x ?? '').replace(/\D/g, '')).filter((x) => x.length >= 10 && x.length <= 15),
      ),
    ].slice(0, 20),
  };
}

/** `{ [supportedWorkspaceId]: options }`, only workspace ids, at most 50. */
export function resolveBotReviewWorkspaces(raw: unknown): Record<string, BotReviewOptions> {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: Record<string, BotReviewOptions> = {};
  for (const [k, v] of Object.entries(r)) {
    if (!isUuidLike(k) || Object.keys(out).length >= 50) continue;
    out[k.toLowerCase()] = resolveBotReviewOptions(v);
  }
  return out;
}

/** Merge one workspace's change by key (only the fields sent); `null` removes the workspace's row. */
export function mergeBotReviewWorkspace(
  current: Record<string, BotReviewOptions>,
  workspaceId: string,
  patch: Partial<BotReviewOptions> | null,
): Record<string, BotReviewOptions> {
  const id = workspaceId.toLowerCase();
  const next = { ...current };
  if (patch === null) {
    delete next[id];
    return next;
  }
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  next[id] = resolveBotReviewOptions({ ...(current[id] ?? DEFAULT_BOT_REVIEW_OPTIONS), ...defined });
  return resolveBotReviewWorkspaces(next);
}
