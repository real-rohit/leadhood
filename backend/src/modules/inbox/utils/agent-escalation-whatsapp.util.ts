import {
  EscalationCategory,
  ESCALATION_CATEGORY_LABELS,
} from '../../ai/constants/escalation-category.js';
import type { HumanDiagnosis } from '../../ai/constants/escalation-category.js';

export interface AgentWhatsAppMessageContext {
  leadName: string;
  humanDiagnosis?: HumanDiagnosis | null;
  escalationCategory?: EscalationCategory | null;
  pauseReason?: string | null;
  pausedAt?: Date | null;
  lastCustomerMessage?: string | null;
  lastCustomerMessageAt?: Date | null;
  recentChatLines?: string[];
  labeledSummary?: { label: string; value: string }[];
  /** The lead's Lead Fields by meaning (name/phone by column, the rest by role) — preferred. */
  leadDetails?: {
    name?: string | null;
    phone?: string | null;
    city?: string | null;
    timeline?: string | null;
    quantity?: string | null;
    budget?: string | null;
  } | null;
  stageName?: string | null;
  agentName?: string | null;
  actionCardUrl: string;
  waMeUrl?: string | null;
  inboxDeepLink?: string | null;
  channel?: string | null;
  channelName?: string | null;
  /**
   * AI Agent handoff brief (spec §3.9): the two-line brief inside this card — the model brief when
   * the task already has one, else rule-only (last customer message + a fixed instruction).
   */
  brief?: {
    customerSaid?: string | null;
    agentShould?: string | null;
    suggestedReply?: string | null;
  } | null;
  /** Opens the chat with the AI panel / sheet (only for members with the AI Agent on). */
  agentDeepLink?: string | null;
}

/** Trim a brief line for WhatsApp. */
function briefLine(v: string | null | undefined, max: number): string | null {
  const t = String(v || '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** The brief block lines (empty when there is nothing to say). Exported for the spec. */
export function agentBriefLines(ctx: Pick<AgentWhatsAppMessageContext, 'brief'>): string[] {
  const b = ctx.brief;
  if (!b) return [];
  const said = briefLine(b.customerSaid, 200);
  const should = briefLine(b.agentShould, 160);
  const reply = briefLine(b.suggestedReply, 300);
  if (!said && !should && !reply) return [];
  const lines: string[] = ['', '*AI brief:*'];
  if (said) lines.push(`Customer said: ${said}`);
  if (should) lines.push(`You should: ${should}`);
  if (reply) lines.push(`Suggested reply: ${reply}`);
  return lines;
}

export interface AgentFollowUpWhatsAppContext {
  leadName: string;
  newCustomerMessage: string;
  oneLineEscalationReason: string;
  actionCardUrl: string;
  waMeUrl?: string | null;
  channel?: string | null;
  channelName?: string | null;
}

/** Human-friendly channel label used across agent notifications. */
export function channelLabel(channel?: string | null): string {
  switch ((channel || 'whatsapp').toLowerCase()) {
    case 'instagram':
      return 'Instagram';
    case 'messenger':
      return 'Messenger';
    default:
      return 'WhatsApp';
  }
}

/** True only for WhatsApp, where a wa.me personal-number reply link is valid. */
function isWhatsApp(channel?: string | null): boolean {
  return (channel || 'whatsapp').toLowerCase() === 'whatsapp';
}

function sourceLine(
  channel?: string | null,
  channelName?: string | null,
): string {
  const label = channelLabel(channel);
  const emoji =
    label === 'Instagram' ? '📸' : label === 'Messenger' ? '💬' : '🟢';
  return channelName
    ? `${emoji} Source: ${label} — ${channelName}`
    : `${emoji} Source: ${label}`;
}

const AGENT_WHY_ESCALATED: Partial<Record<EscalationCategory, string>> = {
  stall:
    'System could not continue the conversation flow — please reply manually while process is fixed',
  max_retries:
    'AI could not collect required information — customer needs your help',
  llm: 'AI flagged this for human review',
  angry: 'Customer appears frustrated — needs human attention',
  handoff: 'Customer asked to speak with a human',
  manual: 'AI was paused — customer may be waiting for a reply',
};

export function formatHumanDuration(from: Date | null | undefined): string {
  if (!from) return 'just now';
  const ms = Date.now() - from.getTime();
  if (ms < 60_000) return 'less than a minute';
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

function categoryLabel(category?: EscalationCategory | null): string {
  if (!category) return 'Needs attention';
  return ESCALATION_CATEGORY_LABELS[category] || 'Needs attention';
}

function appendCloseLeadFooter(lines: string[]): string {
  lines.push(
    '',
    '━━ CLOSE LEAD (when done) ━━',
    'Deal closed → Action Card → stage Won (stops follow-ups)',
    'Lead dead → Action Card → stage Lost (stops follow-ups)',
  );
  return lines.join('\n');
}

function normalizeLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function pickSummaryValue(
  rows: { label: string; value: string }[] | undefined,
  keywords: string[],
): string | null {
  if (!rows?.length) return null;
  const hit = rows.find((row) => {
    const norm = normalizeLabel(row.label);
    return keywords.some((k) => norm.includes(k));
  });
  return hit?.value?.trim() || null;
}

function trimValue(value: string | null | undefined, max = 70): string {
  if (!value) return 'Not captured';
  const clean = value.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Not captured';
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function whyEscalated(ctx: AgentWhatsAppMessageContext): string {
  if (ctx.humanDiagnosis?.detail) return ctx.humanDiagnosis.detail;
  if (ctx.escalationCategory && AGENT_WHY_ESCALATED[ctx.escalationCategory]) {
    const base = AGENT_WHY_ESCALATED[ctx.escalationCategory]!;
    if (
      ctx.escalationCategory === 'llm' &&
      ctx.pauseReason &&
      !ctx.pauseReason.toLowerCase().includes('escalation detected')
    ) {
      return `${base}: ${ctx.pauseReason}`;
    }
    return base;
  }
  return ctx.pauseReason || 'Customer needs a human reply';
}

export function buildAgentEscalationWhatsAppPayload(
  ctx: AgentWhatsAppMessageContext,
): string {
  const cat = ctx.humanDiagnosis?.category || ctx.escalationCategory;
  const d = ctx.leadDetails || {};
  const fullName =
    d.name ||
    pickSummaryValue(ctx.labeledSummary, [
      'full name',
      'name',
      'contact name',
    ]) || (ctx.leadName && ctx.leadName !== 'Lead' ? ctx.leadName : null);
  const contactNumber =
    d.phone ||
    pickSummaryValue(ctx.labeledSummary, [
      'phone',
      'mobile',
      'contact number',
    ]) || (ctx.waMeUrl ? ctx.waMeUrl.replace('https://wa.me/', '+') : null);
  const city = d.city || pickSummaryValue(ctx.labeledSummary, [
    'city',
    'location',
    'customer city',
  ]);
  const timeline = d.timeline || pickSummaryValue(ctx.labeledSummary, [
    'timeline',
    'when',
    'buy',
    'finalise',
    'finalize',
    'how soon',
  ]);
  const quantityOrBudget =
    [d.quantity, d.budget].filter(Boolean).join(' · ') ||
    pickSummaryValue(ctx.labeledSummary, [
    'sq ft',
    'square feet',
    'quantity',
    'requirement',
    'budget',
  ]);

  const lines: string[] = [
    `🚨 *Leadhood Escalation*`,
    sourceLine(ctx.channel, ctx.channelName),
    `Reason: ${trimValue(whyEscalated(ctx), 95)}`,
    ...agentBriefLines(ctx),
    '',
    '*Quick lead details:*',
    `1. Full Name: ${trimValue(fullName)}`,
    `2. Contact Number: ${trimValue(contactNumber)}`,
    `3. City: ${trimValue(city)}`,
    `4. Timeline: ${trimValue(timeline)}`,
    `5. Quantity/Budget: ${trimValue(quantityOrBudget)}`,
    '',
    'Action Card:',
    ctx.actionCardUrl,
  ];

  if (ctx.waMeUrl) {
    lines.push('', 'WhatsApp quick reply:', ctx.waMeUrl);
  }

  if (ctx.agentDeepLink) {
    lines.push('', 'Open with AI:', ctx.agentDeepLink);
  }

  if (ctx.inboxDeepLink) {
    lines.push('', 'Leadhood Inbox (desktop):', ctx.inboxDeepLink);
  }

  return lines.join('\n');
}

export function buildAgentFollowUpWhatsAppPayload(
  ctx: AgentFollowUpWhatsAppContext,
): string {
  const lines = [
    `💬 *${ctx.leadName}* replied (AI still paused)`,
    sourceLine(ctx.channel, ctx.channelName),
    '',
    `"${ctx.newCustomerMessage}"`,
    '',
    `Previous issue: ${ctx.oneLineEscalationReason}`,
    '',
    'Reply (company):',
    ctx.actionCardUrl,
  ];
  if (isWhatsApp(ctx.channel) && ctx.waMeUrl) {
    lines.push('', 'Personal:', ctx.waMeUrl);
  } else if (!isWhatsApp(ctx.channel)) {
    lines.push(
      '',
      `(${channelLabel(ctx.channel)} lead — reply via Action Card / Inbox only)`,
    );
    if (ctx.waMeUrl) {
      lines.push('Cross-channel text (personal):', ctx.waMeUrl);
    }
  }
  return appendCloseLeadFooter(lines);
}

export interface AgentTimedReminderContext {
  leadName: string;
  oneLineEscalationReason: string;
  pausedFor: string;
  actionCardUrl: string;
  waMeUrl?: string | null;
  reminderCount?: number;
}

export function buildAgentUrgentReminderPayload(
  ctx: AgentTimedReminderContext,
): string {
  const countStr = ctx.reminderCount ? ` #${ctx.reminderCount}` : '';
  const lines = [
    `⏰ *Reminder${countStr}* — ${ctx.leadName} still waiting`,
    '',
    `AI paused for ${ctx.pausedFor}. No reply from you yet.`,
    '',
    `Issue: ${ctx.oneLineEscalationReason}`,
    '',
    'Reply (company):',
    ctx.actionCardUrl,
  ];
  if (ctx.waMeUrl) {
    lines.push('', 'Personal:', ctx.waMeUrl);
  }
  lines.push('', 'When done: Won/Lost on Action Card stops follow-ups.');
  return lines.join('\n');
}

export interface AgentStaleFollowUpContext {
  leadName: string;
  silentFor: string;
  actionCardUrl: string;
  waMeUrl?: string | null;
}

export function buildAgentStaleFollowUpPayload(
  ctx: AgentStaleFollowUpContext,
): string {
  const lines = [
    `📋 *Follow-up needed* — ${ctx.leadName}`,
    '',
    `Customer hasn't replied in ${ctx.silentFor}. AI is paused — it won't follow up automatically.`,
    '',
    'Please check in manually:',
    ctx.actionCardUrl,
  ];
  if (ctx.waMeUrl) {
    lines.push('', 'Personal:', ctx.waMeUrl);
  }
  return appendCloseLeadFooter(lines);
}

export function parseOutboundMessageText(content: string): string {
  if (!content) return '';
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed.message === 'string') {
      return parsed.message;
    }
  } catch {
    // plain text
  }
  return content;
}
