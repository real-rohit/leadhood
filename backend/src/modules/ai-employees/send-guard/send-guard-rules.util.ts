/**
 * The customer send guard's decision (plan §4 "Customer send guard"): one pure function over the
 * facts the service loads, so every boundary has a fast spec. Deny beats hold beats allow; the
 * first deny found is the reason. No Nest, no database, no clock (the facts carry `now`).
 */
import {
  textRef,
  type ActorKind,
  type CustomerSendCheck,
  type CustomerSendResult,
  type SendChannel,
  type SendRecipient,
  type TextRef,
} from '../contracts.js';
import {
  isCustomerOptOutMessage,
  isOptOutPause,
} from '../../ai/utils/customer-opt-out.util.js';
import {
  DEFAULT_SALES_GUARDS,
  runSalesGuards,
  type ToolProduct,
} from '../../ai/utils/sales-guards.util.js';
import { findBannedTerms } from '../../followups/utils/followup-rule-guard.util.js';
import { CUSTOMER_WAITING_GRACE_MINUTES } from '../../followups/utils/followup-contact-guard.util.js';
import { hasNotOnWhatsappLabel } from '../../followups/utils/not-on-whatsapp.util.js';
import { matchStopLabel } from '../../inbox/ai-stop-labels/ai-stop-labels.service.js';
import {
  inQuietHours,
  orgRecipientCap,
  type SendGuardSettings,
} from './send-guard-settings.util.js';
import {
  findPaymentDetails,
  findPublicReplyDetails,
  findUnbackedClaims,
  hasContactLine,
} from './send-guard-text.util.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Meta's customer-service window. A message exactly 24 h old has closed it. */
export const WINDOW_MS = 24 * HOUR;

/** The kinds the guard covers in full. `mcp_key` gets the D13 window check only. */
export const GUARDED_ACTOR_KINDS: readonly ActorKind[] = [
  'assistant',
  'webmcp',
  'dashboard',
  'ai_employee',
];

/** Channels that go out on a WhatsApp number. */
const WHATSAPP_CHANNELS: readonly SendChannel[] = [
  'whatsapp',
  'whatsapp_template',
  'followup',
  'vendor_outreach',
  'broadcast',
];
/** Channels bound by the 24 h window for free text. */
const WINDOW_CHANNELS: readonly SendChannel[] = [
  'whatsapp',
  'instagram',
  'messenger',
  'vendor_outreach',
];
/** Channels where a person or the bot may already be talking ("one voice"). */
const ONE_VOICE_CHANNELS: readonly SendChannel[] = [
  'whatsapp',
  'whatsapp_template',
  'instagram',
  'messenger',
  'vendor_outreach',
];
/** Scheduled or bulk channels: quiet hours are applied when they actually go out. */
const NO_QUIET_HOURS_CHANNELS: readonly SendChannel[] = [
  'followup',
  'broadcast',
];

export interface LeadFacts {
  id: string;
  name: string | null;
  tags: string[];
  source: string | null;
  email: string | null;
  customerData: Record<string, unknown> | null;
  deleted: boolean;
  /** leads.optin_status: null, 'none' (listed / scraped) or 'opted_out'. */
  optinStatus?: string | null;
}

export interface ConversationFacts {
  id: string;
  labels: string[];
  /** active | paused_by_system | paused_by_human */
  aiStatus: string;
  aiPauseReason: string | null;
  aiPausedBy: string | null;
  blocked: boolean;
  deleted: boolean;
  /** The chat's live channel, from its last customer message (whatsapp / instagram / messenger / email). */
  channel: string | null;
}

export interface MessageFacts {
  lastCustomerAt: Date | null;
  lastCustomerText: string | null;
  /** Last bot (sender `ai`) message. */
  lastBotAt: Date | null;
  /** Last team member message (sender `user`) and who sent it. */
  lastHumanAt: Date | null;
  lastHumanBy: string | null;
  /** Last non-internal message from our side (bot or team). */
  lastOutboundAt: Date | null;
  hasCustomerMessage: boolean;
}

export interface RecipientFacts {
  recipient: SendRecipient;
  lead: LeadFacts | null;
  conversation: ConversationFacts | null;
  messages: MessageFacts;
  /** Addresses stored on the lead and its customer record (lower case). */
  storedEmails: string[];
  vendor: { id: string; status: string } | null;
  /** Guarded AI sends to this lead / vendor already today (org day). */
  sentTodayLead: number;
  sentTodayVendor: number;
  /** The phone counted for the org recipient cap (last 10 digits), if any. */
  phoneKey: string | null;
  /** An intro (or any template) already went to this phone, ever. */
  introSent?: boolean;
}

export interface NumberFacts {
  /** The number picked (whatsapp_instances.id) or null when none is usable. */
  instanceId: string | null;
  provider: string | null;
  /** Label of the rejected number for the refusal text (name or phone). */
  rejectedLabel: string | null;
  /** True when the number asked for was not usable and another one was picked. */
  switched: boolean;
}

export interface SendFacts {
  now: Date;
  timeZone: string;
  settings: SendGuardSettings;
  stopLabels: string[];
  bannedTerms: string[];
  /** Live INR prices, with the owner's pricing floor where one is set (for the price floor). */
  products: ToolProduct[];
  /** Org rules and the active offer: a claim they contain is backed. */
  backedText: string;
  /** Follow-up policy: hours a team member's contact keeps the AI out of a chat. */
  agentContactPauseHours: number;
  /** Guarded AI sends by this actor today, and those of them on Evolution numbers. */
  actorSentToday: number;
  actorSentTodayEvolution: number;
  /** Unique business-initiated WhatsApp recipients of the org in the last 24 h. */
  orgRecipients24h: number;
  /** Recipient phone keys already in that count (they add nothing). */
  orgRecipientPhonesCounted: string[];
  number: NumberFacts | null;
  recipients: RecipientFacts[];
  /** The template asked for: its purpose tag and whether it carries an opt-out line. */
  template?: {
    purpose: string | null;
    hasOptOutLine: boolean;
    approved?: boolean;
  } | null;
  /** Leads of a broadcast that never opted in (scraped / listed, never wrote). */
  broadcastNotOptedIn?: number;
}

/** Template purpose of the one soft intro a scraped / listed contact may get. */
export const INTRO_TEMPLATE_PURPOSE = 'intro';

/**
 * The one soft WhatsApp intro to a contact that never opted in (owner decision 2026-11-10): a 1:1
 * approved template tagged `intro` with an opt-out line, to a contact nobody ever messaged and who
 * never got an intro. Everything else to such a contact waits until they reply.
 */
export function isAllowedIntro(
  input: Pick<CustomerSendCheck, 'channel' | 'templateId' | 'recipients'>,
  facts: Pick<SendFacts, 'template' | 'recipients'>,
  r: RecipientFacts,
): boolean {
  return (
    input.channel === 'whatsapp_template' &&
    !!input.templateId &&
    input.recipients.length === 1 &&
    facts.recipients.length === 1 &&
    facts.template?.purpose === INTRO_TEMPLATE_PURPOSE &&
    facts.template.approved !== false &&
    facts.template.hasOptOutLine &&
    !r.introSent &&
    !r.messages.lastOutboundAt
  );
}

/** Did this allowed check use the intro exception? (The service then claims the intro row.) */
export function isIntroSend(
  input: CustomerSendCheck,
  facts: SendFacts,
): boolean {
  const r = facts.recipients[0];
  return (
    !!r && isNotOptedIn(r.lead, r.messages) && isAllowedIntro(input, facts, r)
  );
}

const deny = (reason: TextRef): CustomerSendResult => ({
  outcome: 'deny',
  reason,
});
const hold = (reason: TextRef): CustomerSendResult => ({
  outcome: 'hold',
  reason,
});

const leadNameOf = (r: RecipientFacts) => r.lead?.name || 'this customer';
const ago = (now: Date, at: Date | null) =>
  at ? now.getTime() - at.getTime() : Infinity;

/** The chat's channel when the tool said only "whatsapp" (send_message answers any chat). */
export function effectiveChannel(
  channel: SendChannel,
  r: RecipientFacts | undefined,
): SendChannel {
  if (channel !== 'whatsapp' || !r?.conversation?.channel) return channel;
  const c = r.conversation.channel;
  return c === 'instagram' || c === 'messenger' || c === 'email' ? c : channel;
}

/** Scraped or listed leads (capture data sets, the Capture extension) never opted in to WhatsApp. */
export function isNotOptedIn(lead: LeadFacts | null, m: MessageFacts): boolean {
  if (!lead) return false;
  const listed =
    lead.optinStatus === 'none' ||
    lead.source === 'web_capture' ||
    lead.tags.some((t) => /^source:\s*\S/i.test(t));
  if (!listed) return false;
  // A reply lifts it; so does consent ticked on a logged call.
  if (m.hasCustomerMessage) return false;
  const consent = lead.customerData?.whatsappConsent;
  return !(consent === true || consent === 'yes' || consent === 'true');
}

export function isOptedOut(r: RecipientFacts, stopLabels: string[]): boolean {
  if (r.lead?.optinStatus === 'opted_out') return true;
  if (
    r.vendor &&
    (r.vendor.status === 'removed' || r.vendor.status === 'suggested_remove')
  )
    return true;
  const c = r.conversation;
  if (c && matchStopLabel(c.labels, stopLabels)) return true;
  if (c && c.aiStatus !== 'active' && isOptOutPause(c.aiPauseReason))
    return true;
  // The customer's latest message is STOP: never messaged again until they write something else.
  return (
    !!r.messages.lastCustomerText &&
    isCustomerOptOutMessage(r.messages.lastCustomerText)
  );
}

/** Window open: the customer wrote less than 24 h ago. */
export function windowOpen(m: MessageFacts, now: Date): boolean {
  return ago(now, m.lastCustomerAt) < WINDOW_MS;
}

/** "One voice": the reason another voice owns this chat right now, or null. */
export function oneVoiceIssue(
  r: RecipientFacts,
  facts: Pick<SendFacts, 'now' | 'settings' | 'agentContactPauseHours'>,
  actingHumanId: string | null,
): TextRef | null {
  const c = r.conversation;
  if (!c) return null;
  const name = leadNameOf(r);
  const m = r.messages;
  if (
    c.aiStatus === 'paused_by_human' &&
    (!actingHumanId || c.aiPausedBy !== actingHumanId)
  ) {
    return textRef('refusal.human_owns_chat', { leadName: name });
  }
  if (
    facts.agentContactPauseHours > 0 &&
    ago(facts.now, m.lastHumanAt) < facts.agentContactPauseHours * HOUR &&
    (!actingHumanId || m.lastHumanBy !== actingHumanId)
  ) {
    return textRef('refusal.human_owns_chat', { leadName: name });
  }
  if (c.aiStatus === 'paused_by_system')
    return textRef('refusal.chat_paused', { leadName: name });
  // The bot answered moments ago, or is about to answer a fresh customer message.
  if (
    ago(facts.now, m.lastBotAt) <
    facts.settings.botRecentReplyMinutes * MIN
  ) {
    return textRef('refusal.bot_mid_flow', { leadName: name });
  }
  const unanswered =
    !!m.lastCustomerAt &&
    (!m.lastOutboundAt ||
      m.lastOutboundAt.getTime() < m.lastCustomerAt.getTime());
  if (
    c.aiStatus === 'active' &&
    unanswered &&
    ago(facts.now, m.lastCustomerAt) < CUSTOMER_WAITING_GRACE_MINUTES * MIN
  ) {
    return textRef('refusal.bot_mid_flow', { leadName: name });
  }
  return null;
}

/** The member the call acts for, when a person is driving it (never for an AI employee). */
export function actingHuman(
  input: Pick<CustomerSendCheck, 'actorKind' | 'userId'>,
): string | null {
  return input.actorKind === 'ai_employee' ? null : (input.userId ?? null);
}

/** D13: MCP keys check only the 24 h window, and only when the org switch is on. */
export function decideMcpKey(
  input: CustomerSendCheck,
  facts: SendFacts,
): CustomerSendResult {
  // A contact that never opted in gets no WhatsApp from an MCP key (the intro goes from the CRM).
  for (const r of facts.recipients) {
    if (
      WHATSAPP_CHANNELS.includes(effectiveChannel(input.channel, r)) &&
      isNotOptedIn(r.lead, r.messages)
    ) {
      return deny(textRef('refusal.not_opted_in', { leadName: leadNameOf(r) }));
    }
  }
  if (!facts.settings.mcpKeyWindowCheck) return { outcome: 'allow' };
  for (const r of facts.recipients) {
    const channel = effectiveChannel(input.channel, r);
    if (!WINDOW_CHANNELS.includes(channel) || input.templateId) continue;
    if (!windowOpen(r.messages, facts.now)) {
      return deny(
        textRef('refusal.window_closed', { leadName: leadNameOf(r) }),
      );
    }
  }
  return { outcome: 'allow', instanceId: input.instanceId ?? null };
}

/**
 * The full guard for kinds `assistant`, `webmcp`, `dashboard` and `ai_employee`.
 * Order: per recipient denies → org-wide denies → holds → allow (with the number to use).
 */
export function decideSend(
  input: CustomerSendCheck,
  facts: SendFacts,
): CustomerSendResult {
  const s = facts.settings;
  const now = facts.now;
  const text = (input.text ?? '').trim();
  // Only an approved template goes out (no free text): the window and text checks do not apply.
  const templateOnly =
    input.channel === 'whatsapp_template' || (!!input.templateId && !text);
  const human = actingHuman(input);
  const notes: TextRef[] = [];
  let useTemplate = false;

  if (
    !facts.recipients.length &&
    !['social_reply', 'broadcast'].includes(input.channel)
  ) {
    return deny(textRef('refusal.out_of_scope'));
  }

  // A broadcast never reaches a contact that did not opt in (not even the intro).
  if (input.channel === 'broadcast' && (facts.broadcastNotOptedIn ?? 0) > 0) {
    return deny(
      textRef('refusal.not_opted_in', {
        leadName: `${facts.broadcastNotOptedIn} leads`,
      }),
    );
  }

  // ── Per recipient (a broadcast filters its own audience: opt-outs, tags, working hours) ──
  for (const r of input.channel === 'broadcast' ? [] : facts.recipients) {
    const channel = effectiveChannel(input.channel, r);
    const name = leadNameOf(r);
    const isWa = WHATSAPP_CHANNELS.includes(channel);
    if (!r.lead && !r.vendor && !(channel === 'email' && r.recipient.email)) {
      return deny(textRef('refusal.out_of_scope'));
    }
    if (r.lead?.deleted || r.conversation?.deleted)
      return deny(textRef('refusal.out_of_scope'));
    if (isOptedOut(r, facts.stopLabels))
      return deny(textRef('refusal.opted_out', { leadName: name }));
    if (r.conversation?.blocked)
      return deny(textRef('refusal.dont_disturb', { leadName: name }));

    if (isWa) {
      if (r.conversation && hasNotOnWhatsappLabel(r.conversation.labels)) {
        return deny(textRef('refusal.not_on_whatsapp', { leadName: name }));
      }
      if (
        isNotOptedIn(r.lead, r.messages) &&
        !isAllowedIntro(input, facts, r)
      ) {
        return deny(textRef('refusal.not_opted_in', { leadName: name }));
      }
    }

    if (ONE_VOICE_CHANNELS.includes(channel)) {
      const issue = oneVoiceIssue(r, facts, human);
      if (issue) return deny(issue);
    }

    if (
      WINDOW_CHANNELS.includes(channel) &&
      !templateOnly &&
      !windowOpen(r.messages, now)
    ) {
      const templatesOk =
        channel === 'whatsapp' &&
        !!input.templateId &&
        facts.number?.provider !== 'evolution';
      if (!templatesOk)
        return deny(textRef('refusal.window_closed', { leadName: name }));
      useTemplate = true;
    }

    if (channel === 'email') {
      const to = (r.recipient.email ?? r.lead?.email ?? '')
        .trim()
        .toLowerCase();
      if (!to || !r.storedEmails.includes(to))
        return deny(textRef('refusal.email_not_on_record'));
    }

    if (r.lead && r.sentTodayLead >= s.perLeadPerDay) {
      return deny(
        textRef('refusal.lead_cap', { leadName: name, limit: s.perLeadPerDay }),
      );
    }
    if (
      channel === 'vendor_outreach' &&
      r.vendor &&
      r.sentTodayVendor >= s.perVendorPerDay
    ) {
      return deny(
        textRef('refusal.lead_cap', {
          leadName: name,
          limit: s.perVendorPerDay,
        }),
      );
    }

    // A first message from the business names a person to reach (free text only).
    const firstContact = !r.messages.lastOutboundAt;
    if (
      firstContact &&
      !templateOnly &&
      text &&
      (channel === 'email' || channel === 'whatsapp') &&
      !hasContactLine(text)
    ) {
      return deny(textRef('refusal.first_contact_line', { leadName: name }));
    }
  }

  // Window closed with a template to fall back on: the template goes, the free text does not.
  const fromTemplate = templateOnly || useTemplate;

  // ── Actor caps ──
  if (input.channel !== 'broadcast') {
    if (facts.actorSentToday >= s.perEmployeePerDay) {
      return deny(
        textRef('refusal.daily_cap', {
          cap: 'messages',
          limit: s.perEmployeePerDay,
        }),
      );
    }
    if (
      facts.number?.provider === 'evolution' &&
      facts.actorSentTodayEvolution >= s.perEmployeePerDayEvolution
    ) {
      return deny(
        textRef('refusal.daily_cap', {
          cap: 'evolution_messages',
          limit: s.perEmployeePerDayEvolution,
        }),
      );
    }
  }

  // ── Text (free text only: an approved template's words were approved with it) ──
  let bindingClaim: string | null = null;
  if (text && !fromTemplate) {
    if (findPaymentDetails(text))
      return deny(textRef('refusal.payment_details'));
    const banned = findBannedTerms(text, facts.bannedTerms);
    if (banned.length)
      return deny(textRef('refusal.banned_words', { words: banned }));
    if (input.channel === 'social_reply' && findPublicReplyDetails(text)) {
      return deny(textRef('refusal.public_reply_details'));
    }
    const sales = runSalesGuards({
      reply: text,
      customerMessage: facts.recipients[0]?.messages.lastCustomerText ?? '',
      customerText: facts.recipients
        .map((r) => r.messages.lastCustomerText ?? '')
        .join('\n'),
      promptText: facts.backedText,
      toolContents: facts.products.length
        ? [JSON.stringify(facts.products)]
        : [],
      activeOfferText: facts.backedText,
      agentName: 'AI',
      companyName: 'the business',
      settings: {
        ...DEFAULT_SALES_GUARDS,
        priceFloor: 'enforce',
        bindingPhrase: 'enforce',
        identity: 'enforce',
      },
    });
    if (sales.some((h) => h.guard === 'priceFloor'))
      return deny(textRef('refusal.price_floor'));
    if (sales.some((h) => h.guard === 'identity'))
      return deny(textRef('refusal.ai_identity'));
    const binding = sales.find((h) => h.guard === 'bindingPhrase');
    if (binding)
      bindingClaim = (
        typeof binding.detail.phrase === 'string'
          ? binding.detail.phrase
          : binding.evidence
      ).slice(0, 80);
  }

  // ── Number (WhatsApp only) ──
  const waSend =
    facts.recipients.some((r) =>
      WHATSAPP_CHANNELS.includes(effectiveChannel(input.channel, r)),
    ) || input.channel === 'broadcast';
  if (waSend && input.channel !== 'followup') {
    if (!facts.number?.instanceId) {
      return deny(
        textRef('refusal.number_unhealthy', {
          number: facts.number?.rejectedLabel ?? 'WhatsApp',
        }),
      );
    }
    if (facts.number.switched) {
      notes.push(
        textRef('diary.number_switched', {
          number: facts.number.rejectedLabel ?? '',
        }),
      );
    }
  }

  // ── Org-wide unique recipients (business-initiated WhatsApp: templates and broadcasts) ──
  const businessInitiated = fromTemplate || input.channel === 'broadcast';
  if (businessInitiated && waSend) {
    const counted = new Set(facts.orgRecipientPhonesCounted);
    const fresh = new Set(
      facts.recipients
        .map((r) => r.phoneKey)
        .filter((p): p is string => !!p && !counted.has(p)),
    );
    // A broadcast's leads are not loaded one by one: every listed lead counts (an upper bound).
    const added =
      input.channel === 'broadcast' ? input.recipients.length : fresh.size;
    const cap = orgRecipientCap(s);
    if (facts.orgRecipients24h + added > cap) {
      return deny(textRef('refusal.org_recipient_cap', { limit: cap }));
    }
  }

  // ── Quiet hours ──
  if (
    !NO_QUIET_HOURS_CHANNELS.includes(input.channel) &&
    inQuietHours(now, facts.timeZone, s.quietHours)
  ) {
    const recent = s.quietHoursRecentCustomerMinutes * MIN;
    const allJustWrote =
      facts.recipients.length > 0 &&
      facts.recipients.every(
        (r) => ago(now, r.messages.lastCustomerAt) < recent,
      );
    if (!allJustWrote) {
      return deny(
        textRef('refusal.quiet_hours', {
          from: s.quietHours.from,
          to: s.quietHours.to,
        }),
      );
    }
    if (!input.approvedHoldId) {
      const r = facts.recipients[0];
      const minutes = Math.max(
        0,
        Math.floor(ago(now, r.messages.lastCustomerAt) / MIN),
      );
      return hold(
        textRef('hold.recent_customer_reply', {
          leadName: leadNameOf(r),
          minutes,
        }),
      );
    }
  }

  // ── Holds ──
  if (!input.approvedHoldId) {
    if (input.tainted && text && !fromTemplate) {
      return hold(
        textRef('hold.free_text', {
          leadName: facts.recipients[0] ? leadNameOf(facts.recipients[0]) : '',
        }),
      );
    }
    if (text && !fromTemplate) {
      const claim =
        findUnbackedClaims(text, { backedText: facts.backedText })[0]?.phrase ??
        bindingClaim;
      if (claim) return hold(textRef('hold.promise_claim', { claim }));
    }
  }

  return {
    outcome: 'allow',
    instanceId: facts.number?.instanceId ?? input.instanceId ?? null,
    ...(useTemplate ? { useTemplate: true } : {}),
    ...(notes.length ? { notes } : {}),
  };
}

/** Combine several checks of one tool call: deny > hold > allow (notes and template hint merged). */
export function combineSendResults(
  results: CustomerSendResult[],
): CustomerSendResult {
  const denied = results.find((r) => r.outcome === 'deny');
  if (denied) return denied;
  const held = results.find((r) => r.outcome === 'hold');
  if (held) return held;
  const notes = results.flatMap((r) =>
    r.outcome === 'allow' ? (r.notes ?? []) : [],
  );
  const instanceId =
    results
      .map((r) => (r.outcome === 'allow' ? r.instanceId : null))
      .find(Boolean) ?? null;
  const useTemplate = results.some(
    (r) => r.outcome === 'allow' && r.useTemplate,
  );
  return {
    outcome: 'allow',
    instanceId,
    ...(useTemplate ? { useTemplate: true } : {}),
    ...(notes.length ? { notes } : {}),
  };
}
