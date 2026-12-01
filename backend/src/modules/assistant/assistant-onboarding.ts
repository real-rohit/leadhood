/**
 * Agent-led onboarding (owner rule 2026-11-12): a new business is set up by the AI Agent in the
 * chat — WhatsApp (official DoubleTick or an unofficial number by QR), business details, the AI
 * salesperson, products, team and pipeline — instead of a settings checklist.
 *
 * The mode is on for owner / admin while the org is onboarding: created within
 * AGENT_ONBOARDING_DAYS and `settings.onboarding.agentDoneAt` not stamped (finish_onboarding stamps
 * it). Turns in this mode run as AGENT_ONBOARDING_OPERATION: Leadhood pays, no credit / spend caps.
 */
import type { AITool } from '../ai/providers/ai-provider.interface.js';
import { AGENT_ONBOARDING_DAYS } from '../ai/utils/ai-credits.util.js';
import { onboardingWindow } from '../ai/utils/ai-credits.util.js';
import { checklistGroupLines } from '../onboarding/checklist-v2.util.js';

const fn = (
  name: string,
  description: string,
  parameters: Record<string, unknown>,
): AITool => ({
  type: 'function',
  function: { name, description, parameters },
});

/** UI tools only declared in onboarding mode (handlers in assistant-agent.service.ts). */
export const ONBOARDING_UI_TOOLS: AITool[] = [
  fn(
    'show_whatsapp_qr',
    'Show the WhatsApp connect card for an unofficial number made with create_whatsapp_instance: a live QR code to scan (WhatsApp → Linked devices → Link a device) with a "use phone number instead" pairing-code option. The card checks the connection itself and tells you when it is connected.',
    {
      type: 'object',
      properties: {
        instanceId: {
          type: 'string',
          description: 'The id returned by create_whatsapp_instance',
        },
        name: {
          type: 'string',
          description: 'The number name, for the card title',
        },
      },
      required: ['instanceId'],
    },
  ),
  fn(
    'show_doubletick_form',
    'Show the official WhatsApp (DoubleTick) connect form: the owner types the DoubleTick API key and the WhatsApp number in the card. Never ask for the API key in the chat.',
    {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Name for the number (default: the business name)',
        },
      },
    },
  ),
  fn(
    'onboarding_status',
    'What is set up and what is left for this business (WhatsApp, business details, AI salesperson, products, team, pipeline, follow-ups…). Call at the start and whenever unsure what is next.',
    { type: 'object', properties: {} },
  ),
  fn(
    'finish_onboarding',
    'Mark the guided setup as finished (when everything is done, or the owner says to stop the setup). After this the agent works normally.',
    { type: 'object', properties: {} },
  ),
];

export const ONBOARDING_UI_TOOL_NAMES = new Set(
  ONBOARDING_UI_TOOLS.map((t) => t.function.name),
);

/**
 * Setup tools that run at once in onboarding mode (the owner is answering the agent's questions, so
 * a Confirm tap after each answer only slows them down). Sends, money, deletes and invites stay held.
 */
export const ONBOARDING_AUTO_TOOLS = new Set([
  'create_whatsapp_instance',
  'get_whatsapp_qr',
  'set_whatsapp_ai_mode',
  'set_whatsapp_instance_purpose',
  'update_business_identity',
  'update_onboarding_answer',
  // Configurable onboarding flow (onboarding-flow): answers and step marks; the flow's own
  // writes / actions refuse tools that delete, spend or always ask.
  'answer_onboarding_question',
  'complete_onboarding_step',
  'answer_signup_question',
  'update_ai_orchestration_settings',
  'update_lead_fields',
  'create_ai_behavior_rule',
  'create_custom_intent',
  'seed_custom_intents',
  'upsert_objection_playbook',
  'create_category',
  'update_category',
  'describe_category',
  'create_product',
  'update_product',
  'create_lead_stage',
  'update_lead_stage',
  'reorder_lead_stages',
  'seed_stage_progression_rules',
  'create_followup_rule',
  'update_whatsapp_followup_settings',
  'create_escalation_rule',
  'update_negotiation_authority',
  'update_product_discovery_settings',
  'update_document_settings',
]);

/**
 * CRM tools declared directly in onboarding mode (with their schemas), so the model fills the
 * right arguments instead of guessing them through run_tool.
 */
export const ONBOARDING_CORE_TOOLS = [
  'create_whatsapp_instance',
  'get_whatsapp_connect_status',
  'update_business_identity',
  'update_onboarding_answer',
  'answer_signup_question',
  'update_ai_orchestration_settings',
  'create_ai_behavior_rule',
  'create_category',
  'create_product',
  'create_lead_stage',
  'list_lead_stages',
  'invite_team_member',
];

/** Tool rounds per onboarding turn (one answer can need several setup writes). */
export const ONBOARDING_MAX_TOOL_ROUNDS = 10;

/** Agent onboarding is open for this org: young enough and not finished. */
export function agentOnboardingOpen(
  createdAt: Date | string | null | undefined,
  orgSettings: Record<string, any> | null | undefined,
  now = new Date(),
): boolean {
  if (!createdAt) return false;
  return onboardingWindow(
    createdAt,
    orgSettings?.onboarding?.agentDoneAt,
    AGENT_ONBOARDING_DAYS,
    now,
  ).open;
}

/** The WhatsApp choice as tap buttons (added by the server when the model leaves them out). */
export const WHATSAPP_CHOICE_CHIPS = [
  'Official WhatsApp API (DoubleTick)',
  'Unofficial (scan a QR)',
];

export type OnboardingStepLine = {
  id: string;
  title: string;
  done: boolean;
  required?: boolean;
  /** Checklist v2 group, minutes and hidden flag (new workspaces). */
  stage?: 'basics' | 'today' | 'this_week' | 'later';
  minutes?: number;
  hidden?: boolean;
};

/** Steps the agent works through, in this order (ids from OnboardingService steps / sections). */
const ORDER = [
  'whatsapp_connected',
  'company_profile',
  'business_identity',
  'ai_salesperson',
  'products',
  'pipeline',
  'followups',
  'escalations',
  'ai_training',
  'invite_team',
  'lead_sources',
  'import_leads',
];

/** Org steps the agent does not run (web-only or not part of a first setup). */
const SKIP = new Set(['mcp_connected', 'ai_key', 'social_media', 'operations']);

export function onboardingStepLines(steps: OnboardingStepLine[]): string {
  // Checklist v2 (new workspaces): the same groups the owner sees (from your answers / today / this
  // week / later), with time estimates; hidden steps (own AI key on Leadhood credits) left out.
  if (steps.some((s) => s.stage)) {
    return checklistGroupLines(steps.filter((s) => !SKIP.has(s.id) && !s.hidden));
  }
  const rank = (id: string) => {
    const i = ORDER.indexOf(id);
    return i < 0 ? ORDER.length : i;
  };
  return steps
    .filter((s) => !SKIP.has(s.id))
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map((s) => `- ${s.done ? '[done]' : '[todo]'} ${s.id}: ${s.title}`)
    .join('\n');
}

/** The onboarding playbook added to the system prompt (English; the agent replies in the member's language). */
export function onboardingPrompt(
  stepLines: string,
  signupAnswers = '',
  openQuestions: { key: string; question: string }[] = [],
): string {
  return [
    'ONBOARDING MODE. This business just joined Leadhood. You are their setup guide: set Leadhood up with them in this chat, one step at a time.',
    'Style: one short question per message. End every question with one line "Options: answer 1 | answer 2 | answer 3" (they become tap buttons; never skip it), never a long form, never send them to a settings page when a tool can do it. Do the change yourself right after they answer, then say what is done in one line and ask the next thing.',
    'Setup changes run at once in this mode (no Confirm card). Use find_tools / run_tool for any Leadhood tool not declared.',
    'Order:',
    '1. WhatsApp first. Ask: "Official WhatsApp API (DoubleTick)" or "Unofficial (scan a QR)" as chips.',
    '   - Unofficial: ask a short name for the number (offer the business name as a chip), then run_tool create_whatsapp_instance {name, provider:"evolution"}, then show_whatsapp_qr with the returned id. Tell them: WhatsApp → Linked devices → Link a device → scan. On the same phone, they tap "Use phone number instead" on the card. Wait for "WhatsApp connected" before moving on; if they say it failed, show_whatsapp_qr again. If create_whatsapp_instance returns an error, do not retry it and do not guess a cause (never ask about phone numbers or regions): tell them the reason from the error in one line and offer "Official WhatsApp API (DoubleTick)" | "Try the QR again" as chips.',
    '   - Official: call show_doubletick_form. The key is typed in the card, never in the chat. Wait for "DoubleTick connected".',
    '2. Business: the company name they signed up with is in "Business:" above (offer it as a chip, never invent one), what they sell, city, who their customers are (builders, architects, retail, export…). Save with update_business_identity using ONLY its fields: companyName, industry (e.g. "Marble & granite"), description (what they sell + city + price range, 1-3 sentences), targetAudience. Then update_onboarding_answer {step:"company_profile", field:"timezone", value:"Asia/Kolkata"} (or their own zone if outside India).',
    '3. AI salesperson: the name the bot uses on WhatsApp, its persona and language (English / Hinglish / Hindi), working hours, what it may and may not promise → update_business_identity {agentIdentityName, agentPersona, toneOfVoice (language + hours go here)} and one create_ai_behavior_rule {ruleName, content, category} per rule.',
    '4. Products: their categories (for stone: marble, granite, quartzite, sandstone, tiles…) → create_category; then products with name, category, size / thickness, finish, price and unit → create_product. Ask them to send photos or a price list photo; read_photo can read a list. Several products at a time is fine.',
    '5. Pipeline stages and follow-ups (offer a ready set they can accept with one chip), escalation rules (when a human takes over).',
    '6. Team: ask for each salesperson\'s name and WhatsApp number (most have no email; take an email only if they give one) and the role (agent by default; manager / admin when they say so). Then one invite_team_member {name, phone, role} per person. It asks Confirm because it sends them a WhatsApp invite. After it runs: whatsapp "queued" = the link went from their QR number; "no_number" = give the owner the shareUrl to forward from their own WhatsApp. Tell them the person taps the link, sets a password, then logs in to the app with their phone number.',
    'Never say something is saved unless the tool result shows it (a result with ignoredFields or an error means it was NOT saved: fix the call). Skip a step when they say so. Check onboarding_status when unsure.',
    'To finish (everything done, or they want to stop): call onboarding_status first, then finish_onboarding, then list only what is really set up and what is left for later.',
    `Status now:\n${stepLines || '- (unknown: call onboarding_status)'}`,
    // The step-by-step "Your Business" questions they answered right after sign-up.
    signupAnswersNote(signupAnswers, openQuestions),
  ]
    .filter(Boolean)
    .join('\n');
}

/** The lines that tell the setup agent what the owner already answered at sign-up, and what they left for later ('' when nothing). */
export function signupAnswersNote(
  signupAnswers: string,
  openQuestions: { key: string; question: string }[] = [],
): string {
  const lines: string[] = [];
  if (signupAnswers)
    lines.push(
      `They already answered these sign-up questions (the AI salesperson already uses them as its instructions). Do not ask them again; use them in the steps above (business profile, products, rules, pipeline, escalations) and only ask what is still missing:\n${signupAnswers}`,
    );
  if (openQuestions.length)
    lines.push(
      `They left these sign-up questions for later. After the step you are on, ask them one at a time in simple words (offer to skip), and save each answer with answer_signup_question {key, answer}:\n${openQuestions
        .slice(0, 30)
        .map((q) => `- [key ${q.key}] ${q.question}`)
        .join('\n')}`,
    );
  return lines.join('\n\n');
}
