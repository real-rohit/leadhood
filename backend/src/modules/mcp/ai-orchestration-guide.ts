import { buildTuneupPrompt } from '../ai-tuneup/ai-tuneup.guide.js';
/**
 * AI Orchestration guide for MCP clients (§10ax). One source of truth for what every setting on the
 * dashboard's AI Orchestration page actually does in the live reply engine — returned by the
 * `get_ai_orchestration_guide` tool, and the basis of the orchestration tools' descriptions.
 *
 * Written from the code, not from intentions: where a stored field has no live effect today it says
 * so, so an AI setting up an org doesn't spend
 * effort on something that does nothing. Keep it in sync when the engine changes.
 */

export const AI_ORCHESTRATION_OVERVIEW = `
How the AI answers one customer message (WhatsApp / Instagram / Messenger):

1. GROUP — messages arriving within the "message aggregation delay" (AI Sandbox → Message Delay, default
   15 s) are answered together.
2. SAFETY GATES — nothing is sent if AI is paused for the chat, the customer sent STOP, the other side
   is a bot, or the org's daily spend cap is reached.
3. UNDERSTAND (one cheap model call) — intent, reply language (Hindi / Hinglish / English, mirrored
   from the customer), which objection playbook fits, and whether an ESCALATION TRIGGER fired
   (base triggers + the org's escalation rules). A fired trigger pauses AI and opens a human task.
   Separately the CUSTOMER TYPE classifier assigns a type: on the first N customer messages, then every
   K, and when staff edit facts / labels / the type. A guess below the auto-apply confidence is
   'provisional' (likely): it never switches the reply mode, never blocks sales follow-ups and shows a
   Likely badge. A type set by staff is never changed by the AI (owner/admin can unlock). Thresholds
   have per-model defaults (segmentClassification in get_ai_orchestration_settings). A segment's phone
   rule is checked first and wins over the chat.
4. BUILD CONTEXT — business identity, always-on behavior rules, this turn's matching rules, the
   customer type's script, the active TEMPLATE OFFER (if the customer is replying to a broadcast
   template within 14 days), pricing/negotiation limits (only on price-related turns), the matching
   objection playbook, knowledge (reviews / past projects / battlecards, only on turns where they
   help), and the list of info still to collect (stage exit criteria + customer-type fields).
5. REPLY LOOP (up to 5 model rounds) — the AI may call tools: search_products, update_lead_info
   (saves collected info into lead facts), save_lead_memory, schedule_followup, park_for_later,
   escalate_to_human, draft_product_enquiry, and draft_proforma when aiDraftProforma is on, send_catalog_products when aiSendCatalogProducts is on
   (a draft PI at catalog rates + a task for the lead owner to check and send it).
   search_products runs the Product Discovery engine (AI Orchestration → Product Discovery, tools
   get/update_product_discovery_settings, test_product_search, list_recent_product_searches,
   index_all_product_photos). It works for products and services in any business: it reads the
   catalog's own categories, colours and item names; a category or colour the customer names is a
   filter (categoryPolicy / colorPolicy); a budget or "cheapest" stays inside it unless budgetFallback
   allows another category; a name the catalog does not have is reported as not available
   (noMatchAction); business words go in synonyms; a customer photo is matched against every indexed
   photo of each item and checked by the AI. Items without photos (services) are offered as text
   (itemsWithoutPhotos). Try every change with test_product_search before and after saving.
   Merchant controls: pinRules (pin / hide one product for a query term, with expiry), unpricedItems
   (show | hide | price_on_request), inStockOnly (metadata.stock_status), searchableFields (metadata
   keys such as slab_thickness, finish, size, brand: "18mm polished" filters by them), categoryOverrides
   (photo strictness / browse order / budget fallback for one category), photoCheckModel, spellingModel,
   photoAiCandidates. Photo accuracy: photoCrop (one AI call finds the product in the customer photo,
   the crop is searched with the whole photo), patchEmbeddings (close-up crop vectors, then
   index_all_product_photos); keep a technique only when measure_photo_search or retest says it helps.
   Accuracy is proven by labels ("Check AI matches"): list_product_search_checks → label_product_search
   (right | wrong_product + correctProductId | not_have | not_product; undo_product_search_label). A
   labelled photo becomes a photo of the right product for future searches. get_product_search_accuracy
   gives photo top-1 / top-3 and text right / wrong for 30 days (goal 90%). retest_product_searches
   replays every checked search with the current or a patched setting (vector-only is cheap; aiCheck
   costs); suggest_product_discovery_settings tries a small grid and applies nothing. Every save is a
   version (list_product_discovery_versions, undo_product_discovery_settings); update_product_discovery_settings
   refuses a change the replay says makes checked searches worse unless confirmWorse. Catalog health:
   get_catalog_search_health → fix_catalog_search_health (build_vectors, reindex_model after an embedding
   model change in AI settings, index_patches, merge_spelling with a preview first, set_category).
   suggest_product_search_synonyms reads weak searches into synonyms to accept. get_product_search_trend
   shows the weekly trend; a drop alerts owners and admins through the AI Tune-up week.
   Agents check photos where they see them: Photo Gallery (web and app), list_photo_gallery →
   list_photo_checks (what the AI showed for each photo) → label_customer_photo (own chats only; a
   photo the AI never searched takes "this is product X", which teaches but does not count in
   accuracy). The AI learns at once; owners, admins and managers review later with
   list_product_search_labels (unreviewed=true) → approve_product_search_labels or
   change_product_search_label (the old check and its learned photo are taken back).
   Fine tuning over MCP, weekly: label 10-20 searches, review the team's checks, read accuracy,
   suggest settings, retest, save.
6. VALIDATE — every ₹ figure must exist in real data (catalog, offer, rules, conversation) or the
   reply is blocked; then a judge checks the reply against the rules that applied this turn. One
   automatic correction is tried; if it still fails, the reply is NOT sent, AI pauses and a human task
   opens with the draft.
7. AFTER REPLY — stage progression (an AI move out of a stage is blocked until its exit criteria are
   met), handoff on stage / high-value deal, follow-up scheduling.

Test any change safely in the AI Sandbox (dashboard): chat as a customer, simulate template sends,
and see each reply's Understand → Context → Reply → Validate diagnostics. Nothing is sent on WhatsApp.
`.trim();

export interface OrchestrationSettingDoc {
  area: string;
  dashboardTab: string;
  whatItDoes: string;
  whenItApplies: string;
  fields: Record<string, string>;
  mcpTools: { read: string[]; write: string[] };
  gotchas: string[];
}

export const AI_ORCHESTRATION_SETTINGS: OrchestrationSettingDoc[] = [
  {
    area: 'Business identity',
    dashboardTab: 'AI Orchestration → Business Identity',
    whatItDoes:
      'Who the AI is and how it sounds. The agent name, persona, tone and advanced prompt go into every reply prompt.',
    whenItApplies: 'Every reply.',
    fields: {
      companyName:
        'Business name. Also the agent name if agentIdentityName is empty. Required.',
      agentIdentityName:
        'The name the AI introduces itself with (e.g. "Palak"). Leave empty to use companyName.',
      agentPersona:
        'Who the agent is — role, experience, what it helps with. 1–4 sentences.',
      toneOfVoice:
        'How it speaks, e.g. "warm, expert, short WhatsApp-style messages".',
      advancedPrompt:
        'Extra standing instructions added to every prompt. Prefer behavior rules for individual rules (they can be scoped and are checked by Validate); use this only for global framing.',
      industry: 'Industry, for context.',
      description: 'What the business sells and where — context for the AI.',
      targetAudience: 'Who the customers are — context for the AI.',
    },
    mcpTools: {
      read: ['get_business_identity'],
      write: ['update_business_identity'],
    },
    gotchas: [
      'Only the fields you pass are changed.',
      'Language is mirrored from the customer automatically — do not hard-code a reply language here.',
    ],
  },
  {
    area: 'Handoff rules',
    dashboardTab: 'AI Orchestration → Handoff Rules',
    whatItDoes:
      'Deterministic moments where AI stops and a human takes over: a deal value threshold, and per-stage "hand off to human" flags.',
    whenItApplies:
      "After a reply: when the lead's deal value reaches the threshold, or when the AI (not a person) moves the lead INTO a flagged stage. A human task opens and AI pauses on that chat.",
    fields: {
      highValueDealThreshold:
        'Deal value in ₹ at or above which a human takes over. 0 disables it.',
      'stage.handoffToHuman':
        'Per pipeline stage. true = an AI-driven move into this stage hands off to a human. Manual drags never trigger it.',
    },
    mcpTools: {
      read: ['get_ai_orchestration_settings', 'list_lead_stages'],
      write: ['update_ai_orchestration_settings', 'update_lead_stage'],
    },
    gotchas: [
      'Typical setup: flag the stage where qualification is complete (e.g. "Requirement Collected") and set a threshold for big deals.',
    ],
  },
  {
    area: 'Lead Fields (dictionary)',
    dashboardTab: 'AI Orchestration → Lead Fields',
    whatItDoes:
      'The org dictionary of what a lead can hold — one key per fact (name, phone, city, material, quantity, budget, timeline, …). Everything uses it: the AI saves answers under these keys (and is told each field\'s label + description), stage exit criteria and customer-type fields pick their keys from it, the lead page / mobile / filters / Lead Intelligence show and filter these fields across every store and old name.',
    whenItApplies:
      'Always. Until the org saves its own, a proposal built from its current stages and customer types is used.',
    fields: {
      key: 'The fact\'s key. Never rename one that holds data — add the new spelling to aliases instead.',
      label: 'Display name, also shown to the AI.',
      description: 'What the field means — the AI reads this when saving. Be specific ("Delivery/site city of the customer").',
      type: 'string | number | boolean | enum | date. enum needs options (a customer type may narrow them).',
      aliases: 'Other keys that hold the same fact (old engine names, other spellings). Existing data under an alias keeps counting everywhere.',
      role: 'city | state | country | material | quantity | budget | timeline | project_type — tells features which field means what (quotes need the quantity, filters the city, the budget also matches deal value). One field per role.',
      storage: 'facts (default) or a lead column: name | phone | email | company (these four always exist).',
      signals:
        'first_reply_sent, product_shared, price_shared, quote_sent — not fields: detected automatically from messages and quotes, usable as stage exit criteria, never asked of the customer.',
    },
    mcpTools: {
      read: ['get_lead_fields'],
      write: ['update_lead_fields', 'set_lead_field_values'],
    },
    gotchas: [
      'Add a field to Lead Fields BEFORE using its key in a stage exit criterion or a customer type — unknown keys are rejected once the org saved its Lead Fields.',
      'One fact, one field: if two customer types call the city customerCity and fitterCity, keep one field (city) with the other names as aliases.',
      'update_lead_fields merges by key: send only new / changed fields. Delete with listRemove {"fields": [keys]}; listReplace ["fields"] makes the sent list the whole dictionary.',
    ],
  },
  {
    area: 'Customer types (segments)',
    dashboardTab: 'AI Orchestration → Customer Types',
    whatItDoes:
      "Classifies each lead into a customer type (home buyer, builder, dealer, exporter, international…). The type's script is added to every reply for that lead and its fields become info the AI collects.",
    whenItApplies:
      'The classifier checks the first N customer messages, then every K messages, and again when staff edit facts, chat labels or the type (segmentClassification in get_ai_orchestration_settings: mode auto | review, per-model confidence thresholds, switch margin, evidence gate). A guess between the provisional and auto-apply thresholds is "Likely" (provisional): the reply keeps the previous confirmed type\'s mode and the lead shows on Leads → Segment review. A type set by staff, or implied by a chat label / lead tag, is never changed by the AI; a disagreement is recorded for review instead. A lead with no type gets general rules only.',
    fields: {
      label: 'Display name, e.g. "Builder / Project".',
      slug: 'Stable id (lowercase, set at creation). Other data references it — do not rename casually.',
      description:
        'HOW THE CLASSIFIER RECOGNISES the type: who they are, phrases they use, and how to tell them apart from similar types ("do not select for…"). This is the classifier\'s only guidance — write it carefully.',
      phoneRule:
        '{ type: "not_country_code" | "country_code_in", countryCodes: ["91", …] } — checked BEFORE the classifier; a match assigns this type directly and overrides the chat. E.g. International Buyer = not_country_code ["91"]. null = no rule. The classifier never sees phone numbers, so a phone condition written in the description does nothing.',
      script:
        'WHAT THE AI DOES for this type — tone, what to offer, what to ask, what not to do. Added to every reply for leads of this type (up to 12,000 chars). Prices written here count as verified facts for Validate.',
      requiredFields:
        "Info to collect: [{ key (a Lead Fields key — get_lead_fields), label, type: string|number|boolean|enum|array, enumValues (for enum, may narrow the Lead Field options), description? }]. Merged with the current stage's exit criteria by Lead Field (a stage 'location' and a type 'customerCity' are one field, asked once); the AI saves answers with update_lead_info.",
      isActive:
        'Playbook on/off (the script and fields stop applying when off).',
      segmentActive:
        'Type on/off — an inactive type is never assigned by the classifier.',
      mode:
        'sell (default) | collect | ignore. collect = this type SELLS TO US (vendor / supplier): the live reply drops the stage instructions, active offer, pricing, objection playbooks and all sales tools, keeps only the type script, update_lead_info and record_vendor_offering (what they sell → Vendors page / list_vendors); Validate checks the reply against the type script; no follow-ups, session keeper, broadcasts, campaigns, stage moves, buying signals or lost rules for these leads. Reviewing what was collected: get_vendor_review_queue (chat evidence per vendor) → add_vendor_offering / update_vendor_offering / update_vendor verified=true for real suppliers. The AI vendor check (check_vendor, bulk_vendor_action recheck) only SUGGESTS removal: review_vendor_verdicts lists "AI says not a vendor" with the reason; a person decides with decide_vendor_verdict not_vendor (with leadCustomerTypeId or clearLeadCustomerType) or keep; merge_vendors joins duplicates (list_vendor_duplicates). What each vendor sells: reprofile_vendor (AI reads chat, calls, photos, catalogues), list_vendor_photos / add_vendor_photos / update_vendor_photo, add_vendor_catalogue (PDF or website), search_vendors_by_photo; get_vendor_stats / list_vendor_categories / export_vendors; get_vendor_settings / update_vendor_settings (AI processing, photo matching, daily limits). Asking vendors for catalogues or rates: preview_vendor_outreach → create_vendor_outreach (tasks per vendor, lead owner unchanged) → get_vendor_outreach / set_vendor_outreach_outcome. Customer photo matches: get_message_photo_match (stock + vendor matches, internal only) and ask_vendor_draft. find_suppliers_for_product answers "who can supply X". Vendor tools need the Vendors page, and vendor contacts or vendor matches are never given to customers. ignore = the AI pauses on the chat without replying (bot auto-replies, service spam).',
    },
    mcpTools: {
      read: ['list_customer_types', 'suggest_customer_type_criteria', 'get_segment_replay', 'list_segment_replays'],
      write: ['create_customer_type', 'update_customer_type', 'run_segment_replay', 'backfill_segment_sources'],
    },
    gotchas: [
      'Avoid near-duplicate types (e.g. "Builder" and "Builder Hai") — the classifier splits leads between them and one usually has no script. Deactivate duplicates instead of deleting (deleting removes their follow-up/objection playbooks and un-types their leads).',
      'Two broad phone rules that both match a number cancel out (the classifier then decides).',
      "Every active type should have a script; the status checklist flags ones that don't.",
    ],
  },
  {
    area: 'Exit criteria (pipeline stages)',
    dashboardTab: 'AI Orchestration → Pipeline & Exit Criteria',
    whatItDoes:
      "Per stage: the facts that must be known before the AI may move a lead forward OUT of that stage. While a lead is in the stage, these facts are also on the AI's list of info to collect.",
    whenItApplies:
      'Collection: every reply while the lead is in the stage. Gate: whenever the AI proposes moving the lead forward.',
    fields: {
      exitCriteria:
        '[{ key, label }]. key is a Lead Fields key (get_lead_fields; any of its aliases counts) or a system signal (first_reply_sent, product_shared, price_shared, quote_sent). A fact criterion is met when the lead has a non-empty value in any store under any of the field\'s names; a signal when the event happened. Update merges by key (listRemove {"exitCriteria": [keys]} deletes, listReplace replaces).',
      kind: 'open | won | lost | future.',
      autoAdvanceToStageId:
        'Where the lead goes automatically once ALL exit criteria are met (re-checked every time the AI saves info). Use only for straight parts of the pipeline; leave empty where the next stage depends on the customer\'s choice (auto-move rules handle branches).',
      aiInstructions:
        'What the AI should do while a lead is in this stage (the stage\'s script — e.g. the closing steps for a Negotiation stage). Injected into every reply as [CURRENT STAGE]. Replaces the old process engine\'s closing mode.'
    },
    mcpTools: {
      read: ['list_lead_stages'],
      write: ['update_lead_stage', 'create_lead_stage'],
    },
    gotchas: [
      "Pick keys from Lead Fields — the same fact in a stage and a customer type is then one field the AI asks once.",
      'Use signals (first_reply_sent, price_shared, …) for things the system does, not invented fact keys — a fact key nobody saves blocks the stage forever.',
      'An empty list means no gate: the AI may move the lead forward on any evidence.',
      'Manual stage moves by people are never gated.',
      'A rule move blocked by exit criteria is remembered and retried automatically when the missing info arrives (dropped after 14 days or when the lead leaves the stage). The AI panel shows "Waiting to move to …, needs …"; the Pipeline tab shows moves blocked per stage in the last 7 days.',
      'Stages are moved by AUTO-MOVE RULES on the same tab (first reply, sales / nurture intent, keywords, quote sent / accepted / rejected, outcome) — the AI never picks a stage itself; exit criteria gate those moves.',
    ],
  },
  {
    area: 'Follow-ups',
    dashboardTab: 'AI Orchestration → Follow-ups',
    whatItDoes:
      'Automatic follow-up chain for leads who go silent: how often, how many times, on which channels, and when to hand off to a human.',
    whenItApplies: 'After the customer stops replying.',
    fields: {
      followupIntervalMinutes: 'Minutes between attempts. Default 90.',
      followupMaxAttempts:
        'Attempts before the lead is parked to Future / nurture-later. Default 5.',
      followupChannels: "Subset of ['whatsapp','instagram','messenger'].",
      followupAutoEscalateOnSilence:
        'After max attempts + continued silence, open a human task. Default true.',
      followupEscalateAfterSilenceHours:
        'Hours to wait after the LAST follow-up (the max-attempts one) with no customer reply before parking the lead and opening that task. Counted from our last message, not the customer\'s. Default 24.',
      followupBucketsEnabled:
        'Follow-up buckets (hot / warm / cold). Sending limits allow ~50 AI follow-ups a day on prod, so hot leads (wrote within followupHotWithinDays or buying signal ≥ 30) go first, warm get what is left, cold (no customer message for followupColdAfterDays) get none — reach them with a broadcast (Leads filter customerSilentMinDays). Campaign follow-ups / agent reminders exempt. Default true.',
      followupHotWithinDays: 'Hot bucket window in days. Default 7.',
      followupColdAfterDays: 'Cold after this many days without a customer message. Default 30.',
      silentTaskEnabled:
        'Silent lead → agent task, independent of follow-ups (Evolution quotas mean most silent leads never reach max attempts). AI keeps running; the task closes itself when the customer replies; only in business hours (organizations.settings.businessHours); only silences that began after the feature started. Default true.',
      silentTaskAfterMinutes:
        'Lead that replied at least once: minutes after our reply with no answer before the task opens. Default 60.',
      neverRepliedTaskAfterHours:
        'New lead that never replied: hours after it came in before a lower-priority "first call" task opens. Default 24.',
      missedTaskFallbackEnabled:
        'Lead task overdue fallbackAfterHours (default 48) with no agent message / call / note and no customer reply → one approved Utility template from the DoubleTick number into the customer\'s chat. Never from a personal number; team alerts in-app only. fallbackMaxPerDay (50, hot stages first), fallbackRepeatDays (7 per number), fallbackScope personal_only | all_chats. Log: list_followup_fallbacks. Default false.',
    },
    mcpTools: {
      read: ['get_ai_orchestration_settings', 'list_followup_fallbacks'],
      write: ['update_ai_orchestration_settings'],
    },
    gotchas: [
      "WhatsApp official APIs only allow free-form messages within 24 h of the customer's last message — see Nurture → Channels for the session keeper.",
    ],
  },
  {
    area: 'Behavior rules',
    dashboardTab:
      'AI Orchestration → Behavior Rules (also holds pending coaching reviews)',
    whatItDoes:
      'Plain-language rules the AI must follow ("one question per message", "never quote transport cost"). Validate checks every reply against the rules that applied to it.',
    whenItApplies:
      'ALWAYS-ON rules go into every prompt: isCoreRule=true, a name containing never fabricate / address / customer name / one question / expert tone / international / language, or a rule with no tags yet. Other rules apply only on turns whose topic tags or intent match (e.g. tag "pricing" on price questions).',
    fields: {
      ruleName: 'Short unique name. Validate cites it when it blocks a reply.',
      content:
        'The rule. Be specific and scoped ("for X ONLY") — Validate enforces it literally.',
      category:
        'Grouping label, e.g. Behavioral, Tone, Pricing, Qualification, Guardrail, FAQ.',
      priority: 'Higher first. 0–100.',
      isActive: 'On/off.',
      isCoreRule: 'true = always in the prompt regardless of topic.',
      tags: 'Topic tags used to decide when the rule applies. Editing a rule clears its tags and the background auto-tagger regenerates them (until then it is treated as always-on).',
    },
    mcpTools: {
      read: ['list_ai_behavior_rules'],
      write: [
        'create_ai_behavior_rule',
        'update_ai_behavior_rule',
        'delete_ai_behavior_rule',
        'retag_general_rules',
      ],
    },
    gotchas: [
      'A rule written for one product/template ("Breccia…") but not scoped will be enforced on every chat. Put template-specific facts in a Template Offer, and type-specific guidance in the customer type\'s script.',
      'Keep always-on rules few and short — they are in every prompt.',
    ],
  },
  {
    area: 'Pricing rules',
    dashboardTab: 'AI Orchestration → Pricing',
    whatItDoes: 'Discounts and floor prices the AI may quote.',
    whenItApplies:
      'Only on price-related turns (price / quote / proposal / negotiation / discount intents). The prompt shows each active rule as "ruleType: Discount X% / MinPrice Y".',
    fields: {
      ruleType: 'Short label shown to the AI, e.g. "Bulk 1000+ sqft".',
      condition:
        'JSON describing when it applies, e.g. { "minQuantity": 1000 } — stored for reference; the AI only sees ruleType.',
      discountPercentage: 'Percent discount the AI may offer.',
      minimumPrice: 'Floor price the AI must not go below.',
      discountAmount: 'Flat discount — stored, not shown to the AI.',
      productId:
        'Optional product UUID the rule belongs to — stored, not shown to the AI.',
      isActive: 'On/off.',
    },
    mcpTools: {
      read: ['list_pricing_rules'],
      write: [
        'create_pricing_rule',
        'update_pricing_rule',
        'delete_pricing_rule',
      ],
    },
    gotchas: [
      'Put the condition in ruleType text too — it is the only part the AI reads.',
    ],
  },
  {
    area: 'Negotiation authority',
    dashboardTab: 'AI Orchestration → Negotiation',
    whatItDoes:
      'How far the AI may bargain, and when a quote needs manager approval.',
    whenItApplies:
      'Price-related turns (shown in the prompt) and when the AI generates a quote/proposal (checked by the negotiation guardrail).',
    fields: {
      maxDiscountPercent:
        'Absolute maximum discount. Shown to the AI and enforced on quotes.',
      autoApprovalDiscountPercent:
        'Discount the AI may give without approval. Above it → manager approval.',
      approvalRequiredAmount:
        'Quote value (₹) above which manager approval is required.',
      allowCustomPricing:
        'Whether the AI may offer custom prices. Shown to the AI.',
      allowProductSubstitution:
        'Whether the AI may suggest alternative products. Shown to the AI.',
      allowPaymentPlanNegotiation:
        'Stored; not used by the reply engine today.',
    },
    mcpTools: {
      read: ['get_negotiation_authority'],
      write: ['update_negotiation_authority'],
    },
    gotchas: [
      'With no negotiation settings, quote discounts fall back to 0% (no discount allowed).',
    ],
  },
  {
    area: 'Escalation rules',
    dashboardTab: 'AI Orchestration → Escalation',
    whatItDoes:
      'Extra situations (beyond the built-in ones) where the AI must hand the chat to a human immediately.',
    whenItApplies:
      'Understand step, every message. Built-in triggers always apply: asks for a human, asks for a manager, severe anger/abuse, repeated frustration. If the org has no escalation rules, "refund request" and "legal/contract discussion" are added by default.',
    fields: {
      rule: 'The situation, in one sentence, e.g. "Customer wants to cancel a confirmed order".',
      priority:
        'low | medium | high | urgent (default medium) — shown with the trigger.',
      isActive: 'On/off.',
    },
    mcpTools: {
      read: ['list_escalation_rules'],
      write: [
        'create_escalation_rule',
        'update_escalation_rule',
        'delete_escalation_rule',
      ],
    },
    gotchas: [
      'Rules that only say "escalate price questions" are ignored — the AI answers prices itself from real data.',
      'The model may only escalate for a listed trigger; anything else is discarded. Too many broad rules = too many handoffs.',
    ],
  },
  {
    area: 'Objection playbooks',
    dashboardTab: 'AI Orchestration → Objection Playbooks',
    whatItDoes:
      'How to respond to a type of pushback (price, trust, timing, competitor, authority…).',
    whenItApplies:
      "When Understand matches the message to an objection type, that playbook's goal / instructions / framework go into the prompt for that turn.",
    fields: {
      objectionType:
        'PRICE | TRUST | TIMING | COMPETITOR | FEATURE | AUTHORITY, or a custom type name. One playbook per type — saving an existing type updates it.',
      goal: 'What a good outcome looks like.',
      instructions: 'What to say / do. Required.',
      responseFramework:
        'Optional structure, e.g. "Acknowledge → Reframe value → Offer sample".',
      isActive: 'On/off.',
    },
    mcpTools: {
      read: ['list_objection_playbooks'],
      write: ['upsert_objection_playbook', 'delete_objection_playbook'],
    },
    gotchas: [],
  },
  {
    area: 'Buying signals (custom intents)',
    dashboardTab: 'AI Orchestration → Buying Signals',
    whatItDoes:
      'Signals that a customer is ready to buy (e.g. FACTORY_VISIT, PRICE_ASK). When the fact-extractor tags a customer message with one, its weight is added to the lead\'s buying-signal score — once per signal per lead, capped at 100. Hot ≥ 60, Warm ≥ 30. The score is shown in the inbox, leads list and lead page, sorts/filters leads, and a Warm score counts as qualified for automatic stage progression.',
    whenItApplies: 'Every message, during pre-extraction.',
    fields: {
      intentName: 'UPPER_SNAKE_CASE label.',
      description: 'When a message counts as this intent.',
      scoreWeight: '0–100 points added to the lead\'s score the first time this signal is seen.',
      isActive: 'On/off.',
    },
    mcpTools: {
      read: ['list_custom_intents'],
      write: [
        'create_custom_intent',
        'update_custom_intent',
        'delete_custom_intent',
      ],
    },
    gotchas: [],
  },
  {
    area: 'Template offers',
    dashboardTab: 'AI Orchestration → Template Offers',
    whatItDoes:
      'Per WhatsApp broadcast template: the offer brief (stock, prices, how to answer) and preferred products. Replaces the old per-template processes.',
    whenItApplies:
      'When the customer replies to that template within 14 days of it being sent (WhatsApp only). The brief is treated as verified facts and OVERRIDES conflicting general rules; its products are shared first (the full catalog stays searchable).',
    fields: {
      templateName: 'Exactly as in DoubleTick / WhatsApp.',
      title: 'Offer name.',
      brief:
        'Stock, prices, sizes and how to answer. Validate treats every figure here as authorized.',
      productIds:
        'Preferred product UUIDs (from search_products / list products), shared first.',
      whatsappInstanceId:
        'Only for one WhatsApp number; null = all numbers. A number-specific offer beats an all-numbers one.',
      validUntil:
        'ISO date; after it the offer is ignored so stale prices are never quoted. null = no expiry.',
      isActive: 'On/off.',
    },
    mcpTools: {
      read: ['list_template_offers'],
      write: [
        'create_template_offer',
        'update_template_offer',
        'delete_template_offer',
      ],
    },
    gotchas: [
      'One offer per template per number.',
      'Set validUntil for time-limited prices.',
      'Test it in the AI Sandbox with "Send template", then reply as the customer.',
    ],
  },
  {
    area: 'Knowledge',
    dashboardTab: 'AI Orchestration → Knowledge',
    whatItDoes:
      'Reference material the AI can cite: FAQ & battlecards, past projects, customer reviews.',
    whenItApplies:
      'Only on turns where it helps, up to 3 items each: reviews and past projects on trust / FAQ / objection turns (picked by relevance), battlecards on competitor objections. Reviews must be approved to be used.',
    fields: {
      battlecards: 'competitorName, strengths, differentiators.',
      caseStudies: 'Past projects: title, summary, outcome.',
      testimonials: 'Customer reviews: title, content, approved.',
    },
    mcpTools: {
      read: ['list_battlecards', 'list_case_studies', 'list_testimonials'],
      write: ['create_battlecard', 'create_case_study', 'create_testimonial'],
    },
    gotchas: [],
  },
  {
    area: 'Nurture',
    dashboardTab: 'AI Orchestration → Nurture',
    whatItDoes:
      'Vocabulary (customer types, intents, engagement statuses the classifier uses), channel/session settings, and nurture playbooks = the scheduled follow-up/drip messages per customer type.',
    whenItApplies:
      'Nurture playbooks affect scheduled follow-ups only, never live replies.',
    fields: {},
    mcpTools: {
      read: ['list_nurture_playbooks', 'list_nurture_segments'],
      write: ['update_nurture_playbook'],
    },
    gotchas: [
      'To change live replies, edit customer types, behavior rules or objection playbooks instead.',
    ],
  },
  {
    area: 'Cost controls',
    dashboardTab: 'AI Orchestration → Cost Controls',
    whatItDoes: 'Daily and monthly AI credit limits for the whole org, plus per-service daily limits.',
    whenItApplies:
      "Before every paid AI call. When today's (or this month's) credits reach the limit, AI pauses org-wide and owners/admins are notified (\"Today's 500-credit AI limit is used up\"); it stays paused until resumed.",
    fields: {
      dailySpendCapCredits: 'Daily limit in credits. 0 / null = no limit.',
      monthlySpendCapCredits: 'Monthly limit in credits. 0 / null = no limit.',
      serviceDailyCapCredits: 'Per-service daily limits in credits, e.g. { replies: 300 }. Only the services sent change.',
      resumeAfterSpendCap: 'true = clear a spend-cap pause.',
    },
    mcpTools: {
      read: ['get_ai_spend_cap', 'get_ai_orchestration_settings'],
      write: ['update_ai_orchestration_settings'],
    },
    gotchas: [
      'Limits are kept in credits exactly as set: a later change of the credit rate does not change the number.',
    ],
  },
  {
    area: 'AI Tune-up',
    dashboardTab: 'Automation → AI Tune-up',
    whatItDoes:
      'Weekly care of the AI sales assistant: a health strip (7 numbers, this week vs last) and 6 cards — 3 always-on tasks (label 15 AI mistakes, rule proposals & watches, provider errors) and 3 rotating theme tasks (week 1 Money & cache, 2 Mistakes & judge, 3 Conversations, 4 Segments, pipeline, calls). Each card closes itself from data or asks the owner one decision. An MCP-connected agent runs it: get_ai_tuneup → run_ai_tuneup_task per task → decide_ai_tuneup_task → complete_ai_tuneup_task.',
    whenItApplies:
      'Every week from the configured weekday/hour (default Monday 09:00 org time). Findings are SQL over the org\'s own data, never a model call; money and language numbers are computed once a night and shown with "computed n hours ago".',
    fields: {
      enabled: 'true = weekly run + notification. false = nothing is created or sent.',
      weekday: 'ISO weekday 1 (Monday) … 7 (Sunday) when the week opens and owners are notified.',
      hour: 'Hour 0–23 in the org timezone for the notification.',
      recipients: '"owners_admins" (default) or an explicit list of member ids. A list replaces, it never merges.',
      whatsapp: 'true = also send one English WhatsApp text per recipient with a verified phone, through the default agent-notifier number (or notifierInstanceId).',
      notifierInstanceId: 'WhatsApp instance to send the text from; empty = the default agent notifier.',
      reminder: 'true (default) = ping again 3 days later when fewer than half the cards are done.',
      anchorWeekStart: 'ISO date of the org\'s first run; the 4-week rotation counts from it. Set once.',
    },
    mcpTools: {
      read: ['get_ai_tuneup', 'list_ai_tuneup_history', 'get_ai_tuneup_settings', 'inspect_ai_calls', 'get_ai_decision_trace', 'get_ai_harness_stats', 'list_ai_reply_samples'],
      write: ['run_ai_tuneup_task', 'decide_ai_tuneup_task', 'complete_ai_tuneup_task', 'skip_ai_tuneup_task', 'update_ai_tuneup_settings'],
    },
    gotchas: [
      'Owner/admin only for every action (managers can read the week). A manager gets a readable "Only an owner or admin can run the AI Tune-up".',
      'A task may call only the MCP tools run_ai_tuneup_task lists for it. costly tools spend the org\'s AI budget — quote the expected cost and spendCapHeadroom and wait for a yes. write tools need the owner\'s decision recorded with decide_ai_tuneup_task first.',
      'complete_ai_tuneup_task refuses while a decision is required and missing; the server fills result.mcpCalls from its own audit log — the agent never lists its calls.',
      'Numbers that need roadmap R2 usage-log columns show "available after R2"; never estimate them.',
      'The four log tools (inspect_ai_calls, get_ai_decision_trace, get_ai_harness_stats, list_ai_reply_samples) are read-only, phone-masked, trimmed and small (default 10 rows, max 50). Use them when a card needs evidence; get_ai_tuneup names the log tool per task (logToolsByTask).',
    ],
  },
];

/**
 * The agent "skill" for the weekly AI Tune-up, its per-task log tools and the copy prompt live in
 * one place (ai-tuneup/ai-tuneup.guide.ts) so get_ai_tuneup, GET /ai/tuneup and this guide never
 * drift; they are re-exported here for the MCP module and its specs.
 */
export { AI_TUNEUP_GUIDE, AI_TUNEUP_LOG_TOOLS } from '../ai-tuneup/ai-tuneup.guide.js';
export const buildAiTuneupPrompt = buildTuneupPrompt;

export const AI_ORCHESTRATION_SETUP_ORDER = [
  'Business identity — agent name, persona, tone.',
  'Lead Fields — review the proposed dictionary: one field per fact, old names as aliases, roles set; save it.',
  'Pipeline — stages, exit criteria per stage, auto-move rules; flag the "qualified, hand off now" stage.',
  'Customer types — clear descriptions, a script and fields for each; phone rule for international; deactivate duplicates.',
  'Behavior rules — a few always-on basics (one question per message, never fabricate, language); scope the rest.',
  'Escalation rules, objection playbooks, pricing + negotiation limits.',
  'Template offers for each broadcast template in use, with validUntil for time-limited prices.',
  'Knowledge — battlecards, past projects, approved reviews.',
  'Follow-up policy, high-value threshold, daily spend cap.',
  "Test in the AI Sandbox; read each reply's diagnostics; adjust.",
  'Every week: run the AI Tune-up (get_ai_tuneup).',
];

/** Not configurable via MCP on purpose. */
export const AI_ORCHESTRATION_NOT_EXPOSED =
  'AI provider, models and API keys (Settings → AI): get_ai_model_settings / list_ai_models / update_ai_model_settings (owner/admin). Keys are write-only and never returned. ' +
  'The members\' AI Agent (staff copilot) is its own service: update_ai_model_settings serviceModels.assistant (e.g. Claude claude-haiku-5-5, effort low); unset = Claude Haiku 5.5 when the org has a Claude key (every text service does), else Gemini (assistantModel). Its daily budgets live in update_agent_watch_settings (assistantDailyUsd per org, memberDailyBudgetUsd per member).';
