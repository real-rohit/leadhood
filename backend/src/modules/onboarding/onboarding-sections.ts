/**
 * Owner onboarding after MCP is connected: one card per CRM area, each with a prompt the
 * owner pastes into their connected AI (Claude, ChatGPT, …). The AI reads how the area works,
 * fills gaps from what it already knows about the business, asks only what is missing and
 * saves through MCP. `href` is the in-app fallback for owners without an MCP-capable AI.
 */
export type OnboardingSection = {
  id: string;
  title: string;
  description: string;
  href: string;
  /** Guide area name(s) in get_ai_orchestration_guide, when the area has one. */
  guideAreas?: string[];
  readTools: string[];
  writeTools: string[];
  goals: string[];
};

export const ONBOARDING_SECTIONS: OnboardingSection[] = [
  {
    id: 'business_identity',
    title: 'Business profile & AI salesperson identity',
    description:
      'What you sell, who you sell to, your tone, and the name/persona your AI salesperson uses on chat.',
    href: '/dashboard/settings/organization',
    guideAreas: ['Business identity'],
    readTools: ['get_business_identity', 'get_org_settings'],
    writeTools: ['update_business_identity'],
    goals: [
      'Company name, industry and a 2–3 line description of what we sell',
      'Target customers (e.g. home buyers, builders, dealers, exporters) and the cities/countries we serve',
      'Tone of voice on chat and the name + persona the AI salesperson introduces itself with',
    ],
  },
  {
    id: 'invite_team',
    title: 'Team & roles',
    description:
      'Invite sales agents and managers and decide which WhatsApp number each one handles.',
    href: '/dashboard/settings/team',
    readTools: ['list_members', 'list_whatsapp_instances'],
    writeTools: ['invite_team_member', 'set_member_whatsapp_instances'],
    goals: [
      'Everyone who should use Leadhood, with email and role (agent, manager, admin)',
      'Which connected WhatsApp number(s) each agent works from',
    ],
  },
  {
    id: 'products',
    title: 'Products, categories & catalogues',
    description:
      'Your product range with prices and photos, so the AI and agents can share the right item on chat.',
    href: '/dashboard/products',
    guideAreas: ['Pricing rules'],
    readTools: [
      'list_categories',
      'search_products',
      'list_catalogs',
      'get_product_media_settings',
      'list_products_missing_media',
      'get_product_discovery_settings',
      'test_product_search',
      'get_catalog_search_health',
      'list_product_search_checks',
      'get_product_search_accuracy',
    ],
    writeTools: [
      'create_category',
      'create_product',
      'upload_product_media',
      'update_product_media_settings',
      'generate_product_media',
      'create_catalog',
      'add_catalog_products',
      'update_product_field_settings',
      'update_product_sharing_settings',
      'update_product_discovery_settings',
      'fix_catalog_search_health',
      'label_product_search',
      'create_pricing_rule',
    ],
    goals: [
      'Categories that match how customers ask (e.g. marble, granite / hair, skin / sofas, beds)',
      'How the AI finds items: whether a category or colour the customer names is a strict filter, what to do when nothing fits the budget, and our own business words (e.g. imported = Italian marble)',
      'Which product details customers search by (e.g. thickness, finish, size, brand), whether unpriced or out-of-stock items are shown, and a catalog health check (missing prices, photos, spellings)',
      'Products with price, unit and key specs; photos if I share them in this chat',
      'Photo types beyond product photos (e.g. application / in-use photos) and how the AI marks AI-made photos',
      'Which product fields the AI may share with customers and any pricing rules',
      'A catalogue for the products we push most',
    ],
  },
  {
    id: 'pipeline',
    title: 'Pipeline, lead fields & customer types',
    description:
      'Sales stages, the facts every lead should hold, and the customer types the AI classifies leads into.',
    href: '/dashboard/ai-orchestration',
    guideAreas: [
      'Exit criteria (pipeline stages)',
      'Lead Fields (dictionary)',
      'Customer types (segments)',
    ],
    readTools: ['list_lead_stages', 'get_lead_fields', 'list_customer_types'],
    writeTools: [
      'create_lead_stage',
      'reorder_lead_stages',
      'update_lead_fields',
      'create_customer_type',
      'update_customer_type',
      'create_stage_progression_rule',
    ],
    goals: [
      'Stages that match how a deal really moves for us, in order',
      'Lead fields we always need (city, material, quantity, budget, timeline, …) — start from get_lead_fields, it replaces the whole list',
      'Customer types with what to collect from each, and when a lead moves to the next stage',
    ],
  },
  {
    id: 'ai_salesperson',
    title: 'AI salesperson behaviour',
    description:
      'How the AI replies: rules, what it may promise, price/discount limits, when it must stop and hand over.',
    href: '/dashboard/ai-orchestration',
    guideAreas: [
      'Behavior rules',
      'Negotiation authority',
      'Handoff rules',
      'Objection playbooks',
      'Buying signals (custom intents)',
    ],
    readTools: [
      'get_ai_orchestration_settings',
      'list_ai_behavior_rules',
      'get_negotiation_authority',
      'get_ai_stop_labels',
      'get_paused_reply_ignore_words',
      'list_custom_intents',
      'list_objection_playbooks',
    ],
    writeTools: [
      'update_ai_orchestration_settings',
      'create_ai_behavior_rule',
      'generate_business_rule',
      'update_negotiation_authority',
      'update_ai_stop_labels',
      'update_paused_reply_ignore_words',
      'seed_custom_intents',
      'create_custom_intent',
      'upsert_objection_playbook',
    ],
    goals: [
      "Do and don't rules for replies (what to always ask, what never to say or promise)",
      'Price and discount limits the AI may offer on its own, and when it needs approval',
      'Labels/situations where the AI must stop and hand the chat to a person',
      'Answers to our most common objections (price too high, delivery time, quality doubts)',
    ],
  },
  {
    id: 'followups',
    title: 'Follow-ups & nurture',
    description:
      'When and how often leads get followed up, and what happens to leads that go quiet.',
    href: '/dashboard/ai-orchestration',
    guideAreas: ['Follow-ups', 'Nurture'],
    readTools: [
      'list_followup_rules',
      'get_followup_campaign_settings',
      'list_nurture_playbooks',
    ],
    writeTools: [
      'create_followup_rule',
      'update_followup_campaign_settings',
      'update_whatsapp_followup_settings',
      'import_nurture_starter',
      'create_nurture_playbook',
    ],
    goals: [
      'Follow-up timing for a new lead that stops replying, and the daily maximum per customer',
      'Working hours / days when follow-ups may go out',
      'A nurture playbook for leads that are not ready to buy yet',
    ],
  },
  {
    id: 'escalations',
    title: 'Escalations, tasks & targets',
    description:
      'Which chats need a person, who gets them, task categories and daily targets for agents.',
    href: '/dashboard/settings/organization/escalations',
    guideAreas: ['Escalation rules'],
    readTools: [
      'list_escalation_rules',
      'list_task_categories',
      'list_work_targets',
    ],
    writeTools: [
      'create_escalation_rule',
      'update_task_categories',
      'set_work_targets',
    ],
    goals: [
      'Situations that must reach a person (big orders, complaints, site visit requests, …) and who handles each',
      'Task categories the team uses',
      'Daily/weekly targets per agent (calls, follow-ups, visits)',
    ],
  },
  {
    id: 'ai_training',
    title: 'Sales knowledge & marketing material',
    description:
      'Testimonials, case studies, competitor battlecards, offers and brochures the AI can use while selling.',
    href: '/dashboard/marketing-materials',
    guideAreas: ['Knowledge', 'Template offers'],
    readTools: [
      'list_testimonials',
      'list_case_studies',
      'list_battlecards',
      'list_template_offers',
      'list_marketing_materials',
    ],
    writeTools: [
      'create_testimonial',
      'create_case_study',
      'create_battlecard',
      'create_template_offer',
      'upload_marketing_material',
    ],
    goals: [
      'A few customer testimonials and past projects we are proud of',
      'Our main competitors and why customers should pick us',
      'Running offers, and brochures/catalogue PDFs or videos if I share them here',
    ],
  },
  {
    id: 'lead_sources',
    title: 'Lead sources',
    description:
      'Bring in leads from IndiaMART and Meta (Facebook/Instagram) ads automatically.',
    href: '/dashboard/settings/indiamart',
    readTools: ['get_indiamart_connection', 'get_meta_ads_dashboard'],
    writeTools: ['update_indiamart_settings'],
    goals: [
      'IndiaMART: connect with my CRM key and choose how new IndiaMART leads are assigned',
      'Meta ads: check whether ads are connected (connecting is done in the app with Facebook login)',
    ],
  },
  {
    id: 'import_leads',
    title: 'Import existing leads',
    description:
      'Bring your old leads from Excel/CSV or another app so the team and AI can follow them up.',
    href: '/dashboard/leads',
    readTools: ['get_lead_import_options'],
    writeTools: ['import_leads'],
    goals: [
      'Import the leads file I share in this chat, mapping its columns to our lead fields and stages',
      'Tag them with their source and assign them to the right agents',
    ],
  },
  {
    id: 'operations',
    title: 'Operations forms (optional)',
    description:
      'Forms for factory/warehouse work (block arrival, dispatch, stock) and WhatsApp group automations.',
    href: '/dashboard/operations',
    readTools: ['list_ops_forms', 'list_whatsapp_groups'],
    writeTools: [
      'create_ops_form',
      'publish_ops_form',
      'create_ops_stock_item',
      'update_group_actions',
    ],
    goals: [
      'Forms my team fills every day, with their fields',
      'Which WhatsApp groups Leadhood should read to fill those forms or add products',
    ],
  },
];

export function buildSectionPrompt(section: OnboardingSection): string {
  const guide = section.guideAreas?.length
    ? `get_ai_orchestration_guide (areas: ${section.guideAreas.join(', ')})`
    : 'get_ai_orchestration_guide if this area is covered there';
  return [
    `You are connected to my Leadhood workspace through the Leadhood MCP connector. Help me set up "${section.title}" for my business.`,
    '',
    'How to work:',
    `1. First learn how this works: call ${guide}, then read what is already configured with ${section.readTools.join(', ')}.`,
    '2. Use everything you already know about my business from our earlier chats and your memory. Ask me only for what is still missing — one short question at a time, in the language I write in.',
    '3. Before saving, show me a short summary of exactly what you will create or change, and wait for my OK.',
    `4. Save with ${section.writeTools.join(', ')}. Then read it back and tell me what is set up now and what I could add later.`,
    '',
    'What to set up:',
    ...section.goals.map((g) => `- ${g}`),
  ].join('\n');
}
