/**
 * Runtime view of the tier table (policy/tool-tiers.ts, generated) and the `tierBump` rules of plan §3.
 * Pure: no Nest, no database.
 */
import {
  BROWSER_TOOLS,
  maxTier,
  textRef,
  type SendChannel,
  type SendRecipient,
  type TextRef,
  type Tier,
} from '../contracts.js';
import { TOOL_TIERS } from './tool-tiers.js';

export interface ToolTierInfo {
  tier: Tier;
  /** Named in tier-overrides.ts (the plan decided it). */
  named: boolean;
  /** Always a hold for an employee (exports, real spend). */
  ask: boolean;
  aiCost: boolean;
  spend: boolean;
  /** The result carries customer-, vendor- or page-written text. */
  taints: boolean;
  bulk: boolean;
  planned: boolean;
}

/** null = untiered: the gate denies it (`refusal.untiered_tool`). */
export function toolTierInfo(tool: string): ToolTierInfo | null {
  const row = Object.prototype.hasOwnProperty.call(TOOL_TIERS, tool)
    ? TOOL_TIERS[tool]
    : undefined;
  if (!row) return null;
  const [tier, flags] = row;
  return {
    tier,
    named: flags.includes('o'),
    ask: flags.includes('a'),
    aiCost: flags.includes('c'),
    spend: flags.includes('s'),
    taints: flags.includes('t'),
    bulk: flags.includes('b'),
    planned: flags.includes('p'),
  };
}

export const toolTier = (tool: string): Tier | null =>
  toolTierInfo(tool)?.tier ?? null;

export const isBrowserTool = (tool: string) =>
  (BROWSER_TOOLS as readonly string[]).includes(tool);

const PRICE_KEY = /price|discount|mrp|rate|amount|cost/i;
const CONTACT_KEY =
  /^(phone|phones|email|emails|whatsapp|whatsappId|whatsappNumber|alternatePhone|mobile)$/i;

/** Fields of `create/update_product` that change what a customer pays (plan §3: T2 → T5). */
function priceFields(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  const visit = (obj: unknown, prefix: string) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (PRICE_KEY.test(k) && v !== undefined && v !== null && v !== '')
        out.push(prefix + k);
      if (k === 'metadata' || k === 'pricing' || k === 'variants')
        visit(v, `${prefix}${k}.`);
    }
  };
  visit(args, '');
  return out;
}

/** People a call reaches: lead / conversation ids, phone numbers, email addresses. */
export function recipientsOf(args: Record<string, unknown>): SendRecipient[] {
  const out: SendRecipient[] = [];
  const list = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.map((x) => String(x)).filter(Boolean)
      : typeof v === 'string' && v.trim()
        ? v
            .split(/[,;]/)
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
  for (const id of list(args.leadIds)) out.push({ leadId: id });
  if (typeof args.leadId === 'string' && args.leadId)
    out.push({ leadId: args.leadId });
  for (const id of list(args.conversationIds)) out.push({ conversationId: id });
  if (typeof args.conversationId === 'string' && args.conversationId)
    out.push({ conversationId: args.conversationId });
  if (typeof args.vendorId === 'string' && args.vendorId)
    out.push({ vendorId: args.vendorId });
  for (const id of list(args.vendorIds)) out.push({ vendorId: id });
  for (const key of ['to', 'cc', 'bcc', 'email', 'emails']) {
    for (const e of list(args[key]))
      if (e.includes('@')) out.push({ email: e });
  }
  for (const key of ['phone', 'phones', 'recipients']) {
    for (const p of list(args[key])) out.push({ phone: p });
  }
  return out;
}

/** The channel a T3 / T4 tool sends on, for CustomerSendGuard (WS2 refines per tool). */
export function sendChannelOf(tool: string): SendChannel {
  if (tool === 'send_whatsapp_template') return 'whatsapp_template';
  if (tool === 'send_email' || tool === 'send_mailbox_email') return 'email';
  if (tool === 'send_vendor_outreach_request') return 'vendor_outreach';
  if (tool === 'reply_social_comment') return 'social_reply';
  if (/followup/.test(tool)) return 'followup';
  if (/broadcast|campaign|nudge/.test(tool)) return 'broadcast';
  return 'whatsapp';
}

export interface BumpResult {
  tier: Tier;
  /** Why the tier went up (shown on the hold card). */
  reason?: TextRef;
}

/**
 * Plan §3 `tierBump`: only ever raises a tier.
 * - price or discount fields on create/update_product (base T2) → T5
 * - phone, email or WhatsApp id on update_lead / update_customer → T6, with a diff on the hold
 * - more than one recipient on a customer 1:1 tool → T4
 * (A lead outside the employee's scope is a hold, decided in the gate.)
 */
export function tierBump(
  tool: string,
  args: Record<string, unknown>,
  base: Tier,
): BumpResult {
  let tier = base;
  let reason: TextRef | undefined;
  if (tool === 'create_product' || tool === 'update_product') {
    const fields = priceFields(args);
    if (fields.length) {
      tier = maxTier(tier, 5);
      reason = textRef('hold.ask_mode', { tool });
    }
  }
  if (tool === 'update_lead' || tool === 'update_customer') {
    const field = Object.keys(args).find(
      (k) => CONTACT_KEY.test(k) && args[k] !== undefined,
    );
    if (field) {
      tier = maxTier(tier, 6);
      reason = textRef('hold.contact_edit', {
        field,
        oldValue: '',
        newValue: String(args[field] ?? ''),
      });
    }
  }
  if (base === 3) {
    const count = recipientsOf(args).length;
    if (count > 1) {
      tier = maxTier(tier, 4);
      reason = textRef('hold.many_recipients', { count });
    }
  }
  return { tier, reason };
}

/** Rows one bulk call touches (row cap). */
export function rowCountOf(args: Record<string, unknown>): number {
  let n = 0;
  for (const key of [
    'leadIds',
    'rows',
    'ids',
    'vendorIds',
    'taskIds',
    'items',
    'conversationIds',
  ]) {
    const v = args[key];
    if (Array.isArray(v)) n = Math.max(n, v.length);
  }
  return n;
}

/** A browser step that commits something on the page: always Ask (API doc §4). */
export function isPageCommit(
  tool: string,
  args: Record<string, unknown>,
): boolean {
  if (
    tool !== 'browser_click' &&
    tool !== 'browser_type' &&
    tool !== 'browser_select'
  )
    return false;
  if (args.commit === true || args.submit === true) return true;
  const action = String(args.action ?? args.intent ?? '').toLowerCase();
  return /submit|send|buy|pay|delete|remove|accept|confirm|checkout|order/.test(
    action,
  );
}

/** scheme + host (+ port) of a URL-ish string, or null. */
export function originOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
