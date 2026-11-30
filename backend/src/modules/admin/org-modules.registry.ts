/**
 * Every per-organization module switch (organizations.settings.enabledModules) the Super Admin can turn on or off.
 * `default` = value when the org has no setting; `env` = server kill-switch (unset counts as allowed; false / 0 /
 * off turns the module off for everyone, whatever the org setting).
 */
export const WORKSPACE_TYPES = ['business', 'colony'] as const;
export type WorkspaceType = (typeof WORKSPACE_TYPES)[number];

export interface OrgModuleDef {
  key: string;
  label: string;
  description: string;
  group:
    'Areas' | 'Colony' | 'Modules' | 'Operations forms' | 'Operations flows';
  /** Value when the org has no setting (business workspaces). */
  default: boolean;
  /** Value when the org has no setting and its workspace type is colony (falls back to `default`). */
  colonyDefault?: boolean;
  env: string | null;
  /** Sidebar / phone sections (NAV_SECTION_IDS) hidden while the module is off. */
  nav?: string[];
  /** API paths (after /api/) that answer "module off" while it is off. A string matches a path prefix. */
  api?: (string | RegExp)[];
  /** MCP tools (by name) removed from tools/list and refused while it is off. */
  mcp?: RegExp;
  /** Names that `mcp` would match but belong elsewhere. */
  mcpExclude?: RegExp;
  /** Tables whose rows (organization_id) are counted for the "has data" warning before switching off. */
  dataTables?: string[];
}

/**
 * Big areas. On for business workspaces (nothing changes for existing orgs), off for colony
 * workspaces. Shared basics (inbox, WhatsApp numbers and groups, tasks, forms and chains, approvals,
 * notifications, documents, custom dashboards, knowledge sources, team, settings, customers) have no
 * switch and stay on everywhere. Turning an area off hides it and stops its jobs; data is kept.
 */
const AREA = {
  group: 'Areas' as const,
  default: true,
  colonyDefault: false,
  env: null,
};

export const ORG_MODULES: OrgModuleDef[] = [
  // Leadhood (hackathon edition): areas outside the story start off; the Super Admin can turn them on.
  {
    ...AREA,
    default: false,
    key: 'whatsappGroups',
    label: 'WhatsApp groups',
    description: 'WhatsApp group chats, their bot replies and group tasks. Off in Leadhood unless turned on.',
    nav: ['whatsapp-groups'],
    api: ['whatsapp-groups'],
  },
  {
    ...AREA,
    default: false,
    key: 'trading',
    label: 'Trading',
    description: 'Trading desk (buying and selling stock lots). Off in Leadhood unless turned on.',
    api: ['trading'],
  },
  {
    ...AREA,
    default: false,
    key: 'mobileApp',
    label: 'Mobile app',
    description: 'Android app downloads and share links. Off in Leadhood unless turned on.',
    api: ['mobile-app'],
  },
  {
    ...AREA,
    key: 'leads',
    label: 'Leads & pipeline',
    description:
      'Leads, stages and pipeline. When off, chats on WhatsApp do not create leads.',
    nav: ['leads', 'web-capture'],
    api: ['leads', 'lead-stages', 'public/leads', 'ai/leads', 'ai/lead-fields'],
    mcp: /lead|stage_progression|engagement_status|customer_type|segment|objection|battlecard|negotiation|call_prep|^coach_|^assist_|cold_lead|sales_overview/,
    dataTables: ['leads'],
  },
  {
    ...AREA,
    key: 'salesAi',
    label: 'Sales AI',
    description:
      'The AI that answers customers on WhatsApp, qualifies them and hands them over. When off, the AI does not reply in chats.',
    api: [
      'ai/segment-playbooks',
      'ai/template-offers',
      'ai/tuneup',
      'ai/mistakes',
      'ai/rule-watches',
      'assistant/power-hour',
      'assistant/coaching',
    ],
    mcp: /agent_directive|agent_power_hour|agent_autopilot|agent_queue|agent_coaching|agent_suggestion|agent_nudge|agent_audience|agent_impact|template_offer|ai_tuneup|ai_mistake|rule_replay|segment_replay|rule_watch|custom_intent|nurture_intent|ai_rule_review/,
  },
  {
    ...AREA,
    key: 'followups',
    label: 'Follow-ups',
    description: 'Automatic follow-ups and nurture messages to customers.',
    nav: ['followups'],
    api: ['v1/followups', 'v1/nurture'],
    mcp: /followup|nurture/,
  },
  {
    ...AREA,
    key: 'broadcast',
    label: 'Broadcast',
    description: 'Bulk WhatsApp messages to customer lists.',
    api: ['v1/broadcasts'],
    mcp: /broadcast/,
    dataTables: ['broadcasts'],
  },
  {
    ...AREA,
    key: 'enquiries',
    label: 'Enquiries',
    description: 'Customer enquiries list and market quotes.',
    nav: ['enquiries'],
    api: ['enquiries'],
    mcp: /enquir|missing_demand/,
    dataTables: ['lead_enquiries'],
  },
  {
    ...AREA,
    key: 'escalations',
    label: 'Escalations',
    description:
      'Chats the AI hands to a person, with the escalation pool and reminders.',
    nav: ['escalations'],
    mcp: /escalation/,
  },
  {
    ...AREA,
    key: 'routing',
    label: 'Lead routing',
    description: 'Rules that give new leads to agents automatically.',
    api: ['lead-routing-rules'],
    mcp: /routing_rule/,
    dataTables: ['lead_routing_rules'],
  },
  {
    ...AREA,
    key: 'metaAds',
    label: 'Meta Ads',
    description: 'Meta ads reports, audiences and conversion events (CAPI).',
    nav: ['meta-ads'],
    api: [/^organizations\/[^/]+\/meta-ads/],
    mcp: /meta_ad|meta_audience|meta_capi|meta_cost|meta_lead_form|meta_catalog|ad_roi|exclude_meta/,
  },
  {
    ...AREA,
    key: 'products',
    label: 'Products',
    description: 'Products, categories, prices and product photos.',
    nav: ['products', 'categories'],
    api: ['products', 'categories'],
    mcp: /product|^(list|get|create|update|delete|describe|merge)_categor|category_merge|hsn|pricing_rule|variety_profile|easystone/,
    mcpExclude: /production/,
    dataTables: ['products'],
  },
  {
    ...AREA,
    key: 'catalogs',
    label: 'Catalogues',
    description: 'Product catalogues shared with customers.',
    nav: ['catalogs', 'catalog-analytics'],
    api: ['catalogs'],
    mcp: /catalog/,
    mcpExclude: /meta_catalog|vendor_catalogue/,
    dataTables: ['catalogs'],
  },
  {
    ...AREA,
    key: 'photoGallery',
    label: 'Photo gallery',
    description: 'Photos sent and received in chats, matched to products.',
    nav: ['photo-gallery'],
    mcp: /photo_gallery|message_photo_match/,
  },
  {
    ...AREA,
    key: 'marketing',
    label: 'Marketing',
    description:
      'Marketing materials, offers, testimonials, videos and WhatsApp status posts.',
    nav: ['marketing'],
    api: ['marketing-materials', 'heygen-videos', 'videos'],
    mcp: /marketing|testimonial|case_stud|offer_ideas|heygen|video|status_post|status_plan|status_repl/,
    dataTables: ['marketing_materials'],
  },
  {
    ...AREA,
    key: 'social',
    label: 'Social media',
    description: 'Instagram and Facebook posts, comments and insights.',
    nav: ['social'],
    api: ['social', /^organizations\/[^/]+\/instagram-/],
    mcp: /social|instagram|comment_pipeline/,
    dataTables: ['social_posts'],
  },
  {
    ...AREA,
    key: 'website',
    label: 'Website & blog',
    description: 'The business website, blog and search console.',
    nav: ['website'],
    api: ['sites/me', 'site-imports', 'search-console', 'website-checks'],
    mcp: /blog|site_domain/,
  },
  {
    ...AREA,
    key: 'vendorsSourcing',
    label: 'Vendors & sourcing',
    description: 'Supplier list, vendor outreach and sourcing.',
    nav: ['vendors'],
    api: ['vendors', 'vendor-outreach'],
    mcp: /vendor|supplier|sourcing/,
  },
  {
    ...AREA,
    key: 'proformas',
    label: 'Proformas',
    description: 'Quotes and proforma invoices.',
    api: ['proformas', 'public/proformas'],
    mcp: /proforma/,
  },
  {
    ...AREA,
    key: 'packingLists',
    label: 'Packing lists',
    description: 'Packing lists made from photos and sheets.',
    nav: ['packing-lists'],
    mcp: /packing/,
  },
  {
    ...AREA,
    key: 'calls',
    label: 'Calls',
    description: 'Phone call recordings, call reports and summaries.',
    nav: ['calls', 'agent-reports'],
    api: ['call-report', 'agent-reports'],
    mcp: /(^|_)calls?(_|$)|recording|transcri/,
  },
  {
    ...AREA,
    key: 'indiamart',
    label: 'IndiaMART',
    description: 'IndiaMART leads and buy-leads.',
    api: [/^organizations\/[^/]+\/indiamart/, 'indiamart/buyleads'],
    mcp: /indiamart|buylead/,
    dataTables: ['indiamart_leads'],
  },
  {
    ...AREA,
    key: 'fms',
    label: 'Production planning',
    description:
      'Operations production side: plan board, live flow, stock and costing. Forms, chains and tasks stay on.',
    mcp: /production_board|plan_calendar|plan_entr|list_planning|plan_items|plan_open_tasks|take_open_into_planning|unplan_task|replan_task|ops_stock|stock_hold|hold_stock|free_stock|purchase_order|low_stock|reorder_suggestion|work_target/,
  },

  {
    key: 'colony',
    label: 'Colony',
    group: 'Colony',
    default: false,
    colonyDefault: true,
    env: null,
    description:
      'Housing society: flats, residents, committee, dues, receipts, complaints and the colony WhatsApp bot.',
    nav: ['colony'],
    api: ['colony'],
    mcp: /colony|bill_heads|complaint_handlers/,
  },

  {
    key: 'vastu',
    label: 'Vastu Map',
    group: 'Modules',
    default: false,
    env: 'VASTU_MODULE',
    description:
      'House plans on the satellite map, vastu score, floor plan editor, 3D walkthrough and furniture.',
  },
  {
    key: 'pitches',
    label: 'Digital pitches',
    group: 'Modules',
    default: false,
    env: 'PITCH_MODULE',
    description:
      'One shareable sales page per client, made from blocks over MCP or in the editor, with open counts.',
  },
  {
    key: 'aiFooter',
    label: 'Powered by Leadhood line',
    group: 'Modules',
    default: true,
    env: 'AI_FOOTER',
    description:
      'Adds a "powered by ventaiq.ai" line under every message the AI sends to customers (WhatsApp, Instagram, Messenger, email). Not on approved templates.',
  },
  {
    key: 'chatBrainV3',
    label: 'Chat brain v3',
    group: 'Modules',
    default: false,
    env: 'CHAT_BRAIN_V3',
    description:
      'The new reply AI: one strong model reads the whole chat, a one-page briefing and a handbook. Shadow writes drafts beside the real replies without sending them; live answers customers. The owner picks the mode and the share of chats in Settings → AI.',
    api: ['ai/brain-v3'],
    mcp: /chat_brain_v3/,
    dataTables: ['brain_v3_turns'],
  },
  {
    key: 'salesLedger',
    label: 'Sales ledger',
    group: 'Modules',
    default: false,
    env: 'SALES_LEDGER',
    description:
      'One record per sale, linked to its lead and customer, with value, items, salesperson and status. Proformas, trade deals, "mark as customer" and the forms the owner marks as "records a sale" write to it; revenue reports read it. A linked sale proposes "mark Won" for a person to confirm unless the owner turns on auto-Won.',
    mcp: /^(list_sales|get_sale|get_sales_totals|get_lead_sales|get_customer_sales|record_sale|update_sale|cancel_sale|confirm_sale_won|dismiss_sale_won|link_sale_to_lead|list_sale_forms|update_sale_form_mapping)$/,
    dataTables: ['sales'],
  },
  {
    key: 'aiEmployeesV2',
    label: 'AI Employees v2',
    group: 'Modules',
    default: false,
    env: 'AI_EMPLOYEES_V2',
    description:
      'AI employees with their own powers, approvals, wake-ups, diary and kill switch. New hires start in a 7-day shadow.',
  },
  {
    key: 'learningV3',
    label: 'AI training v3 (governed learning)',
    group: 'Modules',
    default: false,
    env: 'LEARNING_V3',
    description:
      'Teach the AI (instructions, fixed replies, good chats, facts) with owner approval, version history and one-tap rollback. When off, the old rule queue works as before.',
    dataTables: ['learning_candidates', 'playbook_items', 'agent_versions'],
  },
  {
    key: 'episodesV3',
    label: 'Episodes and background thinking',
    group: 'Modules',
    default: false,
    env: 'EPISODES_V3',
    description:
      'Each night the AI writes up every finished chat (what the customer needed, objections, what was done, how it ended). While a customer is away it prepares likely questions with checked answers and the best follow-up time, and each morning it lists who to nudge and why. It never sends anything itself.',
    // No api gate: the settings card must load (and say "off") while the module is off; every service
    // in modules/episodes does nothing for an org with the module off.
    mcp: /episode|morning_list|morning_action|quiet_prep|customers_like_you/,
    dataTables: [
      'episodes',
      'episode_links',
      'lead_quiet_preps',
      'morning_actions',
    ],
  },
  {
    key: 'agentMemoryV2',
    label: 'Agent memory v2',
    group: 'Modules',
    // Owner 2026-11-11: on for every org. Each org's old memory is copied in by the scheduler first;
    // live reads start after that copy (settings.memory.backfilledAt).
    default: true,
    env: 'AGENT_MEMORY_V2',
    description:
      'One memory for the AI Agent, AI employees and the reply AI: facts with dates (what was true until when), search by meaning, nightly tidy-up. On for every org: old AI Agent and AI employee memory is copied in first, then replies read it. The org can pick learn-only (shadow) in Settings → AI memory.',
    api: ['memory'],
    mcp: /_memory_fact|^forget_memory_about$|memory_settings$|memory_block/,
    dataTables: ['memory_facts'],
  },
  {
    key: 'agentLedOnboarding',
    label: 'Agent-led onboarding',
    group: 'Modules',
    // Owner 2026-11-11: on for every org, new and old (the env switch still turns it off for all).
    default: true,
    env: 'AGENT_LED_ONBOARDING',
    description:
      'Owners set up Leadhood by chatting with the agent on the onboarding page and in the app: answer in their own words, go back, change an earlier answer or undo, at any step.',
    api: ['onboarding/agent'],
    // Anchored: complete_onboarding_step belongs to the onboarding flow (Veda), not to this module.
    mcp: /^(get_onboarding_session|send_onboarding_message|update_onboarding_answer|goto_onboarding_step|confirm_onboarding_change|undo_onboarding_change)$/,
    dataTables: ['onboarding_sessions'],
  },
  {
    key: 'agentSendGuard',
    label: 'AI send guard (Agent, WebMCP, dashboards)',
    group: 'Modules',
    default: false,
    env: null,
    description:
      'Customer messages sent by the AI Agent, browser AI (WebMCP), dashboards and MCP keys pass the same checks as AI employees: opt-out, one voice, 24 h window, daily caps, quiet hours, banned words, price floor and number health. Turn on per org; Local org first.',
  },
  {
    key: 'browserHands',
    label: 'Browser hands (Capture side panel)',
    group: 'Modules',
    default: false,
    env: 'BROWSER_HANDS',
    description:
      'A person can let the AI read and click in their own Chrome from the Leadhood Capture side panel, one approved step at a time, plus phone lookups for data sets. Needs AI Employees v2 and the Leadhood Capture extension 1.8.0 or newer.',
  },
  {
    key: 'browserHandsEmployees',
    label: 'Browser hands for AI employees',
    group: 'Modules',
    default: false,
    env: null,
    description:
      "AI employees may ask for browser steps in their sponsor's Chrome. Locked in code until the P4 release: switching it on does nothing yet.",
  },
  {
    key: 'videoStudioAvatar',
    label: 'Video Studio: avatar videos',
    group: 'Modules',
    default: false,
    env: 'VIDEO_STUDIO_AVATAR',
    description:
      'Presenter videos without filming: a stock, photo or 3D avatar speaks the script with lip sync, recorded in the browser as an A-roll clip for the Video Studio timeline. Free (no paid avatar API).',
  },
  {
    key: 'studioV2',
    label: 'Video Studio v2 screens',
    group: 'Modules',
    default: false,
    env: null,
    description:
      'New Video Studio screens from PRD v2: the "Mine" filter and "Take it in my name" for avatars, and the brand words (pronunciation) editor. The AI label, consent records and the look-alike block apply to every org without this switch.',
  },
  {
    key: 'videoStudioFlow',
    label: 'Video Studio: Google Flow in your Chrome',
    group: 'Modules',
    default: false,
    env: 'VIDEO_STUDIO_FLOW',
    description:
      "AI B-roll clips made in Google Flow (Veo 3.1) by the member's own signed-in Chrome through the Leadhood Capture extension 1.10.0+, with their own Google AI plan credits: 0 Leadhood credits. Each batch is confirmed in Chrome, one clip at a time, a daily cap per member, and Import from Flow for downloaded clips. Leadhood never handles Google passwords; Google may change Flow or limit automated use. Each org also has a Flow switch in Studio settings.",
    mcp: /^studio_flow_(status|jobs|cancel_job)$/,
  },
  {
    key: 'productEnquiries',
    label: 'Product enquiries',
    group: 'Modules',
    default: false,
    env: null,
    description:
      'AI drafts product enquiries from customer messages and matches them to the catalog.',
  },
  {
    key: 'videoStudio',
    label: 'AI + Human Video Studio',
    group: 'Modules',
    default: false,
    env: 'VIDEO_STUDIO',
    description:
      "AI writes the script; a person records 1-3 takes on a webcam or phone teleprompter, or picks faceless mode (AI narration in the member's cloned or a stock voice). AI then cuts, grades, adds B-roll (product photos, product showcase cards, AI pictures and clips from Veo, fal.ai, Replicate, Runway or HeyGen), animated captions, music and an end card. Timeline editor, render, and hand-off to posts and Status. Super Admin turns it on per org.",
  },
  {
    key: 'opsCosting',
    label: 'Operations costing',
    group: 'Modules',
    default: false,
    env: 'OPS_COSTING',
    description:
      'Cost heads and rate × quantity cost lines on operations. Never touches stock.',
  },

  {
    key: 'opsFormsLookup',
    label: 'Form lookups',
    group: 'Operations forms',
    default: true,
    env: 'OPS_FORMS_LOOKUP',
    description: 'Lookup fields that pick a row from another form.',
  },
  {
    key: 'opsFormsHealth',
    label: 'Form health',
    group: 'Operations forms',
    default: true,
    env: 'OPS_FORMS_HEALTH',
    description: 'Health checks and warnings on forms.',
  },
  {
    key: 'opsFormsWidgets',
    label: 'Form dashboard widgets',
    group: 'Operations forms',
    default: true,
    env: 'OPS_FORMS_WIDGETS',
    description: 'Dashboard widgets built from form answers.',
  },
  {
    key: 'opsFormsFlowTrigger',
    label: 'Form starts a flow',
    group: 'Operations forms',
    default: true,
    env: 'OPS_FORMS_FLOW_TRIGGER',
    description: 'Submitting a form can start an operations flow.',
  },
  {
    key: 'opsFormsCreatableSelect',
    label: 'Add new choices in a select',
    group: 'Operations forms',
    default: true,
    env: 'OPS_FORMS_CREATABLE_SELECT',
    description:
      'People can type a new option in a select field on standalone forms.',
  },
  {
    key: 'opsFormsLookupAnswerPull',
    label: 'Lookup fills answers',
    group: 'Operations forms',
    default: false,
    env: 'OPS_FORMS_LOOKUP_ANSWER_PULL',
    description: 'Picking a lookup row copies its answers into this form.',
  },
  {
    key: 'opsFormsGroupInherit',
    label: 'Group rows inherit defaults',
    group: 'Operations forms',
    default: false,
    env: 'OPS_FORMS_GROUP_INHERIT',
    description: 'New rows in a group start with the previous row’s values.',
  },

  {
    key: 'opsFlowsContextPrefill',
    label: 'Prefill from earlier steps',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_CONTEXT_PREFILL',
    description:
      'Flow forms are prefilled from answers given in earlier steps.',
  },
  {
    key: 'opsFlowsLoopbackRouting',
    label: 'Send back to an earlier step',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_LOOPBACK_ROUTING',
    description: 'A step can route work back to an earlier step.',
  },
  {
    key: 'opsFlowsRecursiveFanout',
    label: 'Nested fan-out',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_RECURSIVE_FANOUT',
    description: 'A fanned-out step can fan out again.',
  },
  {
    key: 'opsFlowsRemainingQuantity',
    label: 'Remaining quantity',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_REMAINING_QUANTITY',
    description: 'Steps track the quantity still to process.',
  },
  {
    key: 'opsFlowsSelectOther',
    label: '"Other" in selects',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_SELECT_OTHER',
    description: 'Select fields in flows get an "Other" option with free text.',
  },
  {
    key: 'opsFlowsFormulaFields',
    label: 'Formula fields',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_FORMULA_FIELDS',
    description: 'Fields calculated from other answers.',
  },
  {
    key: 'opsFlowsTristateBoolean',
    label: 'Yes / No / Not set',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_TRISTATE_BOOLEAN',
    description: 'Yes/no fields can stay unanswered.',
  },
  {
    key: 'opsFlowsCrossStageShowif',
    label: 'Show fields based on earlier steps',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_CROSS_STAGE_SHOWIF',
    description: 'Show / hide a field using answers from other steps.',
  },
  {
    key: 'opsFlowsDatetimeFields',
    label: 'Date + time fields',
    group: 'Operations flows',
    default: false,
    env: 'OPS_FLOWS_DATETIME_FIELDS',
    description: 'Fields that take a date and a time.',
  },
];

const BY_KEY = new Map(ORG_MODULES.map((m) => [m.key, m]));
export const orgModule = (key: string) => BY_KEY.get(key) ?? null;

/** Server kill-switch: only an explicit false / 0 / off turns a module off for everyone. */
export function envAllows(
  env: string | null,
  vars: Record<string, string | undefined> = process.env,
): boolean {
  if (!env) return true;
  const raw = String(vars[env] ?? 'true').toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

export function workspaceTypeOf(
  settings: Record<string, unknown> | null | undefined,
): WorkspaceType {
  return settings?.workspaceType === 'colony' ? 'colony' : 'business';
}

/** Default for a module in a workspace type. */
export function moduleDefault(
  m: OrgModuleDef,
  type: WorkspaceType = 'business',
): boolean {
  return type === 'colony' ? (m.colonyDefault ?? m.default) : m.default;
}

/** One module's state for an org: what it is set to, what that means, and whether the server allows it. */
export function moduleState(
  m: OrgModuleDef,
  enabledModules: Record<string, unknown>,
  vars?: Record<string, string | undefined>,
  type: WorkspaceType = 'business',
) {
  const raw = enabledModules[m.key];
  const set = typeof raw === 'boolean' ? raw : null;
  const allowed = envAllows(m.env, vars);
  const def = moduleDefault(m, type);
  const { api: _a, mcp: _m, mcpExclude: _x, ...plain } = m;
  return {
    ...plain,
    default: def,
    set,
    allowed,
    enabled: allowed && (set ?? def),
  };
}

/** Is a module on for an org (setting, else the workspace type's default, and the kill-switch)? */
export function isModuleOn(
  settings: Record<string, unknown> | null | undefined,
  key: string,
): boolean {
  const m = orgModule(key);
  if (!m) return true;
  const modules = (settings?.enabledModules ?? {}) as Record<string, unknown>;
  return moduleState(m, modules, undefined, workspaceTypeOf(settings)).enabled;
}

/** Keys of the switchable modules that are off for an org. */
export function offModuleKeys(
  settings: Record<string, unknown> | null | undefined,
): string[] {
  return ORG_MODULES.filter((m) => !isModuleOn(settings, m.key)).map(
    (m) => m.key,
  );
}

/** Areas (group "Areas") that are off — the ones that hide pages, API routes and MCP tools. */
export function offAreas(
  settings: Record<string, unknown> | null | undefined,
): OrgModuleDef[] {
  return ORG_MODULES.filter(
    (m) => m.group === 'Areas' && !isModuleOn(settings, m.key),
  );
}

/**
 * Everything that is gated when off: the areas plus the Colony module (off for business orgs).
 * Pages, API paths and MCP tools of these modules are hidden / refused.
 */
export function offGated(
  settings: Record<string, unknown> | null | undefined,
): OrgModuleDef[] {
  return ORG_MODULES.filter(
    (m) =>
      (m.group === 'Areas' || m.group === 'Colony') &&
      !isModuleOn(settings, m.key),
  );
}

/** The area that owns an MCP tool, if any (first match in registry order). */
export function moduleForMcpTool(name: string): OrgModuleDef | null {
  for (const m of ORG_MODULES) {
    if (m.mcp && m.mcp.test(name) && !(m.mcpExclude && m.mcpExclude.test(name)))
      return m;
  }
  return null;
}

/** The area that owns an API path (without the /api/ prefix), if any. */
export function moduleForApiPath(
  path: string,
  areas: OrgModuleDef[],
): OrgModuleDef | null {
  const p = path.replace(/^\/+/, '').replace(/^api\//, '');
  for (const m of areas) {
    for (const rule of m.api ?? []) {
      if (
        typeof rule === 'string'
          ? p === rule || p.startsWith(`${rule}/`)
          : rule.test(p)
      )
        return m;
    }
  }
  return null;
}

/** Nav sections hidden by the org's off areas. */
export function offNavSections(
  settings: Record<string, unknown> | null | undefined,
): string[] {
  return [...new Set(offGated(settings).flatMap((m) => m.nav ?? []))];
}

/** Pages on by default for owner / admin only (frontend ADMIN_DEFAULT_SECTIONS). */
const ADMIN_DEFAULT_NAV = ['packing-lists', 'web-capture'];

/**
 * The member's page list with the org's off areas taken out (web sidebar and phone tabs both read
 * allowedNavSections). Unchanged (null stays null) when no area is off, so business orgs see no
 * change. The Colony page is not handled here: clients show it from orgModules.colony.
 * A null list (every page by role) becomes the same pages by role, minus the off ones.
 */
export function navWithOrgModules(
  settings: Record<string, unknown> | null | undefined,
  allowed: string[] | null | undefined,
  allIds: readonly string[],
  role?: string | null,
): string[] | null {
  const off = new Set(offAreas(settings).flatMap((m) => m.nav ?? []));
  if (!off.size) return allowed ?? null;
  const byRole =
    role === 'owner' || role === 'admin'
      ? [...allIds]
      : allIds.filter((id) => !ADMIN_DEFAULT_NAV.includes(id));
  return (allowed ?? byRole).filter((id) => !off.has(id));
}

/** What the clients need to know: workspace type and which module keys are off. */
export function orgModulesSummary(
  settings: Record<string, unknown> | null | undefined,
) {
  // Only the big areas: small feature switches (form extras, Vastu…) have their own pages.
  const areas = offAreas(settings);
  return {
    workspaceType: workspaceTypeOf(settings),
    colony: isModuleOn(settings, 'colony'),
    off: areas.map((m) => m.key),
    offLabels: areas.map((m) => m.label),
  };
}
