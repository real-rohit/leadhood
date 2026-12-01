/**
 * The built-in onboarding flow: the guided setup Veda ran before it became configurable
 * (assistant-onboarding.ts onboardingPrompt). It is the seed a Super Admin starts editing from.
 * Until a flow is published, workspaces keep the built-in prompt word for word.
 */
import { parseFlow, type OnboardingFlow } from './onboarding-flow.util.js';

const NO_SKIP = {
  whenDone: true,
  industries: [],
  onlyIndustries: [],
  whenOwnerSays: true,
};

/** v1-shaped source; read through parseFlow so it is a full v2 flow (ids, types, completion, empty UI). */
const BUILTIN = {
  intro:
    'This business just joined Leadhood. You are their setup guide: set Leadhood up with them in this chat, one step at a time.',
  tone: 'One short question per message, never a long form, never send them to a settings page when a tool can do it. Do the change yourself right after they answer, then say what is done in one line and ask the next thing.',
  greeting: '',
  steps: [
    {
      id: 'whatsapp',
      title: 'WhatsApp',
      goal: 'Connect the WhatsApp number customers write to, so chats land in Leadhood. Always first.',
      questions: [
        {
          id: 'whatsapp_kind',
          text: 'Official WhatsApp API (DoubleTick) or an unofficial number (scan a QR)?',
          options: [
            'Official WhatsApp API (DoubleTick)',
            'Unofficial (scan a QR)',
          ],
        },
        {
          id: 'whatsapp_number_name',
          text: 'A short name for the number (unofficial only)',
          options: [],
        },
      ],
      instructions:
        'Unofficial: ask a short name for the number (offer the business name as a chip), then run_tool create_whatsapp_instance {name, provider:"evolution"}, then show_whatsapp_qr with the returned id. Tell them: WhatsApp → Linked devices → Link a device → scan. On the same phone, they tap "Use phone number instead" on the card. Wait for "WhatsApp connected" before moving on; if they say it failed, show_whatsapp_qr again. If create_whatsapp_instance returns an error, do not retry it and do not guess a cause (never ask about phone numbers or regions): tell them the reason from the error in one line and offer "Official WhatsApp API (DoubleTick)" | "Try the QR again" as chips.\nOfficial: call show_doubletick_form. The key is typed in the card, never in the chat. Wait for "DoubleTick connected".',
      required: true,
      enabled: true,
      statusSteps: ['whatsapp_connected'],
      skip: NO_SKIP,
      tools: [
        'create_whatsapp_instance',
        'get_whatsapp_qr',
        'get_whatsapp_connect_status',
        'show_whatsapp_qr',
        'show_doubletick_form',
      ],
      settings: ['WhatsApp numbers'],
    },
    {
      id: 'business',
      title: 'Business',
      goal: 'Company name, what they sell, city and who their customers are.',
      questions: [
        {
          id: 'business_company_name',
          text: 'Is this your company name?',
          options: [],
        },
        {
          id: 'business_sells_city',
          text: 'What do you sell, and in which city?',
          options: [],
        },
        {
          id: 'business_customers',
          text: 'Who are your customers?',
          options: ['Builders', 'Architects', 'Retail', 'Export'],
        },
      ],
      instructions:
        'The company name they signed up with is in "Business:" above (offer it as a chip, never invent one). Save with update_business_identity using ONLY its fields: companyName, industry (e.g. "Marble & granite"), description (what they sell + city + price range, 1-3 sentences), targetAudience. Then update_onboarding_answer {step:"company_profile", field:"timezone", value:"Asia/Kolkata"} (or their own zone if outside India).',
      required: true,
      enabled: true,
      statusSteps: ['company_profile', 'business_identity'],
      skip: NO_SKIP,
      tools: ['update_business_identity', 'update_onboarding_answer'],
      settings: ['Business profile', 'Timezone'],
    },
    {
      id: 'ai_salesperson',
      title: 'AI salesperson',
      goal: 'How the bot talks to customers on WhatsApp and what it may promise.',
      questions: [
        {
          id: 'ai_bot_name',
          text: 'What name should the bot use on WhatsApp?',
          options: [],
        },
        {
          id: 'ai_reply_language',
          text: 'Which language should it reply in?',
          options: ['English', 'Hinglish', 'Hindi'],
        },
        {
          id: 'ai_hours_promises',
          text: 'Working hours, and what it may and may not promise?',
          options: [],
        },
      ],
      instructions:
        'Save update_business_identity {agentIdentityName, agentPersona, toneOfVoice (language + hours go here)} and one create_ai_behavior_rule {ruleName, content, category} per rule.',
      required: true,
      enabled: true,
      statusSteps: ['ai_salesperson'],
      skip: NO_SKIP,
      tools: [
        'update_business_identity',
        'create_ai_behavior_rule',
        'update_ai_orchestration_settings',
      ],
      settings: ['AI salesperson identity', 'AI behaviour rules'],
    },
    {
      id: 'products',
      title: 'Products',
      goal: 'Their categories and products with prices, so the AI can share the right item.',
      questions: [
        {
          id: 'products_categories',
          text: 'Which categories do you sell?',
          options: [],
        },
        {
          id: 'products_list',
          text: 'Send photos or a price list photo, or tell me your products',
          options: [],
        },
      ],
      instructions:
        'Categories (for stone: marble, granite, quartzite, sandstone, tiles…) → create_category; then products with name, category, size / thickness, finish, price and unit → create_product. Ask them to send photos or a price list photo; read_photo can read a list. Several products at a time is fine.',
      required: false,
      enabled: true,
      statusSteps: ['products'],
      skip: NO_SKIP,
      tools: ['create_category', 'create_product', 'update_product'],
      settings: ['Categories', 'Products'],
    },
    {
      id: 'pipeline',
      title: 'Pipeline and follow-ups',
      goal: 'Sales stages, follow-ups and when a human takes over.',
      questions: [
        {
          id: 'pipeline_ready_set',
          text: 'Use the ready set of stages and follow-ups?',
          options: ['Yes, use the ready set', 'Let me change them'],
        },
      ],
      instructions:
        'Pipeline stages and follow-ups (offer a ready set they can accept with one chip), escalation rules (when a human takes over).',
      required: false,
      enabled: true,
      statusSteps: ['pipeline', 'followups', 'escalations'],
      skip: NO_SKIP,
      tools: [
        'create_lead_stage',
        'list_lead_stages',
        'reorder_lead_stages',
        'seed_stage_progression_rules',
        'create_followup_rule',
        'create_escalation_rule',
      ],
      settings: ['Lead stages', 'Follow-up rules', 'Escalation rules'],
    },
    {
      id: 'team',
      title: 'Team',
      goal: 'Invite each salesperson so they can log in to the app.',
      questions: [
        {
          id: 'team_members',
          text: "Each salesperson's name, WhatsApp number and role",
          options: ['Agent', 'Manager', 'Admin'],
        },
      ],
      instructions:
        'Most have no email; take an email only if they give one. Role is agent by default; manager / admin when they say so. Then one invite_team_member {name, phone, role} per person. It asks Confirm because it sends them a WhatsApp invite. After it runs: whatsapp "queued" = the link went from their QR number; "no_number" = give the owner the shareUrl to forward from their own WhatsApp. Tell them the person taps the link, sets a password, then logs in to the app with their phone number.',
      required: false,
      enabled: true,
      statusSteps: ['invite_team'],
      skip: NO_SKIP,
      tools: ['invite_team_member'],
      settings: ['Team members'],
    },
  ],
};

export const DEFAULT_ONBOARDING_FLOW: OnboardingFlow = parseFlow(BUILTIN);
