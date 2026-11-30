/**
 * Customer-type MODE (docs/future-plans/vendor-segment-audit-2026-10-12.md §5, Phase 1).
 *
 * Before this, a customer type (segment) could only add a script to the sales prompt. For a
 * vendor / supplier that is not enough: stage instructions, the active template offer, pricing,
 * follow-ups, broadcasts, escalation rules and lost rules all still treated the lead as a buyer and
 * the louder sales context won (prod audit: 719 follow-ups and 341 broadcast templates sent to 340
 * vendor leads, 456 human tasks opened from vendor chats).
 *
 * `mode` on segment_playbooks says what the type IS to the engine:
 *   - sell    (default) — today's behaviour, unchanged.
 *   - collect — procurement interview: never pitch, record what the contact sells
 *               (record_vendor_offering), no follow-ups / broadcasts / stage moves / sales escalations.
 *   - ignore  — the AI pauses on this chat without replying (spam bots, service vendors).
 *   - support — help desk: the AI helps with problems and questions and never sells (a residents'
 *               colony, a service desk). Also set for a whole org by business_profiles.ai_purpose.
 *
 * Pure helpers, zero I/O.
 */

export const CUSTOMER_TYPE_MODES = ['sell', 'collect', 'ignore', 'support'] as const;
export type CustomerTypeMode = (typeof CUSTOMER_TYPE_MODES)[number];

export function normalizeCustomerTypeMode(raw: unknown): CustomerTypeMode {
  const s = String(raw ?? '').trim().toLowerCase();
  return (CUSTOMER_TYPE_MODES as readonly string[]).includes(s) ? (s as CustomerTypeMode) : 'sell';
}

/** What a reply on an AI-off chat does for this type (see segment_playbooks.reply_task). */
export const CUSTOMER_TYPE_REPLY_TASKS = ['auto', 'off', 'low', 'normal'] as const;
export type CustomerTypeReplyTask = (typeof CUSTOMER_TYPE_REPLY_TASKS)[number];

export function normalizeCustomerTypeReplyTask(raw: unknown): CustomerTypeReplyTask {
  const s = String(raw ?? '').trim().toLowerCase();
  return (CUSTOMER_TYPE_REPLY_TASKS as readonly string[]).includes(s) ? (s as CustomerTypeReplyTask) : 'auto';
}

export function isCustomerTypeMode(raw: unknown): raw is CustomerTypeMode {
  return typeof raw === 'string' && (CUSTOMER_TYPE_MODES as readonly string[]).includes(raw);
}

/** Sales automation (follow-ups, broadcasts, stage moves, buying signals) runs only in sell mode. */
export function isSellMode(mode: unknown): boolean {
  return normalizeCustomerTypeMode(mode) === 'sell';
}

/** Tools the reply loop may offer the model in collect mode. Everything else is sales tooling. */
const COLLECT_MODE_TOOLS = new Set([
  'update_lead_info',
  'save_lead_memory',
  'record_vendor_offering',
  'escalate_to_human',
  'schedule_task',
]);

export function collectModeAllowsTool(toolName: string): boolean {
  return COLLECT_MODE_TOOLS.has(toolName);
}

/** What the org's AI is for: `sales` (default) or `support` (helps, never sells). */
export const AI_PURPOSES = ['sales', 'support'] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];

export function normalizeAiPurpose(raw: unknown): AiPurpose {
  return String(raw ?? '').trim().toLowerCase() === 'support' ? 'support' : 'sales';
}

/**
 * The mode a turn runs in: an explicit non-sell customer type wins (a vendor stays collect, spam
 * stays ignore); otherwise a support org makes every chat a support chat.
 */
export function resolveReplyMode(typeMode: CustomerTypeMode, purpose: AiPurpose): CustomerTypeMode {
  if (typeMode !== 'sell') return typeMode;
  return purpose === 'support' ? 'support' : 'sell';
}

/** Tools the reply loop may offer the model in support mode: no product, price, offer or PI tools. */
const SUPPORT_MODE_TOOLS = new Set([
  'update_lead_info',
  'save_lead_memory',
  'escalate_to_human',
  'schedule_task',
]);

export function supportModeAllowsTool(toolName: string): boolean {
  return SUPPORT_MODE_TOOLS.has(toolName);
}

/** Persona line for support-mode turns when the owner wrote none. */
export function buildSupportModePersona(agentName: string, companyName: string): string {
  return `${agentName} is the help desk of ${companyName}. Helps people with their problems and questions; never a salesperson.`;
}

/** The prompt block that outranks the sales instructions in support mode (placed like the collect block). */
export function buildSupportModePromptBlock(params: { companyName: string }): string {
  const company = params.companyName.trim() || 'our organisation';
  return `[MODE: SUPPORT — HELP DESK, NOT SALES]
${company} does not sell anything to this person. You are here to help them.
These rules OVERRIDE instructions 1, 2, 2b, 3, 9, 9b, 9c, 9d and every sales / visit / pricing / follow-up rule below:
- Never pitch, quote or share products, rates, lots, catalogue, offers, discounts, quotations, a showroom or factory visit or a video call. Never call search_products. Never ask what they want to buy, their budget, quantity or timeline.
- A photo they send shows their problem or their work (a leak, a broken light, a bill), not something to match with a catalogue. Describe what you can see only if it helps.
- Understand the problem or question, ask only what is still missing (one short question at a time), and confirm you have noted it.
- When the team must act (a complaint, a repair, a payment or bill question, anything you cannot answer), call schedule_task with a clear title so the team gets it, and tell the person the team will look into it. Never promise an exact time, cost or person unless the chat or the instructions above give it.
- An emergency (fire, electric shock, gas leak, flooding, medical, theft, violence): tell them to call 112 now and call escalate_to_human.
- Use the persona and agent instructions above for what the organisation does and how to answer. 1–3 short lines, in their language.
`;
}

/** Validate, in support mode, checks the draft against help-desk rules instead of the sales rules. */
export function buildSupportModeValidationRule(params: { script?: string | null }): { ruleName: string; content: string } {
  const script = (params.script || '').trim();
  return {
    ruleName: 'Support mode (help desk, no selling)',
    content:
      'This organisation helps people and does not sell to them. The reply must NOT pitch, quote or offer products, rates, offers, catalogue, discounts, a visit or a video call, must NOT ask about buying (quantity, budget, timeline), and must NOT promise an exact time, cost or person that the chat does not support. It may acknowledge the problem, ask for missing details, say the team will look into it, or give safety advice in an emergency.' +
      (script ? `\nOwner instructions: ${script}` : ''),
  };
}

/** Replaces the sales persona line for collect-mode turns. */
export function buildCollectModePersona(agentName: string, companyName: string): string {
  return `${agentName} is the purchase / sourcing coordinator at ${companyName}. Polite, brief and businesslike; never a salesperson in this chat.`;
}

/**
 * The prompt block that outranks the sales instructions for a collect-mode lead. Placed BEFORE
 * [INSTRUCTIONS] so the model reads the override first; the type's own script follows in
 * [CUSTOMER TYPE] as usual.
 */
export function buildCollectModePromptBlock(params: {
  typeLabel: string;
  companyName: string;
}): string {
  const label = params.typeLabel.trim() || 'Vendor / Supplier';
  const company = params.companyName.trim() || 'our company';
  return `[CUSTOMER TYPE MODE: COLLECT — PROCUREMENT, NOT SALES]
This contact is classified as "${label}": they want to SELL or SUPPLY to ${company}. We are NOT selling to them.
These rules OVERRIDE instructions 1, 2, 2b, 3, 9, 9b, 9c, 9d and every sales / visit / pricing rule below:
- Never pitch, quote or share OUR products, rates, lots, photos, offers, catalogue, discounts, factory visit or video call. Never call search_products.
- Never ask what THEY need (quantity, budget, site, delivery, timeline, preferences) — they are not buying.
- Politely find out what they SELL: firm / company name, city, each product or item they offer, its variant / specification (grade, size, quality, capacity…), available quantity, their rate with unit, and whether they can share photos or a price list.
- The moment they name a product or share any of those details, call record_vendor_offering — one item per product / variant, with whatever fields they gave. Save firm name and city with update_lead_info.
- One question per message, 1–2 lines, in their language. Never re-ask something they already told you (check [WHAT WE ALREADY KNOW] and the chat).
- Once the details are collected, say our purchase team will review and will contact them if there is a requirement. Do NOT promise an order, a rate, a meeting or a visit, and do NOT share any team member's name or number.
- If they clearly switch to BUYING from us, do not start selling: say you will pass it on and call escalate_to_human with reason "vendor wants to buy".
`;
}

/** Validate, in collect mode, checks the draft against the type's script instead of the sales rules. */
export function buildCollectModeValidationRule(params: {
  typeLabel: string;
  script: string | null | undefined;
}): { ruleName: string; content: string } {
  const script = (params.script || '').trim();
  return {
    ruleName: `Customer type "${params.typeLabel}" (collect mode)`,
    content:
      `This contact is a supplier who wants to sell to us. The reply must NOT pitch, quote or offer our products, rates, lots, photos, offers, catalogue, factory visit or video call, must NOT ask what the contact wants to buy (quantity, budget, site, timeline), and must NOT promise an order, rate, meeting or visit or name a team member. It may ask what they sell (product, specification, quantity, rate, photos) or say the purchase team will review.` +
      (script ? `\nThe type's own script: ${script}` : ''),
  };
}
