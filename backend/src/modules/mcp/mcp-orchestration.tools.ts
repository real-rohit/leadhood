/**
 * MCP tools for configuring AI orchestration (§10ax) — everything on the dashboard's AI
 * Orchestration page, with field-level explanations of what each setting does in the live reply
 * engine (see ai-orchestration-guide.ts, the single source for those explanations). Executed by
 * McpOrchestrationService.
 */
import type { McpToolDef } from './mcp-tools.catalog.js';
import { LIST_MERGE_SCHEMA } from './mcp-list-merge.util.js';

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'string',
  description,
  ...extra,
});
const B = (description: string) => ({ type: 'boolean', description });
const N = (description: string) => ({ type: 'number', description });
const A = (
  description: string,
  items: Record<string, unknown> = { type: 'string' },
) => ({
  type: 'array',
  description,
  items,
});
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
});

const READ = {
  openWorldHint: false,
  readOnlyHint: true,
  destructiveHint: false,
};
const WRITE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: false,
};
const DELETE = {
  openWorldHint: false,
  readOnlyHint: false,
  destructiveHint: true,
};

const START_HERE =
  'Call get_ai_orchestration_guide first when setting up or changing how the AI replies — it explains every setting, what it really does in the live engine and the recommended setup order.';

const REQUIRED_FIELD_ITEM = {
  type: 'object',
  description:
    'One piece of info the AI should collect. key: an org Lead Fields key (see get_lead_fields) — the same key a stage exit criterion uses for the same fact. type: string | number | boolean | enum | array. enumValues required for enum (may narrow the Lead Field options for this type).',
  properties: {
    key: S(
      'A Lead Fields key (get_lead_fields) or one of its aliases, e.g. "quantity_sqft". Keys not in the org Lead Fields are rejected once the org saved its Lead Fields — add the field with update_lead_fields first.',
    ),
    label: S('Human label, e.g. "Requirement (sqft)"'),
    type: S('string | number | boolean | enum | array'),
    enumValues: A('Allowed values for enum fields'),
    description: S('Optional hint for the AI about this field'),
  },
  required: ['key', 'label', 'type'],
};

const CUSTOMER_TYPE_MODE = {
  type: 'string',
  enum: ['sell', 'collect', 'ignore', 'support'],
  description:
    'What this type IS to the engine. sell (default) = normal selling. collect = the contact SELLS TO US (vendor / supplier): the AI never pitches our products, rates, visits or offers, interviews them about what they sell and records it (list_vendors); no follow-ups, broadcasts, stage moves, lost rules or sales escalations for these leads. ignore = the AI pauses on these chats without replying (bots, service spam).',
};

const CUSTOMER_TYPE_REPLY_TASK = {
  type: 'string',
  enum: ['auto', 'off', 'low', 'normal'],
  description:
    'A contact of this type writes while the AI is off on the chat (paused, or an AI stop label such as "Type: Vendor"). auto (default) = usual rules: stop-labelled chats and greetings make no task, other replies an urgent task. off = never a task. low = a low-priority task, even on a stop-labelled chat (e.g. suppliers the team wants to hear from). normal = an urgent task, even on a stop-labelled chat. Ignore-mode types never get a task.',
};

const PHONE_RULE = {
  type: 'object',
  description:
    'Deterministic phone rule, checked BEFORE the classifier; a match assigns this type and overrides the chat. { type: "not_country_code" (matches numbers NOT starting with any code) | "country_code_in" (matches numbers starting with a code), countryCodes: ["91"] } — calling codes without +. E.g. International Buyer = not_country_code ["91"]. null removes the rule. The classifier never sees phone numbers, so this is the only way to route by country.',
  properties: {
    type: S('not_country_code | country_code_in'),
    countryCodes: A('Calling codes, 1–4 digits, e.g. ["91"]'),
  },
};

export const MCP_ORCHESTRATION_TOOLS: McpToolDef[] = [
  // ── Overview ────────────────────────────────────────────────────────────────
  {
    name: 'get_ai_orchestration_guide',
    description:
      'Explains how the AI replies to customers and EVERY AI orchestration setting: what each field does in the live engine, when it applies, which MCP tool reads/writes it, pitfalls, and the recommended setup order. Read this before configuring the AI for an org. Optional `area` returns one section (e.g. "Customer types").',
    scope: 'ai.read',
    inputSchema: obj({
      area: S('Optional area name to return only that section'),
    }),
    annotations: READ,
  },
  {
    name: 'get_ai_orchestration_status',
    description:
      "Checklist of this org's AI setup with concrete issues and what to fix: missing agent identity, customer types without a script or with no description, duplicate-looking types, stages without exit criteria, no handoff stage/threshold, no spend cap (or AI paused by it), expired template offers, counts of rules/playbooks/knowledge. Use after get_ai_orchestration_guide to decide what to configure.",
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'get_ai_orchestration_settings',
    description:
      'Org-level AI orchestration values: highValueDealThreshold (₹), follow-up policy, dailySpendCapCredits and whether AI is currently paused by the cap, budget (monthly cap, warning steps, per-service caps, spend so far), salesGuards (priceFloor / bindingPhrase / identity: off | shadow | enforce), message aggregation delay, and reopenGuard (closed-deal reopen guard: enabled, greetingWords, requirementWords, whether each list is the default, greetingSenderMinHolds, greetingSenderWindowDays), self-improving rule limits, and segmentClassification (customer type classifier: mode auto | review, autoApplyThreshold / provisionalThreshold with the effective per-model numbers, switchMargin, recheckEveryMessages, firstMessages, requireEvidence). Provider / models: get_ai_model_settings (API keys are never returned).',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },

  // ── Business identity ───────────────────────────────────────────────────────
  {
    name: 'get_business_identity',
    description:
      'Business identity used in every AI reply: companyName, agentIdentityName, agentPersona, toneOfVoice, advancedPrompt, industry, description, targetAudience.',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_business_identity',
    description: `Update who the AI is and how it sounds (goes into every reply prompt). Only fields you pass change. ${START_HERE}`,
    scope: 'ai.write',
    inputSchema: obj({
      companyName: S(
        'Business name; also the agent name when agentIdentityName is empty',
      ),
      agentIdentityName: S('Name the AI introduces itself with, e.g. "Palak"'),
      agentPersona: S(
        'Who the agent is — role, experience, what it helps with (1–4 sentences)',
      ),
      toneOfVoice: S(
        'How it speaks, e.g. "warm, expert, short WhatsApp-style messages"',
      ),
      advancedPrompt: S(
        'Extra standing instructions in every prompt. Prefer behavior rules for individual rules (scoped + checked by Validate)',
      ),
      industry: S('Industry, for context'),
      description: S('What the business sells and where'),
      targetAudience: S('Who the customers are'),
      aiPurpose: {
        type: 'string',
        enum: ['sales', 'support'],
        description:
          'What the AI is for. sales (default) = sells. support = a help desk that helps people and never sells (a residents\' colony, a service desk): no products, prices, offers, follow-ups or stage moves; a customer type set to collect / ignore still wins.',
      },
    }),
    annotations: WRITE,
  },

  // ── Lead Fields ─────────────────────────────────────────────────────────────
  {
    name: 'get_lead_fields',
    description:
      'The org Lead Fields dictionary: every fact a lead can hold (key, label, description sent to the AI, type, options, aliases = old names that count as the same fact, role, storage) plus the system signals (first_reply_sent, product_shared, price_shared, quote_sent — detected automatically, usable as stage exit criteria). saved=false means the list is a proposal built from the current stages and customer types. Stage exit criteria and customer-type fields must use these keys.',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_lead_fields',
    description: `Add or change Lead Fields: send only the fields to add / change — they merge into the saved dictionary by key (a sent key updates that field; others stay). Remove fields with listRemove {"fields": [keys]}; listReplace ["fields"] saves the sent list as the whole dictionary. One key per fact: put other spellings in aliases so existing data keeps counting. Never rename a used key — add the new name as an alias instead. role (city, state, country, material, quantity, budget, timeline, project_type) tells features which field means what, one field per role. The four column fields (storage name / phone / email / company) always exist. Add a field here BEFORE using its key in a stage exit criterion or a customer type. ${START_HERE}`,
    scope: 'ai.write',
    inputSchema: obj(
      {
        ...LIST_MERGE_SCHEMA,
        fields: A('Lead Fields to add or change (merged by key)', {
          type: 'object',
          properties: {
            key: S('Stable key: letter first, then letters / digits / _'),
            label: S('Display name'),
            description: S('What it means — the AI reads this'),
            type: S('string | number | boolean | enum | date'),
            options: A('Choices for enum'),
            aliases: A('Other keys holding the same fact'),
            role: S('city | state | country | material | quantity | budget | timeline | project_type'),
            storage: S('facts (default) | name | phone | email | company'),
          },
          required: ['key', 'label'],
        }),
      },
      [],
    ),
    annotations: WRITE,
  },

  // ── Customer types ──────────────────────────────────────────────────────────
  {
    name: 'list_customer_types',
    description:
      'Customer types (segments) with everything that drives them: label, slug, description (how the classifier recognises the type), criteria (keySignals / exampleQuotes / distinguishesFrom sent to the classifier; labelAliases = chat labels or lead tags that fix this type), phoneRule (routes by country code before the classifier), script (added to every reply for leads of this type), requiredFields (info to collect), and active flags. A lead gets one type; a lead with no type gets general rules only.',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'create_customer_type',
    description: `Create a customer type with its recognition description, script and fields in one call. Check list_customer_types first — near-duplicate types split leads between them. ${START_HERE}`,
    scope: 'ai.write',
    inputSchema: obj(
      {
        slug: S('Stable lowercase id, e.g. "large_project"'),
        label: S('Display name, e.g. "Large Project / Institutional Buyer"'),
        description: S(
          'HOW THE CLASSIFIER RECOGNISES this type: who they are, phrases they use, and "do not select for…" lines separating it from similar types',
        ),
        script: S(
          'WHAT THE AI DOES for this type — tone, what to offer/ask/avoid. Added to every reply for these leads (max 12,000 chars). Prices here count as verified facts',
        ),
        requiredFields: A(
          'Info the AI collects for this type',
          REQUIRED_FIELD_ITEM,
        ),
        phoneRule: PHONE_RULE,
        keySignals: A(
          'Short concrete signals: role words, order size, terminology (≤12 × 120 chars). The list REPLACES the saved one; null clears it',
        ),
        exampleQuotes: A(
          'Real customer lines that clearly show this type (≤8 × 200 chars). The list REPLACES the saved one; null clears it',
        ),
        distinguishesFrom: S('One line on how this type differs from the types it is confused with (≤400 chars); null clears'),
        labelAliases: A(
          'Chat labels or lead tags that mean this type (e.g. "Type: Vendor"); the AI never overrides a type a label implies (≤12 × 60 chars). The list REPLACES the saved one; null clears it',
        ),
        mode: CUSTOMER_TYPE_MODE,
        replyTask: CUSTOMER_TYPE_REPLY_TASK,
        sortOrder: N('Display order'),
      },
      ['slug', 'label', 'description'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_customer_type',
    description:
      'Update a customer type. Only fields you pass change: label / description / segmentActive (the type itself), script / requiredFields (merged by key; listRemove {"requiredFields": [keys]} removes, listReplace ["requiredFields"] replaces) / playbookActive (its playbook), phoneRule (null removes it), recognition criteria keySignals / exampleQuotes / distinguishesFrom / labelAliases (lists replace, null clears; suggest_customer_type_criteria drafts them from staff-confirmed leads). Deactivate (segmentActive=false) instead of deleting a duplicate type.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        segmentId: S('Customer type UUID (segmentId from list_customer_types)'),
        label: S('Display name'),
        description: S('How the classifier recognises this type'),
        segmentActive: B('false = the classifier never assigns this type'),
        script: S('What the AI does for this type (max 12,000 chars)'),
        requiredFields: A(
          'Info to collect — merged into the saved list by key',
          REQUIRED_FIELD_ITEM,
        ),
        ...LIST_MERGE_SCHEMA,
        playbookActive: B('false = script and fields stop applying'),
        phoneRule: PHONE_RULE,
        keySignals: A(
          'Short concrete signals: role words, order size, terminology (≤12 × 120 chars). The list REPLACES the saved one; null clears it',
        ),
        exampleQuotes: A(
          'Real customer lines that clearly show this type (≤8 × 200 chars). The list REPLACES the saved one; null clears it',
        ),
        distinguishesFrom: S('One line on how this type differs from the types it is confused with (≤400 chars); null clears'),
        labelAliases: A(
          'Chat labels or lead tags that mean this type (e.g. "Type: Vendor"); the AI never overrides a type a label implies (≤12 × 60 chars). The list REPLACES the saved one; null clears it',
        ),
        mode: CUSTOMER_TYPE_MODE,
        replyTask: CUSTOMER_TYPE_REPLY_TASK,
      },
      ['segmentId'],
    ),
    annotations: WRITE,
  },

  // ── Template offers ─────────────────────────────────────────────────────────
  {
    name: 'list_template_offers',
    description:
      'Template offers: per WhatsApp broadcast template, the offer brief and preferred products the AI uses when a customer replies to that template (within 14 days). Includes linked product names and availability.',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'create_template_offer',
    description:
      'Create the offer for a broadcast template. When a customer replies to that template within 14 days (WhatsApp), the brief is given to the AI as VERIFIED FACTS that override conflicting general rules, and productIds are shared first (full catalog stays searchable). One offer per template per number.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        templateName: S('Exactly as in DoubleTick / WhatsApp, e.g. "breccia"'),
        title: S('Offer name'),
        brief: S(
          'Stock, prices, sizes and how to answer. Every figure here is treated as authorized by the price check',
        ),
        productIds: A('Preferred product UUIDs, shared first'),
        whatsappInstanceId: S(
          'Only for this WhatsApp number (UUID); omit for all numbers',
        ),
        validUntil: S(
          'ISO date/time after which the offer is ignored (stale prices never quoted)',
        ),
        isActive: B('Default true'),
      },
      ['templateName', 'title', 'brief'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_template_offer',
    description:
      'Update a template offer. Only fields you pass change; productIds replaces the list.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        offerId: S('Template offer UUID'),
        templateName: S('Template name'),
        title: S('Offer name'),
        brief: S('Offer brief (verified facts for the AI)'),
        productIds: A('Preferred product UUIDs — replaces the list'),
        whatsappInstanceId: S(
          'WhatsApp number UUID, or empty string for all numbers',
        ),
        validUntil: S('ISO date/time, or empty string for no expiry'),
        isActive: B('On/off'),
      },
      ['offerId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_template_offer',
    description:
      'Delete a template offer. Prefer isActive=false to keep it for later. Requires confirm=true.',
    scope: 'ai.write',
    inputSchema: obj(
      { offerId: S('Template offer UUID'), confirm: B('Must be true') },
      ['offerId', 'confirm'],
    ),
    annotations: DELETE,
  },

  // ── Behavior rules ──────────────────────────────────────────────────────────
  {
    name: 'create_ai_behavior_rule',
    description:
      'Add a behavior rule the AI must follow; Validate checks replies against it when it applies. Always-on (every prompt) if isCoreRule=true or the name contains never fabricate / address / customer name / one question / expert tone / international / language; otherwise it applies on turns whose topic tags match (tags are generated in the background; until then it is always-on). Scope product- or template-specific rules explicitly ("for X ONLY") — or use a template offer / customer type script instead.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        ruleName: S(
          'Short unique name; Validate cites it when blocking a reply',
        ),
        content: S('The rule, specific and scoped'),
        category: S(
          'Behavioral | Tone | Pricing | Qualification | Guardrail | FAQ …',
        ),
        priority: N('0–100, higher first'),
        isCoreRule: B('true = always in every prompt'),
        isActive: B('Default true'),
        audience: S('Who the rule is for: all (default) | domestic | international. Home country = the org\'s defaultCountryCode; the AI gets the rule only for matching customers.'),
        customerTypes: A('Customer type slugs this rule applies to (list_customer_types); omit or [] = every type. A likely (unconfirmed) type never activates a type-specific rule.'),
      },
      ['ruleName', 'content', 'category'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_ai_behavior_rule',
    description:
      'Update a behavior rule. Only fields you pass change (customerTypes merges by value). Changing its name or text clears its topic tags; the background auto-tagger regenerates them (meanwhile the rule is always-on). Audience, on/off, priority and core changes keep the tags.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        ruleId: S('Rule UUID'),
        ruleName: S('Name'),
        content: S('Rule text'),
        category: S('Category'),
        priority: N('0–100'),
        isCoreRule: B('Always in every prompt'),
        isActive: B('On/off'),
        audience: S('Who the rule is for: all (default) | domestic | international. Home country = the org\'s defaultCountryCode; the AI gets the rule only for matching customers.'),
        customerTypes: A('Customer type slugs this rule applies to; omit or [] = every type. Merged by value (union); listRemove {"customerTypes": [...]} removes, listReplace ["customerTypes"] replaces.'),
        ...LIST_MERGE_SCHEMA,
      },
      ['ruleId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_ai_behavior_rule',
    description:
      'Delete a behavior rule. Prefer isActive=false. Requires confirm=true.',
    scope: 'ai.write',
    inputSchema: obj({ ruleId: S('Rule UUID'), confirm: B('Must be true') }, [
      'ruleId',
      'confirm',
    ]),
    annotations: DELETE,
  },

  // ── Pricing & negotiation ───────────────────────────────────────────────────
  {
    name: 'create_pricing_rule',
    description:
      'Add a discount / floor-price rule. Shown to the AI ONLY on price-related turns, as "ruleType: Discount X% / MinPrice Y" — so put the condition in ruleType text (condition JSON, discountAmount and productId are stored but not shown to the AI).',
    scope: 'ai.write',
    inputSchema: obj(
      {
        ruleType: S(
          'Label the AI reads, including the condition, e.g. "Bulk order 1000+ sqft"',
        ),
        condition: {
          type: 'object',
          description: 'Stored for reference, e.g. {"minQuantity":1000}',
        },
        discountPercentage: N('Discount % the AI may offer'),
        minimumPrice: N('Floor price the AI must not go below'),
        discountAmount: N('Flat discount (stored, not shown to the AI)'),
        productId: S('Optional product UUID (stored, not shown to the AI)'),
        isActive: B('Default true'),
      },
      ['ruleType'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_pricing_rule',
    description: 'Update a pricing rule. Only fields you pass change.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        ruleId: S('Pricing rule UUID'),
        ruleType: S('Label the AI reads'),
        condition: { type: 'object', description: 'Stored condition' },
        discountPercentage: N('Discount %'),
        minimumPrice: N('Floor price'),
        discountAmount: N('Flat discount'),
        productId: S('Product UUID'),
        isActive: B('On/off'),
      },
      ['ruleId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_pricing_rule',
    description: 'Delete a pricing rule. Requires confirm=true.',
    scope: 'ai.write',
    inputSchema: obj(
      { ruleId: S('Pricing rule UUID'), confirm: B('Must be true') },
      ['ruleId', 'confirm'],
    ),
    annotations: DELETE,
  },
  {
    name: 'get_negotiation_authority',
    description:
      'How far the AI may bargain and when quotes need manager approval (null = not configured: quote discounts fall back to 0%).',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'update_negotiation_authority',
    description:
      'Set bargaining limits. maxDiscountPercent / autoApprovalDiscountPercent / allowCustomPricing / allowProductSubstitution are shown to the AI on price turns; maxDiscountPercent, autoApprovalDiscountPercent and approvalRequiredAmount are enforced when the AI generates a quote (above the auto-approval limit → manager approval). Only fields you pass change.',
    scope: 'ai.write',
    inputSchema: obj({
      maxDiscountPercent: N('Absolute max discount %'),
      autoApprovalDiscountPercent: N('Discount % allowed without approval'),
      approvalRequiredAmount: N(
        'Quote value (₹) above which manager approval is required',
      ),
      allowCustomPricing: B('May offer custom prices'),
      allowProductSubstitution: B('May suggest alternative products'),
      allowPaymentPlanNegotiation: B(
        'Stored; not used by the reply engine today',
      ),
    }),
    annotations: WRITE,
  },

  // ── Escalation ──────────────────────────────────────────────────────────────
  {
    name: 'list_escalation_rules',
    description:
      'Org escalation rules — situations where the AI hands the chat to a human immediately. Built-in triggers (asks for a human / manager, severe anger, repeated frustration) always apply on top of these.',
    scope: 'ai.read',
    inputSchema: obj({}),
    annotations: READ,
  },
  {
    name: 'create_escalation_rule',
    description:
      'Add an escalation trigger (checked on every message; the AI may only escalate for a listed trigger). If the org has none, "refund request" and "legal/contract discussion" apply by default — adding any rule replaces those defaults. Rules that only say to escalate price questions are ignored (the AI answers prices from real data). Too many broad rules = too many handoffs.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        rule: S(
          'The situation in one sentence, e.g. "Customer wants to cancel a confirmed order"',
        ),
        priority: S('low | medium | high | urgent (default medium)'),
        isActive: B('Default true'),
      },
      ['rule'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_escalation_rule',
    description: 'Update an escalation rule. Only fields you pass change.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        ruleId: S('Escalation rule UUID'),
        rule: S('Situation'),
        priority: S('low | medium | high | urgent'),
        isActive: B('On/off'),
      },
      ['ruleId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_escalation_rule',
    description: 'Delete an escalation rule. Requires confirm=true.',
    scope: 'ai.write',
    inputSchema: obj(
      { ruleId: S('Escalation rule UUID'), confirm: B('Must be true') },
      ['ruleId', 'confirm'],
    ),
    annotations: DELETE,
  },

  // ── Objection playbooks ─────────────────────────────────────────────────────
  {
    name: 'upsert_objection_playbook',
    description:
      "Create or update (by objectionType) how the AI handles a kind of pushback. When the Understand step matches a message to this type, goal / instructions / framework go into that turn's prompt.",
    scope: 'ai.write',
    inputSchema: obj(
      {
        objectionType: S(
          'PRICE | TRUST | TIMING | COMPETITOR | FEATURE | AUTHORITY, or a custom type name',
        ),
        instructions: S('What to say / do'),
        goal: S('What a good outcome looks like'),
        responseFramework: S(
          'Optional structure, e.g. "Acknowledge → Reframe value → Offer sample"',
        ),
        isActive: B('Default true'),
      },
      ['objectionType', 'instructions'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_objection_playbook',
    description: 'Delete an objection playbook. Requires confirm=true.',
    scope: 'ai.write',
    inputSchema: obj(
      { playbookId: S('Objection playbook UUID'), confirm: B('Must be true') },
      ['playbookId', 'confirm'],
    ),
    annotations: DELETE,
  },

  // ── Buying signals ──────────────────────────────────────────────────────────
  {
    name: 'create_custom_intent',
    description:
      'Add a buying signal (e.g. SITE_VISIT_REQUEST). When a customer message is tagged with it, scoreWeight is added to the lead\'s buying-signal score — once per signal per lead, max 100; Hot ≥ 60, Warm ≥ 30 (Warm counts as qualified for stage progression).',
    scope: 'ai.write',
    inputSchema: obj(
      {
        intentName: S('UPPER_SNAKE_CASE label'),
        description: S('When a message counts as this intent'),
        scoreWeight: N('0–100 points added to the lead score'),
        isActive: B('Default true'),
      },
      ['intentName', 'description'],
    ),
    annotations: WRITE,
  },
  {
    name: 'update_custom_intent',
    description: 'Update a buying signal. Only fields you pass change.',
    scope: 'ai.write',
    inputSchema: obj(
      {
        intentId: S('Custom intent UUID'),
        intentName: S('Label'),
        description: S('When it applies'),
        scoreWeight: N('0–100'),
        isActive: B('On/off'),
      },
      ['intentId'],
    ),
    annotations: WRITE,
  },
  {
    name: 'delete_custom_intent',
    description: 'Delete a buying signal. Requires confirm=true.',
    scope: 'ai.write',
    inputSchema: obj(
      { intentId: S('Custom intent UUID'), confirm: B('Must be true') },
      ['intentId', 'confirm'],
    ),
    annotations: DELETE,
  },
];

export const MCP_ORCHESTRATION_TOOL_NAMES = new Set(
  MCP_ORCHESTRATION_TOOLS.map((t) => t.name),
);
