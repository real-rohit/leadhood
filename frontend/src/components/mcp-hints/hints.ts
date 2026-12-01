/**
 * MCP hints: for every dashboard page, ready-to-copy prompts that do that page's work from the
 * user's own AI (Claude, ChatGPT…) over the Leadhood MCP connector. The header button shows the
 * hints of the page you are on.
 *
 * Rules (checked by `node scripts/check-mcp-hints.mjs`):
 * - every `src/app/dashboard/** /page.tsx` route has an entry here;
 * - an entry has `hints`, or `same` (another route's hints), or `none` (why no button: MCP does
 *   not fit the page, or its tools are not built yet);
 * - every tool named in `tools` exists in the backend MCP catalogue;
 * - every hint id has a title in `src/i18n/app/webMcpHints.ts` (`webMcpHints.<id>`).
 *
 * Prompts are pasted into the user's AI, so they stay in English whatever the screen language is.
 * `{id}`, `{userId}`, `{instanceId}`, `{stepId}` are filled from the page URL; `<…>` parts are for
 * the user to fill in.
 */

export interface McpHint {
  /** Unique id; its title is the i18n key `webMcpHints.<id>`. */
  id: string;
  /** MCP tools the prompt leads the AI to (shown as badges, checked against the backend). */
  tools: string[];
  prompt: string;
}

export interface McpHintPage {
  hints?: McpHint[];
  /** Prompts per tab (key = the tab's value); shown instead of `hints` while that tab is open. */
  tabs?: Record<string, McpHint[]>;
  /** Use another route's hints. */
  same?: string;
  /** No MCP hints button on this page, and why. */
  none?: string;
}

const h = (id: string, tools: string[], prompt: string): McpHint => ({ id, tools, prompt });

const WEBSITE_NONE = 'This page\'s tools are not on MCP yet (the blog, domains, forms, CTAs and landing pages are).';

export const MCP_HINT_PAGES: Record<string, McpHintPage> = {
  '/dashboard': {
    hints: [
      h('home.pulse', ['get_business_pulse', 'get_analytics_summary'], 'Give me today\'s business pulse: new leads, chats waiting for a reply, overdue follow-ups and anything urgent. Keep it to 5 short points, most important first.'),
      h('home.sales', ['get_sales_overview'], 'Compare this week\'s sales numbers with last week\'s. Tell me what changed most and what I should do about it.'),
      h('home.morningEm', ['list_morning_em'], 'Who has done today\'s Morning EM, who has not opened it, and how far is each member who has not finished (which step, last answer time)? Show a short table, not opened first.'),
      h('home.team', ['get_team_activity', 'get_team_performance'], 'Which team members did the least work today (calls, replies, tasks done)? Show a short table, lowest first.'),
      h('home.desks', ['list_dashboard_desks', 'list_members', 'assign_dashboard_desk'], 'Show my Desktop mode desks (Factory, Calling, Owner…) with the dashboards on each and who has them. Then give <member name> the <desk name> desk. Tell me what they will see and wait for my yes first.'),
      h('home.desktopPrefs', ['get_desktop_prefs', 'update_desktop_prefs'], 'Show my Desktop mode setup (dock, look, apps, widgets, shortcuts). Then change it: <e.g. dock on the left, dark mode with the jade wallpaper, pin Tasks>. Tell me what will change first.'),
      h('home.desktopTeam', ['get_desktop_team_default', 'set_desktop_team_default'], 'Make my Desktop mode setup the team default for <new members only / everyone now>: <what to include, e.g. dock apps, wallpaper, widgets>. Show me what members will see and wait for my yes.'),
      h('home.desktopControl', ['control_desktop'], 'On my open Desktop, <open Tasks / open the <desk name> desk / start the tour / open Customize desktop>.'),
      h('home.widgets', ['get_desktop_prefs', 'update_desktop_prefs'], 'Show the widgets on my home (the same list in Classic and Desktop mode) with their sizes, in order. Then <add the <widget, e.g. Follow-ups> widget as <small / medium / large> / remove <widget> / move <widget> to the top>. Show me the new list before you save it.'),
      h('home.deskBuild', ['list_custom_dashboards', 'list_dashboard_desks', 'save_dashboard_desk'], 'Make a desk called <desk name> for <roles or members> with these dashboards: <dashboard names>, plus the <widgets, e.g. Tasks, Target> widgets. Show me the desk before you save it.'),
    ],
  },

  // ---- AI Agent
  '/dashboard/agent': {
    hints: [
      h('agent.today', ['get_business_pulse', 'get_agent_nudges'], 'What should I do first today? Read my agent nudges and the business pulse and give me a top 5 list with the lead name for each.'),
      h('agent.autopilot', ['prepare_agent_autopilot', 'run_agent_autopilot_item'], 'Prepare the agent autopilot list for me. Show every item with what it will do. Run only the items I approve.'),
      h('agent.directive', ['create_agent_directive', 'list_agent_directives'], 'Give the AI agent a new instruction: <what to do, for which leads, until when>. Repeat it back to me in simple words before you save it.'),
      h('agent.pastDay', ['get_agent_history'], 'Show what my AI agent did on <date> (from the start to the end of that day): messages, tasks, follow-ups and calls, grouped by lead.'),
      h('agent.brief', ['get_member_brief', 'update_member_brief'], 'Show the sections of my Morning Brief and what I am allowed to change. Then <move this section up / hide that section>. Show me the new order before you save it.'),
      h('agent.settings', ['get_agent_watch_settings', 'update_agent_watch_settings'], 'Show the AI agent settings: Agent Watch hours, reply limits, nudges and the AI budget. Then change <setting> to <value>. Show me what will change before you save it.'),
      h('agent.schedules', ['get_agent_schedules', 'update_agent_schedule'], 'Show my AI agent schedules (morning edition, wrap-up, nudges) with the next run of each. Turn <schedule> off until <date> only after I say yes.'),
      h('agent.capabilities', ['list_capabilities'], 'What can the Leadhood AI agent do for me? Group it by area (my day, leads, chats, calls, quotes, tasks, team) and give one example I can type for each.'),
      h('agent.employees', ['list_ai_employees', 'get_ai_employee_daily_digest', 'get_ai_employee_diary'], 'List my AI employees with their status (probation / live / paused), then give me yesterday\'s daily report and the diary of <employee name>.'),
      h('agent.hire', ['list_ai_employee_presets', 'preview_ai_employee', 'create_ai_employee'], 'Hire an AI employee who <job, e.g. follows up on cold leads>, reporting to me and looking after <member names>. Show me the role, powers and the last 7 days preview first, and create it only after I say yes. It starts on probation.'),
      h('agent.approvals', ['list_ai_employee_holds', 'decide_ai_employee_hold'], 'List what my AI employees are waiting for me to approve: the employee, the action, the lead, recipients and rupees. Approve or reject only the ones I name, one by one after I confirm.'),
      h('agent.stopAll', ['stop_all_ai_employees'], 'Stop all my AI employees now. Ask me to confirm first, then tell me how many runs, approvals and wake-ups were stopped.'),
      h('agent.briefing', ['get_agent_briefing', 'list_agent_messages', 'refresh_agent_morning_edition'], 'Read my AI Agent briefing and today\'s Morning Edition and tell me the 3 things that matter most. If the numbers look old, refresh the Morning Edition first.'),
      h('agent.leadSources', ['get_lead_source_breakdown'], 'How many new leads came <today / this week / this month> and from where (WhatsApp, Meta ads, IndiaMART, website…)? Give the total and each source with its share, biggest first.'),
      h('agent.refusals', ['list_agent_refusals', 'update_agent_refusal_status'], 'Leadhood super admin: list where the AI agent refused or gave no answer in the last <7> days, grouped by similar ask, most frequent first, with the tool it needed. Then mark <group> as <planned / fixed / will not do> with the note <note>. Show me the change first and wait for my yes.'),
      h('agent.askBoss', ['ask_boss_via_agent'], 'Ask my boss through the AI Agent: <question, e.g. can I give 5% off to this lead?> about <lead name>. Show me the exact text first and send it only after I say yes.'),
    ],
  },
  '/dashboard/agent/brain': {
    hints: [
      h('agentBrain.memory', ['get_agent_memory', 'delete_agent_memory'], 'Show what the AI agent remembers for <member name>. Point out anything that looks wrong or old, and delete it only after I say yes.'),
      h('agentBrain.history', ['get_agent_history', 'undo_agent_action'], 'Show what the AI agent did in the last 24 hours for <member name>. If I name an action, undo it.'),
      h('agentBrain.schedules', ['get_agent_schedules', 'update_agent_schedule'], 'Show the AI agent schedules (morning edition, wrap-up, nudges) for <member name> and turn off <schedule> until <date>.'),
    ],
    // Memory v2 tab (agentMemoryV2 on).
    tabs: {
      facts: [
        h('agentBrain.v2Search', ['search_memory_facts'], 'Search the AI memory of <business / member name / lead name> for "<topic>". List each fact with whether it is true now, who it came from and whether it is pinned.'),
        h('agentBrain.v2Timeline', ['search_memory_facts', 'get_memory_fact_timeline'], 'What did the AI remember about <topic, e.g. our delivery time> over time? Show each version with the dates it was true ("was true until …").'),
        h('agentBrain.v2Fix', ['search_memory_facts', 'update_memory_fact', 'delete_memory_fact', 'restore_memory_fact'], 'In the AI memory of <business / member / lead>, find the fact about <topic>. Show it to me, then <change it to "<new text>" / pin it / delete it / restore it> only after I say yes.'),
        h('agentBrain.v2Forget', ['search_memory_facts', 'forget_memory_about'], 'Show me every memory in <business / member / lead> that mentions <name or topic>. After I confirm, forget everything about it.'),
      ],
    },
  },
  '/dashboard/agent/directives': {
    hints: [
      h('agentDirectives.status', ['list_agent_directives', 'report_agent_directive'], 'List the open agent directives with their progress. Which ones are stuck, and why?'),
      h('agentDirectives.new', ['create_agent_directive'], 'Create a directive for the AI agent: <goal, which leads, deadline>. Show it to me before saving.'),
      h('agentDirectives.questions', ['list_agent_directives', 'answer_agent_question'], 'Which questions have my team members asked me through the AI Agent and not been answered yet? Show each with who asked and the lead. Then answer <question> with <approve / decline / my reply>, after I confirm.'),
    ],
  },
  '/dashboard/agent/impact': {
    hints: [
      h('agentImpact.month', ['get_agent_impact'], 'Show the AI agent\'s impact this month: replies written, tasks done, leads moved forward. Compare with last month in 3 lines.'),
    ],
  },
  '/dashboard/agent/instructions': {
    hints: [
      h('agentInstructions.mine', ['list_agent_directives'], 'List the instructions given to me that are still open, oldest first, with who gave each one.'),
      h('agentInstructions.done', ['list_agent_directives', 'mark_agent_directive_done'], 'Mark my instruction <instruction text> as done with the note <what I did>. Show me the instruction first and mark it only after I say yes.'),
    ],
  },
  '/dashboard/app-usage': {
    hints: [
      h('appUsage.top', ['get_app_usage'], 'Which screens did my team open most in the last <number> days? For each, show opens, total and typical time, how many members, and the Desktop mode share.'),
      h('appUsage.role', ['get_app_usage'], 'Show app usage for role <agent or manager> from <YYYY-MM-DD> to <YYYY-MM-DD>: which screens they really use, and which screens of their menu nobody opened.'),
      h('appUsage.member', ['get_app_usage', 'list_team'], 'How does <member name> use the app: which screens, how long on each, classic or Desktop mode, and when were they last active?'),
      h('appUsage.desktop', ['get_app_usage'], 'Compare Desktop mode with the classic layout over the last <number> days: share of opens and time per screen, and the screens people still open in classic.'),
    ],
  },
  // Super Admin → Platform Control: platform templates for every area, pushes, acting in any org.
  '/dashboard/platform': {
    hints: [
      h('platform.areas', ['list_template_areas', 'list_platform_templates'], 'List the areas a platform template can hold and the templates I already have in each, with how many tenants use them and how many are behind.'),
      h('platform.employee', ['save_platform_template', 'list_template_areas'], 'Draft a platform AI employee template called <name>: role <role>, duties <what it checks and when>, rules <what it must never do>, personality <tone>. Show me the payload first; save it with save_platform_template only after I say yes.'),
      h('platform.push', ['push_platform_template', 'list_tenants'], 'Run push_platform_template with dryRun=true for the template <template name> to <tenant names or all> as <copy or linked>, and show me per tenant: create or update, the fields that change and the fields kept. Push for real only after I confirm, then list each tenant with fromVersion so I can undo.'),
      h('platform.rollback', ['get_platform_template', 'rollback_platform_template'], 'Show the versions of the template <template name> and which tenants are on each. Then run rollback_platform_template with dryRun=true for version <number> and show what changes per linked tenant; roll back only after I say yes.'),
      h('platform.inOrg', ['run_tool_in_organization', 'list_tenants'], 'In the tenant <tenant name>, show me its current <area, e.g. follow-up rules>, then propose the change <what to change>. Run it with run_tool_in_organization only after I approve.'),
      h('platform.audit', ['list_platform_access_log_all', 'get_platform_pulse'], 'What did the Leadhood team change inside tenants in the last <number> days? Group by tenant and channel (web, MCP, template), and add the platform numbers for today.'),
    ],
  },
  '/dashboard/platform/ai': {
    hints: [
      h('platform.aiSettings', ['get_ai_platform_settings'], 'Show the AI platform settings: platform keys (masked), models per service and credit rules.'),
      h('platform.aiCopy', ['copy_ai_settings_to_platform'], 'Do a dry run of copying the AI keys and models from <organization> to the platform, and show me what would change before you apply it.'),
    ],
  },
  // Super Admin: the onboarding flow Veda runs with new businesses (draft → preview → publish).
  '/dashboard/platform/onboarding': {
    hints: [
      h('platform.onboardingShow', ['get_onboarding_flow'], 'Show the onboarding flow Veda runs with new businesses: each step in order with its goal, questions, required or optional, skip rules and tools, plus the live version and the variants.'),
      h('platform.onboardingEdit', ['get_onboarding_flow', 'update_onboarding_flow', 'preview_onboarding_flow'], 'Change the onboarding flow: <the change, e.g. add a step "Price list" after Products that asks for a price list photo>. Show me the edited steps first, save it as a draft with update_onboarding_flow only after I say yes, then run preview_onboarding_flow for a sample <industry> business and show the plan.'),
      h('platform.onboardingTest', ['preview_onboarding_flow'], 'Test the onboarding draft: run preview_onboarding_flow with industry <industry> and the message "<what a new owner says>", and show me the reply from Veda and which steps it would skip.'),
      h('platform.onboardingPublish', ['publish_onboarding_flow', 'restore_onboarding_flow_version'], 'Publish the onboarding flow draft with the note "<what changed>" after showing me what differs from the live version and getting my yes. If something goes wrong later, restore version <number> with restore_onboarding_flow_version.'),
      h('platform.onboardingVariant', ['save_onboarding_flow_variant', 'list_tenants'], 'Make an onboarding flow variant called <name> for <industries, plans or tenant names>: create it with save_onboarding_flow_variant, change its draft for <what is different>, preview it and publish only after I say yes.'),
      h('platform.onboardingAuthor', ['export_onboarding_flow', 'import_onboarding_flow', 'preview_onboarding_flow'], 'Write a new onboarding flow for <kind of business>: steps in order, typed questions with what each answer saves (writes), conditions that skip steps for <industry or answer>, step actions and completion checks. Export the current flow first with export_onboarding_flow to see the shape, show me your JSON, then import it as a draft with import_onboarding_flow and run preview_onboarding_flow as <tenant name> before anything goes live.'),
      h('platform.onboardingFunnel', ['get_onboarding_flow_analytics'], 'Show the onboarding funnel of the live flow: how many workspaces reached, finished, skipped or stopped at each step, the completion rate and typical time, and which step loses the most people. Suggest one change for that step.'),
      h('platform.onboardingAb', ['save_onboarding_flow_experiment', 'get_onboarding_flow_analytics'], 'Set up an A/B test of the onboarding flow: arm A = the current flow, arm B = the variant <variant name>, 50/50. Show me the test first and save it with save_onboarding_flow_experiment after my yes. Later, compare the arms with get_onboarding_flow_analytics.'),
      h('platform.onboardingScreens', ['get_onboarding_flow', 'update_onboarding_flow'], 'Change the onboarding screens: welcome screens <titles and text>, checklist title <title> with <steps> first, and Desktop tour steps <targets and text>, in English plus Hindi. Show me the ui part of the flow first, then save the draft with update_onboarding_flow.'),
    ],
  },
  '/dashboard/settings/platform-access': {
    hints: [
      h('platformAccess.list', ['get_platform_access_log'], 'What did the Leadhood team do in my organization in the last <number> days? List each action with when, who and how (web, AI tools, template).'),
      h('platformAccess.templates', ['get_platform_access_log'], 'Which ready-made setups (templates) did Leadhood give my organization, and which version of each?'),
    ],
  },
  '/dashboard/agent-health': { same: '/dashboard/team' },
  '/dashboard/agent-reports': { same: '/dashboard/team' },
  // Team app: People (agent reports + phone health) and Calls (calls + call recordings).
  '/dashboard/team': {
    hints: [
      h('agentReports.summary', ['get_agent_reports_summary'], 'Give me the agent report for <today / this week>: calls, talk time, replies and tasks per member. Who is behind?'),
      h('agentReports.member', ['get_agent_activity', 'get_agent_activity_details'], 'Show what <member name> did today, hour by hour, and point out long gaps.'),
      h('agentReports.assignments', ['get_lead_assignment_report'], 'How many leads did each member get assigned <this week>, by source? Who got the most and who got none?'),
      h('agentHealth.check', ['get_agent_health', 'get_mobile_diagnostics'], 'Check every member\'s phone app health: who is not syncing calls or recordings, and since when? Tell me what each person should fix.'),
      h('calls.list', ['get_calls_list', 'get_calls_summary'], 'Show today\'s calls by member: count, talk time and missed calls not called back.'),
      h('calls.recording', ['get_call_recording', 'transcribe_call_recording'], 'Get the last call recording with <lead name or phone>, transcribe it and tell me what the customer wants and what we promised.'),
      h('calls.syncReports', ['list_call_sync_reports', 'resolve_call_sync_report'], 'List the open call-log problems my team reported from the phone app (calls that did not match a lead). Group them by reason. Mark <report> as resolved or dismissed only after I say yes.'),
      h('calls.reconciliation', ['get_call_reconciliation'], 'Compare calls dialled on each member\'s phone with calls saved in Leadhood for <yesterday / date>. Who has the biggest gap?'),
      h('calls.fixRecordings', ['repair_call_recordings', 'reassign_call_recording', 'delete_call_recording'], 'Find call recordings saved on the wrong chat (the call number does not match the chat). Show me the list first and move them to the right chats only after I say yes.'),
      h('callReport.summary', ['get_call_recordings_report', 'get_calls_summary'], 'Give me the call report for <this week>: calls per member, average talk time, and who has the most unanswered calls.'),
      h('callReport.leads', ['get_call_report_leads'], 'Which leads were called more than 3 times without an answer this week? List them.'),
    ],
  },

  // ---- AI setup and quality
  '/dashboard/ai-metrics': {
    hints: [
      h('aiMetrics.quality', ['get_ai_monitoring', 'get_ai_harness_stats'], 'How did the AI do this week? Show replies sent, hand-offs, guard hits and mistakes, and the 3 biggest problems.'),
      h('aiMetrics.cost', ['get_ai_usage_logs', 'get_ai_spend_cap'], 'How much AI money did we spend this month and on what? Are we close to the spend cap?'),
    ],
  },
  '/dashboard/ai-orchestration': {
    hints: [
      h('aiOrch.status', ['get_ai_orchestration_status', 'get_ai_orchestration_guide'], 'Check my AI setup: what is set up well, what is missing, and the next 3 things I should fix.'),
      h('aiOrch.rule', ['create_ai_behavior_rule', 'check_rule_conflicts'], 'Add an AI rule: "<what the AI must always or never do>". Check it does not clash with my other rules before saving.'),
      h('aiOrch.draftPi', ['update_ai_orchestration_settings', 'get_ai_orchestration_settings'], 'Turn AI draft PIs <on / off> (aiDraftProforma). When on, the chat AI makes a draft PI at catalog rates and gives the lead owner a task to check and send it.'),
      h('aiOrch.catalogCards', ['update_ai_orchestration_settings', 'get_ai_orchestration_settings', 'get_whatsapp_commerce'], 'Turn AI catalog products <on / off> (aiSendCatalogProducts). When on, the chat AI sends WhatsApp product cards the customer can order from, on numbers with the catalog connected. Tell me first which numbers have the catalog connected.'),
      h('aiOrch.mistake', ['list_ai_mistakes', 'get_ai_mistake_clusters'], 'Show the AI mistakes logged this week grouped by kind, and suggest one rule fix for the biggest group.'),
    ],
    tabs: {
      'business-identity': [
        h('aiOrch.identity.edit', ['get_business_identity', 'update_business_identity'], 'Show my business details the AI uses (name, city, timings, what we sell) and change <field> to <value>.'),
      ],
      'lead-fields': [
        h('aiOrch.leadFields.edit', ['get_lead_fields', 'update_lead_fields'], 'Show the lead fields the AI fills from chats, and add a field <name> for <what it captures>.'),
      ],
      'customer-types': [
        h('aiOrch.customerTypes.edit', ['list_customer_types', 'update_customer_type'], 'List my customer types and how the AI spots each one. Change <type> to <rule>.'),
      ],
      'followups': [
        h('aiOrch.followups.rules', ['list_followup_rules', 'update_followup_rule'], 'Show my follow-up rules (when and how often the AI follows up) and change <rule> to <value>.'),
        h('aiOrch.followups.test', ['test_followup_rule', 'create_followup_rule'], 'Make a follow-up rule: when <trigger: no reply / proposal sent / stage change / buying signal>, follow up after <hours>. First test it and tell me how many leads it would reach now, then save it only after I say yes.'),
        h('aiOrch.followups.handedOver', ['get_ai_orchestration_settings', 'update_ai_orchestration_settings'], 'Do automatic follow-ups and templates go to chats that are handed to my team (followupsOnHandedOverChats)? Turn it <on / off>; show me the current value first and save only after I say yes.'),
        h('aiOrch.followups.v3', ['get_followup_v3_settings', 'preview_context_followup', 'update_followup_v3_settings'], 'Show my settings for follow-ups written from the customer file and what they did in the last 30 days. Then write (do not send) the follow-up the AI would send <lead name> now, with the checks it passed, and switch <setting> <on / off> only after I say yes.'),
      ],
      'behavior-rules': [
        h('aiOrch.rules.new', ['list_ai_behavior_rules', 'create_ai_behavior_rule', 'check_rule_conflicts'], 'Add an AI rule: <what the AI must or must not do>. Check it does not clash with my other rules, and show it before saving.'),
      ],
      'ai-mistakes': [
        h('aiOrch.mistakes.top', ['get_ai_mistake_clusters', 'list_ai_mistakes'], 'What mistakes did the AI make most this week? Show the top 3 groups with one example each and a fix.'),
      ],
      'pricing': [
        h('aiOrch.pricing.rules', ['list_pricing_rules', 'create_pricing_rule'], 'Show the price rules the AI quotes from, and add a rule: <product / category> at <price>. Show it before saving.'),
      ],
      'negotiation': [
        h('aiOrch.negotiation.edit', ['get_negotiation_authority', 'update_negotiation_authority'], 'How much discount can the AI give, and when must it ask a human? Change it to <rule>.'),
        h('aiOrch.negotiation.salesLimits', ['get_sales_limits', 'preview_negotiation', 'update_sales_limits'], 'Show my sales limits for the new chat brain in plain words. Then set the discount limit to <percent>% and the floor to <price> per <unit>, run a preview for a list price of <price> so I see what the AI would offer ask by ask, and save only after I say yes.'),
        h('aiOrch.negotiation.scopedLimits', ['get_sales_limits', 'list_categories', 'search_products', 'update_sales_limits', 'switch_off_sales_policy'], 'Show which categories and products have their own discount limit. Then set <percent>% for the category <category> and <percent>% for the product <product>, show me the change first, and save only after I say yes.'),
        h('aiOrch.negotiation.whichLimit', ['search_products', 'explain_sales_limit'], 'Which discount limit applies to <product> for a <customer type> customer, and where does it come from (product, category, customer type or the whole business)?'),
        h('aiOrch.negotiation.history', ['get_sales_limits', 'get_sales_policy_history'], 'Who changed my discount limit and price floor, when, and from what to what? Show the last changes, newest first.'),
      ],
      'escalation': [
        h('aiOrch.escalation.rules', ['list_escalation_rules', 'create_escalation_rule'], 'Show when the AI hands a chat to my team, and add a rule: <when>, send to <member>.'),
      ],
      'playbooks': [
        h('aiOrch.playbooks.objections', ['list_objection_playbooks', 'upsert_objection_playbook'], 'Show how the AI answers objections like <price is high>, and update the answer to <your answer>.'),
      ],
      'template-offers': [
        h('aiOrch.offers.list', ['list_template_offers', 'create_template_offer'], 'List the offers the AI can mention and add a new one: <offer, until when>. Show it before saving.'),
      ],
      'product-discovery': [
        h('aiOrch.discovery.test', ['test_product_search'], 'Search my catalog the way the AI would for: <what the customer said>. Show how it read the request, the products it found and why.'),
        h('aiOrch.discovery.tune', ['get_product_discovery_settings', 'update_product_discovery_settings', 'test_product_search'], 'Show how the AI finds products. Change <setting> to <value>, show me the change before saving, then test it with <customer request>.'),
        h('aiOrch.discovery.photos', ['index_all_product_photos'], 'Make all my product photos searchable by customer photo. Tell me how many products that covers before you start.'),
        h('aiOrch.discovery.recent', ['list_recent_product_searches'], 'Show the latest product searches the AI ran and tell me which ones found nothing or look wrong.'),
        h('aiOrch.discovery.review', ['list_product_search_labels', 'change_product_search_label', 'approve_product_search_labels'], 'List the AI-match checks my agents made that are not reviewed yet. Show each with the photo, the AI answer and who checked it; approve or change each one only after I decide.'),
        h('aiOrch.discovery.check', ['list_product_search_checks', 'search_products', 'label_product_search'], 'Show me the next 10 product searches waiting for a check, photo searches first. For each, show what the customer asked or sent and what the AI showed, and ask me: right, correct product is <name>, we don\'t have it, or not a product. Save each verdict only after I answer.'),
        h('aiOrch.discovery.accuracy', ['get_product_search_accuracy', 'get_product_search_trend'], 'How accurate is product search? Show photo top-1 and top-3, text right and wrong for the last 30 days with counts, the weekly trend, and how far we are from 90%.'),
        h('aiOrch.discovery.retest', ['retest_product_searches'], 'Re-test every checked product search with <setting> set to <value>. Show before and after and which searches broke or got fixed. Do not save anything.'),
        h('aiOrch.discovery.suggest', ['suggest_product_discovery_settings', 'update_product_discovery_settings'], 'Suggest better Product Discovery settings from my checked searches. Show the change and the numbers before and after, and save it only if I say yes.'),
        h('aiOrch.discovery.mediaTest', ['test_media_product_search'], 'Test this customer photo / voice note / video with the new product search: <link or file>. The customer also said: <budget, colour, type or nothing>. Show what kind of photo it is, what it read, the lots it compared with each verdict and difference, and whether the reply may say "we have this".'),
        h('aiOrch.discovery.mediaSettings', ['get_discovery_media_settings', 'update_discovery_media_settings'], 'Show how the new product search reads customer photos, voice notes and videos. Change <setting> to <value>; show me the change before saving.'),
        h('aiOrch.discovery.productVideos', ['estimate_product_video_index', 'start_product_video_index', 'get_product_video_index'], 'Make my product videos searchable as photos. First show how many products and videos it covers and the cost, run a dry run, and start the real run with a budget of <USD> only after I say yes.'),
        h('aiOrch.discovery.undo', ['list_product_discovery_versions', 'undo_product_discovery_settings'], 'Show the last changes to Product Discovery with what changed. Undo the change from <when> after I confirm.'),
        h('aiOrch.discovery.health', ['get_catalog_search_health', 'fix_catalog_search_health'], 'Check my catalog health for search: missing prices, photos, colours, vectors, spellings to merge and items in the wrong category. Show me the fixes and the preview, and run each fix only after I confirm.'),
        h('aiOrch.discovery.synonyms', ['suggest_product_search_synonyms', 'update_product_discovery_settings'], 'Suggest business words (synonyms) from the searches that found nothing good. Show each one with how many searches it would fix, and add only the ones I accept.'),
        h('aiOrch.discovery.rules', ['search_products', 'update_product_discovery_settings'], 'When a customer asks for <word>, show <product> first until <date>. Show me the rule before saving it.'),
        h('aiOrch.discovery.measure', ['measure_photo_search', 'fix_catalog_search_health'], 'Measure photo search accuracy on my catalog, with and without close-up crops, and tell me whether to keep crops on. Change nothing without asking me.'),
        h('aiOrch.discovery.dataReport', ['get_discovery_data_report', 'purge_dead_product_vectors'], 'Show my search data report: how many item text vectors are current or on the old format, vectors of deleted items, colours written several ways, and the items without a colour or a price. If there are dead vectors, tell me how many and remove them only after I say yes.'),
        h('aiOrch.discovery.reembed', ['estimate_product_reembed', 'start_product_reembed', 'list_product_reembed_runs'], 'Check what re-embedding my item texts would cost: how many items, why, and the price. Start it only after I say yes at <items per minute> per minute, then show me the progress and the before / after report.'),
        h('aiOrch.discovery.colours', ['get_discovery_data_report', 'fix_product_colours'], 'Find colours written several ways in my catalog (like White / white). Show me the preview of every item that would change, and change them only after I say yes.'),
        h('aiOrch.discovery.v2Test', ['test_product_search_v2'], 'Test product search engine v2 with: <what the customer said>. Show what it read as must-haves and nice-to-haves, how many products passed the filters, the verdict for each checked product and the answer it would give. Do not change anything.'),
        h('aiOrch.discovery.v2Settings', ['get_product_search_v2_settings', 'update_product_search_v2_settings'], 'Show my product search engine v2 settings. Change <setting> to <value>; show me the change first and save only after I say yes. Do not switch engine v2 on unless I ask.'),
        h('aiOrch.discovery.v2Index', ['get_product_catalog_index'], 'How big is my catalog index for the AI: how many products, how many tokens against the limit, and how many products have no fact card yet?'),
      ],
      'product-sharing': [
        h('aiOrch.sharing.edit', ['get_product_sharing_settings', 'update_product_sharing_settings'], 'How does the AI share product photos and prices in chat? Change <setting> to <value>.'),
      ],
      'cost-controls': [
        h('aiOrch.cost.cap', ['get_ai_spend_cap', 'get_ai_usage_logs'], 'How many AI credits have we used today and this month against my credit limits, and what used the most?'),
        h('aiOrch.cost.setLimit', ['get_ai_spend_cap', 'update_ai_orchestration_settings'], 'Show my AI credit limits. Then set the daily limit to <credits> credits (dailySpendCapCredits) and the monthly limit to <credits> credits (monthlySpendCapCredits). Show me the change before you save it.'),
        h('aiOrch.cost.resume', ['get_ai_spend_cap', 'update_ai_orchestration_settings'], 'Is AI paused because a credit limit is used up? If yes, tell me which one, then ask me before you resume it with resumeAfterSpendCap.'),
      ],
      'battlecards': [
        h('aiOrch.battlecards.new', ['list_battlecards', 'create_battlecard'], 'List my battlecards and make one for <competitor>: how we are better, in 3 points.'),
      ],
    },
  },
  '/dashboard/ai-tests': {
    hints: [
      h('aiTests.latest', ['list_ai_eval_runs', 'get_ai_eval_run'], 'Show my latest AI test run: the score, hard-limit breaks, the score per problem, and the 5 worst replies with what they should have done.'),
      h('aiTests.run', ['get_ai_eval_overview', 'estimate_ai_eval_run', 'start_ai_eval_run'], 'Run the AI test on <all problems / these problems: ...>, <3> times each. Tell me the cost first and start only after I say yes.'),
      h('aiTests.compare', ['list_ai_eval_runs', 'get_ai_eval_run'], 'Compare the last two AI test runs: which problems got better or worse, and is any hard limit broken?'),
      h('aiTests.searchLatest', ['list_product_search_test_runs', 'get_product_search_test_run'], 'Show my latest product search test run: right product first and in the top 3, wrong substitutions, correct "we do not have it", must-have breaks, photo cases apart, and the 5 worst requests with the right answer next to what the search gave.'),
      h('aiTests.searchRun', ['get_product_search_test_overview', 'estimate_product_search_test_run', 'start_product_search_test_run'], 'Run the product search test on <all requests / only photo / only these kinds: ...>. Tell me the cost first and start only after I say yes.'),
    ],
  },
  '/dashboard/ai-training': {
    tabs: {
      train: [
        h('aiTraining.teach', ['preview_teaching', 'teach_ai'], 'Teach my sales AI: "<what it should do or know>". First show me what you understood (fact, style, approach or limit) and who must approve it; save it only after I say yes.'),
        h('aiTraining.fixReply', ['search_conversations', 'get_messages', 'preview_teaching', 'teach_ai'], 'In the chat with <customer name or phone>, the AI replied "<part of its reply>". The right reply is "<better reply>" because <why>. Show me what the AI will learn from this before you save it as a corrected reply.'),
        h('aiTraining.fact', ['preview_teaching', 'teach_ai'], 'Tell my sales AI this business fact: "<fact, e.g. we do not deliver on Sundays>". Show me how you will save it, then save it after I confirm.'),
      ],
      knows: [
        h('aiTraining.knows', ['list_ai_playbook'], 'List what my sales AI knows right now: business facts and how it sells, with where each item came from, when it was last used, helped / hurt counts and how close we are to the item limit.'),
        h('aiTraining.briefingShow', ['get_ai_briefing'], 'Show my AI\'s live briefing and the list of handbook topics, and tell me in short which parts look out of date or too long.'),
        h('aiTraining.briefingEdit', ['get_ai_briefing', 'save_ai_briefing_version'], 'In my AI\'s <briefing / handbook topic <name>>, change <what> to <new text>. Check it first (dry run) and show me the diff and warnings, then save it as a draft only after I say yes.'),
        h('aiTraining.briefingTest', ['get_ai_briefing', 'test_ai_briefing_version'], 'Test the waiting AI version on <12> test chats. Tell me the cost first and start only after I say yes.'),
        h('aiTraining.briefingLive', ['get_ai_briefing', 'go_live_ai_briefing_version', 'rollback_agent_version'], 'Make the waiting AI version live for <percent>% of chats. Show me what it changes and its test score first and do it only after I say yes. If I say undo, roll back to the version before.'),
        h('aiTraining.retire', ['list_ai_playbook', 'retire_ai_playbook_item'], 'Find the AI playbook item about <topic>. Show it to me and retire it only after I say yes.'),
      ],
      approvals: [
        h('aiTraining.pending', ['list_learning_candidates', 'list_learning_conflicts'], 'What is waiting for my approval in Train your AI? For each change show what the AI noticed, what it wants to change, the risk and who may approve it. Change nothing.'),
        h('aiTraining.decide', ['get_learning_candidate', 'approve_learning_candidate', 'reject_learning_candidate', 'defer_learning_candidate'], 'Open the learning change about <topic> with its evidence chats. Then <approve it / approve it with this text: "<new text>" / reject it because <reason> / ask me again in a week>. Show me the change first and act only after I confirm.'),
        h('aiTraining.conflict', ['list_learning_conflicts', 'resolve_learning_conflict'], 'Show the open questions where two AI instructions disagree, side by side. After I choose, keep the old one, use the new one or keep both.'),
      ],
      search: [
        h('searchFeedback.queue', ['list_product_search_corrections'], 'Show the product search corrections waiting for my approval: what was asked, what the AI showed, what the team or the chat signals say is right, and the chat lines. Change nothing.'),
        h('searchFeedback.decide', ['list_product_search_corrections', 'decide_product_search_correction'], 'Approve the product search corrections about <request or product> and reject the ones about <request>. Show me the list first and decide only after I confirm.'),
        h('searchFeedback.teach', ['search_products', 'teach_product_search'], 'Teach product search: when someone asks "<customer words>", show <product names>. Find the products first, show me the ids, then save it after I agree.'),
        h('searchFeedback.learned', ['get_product_search_learning'], 'What did product search learn this week? Feedback counts, approved corrections, how many searches the corrections changed and new test cases.'),
      ],
      doing: [
        h('aiTraining.versions', ['list_agent_versions', 'get_agent_version_stats'], 'Show my sales AI versions: who approved each, its test score, rollout percent, and takeovers, guard hits, visits and sales per version. Say plainly where there is not enough data yet.'),
        h('aiTraining.rollback', ['list_agent_versions', 'rollback_agent_version'], 'Go back to AI version <number> because <reason>. Tell me which version is live now and what changes, and roll back only after I say yes.'),
        h('aiTraining.rollout', ['list_agent_versions', 'set_agent_version_rollout'], 'Set the live AI version to answer <percent>% of chats (the rest stay on the previous version). Show me the current split first and change it only after I confirm.'),
        h('aiTraining.settings', ['get_learning_settings', 'update_learning_settings'], 'Show my AI training settings (who approves selling-approach changes, automatic wording changes, item limit). Change <setting> to <value> only after I confirm.'),
      ],
    },
  },
  '/dashboard/ai-compare': {
    hints: [
      h('aiCompare.review', ['list_chat_brain_v3_pairs', 'vote_chat_brain_v3_pair'], 'Show me the next <5> reply pairs to review, one at a time: the customer message, then reply A and reply B. Ask me which is better (A, B, both fine, both bad) and record my answer only after I say it.'),
      h('aiCompare.tally', ['get_chat_brain_v3_vote_tally'], 'How is the new AI doing in the blind compare? Show the result per problem and tell me where it is worse than today.'),
      h('aiCompare.problem', ['list_chat_brain_v3_pairs'], 'Show the pairs for the problem <repeat_reply / price_negotiation / ...> that I already voted on, with my notes.'),
    ],
  },
  '/dashboard/ai-tuneup': {
    hints: [
      h('aiTuneup.week', ['get_ai_tuneup', 'run_ai_tuneup_task'], 'Show this week\'s AI tune-up tasks. Run the first one and show me the result before you change anything.'),
      h('aiTuneup.history', ['list_ai_tuneup_history'], 'What did the AI tune-up change in the last 4 weeks, and did it help?'),
    ],
  },
  '/dashboard/playground': {
    hints: [
      h('playground.why', ['get_conversation', 'get_ai_decision_trace'], 'In the chat with <customer name or phone>, why did the AI send its last reply? Explain the steps it took in simple words.'),
      h('playground.mistake', ['log_ai_mistake'], 'The AI made a mistake in the chat with <customer name or phone>: <what went wrong>. Log it as an AI mistake with the right reply.'),
      h('playground.v3', ['list_chat_brain_v3_turns', 'list_chat_brain_v3_pairs'], 'Show the new AI drafts from my AI sandbox chats next to the replies today\'s AI sent, and tell me in short where they differ.'),
    ],
  },
  '/dashboard/approvals': {
    hints: [
      h('approvals.pending', ['list_pending_approvals', 'list_proformas'], 'List everything waiting for my approval (discount requests and PIs waiting for approval), oldest first, with the amount and who asked.'),
      h('approvals.decide', ['approve_request', 'reject_request'], 'Approve <request> and reject <request> with the note "<reason>". Confirm each one before you do it.'),
      h('approvals.aiEmployees', ['list_ai_employee_holds', 'get_ai_employee_hold'], 'List the actions my AI employees are waiting on me to approve, oldest first: the employee, the action, the lead, recipients, rupees, the reason and the expiry. I decide them in Leadhood.'),
    ],
  },

  // ---- Sales
  '/dashboard/inbox': {
    hints: [
      h('inbox.waiting', ['get_recent_conversations', 'search_conversations'], 'Which chats are waiting for our reply right now? List the 10 oldest with the customer name and their last message.'),
      h('inbox.reply', ['get_messages', 'draft_lead_reply'], 'Read the chat with <customer name or phone> and write the best next reply. Show it to me; do not send it.'),
      h('inbox.send', ['send_message'], 'Send this WhatsApp message to <customer name or phone>: "<message>". Show me the exact text and number first.'),
      h('inbox.catalogSend', ['get_whatsapp_commerce', 'search_products', 'send_catalog_message'], 'Send <product names> to <customer name or phone> as WhatsApp product cards they can order from. First check the chat can take product cards, show me the products you picked, then send.'),
      h('inbox.customerFile', ['search_conversations', 'get_customer_file'], 'For the chat with <customer name or phone>: open the customer file and tell me in 5 lines who they are, what they want, what we already quoted or promised and the next small step. Do not send anything.'),
      h('inbox.cartToPi', ['list_lead_carts', 'convert_cart_to_proforma', 'get_proforma'], 'Show the orders <customer name or phone> placed in chat. For the open one, make a draft proforma invoice and show me its lines and total. Do not send it.'),
      h('inbox.searchFeedback', ['search_conversations', 'get_product_search_feedback', 'search_products', 'give_product_search_feedback'], 'In the chat with <customer name or phone>, the AI suggested the wrong product. The right one is <product name>. Find the AI reply and the product, show me what you will mark, then mark it as "wrong, it is this one" after I agree.'),
    ],
    tabs: {
      'new_assigned': [
        h('inbox.new.reply', ['get_recent_conversations', 'draft_lead_reply', 'send_message'], 'Show my new assigned chats and draft a reply for each. Send only the replies I approve.'),
      ],
      'open': [
        h('inbox.open.oldest', ['get_recent_conversations', 'draft_lead_reply'], 'Which open chats have waited longest for our reply? Show the top 10 with what the customer asked and a draft reply.'),
      ],
      'snoozed': [
        h('inbox.snoozed.due', ['search_conversations', 'update_conversation_status'], 'Show snoozed chats that are due today and reopen the ones I pick.'),
      ],
      'closed': [
        h('inbox.closed.reopen', ['search_conversations', 'update_conversation_status'], 'Find closed chats from the last <7> days where the customer wrote again after we closed. Reopen the ones I pick.'),
      ],
      'unassigned': [
        h('inbox.unassigned.assign', ['search_conversations', 'get_assignable_agents', 'assign_conversation'], 'List unassigned chats and suggest who should take each one. Assign only after I approve.'),
      ],
    },
  },
  '/dashboard/leads': {
    hints: [
      h('leads.find', ['search_leads', 'ai_filter_leads'], 'Find leads from <city / source> who asked about <product> in the last <7> days and have no follow-up yet.'),
      h('leads.create', ['create_lead'], 'Add a new lead: name <name>, phone <phone>, city <city>, wants <product>, source <source>.'),
      h('leads.reassign', ['bulk_reassign_leads', 'get_assignable_agents'], 'Move all open leads of <member name> to <other member>. Tell me how many leads will move before you do it.'),
    ],
  },
  '/dashboard/leads/[id]': {
    hints: [
      h('lead.summary', ['get_lead', 'get_lead_timeline'], 'Summarise lead {id}: who they are, what they want, what we promised and what is pending. 5 lines.'),
      h('lead.next', ['get_lead_next_move', 'draft_lead_reply'], 'What is the best next step for lead {id}? Write the reply or call script for it. Do not send anything.'),
      h('lead.update', ['update_lead_stage', 'add_lead_note', 'create_followup'], 'For lead {id}: move it to stage <stage>, add the note "<note>" and set a follow-up for <date>.'),
      h('lead.carts', ['list_lead_carts', 'convert_cart_to_proforma', 'get_proforma'], 'For lead {id}: show the orders placed in chat with their status. If one is still open, make a draft proforma invoice from it and show me the lines and total before anything is sent.'),
      h('lead.metaSignals', ['get_lead_meta_signals'], 'What does Meta know about lead {id}? Show which ad click its events use (its own, or the same person\'s other lead and why), every event sent with its value, and what has not gone yet with the reason.'),
      h('lead.sales', ['get_lead_sales', 'record_sale'], 'Show the sales recorded on lead {id}. Then add a sale of <items, quantity, rate> on <date> worth <amount>. Show me the sale before you save it.'),
      h('lead.conflicts', ['get_lead', 'resolve_lead_field_conflict'], 'For lead {id}: show the fieldConflicts (form or team value vs what the chat said). Tell me which value looks right from the chat and ask me before you pick one.'),
      h('lead.customerFile', ['get_customer_file'], 'Show the customer file of lead {id}: what the AI knows (who they are, project, taste, open objections, promises, personal details), the buyer\'s mind with what the customer said vs what the AI guessed, and the deal so far. Point out anything that looks wrong or old.'),
      h('lead.customerFileFix', ['get_customer_file', 'correct_customer_file_fact', 'correct_buyer_mind'], 'In the customer file of lead {id}: <this line is wrong / mark the budget as checked / change the site city to <city>>. Show me the line before and after, and change it only after I say yes.'),
      h('lead.episodes', ['get_lead_episodes', 'get_quiet_prep', 'find_customers_like_you'], 'For lead {id}: show the past conversations (how each ended, objections, what we did), what was prepared while the customer was away (likely questions with answers and their sources, next move, follow-up time) and what buyers like them chose. Do not send anything.'),
      h('lead.signupOnboarding', ['get_signup_onboarding'], 'For sign-up lead {id} (Leadhood workspace): refresh its onboarding progress and tell me where the customer is stuck, the next step and a short call script to guide them through it.'),
    ],
    tabs: {
      'ai_insights': [
        h('lead.ai.state', ['get_lead_ai_state', 'get_lead'], 'For lead {id}: what does the AI know (needs, budget, stage) and what should we do next?'),
      ],
      'deal_details': [
        h('lead.deal.update', ['get_lead', 'update_lead', 'set_lead_products'], 'Update lead {id}: products <names>, budget <amount>, stage <stage>. Show the changes before saving.'),
      ],
      'timeline': [
        h('lead.timeline.summary', ['get_messages', 'get_lead_calls'], 'Summarise everything with lead {id}: chats and calls, newest first, in 5 short points.'),
      ],
    },
  },
  '/dashboard/leads/morning': {
    hints: [
      h('morning.list', ['get_morning_list'], 'Show my morning list for today: each lead to nudge, the real reasons (follow-up due, promise due, quote validity ending, new matching product, good time to follow up) and the prepared next move. Most urgent first.'),
      h('morning.draft', ['get_morning_list', 'get_quiet_prep', 'draft_lead_reply'], 'For the first <5> leads on my morning list, write a short follow-up message for each based on its reason and prepared answers. Show me the drafts; do not send anything.'),
      h('morning.done', ['get_morning_list', 'mark_morning_action'], 'Mark <lead name> on my morning list as <done / dismissed>. Show me the entry first and change it only after I say yes.'),
    ],
  },
  '/dashboard/leads/segment-review': {
    hints: [
      h('segmentReview.check', ['list_customer_types', 'search_leads', 'update_lead'], 'Help me review customer types: for the leads I name, read their chat and tell me if they are a <customer type> or not, then set the right type after I agree.'),
    ],
  },
  '/dashboard/customers': {
    hints: [
      h('customers.find', ['search_customers'], 'Find customers who bought <product> in <city>, and who has not ordered in the last 6 months.'),
      h('customers.update', ['update_customer'], 'Update customer <name or phone>: <field> = <new value>.'),
    ],
  },
  '/dashboard/customers/[id]': {
    hints: [
      h('customer.summary', ['get_customer'], 'Summarise customer {id}: what they bought, how much, and when they last talked to us.'),
      h('customer.followup', ['get_customer', 'draft_lead_reply'], 'Write a short WhatsApp message to customer {id} for a repeat order of <product>. Show it to me; do not send it.'),
      h('customer.sales', ['get_customer_sales'], 'List every sale of customer {id} across all their deals: date, items, value, status and salesperson, newest first, with the total.'),
    ],
  },
  '/dashboard/followups/win-back': {
    hints: [
      h('winback.review', ['list_winback_proposals'], 'Show my win-back proposals: each lost lead, why it was lost, what changed and the message. Group them by what changed.'),
      h('winback.approve', ['list_winback_proposals', 'decide_winback_proposals'], 'Approve the win-back proposals for <leads or "all price drops">, with these edits: <edits>. Show me the list and the messages first and approve only after I say yes.'),
      h('winback.lost', ['list_lost_reasons', 'set_lead_lost_reason'], 'Show lost leads whose lost reason is not confirmed yet. For <lead name> set the reason to <reason> (detail: <detail>) after showing me.'),
      h('winback.freight', ['record_freight_change', 'scan_winback'], 'Record that freight to <city> is now <figure>. Then check (dry run, nothing sent) which lost leads this could win back.'),
    ],
  },
  '/dashboard/followups': {
    hints: [
      h('followups.today', ['get_followup_buckets', 'list_followups'], 'Show my follow-ups due today and overdue, oldest first, with the lead name and why we follow up.'),
      h('followups.act', ['complete_followup', 'snooze_followup'], 'Mark the follow-up with <lead name> done with the note "<note>", and move the one with <lead name> to <date>.'),
    ],
    tabs: {
      'campaigns': [
        h('followups.campaigns.list', ['list_followup_campaigns', 'preview_followup_campaign'], 'List my follow-up campaigns with how many leads each has and how many replied. Preview <campaign> before I change it.'),
      ],
      'cold': [
        h('followups.cold.nudge', ['get_cold_leads', 'bulk_nudge_cold_leads'], 'Show cold leads who have not replied in <30> days, best ones first. Nudge only the ones I pick, and show the message first.'),
      ],
      'scheduled': [
        h('followups.scheduled.list', ['list_followups', 'snooze_followup'], 'Show the follow-ups scheduled for today and tomorrow with lead name and message. Snooze <lead> to <date> if I say so.'),
      ],
      'at_risk': [
        h('followups.atRisk.list', ['get_followup_buckets', 'get_followup_ai_insights'], 'Which leads are at risk of going cold? Show why for each and what to send them.'),
      ],
      'waiting_ai': [
        h('followups.waitingAi.list', ['get_followup_monitor', 'force_followup'], 'Which follow-ups are waiting on the AI and why? Send the follow-up of <lead> now only if I say yes.'),
      ],
      'past': [
        h('followups.past.results', ['list_followups', 'get_followup_ai_insights'], 'Show follow-ups sent in the last <7> days and which ones got a reply. What worked best?'),
      ],
    },
  },
  '/dashboard/escalations': {
    hints: [
      h('escalations.open', ['list_escalations', 'get_escalation_summary'], 'List open escalations, oldest first: lead, reason, who has it and how long it is waiting.'),
      h('escalations.assign', ['assign_escalation', 'get_assignable_agents'], 'Give the escalation of <lead name or phone> to <member name> and tell them why in one line.'),
    ],
  },
  '/dashboard/reviews': { same: '/dashboard/escalations' },
  '/dashboard/enquiries': {
    hints: [
      h('enquiries.open', ['list_enquiries'], 'List open product enquiries that still need a supplier price, oldest first.'),
      h('enquiries.suppliers', ['find_suppliers_for_product', 'match_vendor_supply'], 'Find vendors who can supply <product, size, quantity> for the enquiry from <lead name>.'),
    ],
  },
  '/dashboard/sourcing': { same: '/dashboard/enquiries' },
  '/dashboard/vendors': {
    hints: [
      h('vendors.find', ['list_vendors', 'match_vendor_supply'], 'Which vendors sell <product> in <city / state>? Show name, phone, latest rate with its date, and what they offer.'),
      h('vendors.stats', ['get_vendor_stats', 'list_vendor_categories'], 'Give me the vendor numbers: how many vendors, how many have products, photos and a catalogue, and how many need review. Then list the top categories.'),
      h('vendors.photoSearch', ['search_vendors_by_photo'], 'I will attach a product photo. Find the vendors who have the closest photos and show their name, city, matching product and rate.'),
      h('vendors.import', ['import_vendors'], 'Save these companies I copied from <site> as <vendors or leads> with the tags <tags>: <paste company, contact, phone, country, products>. Show me the list first and save only after I say yes.'),
      h('vendors.export', ['export_vendors'], 'Export the vendors in <city / category> as CSV with their products and latest rates.'),
    ],
    tabs: {
      review: [
        h('vendors.review', ['list_vendors', 'check_vendor', 'decide_vendor_verdict'], 'Show the vendors that need review (tab review). For each one tell me if it looks like a real vendor and why. Mark them only after I approve each one.'),
      ],
      suggested_remove: [
        h('vendors.notVendor', ['list_vendors', 'decide_vendor_verdict'], 'Show the vendors the AI says are not vendors (tab suggested_remove) with the reason. I will say which ones to mark "not a vendor" and which to keep.'),
      ],
      campaigns: [
        h('vendors.outreach', ['preview_vendor_outreach', 'create_vendor_outreach', 'list_vendor_outreach'], 'Start a catalogue request campaign for vendors in <category / city> with no catalogue, split between <agent names>, due <date>. Show me the preview counts before creating it.'),
      ],
    },
  },
  '/dashboard/vendors/products': {
    hints: [
      h('vendorProducts.list', ['list_vendor_products'], 'List the vendor products <that have no rate yet / from city / matching name>. Show product, size, vendor, their rate with its date and whether it is in our catalog.'),
      h('vendorProducts.catalog', ['list_vendor_products', 'get_vendor_settings', 'preview_vendor_catalog', 'publish_vendor_products_to_catalog'], 'Add these vendor products to my catalog with a margin of <percent>% (+ <fixed amount> per unit): <product names>. First show me each product with the vendor rate and the selling price. Publish only the ones I approve. The vendor name and rate must never reach leads.'),
    ],
  },
  '/dashboard/vendors/[id]': {
    hints: [
      h('vendor.summary', ['get_vendor', 'list_vendor_photos', 'list_vendor_catalogues'], 'Summarise vendor {id}: what they sell, their latest rates with dates, photos and catalogues we have, and what is missing.'),
      h('vendor.photos', ['add_vendor_photos', 'update_vendor_photo'], 'Add these photos to vendor {id} and name each one with its product: <photos and product names>.'),
      h('vendor.catalog', ['get_vendor', 'get_vendor_settings', 'preview_vendor_catalog', 'publish_vendor_products_to_catalog'], 'Add the products of vendor {id} to my catalog with a margin of <percent>% (+ <fixed amount> per unit). First show me each product with the vendor rate and the selling price. Publish only the ones I approve. The vendor name and rate must never reach leads.'),
      h('vendor.catalogue', ['add_vendor_catalogue', 'reprofile_vendor'], 'Read this catalogue for vendor {id}: <PDF or website link>. Then tell me which products and rates it found.'),
    ],
  },
  // ---- Trading desk (tools from backend/src/modules/trading/CONTRACT.md)
  '/dashboard/trading': {
    hints: [
      h('trading.today', ['get_trader_today'], 'Give me today on my trading desk: new enquiries and what the bot did on each, deals in negotiation with the last offer and next step, QC and dispatch waiting, and today\'s margin. Keep it short, most urgent first.'),
      h('trading.approvals', ['list_trade_approvals', 'decide_trade_approval'], 'List my pending trade approvals with the deal number, the reason and the one-line context. For each one tell me what you would do and why. Approve, reject or counter only the ones I name, one by one after I confirm.'),
      h('trading.newDeal', ['create_trade_deal', 'rank_vendors_for_item'], 'Start a trading deal for <customer name or phone>: <material, size, thickness, quantity, unit, delivery city>. Show me the deal and the top vendors you would ask before anything is sent.'),
    ],
  },
  '/dashboard/trading/deals': {
    hints: [
      h('tradeDeals.list', ['list_trade_deals'], 'List my trading deals in <stage, e.g. NEGOTIATING / PI_SENT / QC_PENDING> with the deal number, material, value and margin. Which ones look stuck?'),
      h('tradeDeals.pnl', ['get_deal_pnl'], 'Show the trading P&L from <start date> to <end date>: per deal the customer amount, vendor amount, freight, other costs, message cost and margin, plus the totals.'),
    ],
  },
  '/dashboard/trading/deals/[id]': {
    hints: [
      h('tradeDeal.summary', ['get_trade_deal', 'list_vendor_quotes'], 'Summarise trading deal {id}: what the customer wants, the stage, the vendor quotes side by side (rate, stock, freight, landed, photo match, flags) and what should happen next.'),
      h('tradeDeal.quote', ['list_vendor_quotes', 'pick_quote', 'calculate_landed_cost', 'send_customer_quote'], 'For deal {id}, pick the best vendor quote and work out the landed cost and the customer rate with my margin. Show me the landed cost, my floor, the suggested rate and the exact message as a dry run. Send it only after I say yes.'),
      h('tradeDeal.relay', ['list_relay_threads', 'relay_question'], 'Show the open questions on deal {id}. Then ask the vendor: <question>. Show me the text the vendor will get first (no customer name or number in it) and send it only after I say yes.'),
      h('tradeDeal.negotiate', ['negotiate'], 'On deal {id} the <customer / vendor> offered <rate>. Run the negotiation as a dry run and tell me what the engine would reply and why. Reply only after I approve.'),
      h('tradeDeal.close', ['reconfirm_vendor', 'close_deal'], 'Close deal {id}: reconfirm the vendor\'s rate and stock, then show me the PI and the payment link as a dry run. Create and send them only after I say yes.'),
      h('tradeDeal.shipment', ['update_trade_shipment'], 'Update the shipment of deal {id}: transporter <name>, LR <number>, vehicle <number>, tracking note <note>. Show me what will change before you save it.'),
      h('tradeDeal.qcPhotos', ['update_trade_shipment'], 'Add these QC photos to deal {id}: <photo links>, checklist <numbered pieces, tape on edge, daylight, full lot, reference card: yes or no>, thickness <mm>. Run update_trade_shipment action qc_photos with dryRun first, show me the photo count and checklist, and add them only after I say yes (a good match sends them to the customer).'),
    ],
  },
  '/dashboard/web-capture': {
    hints: [
      h('webCapture.today', ['list_buylead_decisions', 'get_buylead_settings'], 'How did IndiaMART BuyLead buying go today? Show what the AI picked, what was bought, what failed and why, and how many credits are left.'),
      h('webCapture.rules', ['get_buylead_settings', 'update_buylead_settings'], 'Change BuyLead buying to: <what to buy, states, minimum order value, daily limit>. Show me the new settings first and save only after I say yes.'),
      h('webCapture.setup', ['propose_buylead_autopilot', 'update_buylead_settings'], 'Set up BuyLead autopilot for my business. Use propose_buylead_autopilot (my words: <what to buy>), show me the suggested rules, filters, daily limit and hours, and save them only after I say yes. Keep the level on watch until I say otherwise.'),
      h('webCapture.approve', ['list_buylead_queue', 'approve_buylead_picks'], 'Show the BuyLeads waiting for my approval with title, place, order value and the AI reason. Approve only the ones I name; each costs one IndiaMART credit.'),
      h('webCapture.level', ['get_buylead_settings', 'update_buylead_settings', 'pause_buylead_autopilot', 'resume_buylead_autopilot'], 'What level is BuyLead autopilot on, is it paused, and why? Then <pause it / resume it / set the level to watch, approve or auto and the buying hours to <from> to <to> India time>. Confirm with me before changing the level or resuming.'),
      h('webCapture.health', ['get_capture_health', 'list_capture_runs'], 'Is the Leadhood Capture extension healthy? Show each site (reading or broken, with the failing page), who runs which extension version, and the latest capture sessions.'),
      h('webCapture.site', ['test_capture_recipe', 'save_capture_source', 'list_capture_sources'], 'Add <website address> as a capture site: open one of its product pages <url>, write a recipe for the supplier name, phone, country and the product, test it with test_capture_recipe, show me what it reads, and save it only after I say yes.'),
      h('webCapture.repair', ['list_capture_sources', 'propose_capture_repair', 'save_capture_source'], 'A capture site stopped reading. Check list_capture_sources for the broken one, propose a repair with propose_capture_repair on this live product page <url>, show me what it fixed and what still fails, and save only after I say yes.'),
      h('webCapture.listSite', ['test_capture_recipe', 'save_capture_source'], 'Add <list page address> as a list site: write a recipe with a list block (rows, columns with names, next-page control, key columns) that reads every row of the table, test it with test_capture_recipe on that page, show me the first rows and the empty columns, and save it only after I say yes.'),
      h('webCapture.detail', ['test_capture_recipe', 'save_capture_source'], 'Add a detail block to list site <key>: each row links to a page with <fields>. Test on 2 rows, show me, save only after I say yes.'),
      h('webCapture.propose', ['propose_capture_recipe', 'save_capture_source'], 'Write a capture recipe for <url> (and <second url>) reading <fields>. Show me the test rows and empty columns and save only after I say yes.'),
      h('webCapture.datasets', ['list_capture_datasets', 'get_capture_dataset'], 'Show my data sets (rows read from list pages) with their row counts, and the first rows of <data set>, searching for <text>.'),
      h('webCapture.schedule', ['list_capture_sources', 'save_capture_schedule'], 'Every <day / time> read <list site> pages <urls> into data set <name>. Show me the schedule first and save it only after I say yes.'),
      h('webCapture.overnight', ['list_capture_schedule_runs', 'get_capture_dataset'], 'What did last night\'s capture schedules bring? New rows per data set, broken readers, failures and missed runs.'),
      h('webCapture.scheduleRun', ['list_capture_schedules', 'run_capture_schedule_now', 'list_capture_schedule_runs'], 'Run capture schedule <name> now and tell me what it read when it is done.'),
      h('webCapture.scheduleSettings', ['get_capture_schedule_settings', 'update_capture_schedule_settings'], 'Show the capture schedule settings, then change <setting> to <value>. Show me the change first and save after I say yes.'),
      h('webCapture.datasetImport', ['get_capture_dataset', 'import_capture_dataset'], 'Turn the rows of data set <data set> that have a phone into leads: map the columns to name, phone, company, city and state, run import_capture_dataset with dryRun first, show me how many would become leads and how many have no phone, and import only after I say yes.'),
      h('webCapture.roi', ['get_buylead_roi'], 'What did the BuyLeads we bought in the last <30> days turn into? Show replies, wins, revenue and cost per win, and say which states, products, order values and times of day work and which do not.'),
      h('webCapture.coach', ['get_buylead_rule_suggestions', 'apply_buylead_rule_suggestions', 'undo_buylead_tuning'], 'Show the rule changes Leadhood suggests for BuyLead buying and why. Apply only the ones I name, and tell me how to undo them.'),
      h('webCapture.review', ['list_buylead_decisions'], 'Look at the BuyLeads the AI skipped in the last 7 days. Which ones look like buyers we should not have skipped, and what rule change would catch them?'),
    ],
  },
  '/dashboard/calls': { same: '/dashboard/team' },
  '/dashboard/call-report': { same: '/dashboard/team' },
  '/dashboard/broadcasts': {
    hints: [
      h('broadcasts.plan', ['preview_broadcast', 'create_broadcast'], 'Plan a WhatsApp broadcast to <which leads> about <offer>. Show me how many people it reaches and the message before you create it. Do not start it.'),
      h('broadcasts.result', ['list_broadcasts', 'get_broadcast'], 'How did my last broadcast do: sent, delivered, read, replied, failed?'),
      h('broadcasts.failed', ['list_broadcasts', 'get_broadcast_delivery'], 'For my last broadcast, show who it failed for or skipped and why, grouped by reason.'),
    ],
    tabs: {
      'evolution': [
        h('broadcasts.evolution.new', ['create_broadcast', 'preview_broadcast', 'start_broadcast'], 'Make a WhatsApp Web broadcast to <which leads / tag> with this message: <text>. Show me the count and a preview first, and start it only after I say yes.'),
      ],
      'doubletick': [
        h('broadcasts.doubletick.template', ['list_doubletick_templates', 'broadcast_template'], 'Send the DoubleTick template <template name> to <which leads / tag>. Show me the count and the filled template first, and send only after I approve.'),
      ],
      'all': [
        h('broadcasts.all.results', ['list_broadcasts', 'get_broadcast'], 'Show my broadcasts from the last <7> days: sent, failed and replies for each. Which one got the most replies?'),
      ],
    },
  },
  '/dashboard/email-marketing': {
    hints: [
      h('emailMarketing.draft', ['list_email_audiences', 'count_email_audience', 'draft_email_campaign_ai', 'preview_email'], 'Draft an email campaign to <which leads / audience> about <goal or offer>. Show me how many people it reaches, the subject and the email text first. Save it as a draft only; do not send or schedule it.'),
      h('emailMarketing.results', ['list_email_campaigns', 'get_email_campaign_report'], 'How did my last email campaign do: sent, opened, clicked, replied, unsubscribed and bounced? Which link got the most clicks?'),
      h('emailMarketing.send', ['get_email_campaign', 'send_test_email_campaign', 'schedule_email_campaign'], 'For my email campaign <campaign name>: list what is missing, send a test to <my email>, and schedule it for <date and time> only after I say yes.'),
    ],
    tabs: {
      campaigns: [
        h('emailMarketing.campaigns.list', ['list_email_campaigns'], 'List my email campaigns with status, and for the sent ones the open and click rates. Which ones are still drafts?'),
      ],
      templates: [
        h('emailMarketing.templates.new', ['write_email_ai', 'create_email_template'], 'Write an email template for <occasion, e.g. new stock arrival> with a heading, two short paragraphs and a button to <link>. Show it to me first and save it as a template only when I say.'),
      ],
      audiences: [
        h('emailMarketing.audiences.new', ['ai_filter_leads', 'count_email_audience', 'create_email_audience'], 'Make an email audience of <describe the leads>. Show me the count and who is skipped (no email, unsubscribed) before you save it.'),
      ],
      settings: [
        h('emailMarketing.cold', ['get_cold_email'], 'Is cold email to my prospect lists ready? Show whether the server allows it, whether the owner switched it on, which domains are marked for cold mail and each cold sender\'s warm-up today. Change nothing.'),
        h('emailMarketing.settings', ['get_email_marketing_settings', 'update_email_marketing_settings', 'list_email_unsubscribes'], 'Show my email marketing settings and the unsubscribe list. Set the footer postal address to <address> after showing me the change.'),
      ],
    },
  },
  '/dashboard/email-marketing/campaigns/[id]': {
    hints: [
      h('emailMarketing.campaign.review', ['get_email_campaign', 'preview_email', 'count_email_audience'], 'Check the email campaign {id}: who gets it, the subject, the email text and what is missing before it can be sent. Suggest a better subject line.'),
      h('emailMarketing.campaign.rewrite', ['get_email_campaign', 'write_email_ai', 'update_email_campaign'], 'Rewrite the email campaign {id} to be shorter and clearer for <audience>. Show me the new subject and text first and save only when I approve.'),
      h('emailMarketing.campaign.send', ['send_test_email_campaign', 'send_email_campaign'], 'Send a test of the email campaign {id} to <my email>. After I check it and say yes, start sending it.'),
    ],
  },
  '/dashboard/email-marketing/campaigns/[id]/report': {
    hints: [
      h('emailMarketing.report.summary', ['get_email_campaign_report'], 'Summarise the report of the email campaign {id}: open, click, reply, unsubscribe and bounce rates, and the most clicked link.'),
      h('emailMarketing.report.clickers', ['list_email_campaign_recipients', 'create_followup'], 'List the people who clicked in the email campaign {id} but did not reply. Suggest a follow-up for each and create the follow-ups only after I approve.'),
    ],
  },
  '/dashboard/email-marketing/templates/[id]': {
    hints: [
      h('emailMarketing.template.improve', ['get_email_template', 'write_email_ai', 'update_email_template'], 'Improve the email template {id}: clearer subject, shorter text, one clear button. Show me the changes first and save only when I say.'),
    ],
  },
  '/dashboard/prospecting': {
    hints: [
      h('prospecting.preview', ['get_prospecting', 'preview_prospect_list'], 'Find <job titles, e.g. purchase heads> at <kind of company, e.g. real-estate builders> in <city or country>, about <how many> people. Show me how many match, 10 of them and what it would cost in Apollo and email checker credits. Do not create or start a list yet.'),
      h('prospecting.build', ['preview_prospect_list', 'create_prospect_list', 'start_prospect_list'], 'Make a prospect list called <name> with these filters: <titles, places, industries, company size>, at most <number> people. Show me the count and the cost first; create it, and start it only after I say yes.'),
      h('prospecting.review', ['get_prospecting', 'get_prospect_list', 'list_prospects'], 'How are my prospect lists doing? For <list name>, show how many people have a usable email, how many have none, and the first 20 with a usable email.'),
      h('prospecting.research', ['draft_research_target', 'create_research_list', 'start_prospect_list'], 'We sell <product> and want buyers in <country>. Draft the target profile (industries, cities, the job titles who buy), show it to me and let me change it. Then create a research list for up to <number> companies and start it only after I say yes.'),
      h('prospecting.fromLinkedin', ['list_linkedin_prospect_lists', 'list_prospects'], 'Which prospect lists did my team save from LinkedIn, and how many did I save today? For <list name>, show the people by company and job title.'),
      h('prospecting.linkedin', ['list_prospects', 'send_prospects_to_linkedin'], 'From my prospect list <list name>, tell me how many people have a LinkedIn profile, then put them in the LinkedIn queue after I say yes.'),
    ],
    tabs: {
      settings: [
        h('prospecting.settings', ['get_prospecting', 'update_prospecting_settings'], 'Show my Prospecting settings: is the Apollo key saved, which email checker is used and whether catch-all addresses count as usable. Change <setting> only after showing me the change.'),
      ],
    },
  },
  '/dashboard/prospecting/hunts/[id]': { none: 'Hunts run an agent on live Scrapingdog data in the app; they are not on MCP yet.' },
  '/dashboard/review-watch': { none: 'Review watch reads Google reviews live through Scrapingdog in the app; it is not on MCP yet.' },
  '/dashboard/prospecting/[id]': {
    hints: [
      h('prospecting.list.review', ['get_prospect_list', 'list_prospects'], 'Summarise the prospect list {id}: how many people have a usable email, no email or an email that is not usable, and why it stopped if it did. Show me the first 20 with a usable email.'),
      h('prospecting.list.linkedin', ['list_prospects', 'send_prospects_to_linkedin'], 'From the prospect list {id}, tell me how many people have a LinkedIn profile and are not in the LinkedIn queue yet. Put them in the queue only after I say yes.'),
      h('prospecting.list.companies', ['list_research_companies', 'review_research_companies'], 'For the research list {id}, show the companies found with their fit score, the reason and the pages they were found on. Suggest which to approve and which to reject, and change them only after I agree.'),
      h('prospecting.list.decisionMakers', ['list_research_companies', 'find_decision_makers', 'list_prospects'], 'For the research list {id}, tell me how many approved companies are waiting, then find their decision makers and purchase team after I say yes. When it is done, show for each company the people found (name, title, where they were found, email and whether it is checked) and its purchase email.'),
      h('prospecting.list.findEmails', ['get_prospect_list', 'find_prospect_emails', 'list_prospects'], 'For the prospect list {id} (saved from LinkedIn), tell me how many people have no email yet, then find emails for free after I say yes. When it is done, show who got an email from the company website, who got a guessed one, and who has none.'),
      h('prospecting.list.openers', ['get_prospect_list', 'write_prospect_openers', 'list_prospects', 'update_prospect_opener'], 'For the research list {id}, tell me how many contacts have no opening line yet, then write them after I say yes. Show me each contact with their line and why their company fits; change any line I ask to change, showing me the new line first.'),
      h('prospecting.list.checkEmails', ['get_prospecting', 'get_prospect_list', 'check_prospect_emails', 'list_prospects'], 'For the prospect list {id}, tell me which email checker is set up and how many emails are not checked yet (each check uses one credit). Check them only after I say yes, then show which became usable and which did not.'),
      h('prospecting.list.export', ['export_prospect_list'], 'Give me the prospect list {id} as CSV, only people with a usable email. Ask me before you export it.'),
      h('prospecting.list.coldDraft', ['get_cold_email', 'create_email_audience', 'create_email_campaign'], 'Draft a cold email campaign to the prospect list {id} about <offer>: make an audience from the list (source prospect_list), then a campaign with kind cold, a short plain email (text and at most one link, using {{first_name}}, {{title}}, {{company}} and, for a research list, {{opener}} as its first line) and 2 short follow-ups. Show me the email, the follow-ups and how many people it reaches first. Save it as a draft only; never send or schedule it.'),
    ],
  },
  '/dashboard/whatsapp-groups': {
    hints: [
      h('groups.digest', ['get_whatsapp_groups_digest', 'get_whatsapp_group_messages'], 'Use get_whatsapp_groups_digest for today and tell me, group by group, the orders, problems and open questions in short. Open a group\'s full messages (compact=true) only where the digest is not enough.'),
      h('groups.read', ['list_whatsapp_groups', 'get_whatsapp_group_messages'], 'Read today\'s messages in the WhatsApp group <group name> and tell me the orders, problems and questions in short.'),
      h('groups.slipPhotos', ['list_whatsapp_groups', 'get_whatsapp_group_messages', 'get_whatsapp_group_message_image', 'list_ops_forms', 'create_ops_form', 'submit_ops_form'], 'Look at the slip photos posted in the WhatsApp group <group name> since <date>. Read each photo and show me a table of what is written on it. Then suggest a form that holds this data (use one I already have if it fits). Create the form and save the entries only when I say.'),
      h('groups.actions', ['get_group_actions'], 'Which group messages need an action from us and are still open?'),
      h('groups.botReview', ['list_whatsapp_groups', 'update_group_actions', 'send_bot_review_test_card'], 'Set up bot review in my WhatsApp group <group name>: find it with list_whatsapp_groups and set update_group_actions type=bot_review with botReview <card format numbered / poll, which replies get a card, picture of the chat on, daily summary at <hour>>. Show me the settings first and save only after I confirm; then, only if I say so, send one test card there with send_bot_review_test_card.'),
      h('groups.replyLang', ['list_whatsapp_groups', 'get_group_actions', 'update_group_actions'], 'Set the bot reply language of the WhatsApp group <group name> to <english / hinglish / hindi>. Show me the current setting first and change it only when I say.'),
      h('groups.shadow', ['list_whatsapp_groups', 'get_group_actions', 'update_group_actions'], 'Put the WhatsApp group <group name> in shadow mode: the agent keeps reading and saving entries but never posts in the group. Show me the current setting first and switch it only when I say.'),
      h('groups.itemUpdates', ['list_whatsapp_groups', 'get_task_engine_setup', 'get_group_actions', 'update_group_actions'], 'Let the WhatsApp group <group name> close steps of the chain <chain name>: when a step\'s doer names an open item with the details or a photo, the step form fills and the chain moves on. Make <member names> update-only (they can never start new items). Show me the current group setup and what you will change first, and save only when I say.'),
      h('groups.taskManager', ['list_whatsapp_groups', 'list_members', 'get_group_actions', 'update_group_actions'], 'In my task group <group name>, send every task also to <manager name> on WhatsApp (alsoTellUserIds), with who does it and by when, and remind the doer and <manager name> <minutes> minutes before the due time and every <hours> hours while it is late. Show me the current group setup and the change first, and save only when I say.'),
      h('groups.marketVendors', ['list_whatsapp_groups', 'get_group_actions', 'update_group_actions', 'list_vendors'], 'Turn the market group <group name> into a vendor source: set it to Add vendor products, listen to everyone in the group, treat the person who posts as the vendor, and keep it silent so nothing is ever posted there. Show me the current setting and the change first, and save only when I say.'),
    ],
  },
  '/dashboard/meta-ads': {
    hints: [
      h('metaAds.roi', ['get_meta_ads_dashboard', 'get_meta_ads_attributions'], 'For my Meta ads this month: spend, leads, cost per lead, visits and sales per campaign. Which campaign should I stop?'),
      h('metaAds.waCatalog', ['get_meta_catalog', 'get_whatsapp_commerce', 'update_whatsapp_commerce'], 'Check my Meta product catalog and which WhatsApp numbers have it connected. Tell me what is missing, and ask me before you connect the catalog to <WhatsApp number name>.'),
      h('metaAds.roas', ['get_meta_ads_dashboard', 'get_meta_ads_attributions'], 'For my Meta ads from <start date> to <end date>: spend, orders, order value, payment received, ROAS and days from lead to order per campaign, ad set and ad. Which ones earn more than they cost, and which should I stop?'),
      h('metaAds.leadSource', ['search_leads', 'get_lead_ad_source'], 'Find the lead <name or phone>. Which Meta campaign, ad set, ad and form did this lead come from, and which Conversions API events were sent to Meta for it (event, value, status)? Explain any event that failed.'),
      h('metaAds.createCampaign', ['get_meta_campaign_options', 'list_meta_ad_creative_sources', 'write_meta_ad_copy', 'create_meta_campaign_draft', 'get_meta_campaign_draft', 'publish_meta_campaign'], 'Make a click-to-WhatsApp Meta campaign for <product name> with a daily budget of <amount>, for people aged <from> to <to> in <city or state>. Pick a good product photo, write the ad text in English, and save it as a draft. Show me the draft with its preview and what is missing. Send it to Meta only when I say, and start it only after I say "publish".'),
      h('metaAds.leadFormCampaign', ['get_meta_campaign_options', 'get_meta_goal_readiness', 'list_meta_lead_forms', 'create_meta_lead_form', 'search_meta_ad_locations', 'create_meta_campaign_draft', 'update_meta_campaign_draft', 'get_meta_campaign_draft'], 'Make a Meta lead form campaign for <product or offer> in <city or state> with a daily budget of <amount>. Use my lead form <form name>, or propose a new Higher intent form with an intro saying <price, minimum order, area> and one multiple-choice question on <budget or timeline>, and make it only after I agree. Optimise for Quality leads (leadGoal quality) on the recommended stage if get_meta_goal_readiness says it is ready, keep Audience Network off, and save it as a draft. Show me the preview and the tips first.'),
      h('metaAds.leadQuality', ['get_meta_capi_status', 'get_meta_campaign_options', 'list_meta_campaign_drafts', 'get_meta_campaign_draft', 'update_meta_campaign_draft'], 'My Meta leads are poor quality. Check whether the Conversions API is on with a dataset, and go through my campaign drafts: for each one show the lead goal, places, Audience Network and the tips. Propose changes (Quality leads, the cities I serve: <cities>, Audience Network off) and save them only after I say yes.'),
      h('metaAds.recommendations', ['get_meta_ad_recommendations', 'apply_meta_ad_recommendation', 'dismiss_meta_ad_recommendation', 'list_meta_campaigns'], 'Check my Meta ads now: which ads should I pause, which ad sets deserve more budget and which ads are tired? Show each recommendation with its numbers. Apply only the ones I say yes to.'),
      h('metaAds.liveCampaigns', ['list_meta_campaigns', 'set_meta_campaign_status', 'update_meta_campaign_budget'], 'Show my Meta campaigns of the last <number> days with status, daily budget, spend, leads, cost per qualified lead, orders and ROAS. Then pause <campaign name> or change its daily budget to <amount>, after showing me the change first.'),
      h('metaAds.undo', ['list_meta_ad_changes', 'undo_meta_ad_change'], 'Show the changes Leadhood made to my Meta ads this week (pauses, budget changes, publishes) and who made them. Undo <change> only after I confirm.'),
      h('metaAds.goalReadiness', ['get_meta_goal_readiness'], 'Can my Meta form ads optimise for buyers yet? For each funnel stage (Qualified, Visit, Purchase) show how many form leads reach it within 28 days, how long it takes, and what is still missing. Which stage do you recommend, and what do I set in Events Manager?'),
      h('metaAds.goalMigration', ['get_meta_goal_migration', 'apply_meta_goal_proposal', 'dismiss_meta_goal_proposal', 'list_meta_ad_changes'], 'Check my running Meta ad sets: what does each optimise for now, and what should it move to to bring more buyers? Show me the proposals first. For <ad set name>, make the paused copy with the new goal only after I say yes.'),
      h('metaAds.budgetCaps', ['get_meta_ad_recommendations', 'update_meta_ad_optimizer_settings'], 'Show my Meta ads money limits. Set the total daily budget ceiling to <amount>, keep each proposed or automatic change to at most <percent>% and one change per ad set per day. Show me the change before you save it.'),
      h('metaAds.optimizer', ['get_meta_ad_recommendations', 'update_meta_ad_optimizer_settings'], 'Show my Meta ads optimiser settings. Set the most I pay per qualified lead to <amount> and per order to <amount>, and turn on the morning check. Keep auto-apply off unless I ask. Show me the change before you save it.'),
      h('metaAds.speed', ['get_ad_speed_to_lead'], 'For my Meta ad leads from <start date> to <end date>: how fast was the first reply (AI or team) per campaign and ad, how many leads are still waiting, and how long from lead to qualified, visit and order? Which ads have the slowest replies?'),
      h('metaAds.hotLeads', ['get_ad_lead_scores', 'get_lead_ad_context'], 'Show my hot Meta ad leads with their score, the reasons, the ad they came from and who owns them. Which ones has nobody called yet?'),
      h('metaAds.playbook', ['list_ad_playbooks', 'get_meta_ads_dashboard', 'save_ad_playbook'], 'Write an ad playbook for the campaign <campaign name>: product <product>, offer <offer>, price range <price range>, and how to open the chat. Show me the text first and save it only when I say yes.'),
      h('metaAds.adAi', ['get_ad_ai_settings', 'update_ad_ai_settings', 'get_meta_capi_status', 'update_meta_capi_settings'], 'Show my Ad AI settings: does the AI know which ad a lead came from, are playbooks and lead scoring on, what are the hot and warm scores, and is the HighIntent event to Meta on? Change <setting> to <value> only after I confirm.'),
      h('metaAds.hotRouting', ['get_ad_lead_scores', 'list_routing_rules', 'preview_routing_rule', 'create_routing_rule'], 'Make a lead routing rule that gives every Meta ad lead that becomes hot to <member name>. Show me my current rules and the new rule first, and create it only when I say yes.'),
      h('metaAds.creativeLearning', ['get_meta_creative_learning', 'get_meta_creative_report'], 'From my Meta ads of the last <number> days: which creatives and which kinds of creative (product family shown, format, opening line, offer) went with qualified leads and with sales, which ads look tired, and which bring junk leads? Give the counts and say "not enough data yet" where the groups are small. These are correlations, not causes: say so.'),
      h('metaAds.creativeProposals', ['list_meta_creative_proposals', 'accept_meta_creative_proposal', 'dismiss_meta_creative_proposal'], 'Show my open creative proposals with the reason, the evidence counts and the lines the claims check took out. Accept <proposal> as a campaign draft only after I say yes (nothing goes to Meta), and dismiss <proposal> when I say.'),
      h('metaAds.creativeVariety', ['get_meta_creative_learning', 'run_meta_creative_report'], 'Which of my Meta ad sets have ads that look alike (same picture, same text, or same product, format and opening line), and what kind of different creative is each one missing? Re-run the creative report first if it is older than a week.'),
      h('metaAds.creativeTags', ['get_meta_creative', 'set_meta_creative_tag'], 'Show the tags of my Meta ad <ad name> with how each is known (from Meta, read by AI, or confirmed). Set <tag> to <value> only after I confirm.'),
      h('metaAds.engineReport', ['get_meta_engine_report', 'get_meta_engine_run'], 'Show my Meta engine report: yesterday\'s spend, leads, qualified leads, visits, sales and sale value with the cost of each, what the engine changed and why, and what it could not do and why. Use plain words and the numbers.'),
      h('metaAds.engineProposals', ['list_meta_engine_proposals', 'approve_meta_engine_proposal', 'reject_meta_engine_proposal'], 'List the Meta engine proposals waiting for me with the reason, the numbers and why each was not done by itself. Approve <proposal> only after I say yes, and reject <proposal> when I say.'),
      h('metaAds.engineDryRun', ['run_meta_engine', 'get_meta_engine_run'], 'Do a dry run of the Meta engine (dryRun true, nothing changes on Meta) and tell me what it would pause and which budgets it would move, with the numbers behind each.'),
      h('metaAds.engineSettings', ['get_meta_engine_settings', 'update_meta_engine_settings'], 'Show my Meta engine settings and limits. Set the mode to <off, propose or apply>, the total daily budget ceiling to <amount> and keep <campaign name> hands-off. Show me the change before you save it.'),
      h('metaAds.engineUndo', ['get_meta_engine_report', 'undo_meta_engine_change'], 'Show the changes the Meta engine made this week with the value before and after. Undo <change> only after I confirm.'),
      h('metaAds.creativeSettings', ['get_meta_creative_settings', 'update_meta_creative_settings'], 'Show my creative learning settings. Turn on the weekly report on <day> at <hour>, set the minimum sample to <number> leads, and keep AI tagging and AI copy off unless I ask. Show me the change before you save it.'),
    ],
  },
  '/dashboard/mail': {
    hints: [
      h('mail.unread', ['list_mailboxes', 'list_mailbox_messages'], 'Show the unread emails in my mailbox with sender, subject and one line on what they want.'),
      h('mail.delete', ['list_mailbox_messages', 'delete_mailbox_message'], 'Find the promotional and spam-like emails in my mailbox from the last <7> days. Show me the list and delete only the ones I pick.'),
      h('mail.reply', ['get_mailbox_message', 'send_mailbox_email'], 'Write a reply to the email from <sender> about <subject>. Show it to me first; send only when I say.'),
    ],
  },
  '/dashboard/calendar': {
    hints: [
      h('calendar.week', ['list_calendar_events'], 'What is on my calendar this week: visits, follow-ups and reminders, day by day?'),
      h('calendar.reminder', ['create_personal_reminder'], 'Remind me on <date and time> to <what>.'),
      h('calendar.tomorrow', ['get_calendar_day'], 'What is my schedule tomorrow? List the visits, follow-ups, tasks and what my AI employees will do, in time order.'),
      h('calendar.planDay', ['get_calendar_day', 'find_free_slot'], 'Plan my day: put overdue and important work first, fit it into my free time and show me the plan. Do not move anything without asking me.'),
      h('calendar.freeSlot', ['find_free_slot'], 'Find a free <30>-minute slot for <me / member name> in the next <3> days and list the best three.'),
      h('calendar.team', ['list_calendar_events'], 'Show the schedule of everyone for <day>, including AI employees, and point out anyone who is overloaded or has clashing visits.'),
      h('calendar.move', ['list_calendar_events', 'reschedule_calendar_item'], 'Move my <follow-up / visit / task> "<title>" to <day, time>. Show me the old and new time first and save only after I say yes.'),
    ],
  },
  '/dashboard/notifications': {
    hints: [
      h('notifications.read', ['list_notifications', 'mark_all_notifications_read'], 'Read my unread notifications and tell me which ones need action. Then mark all as read.'),
    ],
  },
  '/dashboard/portfolio': {
    hints: [
      h('portfolio.all', ['list_organizations', 'get_business_pulse'], 'For each of my organizations, give me the business pulse in 2 lines and the most urgent thing in each.'),
    ],
  },

  // ---- Products and documents
  '/dashboard/products': {
    hints: [
      h('products.find', ['search_products'], 'Find products like <name / colour / size> under <price> and show their prices and stock.'),
      h('products.create', ['create_product'], 'Add a product: name <name>, category <category>, price <price>, size <size>, details <details>, photo <photo link>.'),
      h('products.photos', ['list_products_missing_media', 'generate_product_media'], 'Which products have no photos? List them by category. Do not make AI photos unless I approve the count and cost.'),
    ],
  },
  '/dashboard/products/[id]': {
    hints: [
      h('product.edit', ['get_product', 'update_product'], 'Show product {id} and change <field> to <new value>.'),
      h('product.performance', ['get_product_performance'], 'How is product {id} doing: how many customers asked for it, got it sent, and bought?'),
    ],
    tabs: {
      'details': [
        h('product.details.edit', ['get_product', 'update_product'], 'Show the details of product {id} and change <field> to <new value>. Show me the change before saving.'),
        h('product.details.variety', ['get_variety_profile', 'update_variety_profile'], 'Show the variety profile of product {id} and fix <what is wrong> in it.'),
      ],
      'media': [
        h('product.media.list', ['list_product_media', 'set_product_cover_image'], 'List the photos of product {id} by type and make <photo> the cover photo.'),
        h('product.media.upload', ['upload_product_media'], 'Add this photo to product {id} as a <photo type>: <public photo link>.'),
        h('product.media.generate', ['generate_product_media', 'get_product_media_generation_status'], 'Make <number> AI photos of product {id} for <photo type or scene>. Do a dry run first and show me the count and cost; make them only after I approve.'),
      ],
      'history': [
        h('product.history.changes', ['get_product_history'], 'Who changed product {id} in the last <days> days, and what did they change?'),
      ],
      'truth_card': [
        h('product.truthCard.show', ['get_product_truth_card'], 'Show the truth card of product {id}: every fact, where it came from, and what waits for review.'),
        h('product.truthCard.correct', ['get_product_truth_card', 'set_product_truth_value'], 'On product {id}, the <fact> is really <value>. Show me the change first, then save it.'),
      ],
      'ai_sandbox': [
        h('product.aiSandbox.fromText', ['get_product', 'update_product'], 'Read this text about product {id}: <supplier text>. Pull out the product details, show them next to what is saved now, and save them only after I approve.'),
      ],
    },
  },
  '/dashboard/products/truth-cards': {
    hints: [
      h('truthCards.overview', ['get_truth_card_overview', 'get_truth_card_review_queue'], 'How full are my product truth cards? Show what waits for review, grouped by reason.'),
      h('truthCards.find', ['filter_products_by_truth_card'], 'Which products are <type> in <colour>, under <price> per <unit> and in stock?'),
    ],
    tabs: {
      review: [
        h('truthCards.review.list', ['get_truth_card_review_queue'], 'List the truth-card values waiting for review with the product, current value, AI read and suggestion.'),
        h('truthCards.review.bulk', ['get_truth_card_review_queue', 'bulk_confirm_truth_values'], 'How many AI values in the review queue are at least <percent>% sure? Show me the count and confirm them only after I say yes.'),
      ],
      runs: [
        h('truthCards.runs.start', ['estimate_truth_card_extraction', 'start_truth_card_extraction'], 'Fill truth cards for lots whose photos were never read. Show me the lots, photos and cost first; start only after I approve.'),
        h('truthCards.runs.status', ['get_truth_card_extraction', 'control_truth_card_extraction'], 'How is the latest truth-card run going? If it paused on its budget, tell me what is left before resuming.'),
      ],
      attributes: [
        h('truthCards.attributes.edit', ['get_truth_card_overview', 'update_truth_card_attributes'], 'Show my truth-card attributes and add <value> to the allowed values of <attribute>. Show the change before saving.'),
      ],
      settings: [
        h('truthCards.settings.change', ['get_truth_card_overview', 'update_truth_card_settings'], 'Show my truth-card settings and change <setting> to <value>. Show me the change before saving.'),
      ],
    },
  },
  '/dashboard/products/missing-demand': {
    hints: [
      h('missingDemand.report', ['get_missing_demand_report'], 'Which products did customers ask for that we do not have? Top 10 by how many asked.'),
      h('missingDemand.draft', ['get_missing_demand_report', 'get_catalog_knowledge', 'save_catalog_knowledge_entry'], 'For the 5 most asked names we do not have and that have no answer yet: write a short factual "what it is" and draft a not-stocked entry for each. Show me the drafts first and save only the ones I agree to.'),
    ],
  },
  '/dashboard/products/catalog-knowledge': {
    hints: [
      h('catalogKnowledge.review', ['get_catalog_knowledge', 'review_catalog_knowledge'], 'Show my catalog knowledge drafts, most asked first: what the AI would say for each. Approve or reject only the ones I name.'),
      h('catalogKnowledge.substitute', ['get_catalog_knowledge', 'search_products', 'save_catalog_knowledge_entry'], 'For "<name we do not stock>", suggest the closest look we stock and how ours differs. Show me first; save it as the substitute only after I agree.'),
      h('catalogKnowledge.alias', ['search_products', 'save_catalog_alias'], 'Customers write "<spelling>" for our <variety>. Add it as another name. Show me first.'),
      h('catalogKnowledge.test', ['test_catalog_knowledge_phrase'], 'What would the AI be told for this customer message: "<message>"?'),
    ],
  },
  '/dashboard/categories': {
    hints: [
      h('categories.list', ['list_categories', 'describe_category'], 'List my product categories with product counts and fix any weak category description.'),
      h('categories.merge', ['get_category_merge_suggestions', 'merge_categories'], 'Show categories that look like duplicates. Merge only the pairs I approve.'),
    ],
  },
  '/dashboard/catalogs': {
    hints: [
      h('catalogs.create', ['create_catalog', 'search_products', 'add_catalog_products'], 'Make a catalog "<name>" with all <category> products under <price>.'),
    ],
  },
  '/dashboard/catalogs/[id]': {
    hints: [
      h('catalog.edit', ['get_catalog', 'add_catalog_products', 'remove_catalog_product'], 'Show catalog {id}. Add <products> and remove <products>.'),
      h('catalog.analytics', ['get_catalog_analytics'], 'How did catalog {id} do in the last <30> days? Show how many people opened it, which products got attention, which products nobody saw, and what people searched for.'),
    ],
  },
  '/dashboard/catalogs/analytics': {
    hints: [
      h('catalogAnalytics.liked', ['get_product_interest'], 'Which products do customers like most in the last <30> days? Also list the ones that are seen but skipped and the ones that are ignored, with a suggestion for each.'),
      h('catalogAnalytics.overview', ['get_catalog_overview'], 'Give me the catalogue overview for the last <30> days: links sent and opened, which agents get the most opens, and the best catalogue.'),
      h('catalogAnalytics.lead', ['get_lead_catalog_views'], 'What did <lead name or phone> look at in our catalogues? Tell me the products to talk about on my call.'),
      h('catalogAnalytics.link', ['create_catalog_share_link'], 'Make a tracked link of catalogue <name> for <lead name or chat>. Show me the link first and do not send it.'),
    ],
  },
  '/dashboard/photo-gallery': {
    hints: [
      h('gallery.insights', ['list_photo_gallery', 'get_photo_gallery_insights'], 'Which product photos get sent the most and which are never used?'),
      h('gallery.check', ['list_photo_gallery', 'list_photo_checks', 'search_products', 'label_customer_photo'], 'Show me my customer photos from the last 7 days that are not checked yet. For each, show the photo and what the AI showed, and ask me: right, correct product is <name>, we don\'t have it, or not a product. Save each check only after I answer.'),
      h('gallery.review', ['list_product_search_labels', 'change_product_search_label', 'approve_product_search_labels'], 'Show the photo checks my team made that nobody has reviewed yet, with who made each. Mark the ones I say are right as reviewed, and change the ones I say are wrong to <correct product>.'),
    ],
  },
  '/dashboard/marketing-materials': {
    hints: [
      h('materials.send', ['list_marketing_materials', 'send_marketing_material'], 'Send the <brochure / video name> to <lead name or phone> on WhatsApp. Show me which file first.'),
    ],
  },
  '/dashboard/proformas': {
    hints: [
      h('proformas.create', ['prefill_proforma', 'create_proforma'], 'Make a proforma invoice for <customer> for <items, quantity, price>. Show me the totals before saving.'),
      h('proformas.report', ['get_proforma_report', 'list_proformas'], 'Which proformas are unpaid or part paid? Show amount due and days since sent.'),
    ],
    tabs: {
      'list': [
        h('proformas.list.find', ['list_proformas', 'get_proforma'], 'Show my <status> proforma invoices for <customer or all customers>, newest first.'),
        h('proformas.list.send', ['get_proforma', 'preview_proforma', 'send_proforma'], 'Get proforma <number> ready to send to the customer on WhatsApp. Show me the preview first and send it only after I approve.'),
        h('proformas.list.payment', ['get_proforma', 'add_proforma_payment'], 'Add a payment of <amount> received on <date> by <mode> to proforma <number>. Show me the new balance before saving.'),
      ],
      'report': [
        h('proformas.report.range', ['get_proforma_report'], 'How many proformas were made from <start date> to <end date>, by status, by agent and by firm?'),
      ],
    },
  },
  '/dashboard/sales': {
    hints: [
      h('sales.month', ['get_sales_totals', 'list_sales'], 'How much did we sell this month? Give the total value, the number of sales and the sales with no value, then the top 5 customers by value.'),
      h('sales.record', ['search_leads', 'record_sale'], 'Record a sale for <customer name or phone>: <items, quantity, unit, rate>, total <amount>, on <date>, sold by <salesperson>. Find the lead first, show me the sale and save it only after I say yes.'),
      h('sales.won', ['list_sales', 'confirm_sale_won', 'dismiss_sale_won'], 'List the sales waiting for "mark the lead Won" (winState proposed) with the lead and value. Confirm or dismiss only the ones I name, one by one after I say yes.'),
    ],
    tabs: {
      'list': [
        h('sales.list.unlinked', ['list_sales', 'search_leads', 'link_sale_to_lead'], 'Show my unlinked sales (no lead) with customer name, phone and value. For each, find the matching lead and suggest it; link only the ones I approve.'),
        h('sales.list.find', ['list_sales', 'get_sale'], 'Find the sales of <customer, product or salesperson> from <start date> to <end date> and show each with items, value, status and source record.'),
        h('sales.list.fix', ['get_sale', 'update_sale', 'cancel_sale'], 'For sale <customer and date>: <change the value to <amount> / set the status to dispatched / cancel it because <reason>>. Show me the sale before and after, and change it only after I say yes.'),
      ],
      'totals': [
        h('sales.totals.by', ['get_sales_totals'], 'Show sales totals from <start date> to <end date> grouped by <month / salesperson / customer / product family / lead source>, biggest first, with paid amounts and sales with no value.'),
        h('sales.totals.team', ['get_sales_totals'], 'Which salesperson sold the most this <month / quarter>? Show each with number of sales and value, and how it compares with last <month / quarter>.'),
      ],
      'confirm': [
        h('sales.confirm.list', ['list_sales_to_confirm'], 'List my sales whose value is estimated or missing, with the estimate basis or the reason it is missing, newest first.'),
        h('sales.confirm.one', ['list_sales_to_confirm', 'confirm_sale_value'], 'For sale <customer and date>: <confirm the estimate as it is / set the value to <amount>>. Show me the sale and the amount first, and save only after I say yes.'),
        h('sales.confirm.estimate', ['estimate_sale_value'], 'Show what sale <customer and date> would be estimated at (dryRun) and why, without saving it.'),
      ],
    },
  },
  '/dashboard/packing-lists': {
    hints: [
      h('packing.create', ['create_packing_list'], 'Make a packing list for <customer>: <rows of item, size, pieces>.'),
      h('packing.link', ['link_packing_customer'], 'Link the packing list <number> to the customer with phone <phone>.'),
    ],
  },
  '/dashboard/colony': {
    hints: [
      h('colony.status', ['get_colony_setup_status'], 'What is still missing in my colony setup? List the open steps and what I need to give you for each.'),
      h('colony.import', ['import_colony_sheet'], 'Here is our colony Excel <attach file>. Import the flats and people with import_colony_sheet: show me the preview and the skipped rows first, and save only after I say yes.'),
    ],
    tabs: {
      flats: [
        h('colony.flats.add', ['list_colony_units', 'import_colony_units'], 'Add these flats to the colony: <tower, flat, type, area, opening due>. Show me the list before you save.'),
      ],
      people: [
        h('colony.people.add', ['list_colony_contacts', 'upsert_colony_contacts'], 'Add <name>, <phone> as <owner / tenant / secretary / treasurer / collector / staff / vendor> of flat <A-204>. Show me first, then save.'),
        h('colony.people.who', ['find_colony_contact'], 'Who is <phone> in the colony? Tell me the flats and roles.'),
      ],
      bills: [
        // business-words: ok (housing colony page: bills per flat area)
        h('colony.bills.set', ['get_bill_heads', 'set_bill_heads'], 'Set our bill heads: maintenance <₹ per flat or per sq ft or by flat type>, plus <water / parking / sinking fund>. Show the list before you save.'),
      ],
      handlers: [
        h('colony.handlers.set', ['get_complaint_handlers', 'set_complaint_handlers', 'list_colony_contacts'], 'For <plumbing>, make <name / phone> the primary and <name / phone> the backup, reply within <120> minutes (<30> if urgent). Show me the change first.'),
      ],
      settings: [
        h('colony.settings.set', ['get_colony_settings', 'set_colony_settings'], 'Change our colony settings: <expense approval limit ₹ / reminder days / UPI ID / late fee>. Show me the change before you save.'),
      ],
      import: [
        h('colony.import.sheet', ['import_colony_sheet'], 'Import this colony sheet <attach file>: show me the preview (flats, people, roles, skipped rows) and save only after I say yes.'),
      ],
    },
  },
  '/dashboard/tenants': {
    hints: [
      h('tenants.requests', ['list_tenant_requests'], 'Show me the open "Contact Leadhood" requests: workspace, who asked, their WhatsApp number and message, newest first.'),
      h('tenants.trials', ['list_tenants'], 'Which workspaces are on trial or locked right now? Show name, owner phone and when the trial ends.'),
      h('tenants.extend', ['list_tenants', 'extend_tenant_trial'], 'Find the workspace <name> with list_tenants and show me its trial. After I confirm, extend its trial by <days> days.'),
      h('tenants.endTrial', ['list_tenants', 'end_tenant_trial'], 'Find the workspace <name> with list_tenants and show me its trial status and end date. After I confirm, end its trial now so it locks and the owner sees the payment screen.'),
      h('tenants.custom', ['list_tenants', 'create_tenant_custom_plan'], 'Make a custom plan for workspace <name>: <plan name>, ₹<price> per <month or year> before GST, <users> users, <numbers> WhatsApp numbers. Show me the details first and create it only after I confirm; then give me the payment link.'),
    ],
  },
  '/dashboard/developer-device': { none: 'Approving the developer setup needs your own passkey in the browser; an AI cannot do it for you.' },
  '/dashboard/settings/passkeys': { none: 'Passkeys are made and used by your browser and device; an AI cannot add or use one.' },
  '/dashboard/tenants/usage': {
    hints: [
      h('tenantsUsage.loss', ['get_tenants_usage'], 'Which workspaces are loss-making this month? Use get_tenants_usage with filter=loss_making and show name, plan, vendor cost (₹ and USD), revenue and margin, worst first.'),
      h('tenantsUsage.near', ['get_tenants_usage'], 'Which workspaces are near or over their AI credit quota? Show name, plan, % used, credits left, top-up balance and when the credits reset.'),
      h('tenantsUsage.detail', ['get_tenants_usage'], 'Show the AI usage of workspace <name>: find it with get_tenants_usage search=<name>, then call it again with its organizationId and show its top features, top users, biggest calls and 30-day trend.'),
      h('tenantsUsage.adjust', ['get_tenants_usage', 'adjust_org_ai_credits'], 'Workspace <name> is near its AI quota. Show me its usage from get_tenants_usage first; after I confirm, add <credits> credits for this month with the reason "<reason>".'),
    ],
  },
  '/dashboard/support-desk': {
    hints: [
      h('supportDesk.overview', ['get_support_desk'], 'Using get_support_desk, give me the support desk at a glance: requests awaiting approval, researching and fixing, fixed and new this week, how many support groups, whether FixBot is online and what it is running, and any setup that is missing.'),
      h('supportDesk.awaiting', ['list_support_escalations'], 'List the support requests awaiting approval with list_support_escalations status=awaiting_approval: priority, title, workspace, reporter and FixBot\'s root cause, solution, risk and effort for each, most urgent first.'),
      h('supportDesk.decide', ['list_support_escalations', 'decide_support_escalation'], 'Show me support request <title or id> with list_support_escalations (summary, what the support AI checked, FixBot research and open questions). After I say approve or reject, call decide_support_escalation with my note "<note>".'),
      h('supportDesk.ask', ['list_support_escalations', 'ask_support_escalation'], 'Find support request <title or id> with list_support_escalations and show me FixBot\'s research. Then ask FixBot this question with ask_support_escalation: "<question>". Show me the question before you send it.'),
      h('supportDesk.groups', ['list_support_groups', 'list_tenants', 'update_group_actions'], 'Show my support groups with list_support_groups (group, workspace supported, open requests, last answered). Then make the WhatsApp group <group name> a support group for workspace <workspace name> (find it with list_tenants) using update_group_actions type=provide_support; show me the change and save only after I confirm.'),
      h('supportDesk.settings', ['list_support_groups', 'update_support_desk_settings'], 'Set up the support desk: use list_support_groups to find <approval group> as the approval group and <fix group> as the fix group, and set approvers to <names or "owners and admins">. Show me the settings first and call update_support_desk_settings only after I confirm.'),
      h('supportDesk.botReview', ['list_support_groups', 'get_support_desk', 'update_bot_review_settings'], 'Show my bot review groups with list_support_groups and get_support_desk (botReviewGroupIds and botReviewWorkspaces). For workspace <workspace name>, set how the team answers new-AI cards to <numbered / poll / buttons> and the daily summary to <on / off> at <hour> India time with update_bot_review_settings. Show me the change first and save only after I confirm.'),
      h('supportDesk.testCard', ['list_support_groups', 'send_bot_review_test_card'], 'Find the review group <group name> with list_support_groups and send ONE test bot review card there with send_bot_review_test_card. It posts to a real WhatsApp group: show me the group name first and send only after I confirm.'),
      h('supportDesk.fixbot', ['get_support_desk', 'set_fixbot_control'], 'Show FixBot\'s status and running jobs with get_support_desk. After I confirm, <pause FixBot / resume FixBot / stop the job "<topic>"> with set_fixbot_control.'),
    ],
  },
  '/dashboard/website-analytics': {
    hints: [
      h('siteAnalytics.week', ['get_site_analytics'], 'Using get_site_analytics for the last <days> days, tell me how many people visited ventaiq.ai, the top sources and campaigns, and how the funnel went from visit to pricing, sign-up click, demo form and registration.'),
      h('siteAnalytics.sections', ['get_site_analytics'], 'Using get_site_analytics, which sections of ventaiq.ai do visitors read most and least (reach and average time)? Suggest which section to fix first and why.'),
      h('siteAnalytics.leads', ['get_site_analytics', 'get_lead'], 'Using get_site_analytics, list the demo form leads of the last <days> days with their journey: source, campaign, sections read and clicks. Point out what the best leads had in common.'),
      h('siteAnalytics.toggle', ['update_site_analytics_settings'], 'Turn website analytics <on or off> with update_site_analytics_settings. Tell me what will change and do it only after I confirm.'),
    ],
  },
  '/dashboard/pitches': {
    hints: [
      h('pitches.fromSite', ['create_pitch_from_website'], 'Make a draft digital pitch from this client website with create_pitch_from_website: <website link>. Pitch: <what to pitch, or leave empty for my own product>. Show me the preview link and what the page says before anything is set live.'),
      h('pitches.new', ['get_pitch_guide', 'create_pitch'], 'Read get_pitch_guide, research <client name> (<website>), and make a draft digital pitch page for them. Send me the preview link.'),
      h('pitches.analytics', ['list_pitches', 'get_pitch_analytics'], 'Which of my pitches were opened this week, and which sections did each client read most?'),
    ],
  },
  '/dashboard/pitches/[id]': {
    hints: [
      h('pitch.improve', ['get_pitch', 'update_pitch'], 'Read pitch {id} like the client would on a phone and fix weak parts with small htmlEdits. Tell me what you changed.'),
      h('pitch.followup', ['get_pitch_analytics'], 'What did the client read in pitch {id}? Write a 2-line WhatsApp follow-up based on it. Do not send it.'),
    ],
    tabs: {
      'edit': [
        h('pitch.edit.change', ['get_pitch', 'update_pitch'], 'In pitch {id}, change <section or text> to <new content> with small htmlEdits. Tell me what you changed.'),
      ],
      'preview': [
        h('pitch.preview.review', ['get_pitch'], 'Read pitch {id} like the client would on a phone and list the parts that are unclear, too long or missing. Do not change anything yet.'),
      ],
      'stats': [
        h('pitch.stats.read', ['get_pitch_analytics'], 'How many times was pitch {id} opened, and which sections did the client read longest?'),
        h('pitch.stats.followup', ['get_pitch_analytics'], 'Based on what the client read in pitch {id}, write a 2-line WhatsApp follow-up. Do not send it.'),
      ],
    },
  },
  '/dashboard/vastu': {
    hints: [
      h('vastu.new', ['create_vastu_project', 'read_vastu_plan'], 'Make a Vastu project for <client> and read the floor plan <file link>. Tell me the main findings.'),
    ],
  },
  '/dashboard/vastu/[id]': {
    hints: [
      h('vastuProject.read', ['get_vastu_project', 'read_vastu_plan'], 'Summarise Vastu project {id}: the problems found and the simple fixes, room by room.'),
    ],
  },
  '/dashboard/vastu/[id]/report': { same: '/dashboard/vastu/[id]' },
  '/dashboard/browser-hands': {
    hints: [
      h('browserHands.status', ['get_browser_hands_status'], 'Can my team use Browser hands right now? Tell me what is on or off (AI Employees v2, the Browser hands module, its settings, AI employees using browsers) and what is missing.'),
      h('browserHands.devices', ['list_browser_devices', 'disconnect_browser_device'], 'Which browsers are connected to Leadhood for my team, with version and last seen? Disconnect <device> only after I say yes.'),
      h('browserHands.task', ['request_browser_task', 'get_browser_task'], 'Ask my browser helper to <goal> on <site>. It waits for me to press Start in the Leadhood side panel; then tell me the result.'),
      h('browserHands.activity', ['list_browser_tasks', 'get_browser_task', 'get_browser_screenshot'], 'What did the browser helper do today? Each task, the sites, what was approved or refused, and anything that failed.'),
      h('browserHands.stop', ['list_browser_tasks', 'stop_browser_task'], 'List the browser tasks that are running or waiting for Start. Stop <task> only after I say yes.'),
      h('browserHands.lookup', ['start_phone_lookup', 'get_phone_lookup_jobs', 'pause_phone_lookup'], 'Find phone numbers for the rows of data set <name> using <name column> and <city column>. Show me the row count and the pace first, and start only after I say yes.'),
      h('browserHands.lookupStatus', ['get_phone_lookup_jobs', 'resume_phone_lookup', 'cancel_phone_lookup'], 'How are my phone lookups going: rows checked, phones found, and why any job is paused? Resume or cancel <job> only after I say yes.'),
      h('browserHands.settings', ['get_browser_hands_settings', 'update_browser_hands_settings'], 'Show the Browser hands settings, then change <setting> to <value>. Show me the change first and save after I say yes. The allowed-sites list can only be changed on the web page.'),
      h('setup.list', ['list_browser_playbooks', 'get_browser_playbook'], 'Which setup helpers are left for my business (WhatsApp, Gemini key, team, Meta, Instagram, YouTube, Claude key)? Show each one with its status and the step it is on, most valuable first.'), h('setup.whatsappQr', ['start_browser_playbook', 'do_browser_playbook_step', 'get_whatsapp_qr', 'get_whatsapp_connect_status'], 'Help me connect a WhatsApp number with the setup helper evolution_qr. Name it <number name>, show me the QR (or a pairing code for <phone number>) and tell me when it is linked. Ask me before you add the number.'), h('setup.geminiKey', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper gemini_key. Tell me how to make the key in Google AI Studio in 3 short steps; I will paste it on the Leadhood page myself. Then check that it is saved.'), h('setup.team', ['start_browser_playbook', 'do_browser_playbook_step', 'get_browser_playbook'], 'Add my team with the setup helper team_members: <name, email, role for each person>. Show me the list first; after I say yes, ask for the invites (the owner approves them in Leadhood) and give me the invite links to share.')],
    tabs: {
      setup: [h('setupTab.list', ['list_browser_playbooks', 'get_browser_playbook'], 'Which setup helpers are left for my business (WhatsApp, Gemini key, team, Meta, Instagram, YouTube, Claude key)? Show each one with its status and the step it is on, most valuable first.'), h('setupTab.whatsappQr', ['start_browser_playbook', 'do_browser_playbook_step', 'get_whatsapp_qr', 'get_whatsapp_connect_status'], 'Help me connect a WhatsApp number with the setup helper evolution_qr. Name it <number name>, show me the QR (or a pairing code for <phone number>) and tell me when it is linked. Ask me before you add the number.'), h('setupTab.geminiKey', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper gemini_key. Tell me how to make the key in Google AI Studio in 3 short steps; I will paste it on the Leadhood page myself. Then check that it is saved.'), h('setupTab.team', ['start_browser_playbook', 'do_browser_playbook_step', 'get_browser_playbook'], 'Add my team with the setup helper team_members: <name, email, role for each person>. Show me the list first; after I say yes, ask for the invites (the owner approves them in Leadhood) and give me the invite links to share.'), h('setupTab.metaCloud', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper meta_embedded and tell me exactly what to click in the Meta window. Check every minute and tell me when the WhatsApp Cloud API number is connected.'), h('setupTab.ownMetaApp', ['start_browser_playbook', 'get_browser_playbook'], 'Set up WhatsApp Cloud API with my own Meta app (setup helper meta_own_app). Tell me each step I must do myself and wait for my Approve on every click in the side panel. I will paste the token on the Leadhood page myself.'), h('setupTab.claudeKey', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper claude_key and guide me on console.anthropic.com. I sign in and pay myself and save the key on the Leadhood page. Then check that it is saved.')],
    },
  },
  '/dashboard/social': {
    hints: [
      h('social.draft', ['social_get_post_ideas', 'draft_social_post_ai', 'social_create_post'], 'Give me 3 post ideas for this week about <product / topic>, then draft the one I pick as a post. Keep it as a draft.'),
      h('social.performance', ['social_get_performance', 'social_get_weekly_brief'], 'How did my Instagram and Facebook posts do this week? Best post, worst post and what to post next.'),
      h('social.comments', ['list_social_comments', 'reply_social_comment'], 'Show new comments on my posts that have no reply yet and suggest a reply for each. Post only the ones I approve.'),
      h('social.competitors', ['get_social_competitors', 'refresh_social_competitors'], 'Refresh my competitor Instagram accounts and tell me what they posted this week that did well.'),
    ],
    tabs: {
      calendar: [
        h('social.calendar.week', ['social_list_posts'], 'Show my scheduled and draft posts for the next 7 days, day by day, and tell me which days have nothing planned.'),
        h('social.calendar.fill', ['social_get_post_ideas', 'draft_social_post_ai', 'social_create_post'], 'Fill the empty days of the next week with posts about <products / topic>. Draft each one with a time, show me all of them, and schedule only the ones I approve.'),
        h('social.calendar.move', ['social_get_post', 'social_update_post'], 'Move my post "<post caption start>" to <day, time>. Show me the new time before you save it.'),
      ],
      posts: [
        h('social.posts.waiting', ['social_list_posts', 'social_approve_post', 'social_reject_post'], 'List the posts waiting for approval with their caption and time. Approve or reject each one only after I tell you.'),
        h('social.posts.failed', ['social_list_posts', 'social_retry_post'], 'Show posts that failed to publish and why. Retry the ones I pick.'),
        h('social.posts.rewrite', ['social_get_post', 'rewrite_social_caption', 'social_update_post'], 'Rewrite the caption of my post "<post caption start>" to be <shorter / more local / with a clear call to action>. Show me the new text before saving.'),
        h('social.posts.firstComment', ['social_get_post', 'social_update_post'], 'Move the hashtags of my post "<post caption start>" out of the caption into a first comment. Show me the caption and the first comment before saving.'),
        h('social.posts.productTags', ['get_instagram_shopping_status', 'search_instagram_shop_products', 'social_update_post'], 'Can I tag products on my Instagram posts? If my shop is ready, find <product name> in the shop and tag it on my post "<post caption start>". Show me the tags before saving; if the shop is not ready, tell me what to do.'),
        h('social.posts.reelStory', ['list_marketing_materials', 'social_list_channels', 'social_create_post'], 'Make a <reel / story> for Instagram and Facebook from my video "<video name>" with the caption <caption>. Keep it as a draft and show it to me.'),
      ],
      comments: [
        h('social.comments.reply', ['list_social_comments', 'reply_social_comment'], 'Show new comments with no reply yet and suggest a short reply for each. Post only the replies I approve.'),
        h('social.comments.leads', ['list_social_comments', 'social_create_comment_lead'], 'Which comments ask about price, size or availability? Make a lead from each one I pick.'),
        h('social.comments.settings', ['get_comment_pipeline_settings', 'update_comment_pipeline_settings'], 'Show my comment auto-reply settings and change <setting> to <value>.'),
        h('social.comments.aiDraft', ['list_social_comments', 'draft_social_comment_reply', 'reply_social_comment'], 'For each new comment on my Facebook and Instagram posts, write a reply with the AI and show me the comment and the draft side by side. Send only the replies I approve.'),
        h('social.comments.moderate', ['list_social_comments', 'hide_social_comment', 'delete_social_comment'], 'Show new comments that look like spam or abuse. Hide the ones I pick; delete a comment only when I say "delete" for that comment, and show it to me first.'),
        h('social.comments.mentions', ['sync_social_mentions', 'list_social_comments', 'reply_social_comment'], 'Check who mentioned or tagged my Instagram account lately. Show each post with a short thank-you reply, and post only the replies I approve.'),
      ],
      commentQueue: [
        h('social.commentQueue.status', ['get_comment_assist', 'list_comment_queue'], 'How is my comment queue doing: how many posts wait, how many comments each person posted today and this week, and did the last search for posts have any errors?'),
        h('social.commentQueue.settings', ['get_comment_assist', 'update_comment_assist_settings'], 'Show my comment queue settings, then set the hashtags to <hashtags without #> and the daily limit per person to <number>. Show me the change before saving.'),
        h('social.commentQueue.add', ['add_comment_post', 'claim_comment_post'], 'Add this post to my comment queue and show me 3 comment drafts for it: <post link>. Do not mark anything as posted; I post it myself.'),
        h('social.commentQueue.review', ['list_comment_queue'], 'Show the comments my team posted in the last 7 days with who posted them. Are any of them too salesy or repeated?'),
      ],
      linkedin: [
        h('social.linkedin.status', ['get_linkedin_outreach', 'list_linkedin_queue'], 'How is my LinkedIn outreach doing: how many people wait, how many requests each person sent today and this week, the acceptance rate, and how many leads it made?'),
        h('social.linkedin.import', ['import_linkedin_people'], 'Add these real-estate builders to my LinkedIn queue (source <rera / credai / apollo>): <paste the list with name, title, company, city, project, LinkedIn link>. Show me how many you will add before saving.'),
        h('social.linkedin.notes', ['list_linkedin_queue', 'claim_linkedin_person', 'redraft_linkedin_note'], 'Show 2 connection notes for <person or company> in my LinkedIn queue. Do not mark anything as sent; I send it myself on LinkedIn.'),
        h('social.linkedin.accepted', ['list_linkedin_queue', 'draft_linkedin_message', 'mark_linkedin_person'], 'Who accepted my LinkedIn requests and has no first message yet? Write a first message for each. When I say a person accepted, show me first, then mark them accepted.'),
        h('social.linkedin.settings', ['get_linkedin_outreach', 'update_linkedin_outreach_settings'], 'Show my LinkedIn outreach settings, then set the daily limit per person to <number> and the notes for the AI to <notes>. Show me the change before saving.'),
      ],
      performance: [
        h('social.performanceTab.week', ['social_get_performance', 'social_get_weekly_brief'], 'How did my posts do in the last <7 / 30> days? Best and worst post by reach and enquiries, and what to post more of.'),
        h('social.performanceTab.audit', ['social_get_account_audit', 'social_get_learning'], 'Audit my Instagram and Facebook accounts: what is working, what is not, and 3 changes to make this month.'),
      ],
      insights: [
        h('social.insights.overview', ['get_social_insights'], 'Show my Facebook Page and Instagram insights for the last <7 / 28 / 90> days: followers, reach, views and engagement per account, and say what changed most.'),
        h('social.insights.bestTime', ['get_social_insights', 'get_social_ai_profile'], 'When do my posts do best? Give me the 3 best days and hours to post, how sure you are, and compare them with my current posting times. Change nothing.'),
        h('social.insights.topPosts', ['get_social_insights', 'social_get_performance'], 'Which 5 posts did best in the last 28 days, and which posts brought enquiries or sales? What should I post more of?'),
      ],
      discover: [
        h('social.discover.hashtag', ['search_instagram_hashtag'], 'Show the top Instagram posts for the hashtag <hashtag without #>: what they are about, their likes and comments, and which other hashtags they use. Only read; do not comment or post.'),
        h('social.discover.account', ['lookup_instagram_account'], 'Look at the public Instagram account <username>: followers, how often they post, their engagement and their 3 best recent posts. What can I learn from them?'),
        h('social.discover.idea', ['search_instagram_hashtag', 'draft_post_from_public_post', 'social_create_post'], 'Find a post that is doing well for the hashtag <hashtag without #> and write my own post on the same subject (not a copy). Show me the draft and save it as a draft only after I say yes.'),
        h('social.discover.queue', ['search_instagram_hashtag', 'add_comment_post'], 'Find 5 recent posts for the hashtag <hashtag without #> that are worth a comment and show them to me. Add the ones I pick to my comment queue; I post the comments myself.'),
      ],
      campaigns: [
        h('social.campaigns.list', ['list_marketing_campaigns'], 'List my phone and QR campaigns with how many chats and leads each one brought. Which one works best?'),
        h('social.campaigns.new', ['create_marketing_campaign'], 'Make a new campaign "<name>" for <where the QR / number will be used, e.g. showroom banner>. Show me the details before saving.'),
        h('social.campaigns.offer', ['list_marketing_offers', 'create_marketing_offer'], 'Show my live offers and make a new offer: <what, for which products, until when>. Show it before saving.'),
      ],
      ai: [
        h('social.ai.plan', ['run_social_ai_planner', 'social_list_posts'], 'Plan my posts for next week with the AI planner: <how many posts, which products or themes>. Show me the plan; keep everything as drafts.'),
        h('social.ai.voice', ['get_social_ai_profile', 'update_social_ai_profile'], 'Show how the AI writes my posts (tone, language, hashtags) and change it to <what you want>.'),
        h('social.ai.examples', ['add_social_voice_example', 'import_social_voice_examples'], 'Learn my writing style from my best old posts, or from this caption: <paste a caption you like>.'),
      ],
      videos: [
        h('social.videos.product', ['template_video_templates', 'template_video_preview', 'template_video_create'], 'Make a free product video for <product names> with the <template> template in 9:16. Show me the scene list first and make it only after I say yes.'),
        h('social.videos.avatar', ['get_heygen_video_options', 'write_heygen_video_script', 'create_heygen_video'], 'Write a <15 / 30> second avatar video script in Hinglish about <product / topic>. Show the script and the HeyGen minutes it will use; make the video only after I approve.'),
        h('social.videos.plan', ['get_heygen_video_plan', 'list_heygen_video_drafts', 'approve_heygen_video_draft'], 'Show my HeyGen auto plan and the drafts waiting for approval. Approve or reject each draft only after I tell you.'),
        h('social.videos.captions', ['list_heygen_videos', 'get_video_caption_settings', 'add_heygen_video_captions'], 'Add animated captions to my latest finished avatar video in the <bold_pop / clean_line / karaoke> style. Check the monthly caption limit first, show me what will be made (free, about 2-3 minutes, the original stays) and start it only after I say yes.'),
        h('social.videos.captionSettings', ['get_video_caption_settings', 'update_video_caption_settings'], 'Show my caption settings (automatic captions, style, position, logo, monthly limit). Then change <setting> to <value>, and apply it only after I confirm.'),
        h('social.videos.studio', ['studio_get_config', 'studio_list_projects', 'studio_create_project', 'studio_write_script'], 'Is the AI Video Studio on for my organization? If it is, list my Studio videos with their status, then start a new one about <product / topic> in <9:16 / 1:1 / 16:9>, about <30 / 45 / 60> seconds, and write the script. Show me the script; I record it myself in Social Media → Studio. Do not process, render or post anything.'),
      ],
      status: [
        h('social.status.plans', ['list_status_plans', 'list_status_posts'], 'Show the WhatsApp Status plan of each number and the next statuses that will go out today and tomorrow.'),
        h('social.status.newStock', ['list_status_plans', 'list_categories', 'save_status_plan'], 'Turn on "new stock first" on <numbers or every number>, only for <categories or every category>, with the caption <caption with {name} {category} {details}>. Show me the change before saving.'),
        h('social.status.add', ['schedule_status_post'], 'Put <marketing material / text> on WhatsApp Status of <number> at <time>. Show it before scheduling.'),
        h('social.status.replies', ['list_status_replies'], 'Who replied to my WhatsApp Status this week? Show name, phone and what they said, newest first.'),
      ],
      settings: [
        h('social.settings.accounts', ['social_list_accounts', 'social_get_setup_status'], 'Which Instagram and Facebook accounts are connected, and what is still missing in the setup?'),
        h('social.settings.metaConnection', ['get_meta_connection', 'check_meta_connection'], 'Is my Meta connection healthy? Show its status, days left, missing permissions and which Pages, Instagram accounts, ad account, WhatsApp numbers, catalog and dataset it uses. Check it with Meta now and tell me if I must sign in again.'),
        h('social.settings.metaAssets', ['get_meta_connection', 'update_meta_connection_assets', 'disconnect_meta_connection'], 'Show the assets of my Meta connection, then switch the ad account to <ad account name or id> and the dataset to <dataset name or id>. Show me the change before you save it. Do not disconnect anything unless I ask.'),
        h('social.settings.rules', ['social_get_settings', 'social_update_settings'], 'Show my social posting settings (approval, tracked link, hashtags) and change <setting> to <value>.'),
        h('social.settings.youtube', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper youtube and tell me what to do to connect my channel. I sign in myself; tell me when it is connected.'),
        h('social.settings.igFbPage', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper ig_fb_page and tell me what to allow in the Facebook login window. Tell me when the Page and Instagram are connected.'),
      ],
      facebook: [
        h('messenger.ai', ['list_messenger_instances', 'set_messenger_ai_mode'], 'Show my Facebook pages and turn the AI reply <on / off> for <page>.'),
        h('social.facebook.igFbPage', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper ig_fb_page and tell me what to allow in the Facebook login window. Tell me when the Page and Instagram are connected.'),
      ],
      instagram: [
        h('instagram.ai', ['list_instagram_instances', 'set_instagram_ai_mode'], 'Show my Instagram accounts and turn the AI reply <on / off> for <account>.'),
        h('instagram.insights', ['get_instagram_insights'], 'How did my Instagram account grow this month: followers, reach, profile visits?'),
        h('social.instagram.igFbPage', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper ig_fb_page and tell me what to allow in the Facebook login window. Tell me when the Page and Instagram are connected.'),
      ],
      whatsapp: [
        h('whatsapp.status', ['list_whatsapp_instances', 'get_whatsapp_instance_status'], 'Are all my WhatsApp numbers connected? Show any that are down and since when.'),
        h('whatsapp.ai', ['set_whatsapp_ai_mode', 'update_whatsapp_followup_settings'], 'Turn the AI <on / off> for WhatsApp number <number>.'),
        h('whatsapp.roles', ['get_whatsapp_number_roles', 'set_whatsapp_number_roles'], 'Show the roles of my WhatsApp numbers: which ones are sales numbers, which one sends operations (team) notifications and which one is the OTP sender for security codes. Then make <number name> the <sales / operations / OTP sender> number. Show me the change first and save only when I say yes.'),
        h('whatsapp.deaf', ['list_whatsapp_instances', 'get_whatsapp_instance_status', 'relink_whatsapp_instance', 'get_whatsapp_qr'], 'Are any of my WhatsApp Web numbers connected but not getting messages through (ackHealth deaf or needs_relink)? Show each one, since when, and whether Leadhood already restarted it. For a number that needs a re-link, tell me what happens first and log it out for a new QR only when I say yes.'),
        h('whatsapp.sendSafety', ['get_whatsapp_send_safety', 'update_whatsapp_send_safety'], 'Show my WhatsApp send safety settings (deaf-number check and send burst guard limits) and change <setting> to <value>. Show me the change first and save only when I say yes.'),
        h('whatsapp.health', ['get_whatsapp_number_health', 'refresh_whatsapp_number_health'], 'Check the health of my WhatsApp Cloud API numbers: quality rating, messaging limit, display name status and any account problem. Tell me in plain words what to fix first.'),
        h('whatsapp.balance', ['get_whatsapp_balance'], 'Show the balance or credit of each of my WhatsApp API numbers (DoubleTick wallet, Meta credit or this month\'s spend) and tell me which ones need a recharge. Give me the recharge link for each; do not pay anything yourself.'),
        h('whatsapp.cloudTemplates', ['get_whatsapp_template_options', 'list_whatsapp_templates', 'sync_whatsapp_templates', 'create_whatsapp_template'], 'Show the templates on my WhatsApp Cloud API number <number> with status and quality. Then draft a <UTILITY / MARKETING> template for <purpose> in <language> with <image header / buttons>. Show me the full template before you submit it to Meta.'),
        h('whatsapp.cloudBroadcast', ['list_doubletick_templates', 'preview_broadcast', 'create_broadcast'], 'Plan a template broadcast from my WhatsApp Cloud API number <number> to <which leads> with the approved template <template>. Show me the reach and the filled message first. Do not start it.'),
        h('whatsapp.connect', ['create_whatsapp_instance', 'get_whatsapp_qr', 'get_whatsapp_connect_status'], 'Add a new personal WhatsApp number called <name>: create it, show me the QR (or a pairing code for <phone number>) to scan on the phone, and tell me when it is connected. Ask me before you create it.'),
        h('whatsapp.metaManual', ['connect_meta_cloud_manual', 'get_whatsapp_connect_status'], 'Connect my own Meta WhatsApp Cloud API number: WABA ID <id>, phone number ID <id>, permanent token <token>. Show me what you will save first, never repeat the token back, and confirm when it is connected.'),
        h('social.whatsapp.whatsappQr', ['start_browser_playbook', 'do_browser_playbook_step', 'get_whatsapp_qr', 'get_whatsapp_connect_status'], 'Help me connect a WhatsApp number with the setup helper evolution_qr. Name it <number name>, show me the QR (or a pairing code for <phone number>) and tell me when it is linked. Ask me before you add the number.'),
        h('social.whatsapp.metaCloud', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper meta_embedded and tell me exactly what to click in the Meta window. Check every minute and tell me when the WhatsApp Cloud API number is connected.'),
        h('social.whatsapp.ownMetaApp', ['start_browser_playbook', 'get_browser_playbook'], 'Set up WhatsApp Cloud API with my own Meta app (setup helper meta_own_app). Tell me each step I must do myself and wait for my Approve on every click in the side panel. I will paste the token on the Leadhood page myself.'),
      ],
    },
  },
  '/dashboard/social/studio': {
    hints: [
      h('studio.agentStart', ['studio_agent_start', 'studio_agent_send'], 'Start a new Studio video with the studio agent from this one prompt: "<what the video is about, products, offer, length, language>". Then ask the agent to start, and show me its script and the plan for the next step with the cost. Confirm no plan until I say yes.'),
      h('studio.agentPersona', ['studio_agent_persona', 'studio_agent_update_persona'], 'Show the character of the studio agent (name, role, bio, tone, colour, accessory, greeting). Then change it to name <name>, tone <warm / playful / crisp / calm>, bio <one line>. Show me the old and the new values and save only after I say yes.'),
      h('studio.list', ['studio_get_config', 'studio_list_projects'], 'Show my Video Studio videos, newest first, with the status and step of each one. Tell me which ones wait for me (script to approve, recording, edit to check, render, post) and whether the server is in dry-run mode.'),
      h('studio.new', ['search_products', 'studio_create_project', 'studio_write_script'], 'Start a new Studio video about <product names / topic / offer> in <9:16 / 1:1 / 16:9>, about <30 / 45 / 60> seconds, tone <friendly / expert / festive>, language <en / hi / hinglish>. Write the script and show me the hook, every line, the call to action and what is shown over each line. Change nothing else; I record it myself in the app.'),
      h('studio.providers', ['studio_get_config', 'studio_list_video_providers'], 'Which AI video providers and models can my Video Studio use for B-roll clips? Show which are ready, the price per second of each model, the clip lengths, and which one is picked in my settings with the per-video caps.'),
      h('studio.settings', ['studio_get_config', 'studio_update_settings'], 'Show my Video Studio settings (shape, look, script length, teleprompter, auto-cut, B-roll sources, default B-roll tool, AI video provider and caps, captions, music, end card, logo, faceless voice defaults, captions and polish). Then change <setting> to <value>. Show me exactly what will change, and warn me if it can spend money on AI clips, before you save it.'),
      h('studio.defaultTool', ['studio_get_config', 'studio_list_generate_tools', 'studio_update_settings'], 'Show the default B-roll tool of my Video Studio (broll.defaultTool: auto, or one tool) and every tool I can pick, with its cost per clip and whether it is available. Then set the default to <auto / tool>. Show me the old and the new value, and warn me if the new default spends AI credits, before you save it.'),
      h('studio.aiModels', ['studio_list_ai_models', 'studio_update_settings'], 'Show the AI model of each Video Studio job (script writing, scene planning, word timings, AI images, narration voice): the saved pick or Automatic, what Automatic runs on today, and the credits of one typical job for each model I can pick. Then set <job> to <model id / Automatic>. Show me the old and the new model with their credits before you save it.'),
      h('studio.cleanup', ['studio_list_projects', 'studio_delete_project'], 'List my Studio videos that are still drafts or failed, with the date of each. Delete only the ones I pick, after I say yes.'),
      h('studio.voices', ['studio_list_voices', 'studio_list_tts_voices'], 'Show the cloned voices of my team for faceless Studio videos: whose voice it is, its name, whether it is that member\'s default, its status (ready, still making, or failed with the error), the sample length and when consent was given. Then list the voices a faceless video can use right now, clones first, then the stock voices. Change nothing.'),
      h('studio.manageVoice', ['studio_list_voices', 'studio_update_voice'], 'List my cloned Studio voices with the name and which one is my default. Rename <voice name> to <new name> and / or make <voice name> my default voice. Show me the old and the new names and default first, and change it only after I say yes. (A new voice is recorded only in the app: Studio, My voices, Add another voice.)'),
      h('studio.avatars', ['studio_list_avatars', 'studio_add_avatar', 'studio_update_avatar'], 'List the saved avatars of my Video Studio: name, kind (stock presenter, selfie or 3D model), whose it is and which one is each member\'s default. Then save another avatar for me: the stock presenter <aarav / priya / rohan / meera / kabir / vikram> named <name>, and / or make <avatar name> my default. Show me what will change and do it only after I say yes. (A selfie or 3D model avatar is added only in the app.)'),
      h('studio.deleteAvatar', ['studio_list_avatars', 'studio_delete_avatar'], 'List the saved avatars in my Video Studio with the member and kind of each. Delete the avatar <avatar name> of <member name> only after I say yes, and tell me which avatar becomes the new default.'),
      h('studio.deleteVoice', ['studio_list_voices', 'studio_delete_voice'], 'List the cloned voices in my Video Studio with the member, name, default and date of each. Delete the voice <voice name> of <member name> only after I say yes, and tell me which voice becomes that member\'s new default. (A new voice can only be recorded in the app with the member\'s own mic and consent.)'),
      h('studio.pureAi', ['search_products', 'studio_list_generate_tools', 'studio_create_project', 'studio_write_script', 'studio_estimate_cost'], 'Start a Pure AI Studio video (no presenter, an AI clip for every scene) about <product names / topic>, about <15 / 30 / 45> seconds in <9:16 / 1:1 / 16:9>, with <an AI voice / the clips\' own sound / music only / no sound>, made with <Google Flow / Veo 3.1 / another tool from the list>. Write the script and show me every scene with its picture and tool, and the cost estimate. Create it only after I say yes; start nothing that spends credits.'),
      h('studio.brainstorm', ['search_products', 'list_marketing_offers', 'studio_brainstorm', 'studio_create_project', 'studio_write_script'], 'Brainstorm Studio video ideas with me about <goal / product / offer / season>, about <30 / 45 / 60> seconds, <on camera / faceless / avatar>, language <en / hi / hinglish>. Keep the whole chat and send it again on each turn. Show me the ideas with the hook, angle and outline of each. When I pick one, show me what will be made and, only after I say yes, create the video from it and write the script.'),
      h('studio.morningBrief', ['studio_get_morning_brief', 'studio_get_project', 'studio_update_script', 'studio_delete_project'], 'Show my morning brief: today\'s Studio drafts from my brief plans with the plan name, hook, length and status of each, and when the next brief comes. For <draft>, show me the script; approve it, change <line> to <text>, or skip it (delete the draft) only after I say yes.'),
      h('studio.briefPlans', ['studio_list_brief_plans'], 'List the morning brief plans of my Video Studio: name, on or off, who gets it (members, teams, work groups and the people they reach), time and days, scripts per person, video type, instructions, focus, tone, language, length, shape and the next run. Change nothing.'),
      h('studio.saveBriefPlan', ['list_members', 'list_teams', 'list_work_groups', 'search_products', 'studio_list_brief_plans', 'studio_save_brief_plan'], 'Set up a morning brief plan "<name>" for <me / members / teams / work groups>: every <days> at <08:00>, <1 to 5> scripts per person, <on camera / faceless / avatar / mixed>, about <30 / 45 / 60> seconds in <9:16 / 1:1 / 16:9>, language <en / hi / hinglish>, tone <brand / friendly / expert / energetic / calm>, about <products / categories / offers / post ideas / new stock>, with these instructions: <goals, style, do and don\'t>. Show me the whole plan, who gets it and how many scripts that is each morning, and save it only after I say yes.'),
      h('studio.runBriefPlan', ['studio_list_brief_plans', 'studio_run_brief_plan'], 'Run the morning brief plan <plan name> now for <everyone / member name>. First tell me how many scripts will be written for whom and that each uses AI budget; run it only after I say yes, then tell me what was made.'),
      h('studio.deleteBriefPlan', ['studio_list_brief_plans', 'studio_delete_brief_plan'], 'Delete the morning brief plan <plan name>. First show me the plan and who gets it; delete it only after I say yes. Drafts it already made stay.'),
      h('studio.flowStatus', ['studio_flow_status', 'studio_get_config'], 'Is Google Flow (clips made in my own Chrome with my Google AI plan, 0 Leadhood credits) ready for my Video Studio? Show whether it is on, my Chrome (connected, online, extension version), how many Flow clips I made today against the daily cap, what waits for my OK in Chrome, and the latest jobs with what the extension did. Change nothing.'),
      h('studio.flowSettings', ['studio_get_config', 'studio_update_settings'], 'Change my Video Studio Google Flow settings: <on / off>, daily cap <number> per member, prefer Flow while my Chrome is online <yes / no>, fall back to the paid Veo API <yes / no>, thumbnails <yes / no>. Show me the old and the new values, warn me that the Veo fallback spends real money, and save only after I say yes.'),
      h('studio.flowJobs', ['studio_flow_jobs', 'studio_flow_cancel_job'], 'List my Google Flow jobs for the Video Studio with status, prompt, error and the step log. Stop job <job> only after I say yes. (Each batch is confirmed by me in the Chrome extension panel, never by you.)'),
      h('studio.editMyVideo', ['studio_list_library_videos', 'studio_import_video'], 'List my finished library videos. Open <video title> in the Studio so I can change it (keep my edit as it is). Show me which video first and make the project only after I say yes.'),
      h('studio.voiceover', ['studio_get_config', 'studio_make_voiceover'], 'Make a voice-over in <Hindi / English> with the Gemini voice <Kore / Puck / Charon / another> for this text: "<text>". Tell me the cost first and make it only after I say yes, then give me the link.'),
      h('studio.skills', ['studio_list_skills', 'studio_get_skill'], 'List my Video Studio skills (my own and the built-in starters): name, what kind of video each one is for, its output steps, prompt templates, brand rules, QA checklist and the rules learned from review comments. Change nothing.'),
      h('studio.importSkill', ['studio_import_skill', 'studio_save_skill'], 'Import this video skill: <attach the skill zip or paste SKILL.md>. Show me every part you read (name, steps, prompt templates with their [SLOTS], brand rules, QA checklist, variety rules, images and what was skipped) and save it only after I say yes.'),
      h('studio.draftSkill', ['studio_draft_skill_ai', 'studio_save_skill'], 'Write a video skill for <kind of video, e.g. a product showcase reel for our new arrivals>. Show me the draft with its steps, prompt templates, brand rules and QA checklist, change what I ask, and save it only after I say yes.'),
      h('studio.references', ['studio_list_references', 'studio_upload_reference', 'studio_analyze_reference', 'studio_get_reference'], 'Add this as a reference "make it like this": <direct link to the video or photo file>. Tell me how many AI credits the analysis uses and run it only after I say yes; then show me its style profile (pacing, structure, captions, look, sound, call to action). It copies the style only, never people, logos or words.'),
      h('studio.deleteSkillOrReference', ['studio_list_skills', 'studio_list_references', 'studio_delete_skill', 'studio_delete_reference'], 'List my Video Studio skills and reference videos / photos with who added them. Delete <name> only after I say yes.'),
      h('studio.brandWords', ['studio_get_dictionary', 'studio_update_dictionary'], 'Show my Video Studio brand words (how each name is written in captions, how the AI voice says it, and the wrong spellings it fixes) and the Leadhood-wide ones. Then add <word> said as <how to say it>, fixing <wrong spellings>. Show me the whole new list and save only after I say yes.'),
      h('studio.consents', ['studio_list_consents', 'studio_record_consent'], 'List the consent records of my Video Studio: person, purpose, date, who recorded it and whether the consent file is there. Then record the consent of <person name> for <purpose> with this file: <public https link to the signed form photo, PDF, video or voice note>. Show me the details and save only after I say yes.'),
      h('studio.takeAvatar', ['studio_list_avatars', 'studio_transfer_avatar'], 'List the saved avatars of my team with whose each one is. Move the avatar <avatar name> of <member name> into my name (its consent record goes with it). Show me the avatar and both members first and move it only after I say yes.'),
    ],
  },
  '/dashboard/social/studio/new': {
    hints: [
      h('studioNew.guided', ['search_products', 'studio_create_project', 'studio_write_script'], 'Make a new Studio video with me step by step. Ask me one question at a time: how I want to make it (I speak myself / a video I already have / my AI avatar / a ready-made presenter / no face / a full AI video), what it is about, which product, any offer, how long (15 / 30 / 45 / 60 seconds), which language I will speak (Hinglish / Hindi / English) and where it will be posted (9:16 / 1:1 / 16:9). Then show me everything I picked, and only after I say yes create the video and write the script. Start nothing that spends credits.'),
      h('studioNew.ownVideo', ['studio_list_projects', 'studio_listen_video', 'studio_get_project', 'studio_set_edit_level', 'studio_estimate_cost', 'studio_process_project'], 'I uploaded my own video to the Studio video <title>. Write down what I said in it and show me the lines so I can fix wrong words (they become the captions). Then show me the three edit levels (captions only, clean edit, full pro edit with AI scenes and sound effects) and the credits of the one I pick. Start the AI edit only after I say yes to the cost.'),
      h('studioNew.samples', ['studio_list_projects'], 'Show my last 5 Studio videos with the way each was made, the language and the length, so I can pick the same choices for this new one. Change nothing.'),
    ],
  },
  '/dashboard/social/studio/auto': {
    hints: [
      h('studioAuto.start', ['studio_auto_edit'], 'Auto edit my video with a skill. Show me my Studio skills with their auto edit settings (studio_auto_edit action options) and the one I used last. Make the video with the skill <skill name> and the note "<one line, e.g. for construction companies>" (action start), using the video of my Studio video <title> (fromProjectId) or tell me the link to upload it. Start nothing that spends credits.'),
      h('studioAuto.skillSettings', ['studio_list_skills', 'studio_save_skill'], 'Show the auto edit settings of my video skill <skill name> (edit level, quality, scenes, AI clips, background, captions, music, sound effects, end card). Change <setting> to <value>. Show me the old and the new settings and save only after I say yes.'),
    ],
  },
  '/dashboard/social/studio/auto/[id]': {
    hints: [
      h('studioAuto.estimate', ['studio_auto_edit'], 'For auto edit video {id}, show me the cost (studio_auto_edit action estimate): every line in credits, the total, my credits left this month and after this video, and any warning that the video talks about another of my organizations. If I ask for the cheaper version, show that cost too. Start nothing.'),
      h('studioAuto.confirm', ['studio_auto_edit'], 'Make auto edit video {id}: show me the estimate first, then, only after I say yes to that exact total, confirm it with confirmCostCredits = the total. Tell me the stage until it is done and what the AI did by second.'),
      h('studioAuto.status', ['studio_auto_edit', 'studio_get_activity'], 'Where is auto edit video {id}? Tell me its stage (edit, background, render, done or failed), what it is doing now, the credits used against the estimate and, when done, what the AI did by second. Change nothing.'),
    ],
  },
  '/dashboard/social/studio/[id]': {
    hints: [
      h('studioProject.issues', ['studio_get_project', 'studio_process_project', 'studio_update_project', 'studio_keep_take'], 'Open Studio video {id} and read its issues (the error cards I see). For each one tell me in simple words what happened, what is safe, the likely reason and the fix. Then do the fix I pick: run the AI edit again (from <step>), set the language to <hinglish / hi / en>, or keep take <n> anyway. Show me the cost from studio_estimate_cost first and do nothing that spends credits until I say yes.'),
      h('studioProject.nextStep', ['studio_get_project', 'studio_estimate_cost'], 'For Studio video {id}, tell me which step of the step-by-step flow it is on (way, topic, script, scenes, who makes the AI clips, record / avatar / voice, cost, AI edit, style, check, post), what is already done, and exactly what I should do next, in one or two lines. Change nothing.'),
      h('studioProject.agentChat', ['studio_agent_thread', 'studio_agent_send'], 'Tell the studio agent for Studio video {id}: "<what to change, e.g. Hindi mein kar do / shorten to 20 seconds / swap scene 3 / change the music>". Show me what it changed and any plan it proposes with the cost; confirm the plan only after I say yes.'),
      h('studioProject.agentUndo', ['studio_agent_thread', 'studio_agent_undo'], 'Show the last changes the studio agent made to Studio video {id}. Undo the last one only after I say yes, and tell me what went back.'),
      h('studioProject.recreate', ['studio_get_project', 'studio_agent_recreate', 'studio_agent_send'], 'Recreate Studio video {id} with the new studio: show me its title, script and how it is made first; after I say yes, make the new copy, ask the agent to start, and show me the plan and the cost. Confirm nothing that spends credits until I say yes.'),
      h('studioProject.language', ['studio_get_project', 'studio_update_script', 'studio_list_tts_voices', 'studio_set_project_voice'], 'Change the language of Studio video {id} to <Hindi / English / Hinglish / …>: rewrite the hook, every line and the call to action in that language, and switch the narration to a voice that speaks it. Show me the old and the new lines side by side and the new voice first, and save only after I say yes. Do not render.'),
      h('studioProject.status', ['studio_get_project'], 'Open Studio video {id}. Tell me its status and step, any error, how many takes are recorded with their scores, and what I should do next.'),
      h('studioProject.shape', ['studio_get_project', 'studio_update_project'], 'Change Studio video {id} to <16:9 landscape / 9:16 reel / 1:1 square> and rename it to <title>. Show me the old and the new shape and title first, and change it only after I say yes.'),
      h('studioProject.script', ['studio_get_project', 'studio_write_script', 'studio_update_script'], 'Show the script of Studio video {id}. Then <make the hook stronger / shorten it to 30 seconds / change line … to …>. Show me the old and the new lines side by side and save only after I say yes. Do not mark it ready to record unless I ask.'),
      h('studioProject.brief', ['studio_get_project', 'studio_list_skills', 'studio_list_references', 'search_products', 'studio_set_project_brief'], 'For Studio video {id}, set the brief: follow the skill <skill name>, copy the style of reference <reference name>, <use my own script: … / let the AI write it>, instructions <…>, and show @<product name> in the scenes. Show me the brief before you save it.'),
      h('studioProject.ownAssets', ['studio_list_project_assets', 'studio_add_project_asset', 'studio_update_project_asset', 'studio_remove_project_asset', 'studio_place_project_assets'], 'For Studio video {id}, add my own pictures / clips: <https link or file> showing <what it shows>, <…>. List the video\'s own files with their notes and the scenes each one is on (the part shown and the click point). Then put them on the current script again so each one sits on the line it explains. Show me the list and the small AI cost first; add, change, remove or place nothing until I say yes.'),
      h('studioProject.build', ['studio_get_project', 'studio_list_generate_tools', 'studio_set_project_build', 'studio_estimate_cost'], 'Show how Studio video {id} is made (preset, who is on screen, what is heard, the picture of each scene and the default tool for AI scenes). Change it to <preset pure_ai / custom: presenter camera, avatar or none; voice AI voice, Veo sound, music or none; scenes auto, product, AI clip, AI picture, upload or none; tool Google Flow / Veo …>. Show me the old and the new choices and the new cost estimate, and save only after I say yes. Do not start the AI edit.'),
      h('studioProject.sceneTools', ['studio_get_project', 'studio_list_generate_tools', 'studio_update_script'], 'For Studio video {id}, show every script line with its scene picture and "Generate with" tool. Set line <n> to <own media / AI picture / Google Flow / Veo 3.1 … / another tool> showing <what>. Show me the old and the new scene first and save the script only after I say yes.'),
      h('studioProject.voice', ['studio_get_project', 'studio_list_tts_voices', 'studio_set_project_voice', 'studio_estimate_cost'], 'Studio video {id} is a <faceless / avatar> video. Show the voice it uses now and the voices I can pick (my own clone first, then the team\'s and the stock voices). Switch it to <voice name> with speed <0.7 to 1.2>, steadiness <0 to 1> and closeness <0 to 1>. Show me the old and the new voice and the narration cost from the estimate first, and save only after I say yes. Do not start the AI edit.'),
      h('studioProject.avatar', ['studio_get_project', 'studio_list_avatars', 'studio_set_project_avatar'], 'Studio video {id} is an avatar video. Show the avatar it uses now and the avatars I can pick (my saved ones first with my default, then the team\'s, then the stock presenters). Switch it to <avatar name / stock presenter>. Show me the old and the new avatar first and save only after I say yes. Do not make the clip.'),
      h('studioProject.presenterClip', ['studio_list_presenters', 'studio_make_avatar_clip', 'studio_get_avatar_clip', 'studio_process_project'], 'Studio video {id} is an avatar video. Show me the presenters I can use: the HeyGen ones (if HeyGen is connected; it uses my HeyGen credits) and the free Studio presenters. Make the presenter clip from the video\'s narration with <HeyGen presenter name / Studio presenter aarav, priya, rohan, meera, kabir or vikram>. Show me the presenter and the source first and make it only after I say yes; then tell me when the clip is ready and start the AI edit only after I say yes again.'),
      h('studioProject.editQuality', ['studio_set_edit_quality', 'studio_estimate_cost'], 'For Studio video {id}, show me the edit qualities I can pick (High quality, Medium quality, Fast & low cost) and which one it uses now. Switch it to <high / medium / fast> and show me the new cost estimate. Save the pick only after I say yes and do not start the AI edit.'),
      h('studioProject.aiEdit', ['studio_estimate_cost', 'studio_list_video_providers', 'studio_process_project'], 'What will the AI edit of Studio video {id} cost? Show the AI clips and images planned, the provider and model, the total and my per-video cap. Start the AI edit only after I approve that exact amount, then tell me when it is ready to check.'),
      h('studioProject.captionStyle', ['studio_list_caption_styles', 'studio_get_project', 'studio_update_timeline'], 'Show me caption styles for Studio video {id}: the <glitch / wave / outline pop / … or any> animations in the <sunset / electric / gold / … or any> colours, with their ids. Then switch the captions to <style id>. Show me the old and the new style first and save the edit only after I say yes. Do not render.'),
      h('studioProject.broll', ['studio_get_project', 'studio_swap_broll', 'studio_regenerate_broll'], 'List the B-roll clips of Studio video {id} with the line each one covers. For clip <slot or line>, use <photos of product … / a new AI clip showing …>. Show me the change and the cost (if any) first, and do it only after I say yes.'),
      h('studioProject.generateWith', ['studio_get_project', 'studio_list_generate_tools', 'studio_generate_broll'], 'For B-roll slot <slot or line> of Studio video {id}, list every "Generate with" tool for that slot: own media, the Veo 3.1 modes, the other AI video tools, external tools, AI picture and import, with the cost in credits, speed, max length, what each needs, which ones are greyed out and why, and the one the AI suggests. Then fill the slot with <tool> showing <what it should show>. Show me the tool and the exact cost first; spend nothing and change nothing until I say yes.'),
      h('studioProject.flowClip', ['studio_get_project', 'studio_flow_status', 'studio_regenerate_broll'], 'Make B-roll clip <slot or line> of Studio video {id} again in Google Flow (provider flow) showing <what>, with the product photos as ingredients. Check first that my Chrome is connected. Show me the slot and prompt and do it only after I say yes; then tell me it waits for my OK in the Chrome extension panel.'),
      h('studioProject.importFlow', ['studio_get_project', 'studio_import_flow_clip'], 'I made a clip in Google Flow myself: <public link to the MP4>. Put it on B-roll clip <slot or line> of Studio video {id} (or only in its B-roll library). Show me the slot first and import it only after I say yes.'),
      h('studioProject.timeline', ['studio_get_project', 'studio_update_timeline'], 'In the edit of Studio video {id}, <cut the pause after line … / change the look to warm / turn captions off / lower the music>. Tell me what will change in the timeline and save it only after I say yes. Do not render.'),
      h('studioProject.background', ['studio_background_options', 'studio_preview_background', 'studio_quote_background', 'studio_set_background'], 'Change the background behind me in Studio video {id}: <green screen in colour … / portrait mode with no green screen / soft blur> with <a blur / colour #… / my brand colour / backdrop … / an AI background showing …>, <with / without> the AI fine-tune. First show me every option with its price in credits and the exact quote for my choice; change it only after I say yes to that amount. Or let the AI do it all (auto) after I approve its total.'),
      h('studioProject.transitions', ['studio_get_project', 'studio_get_edit_options', 'studio_set_transitions'], 'In the edit of Studio video {id}, put a <crossfade / dip to black / whip pan / push left / …> of <0.4> s at every cut between my clips, and a <zoom> at the cut into clip <n>. Show me the cuts and the transition on each first and save only after I say yes. Do not render.'),
      h('studioProject.effects', ['studio_get_project', 'studio_get_edit_options', 'studio_set_effects', 'studio_set_clip_motion'], 'In the edit of Studio video {id}, give the whole video <a film look: faded, grain, vignette / more contrast and colour>, make clip <n> <black and white / warmer>, play clip <n> at <0.5x / 1.5x> and add a punch-in at <0:07>. Show me every change first and save only after I say yes. Do not render.'),
      h('studioProject.voiceEnhance', ['studio_get_project', 'studio_get_edit_options', 'studio_set_voice_enhance'], 'My voice in Studio video {id} is <too quiet / noisy / harsh / thin>. Show me the voice enhancement it uses now and the presets (clear, warm, podcast, radio, custom), then switch it to <preset> <with pitch … / more clarity …>. Show me the old and the new settings first and save only after I say yes. Do not render.'),
      h('studioProject.graphics', ['studio_get_project', 'studio_add_graphic'], 'On Studio video {id}, add a <🔥 / 👉 / ✅> sticker at <0:03> for <2> s near the <top right> that <pops in>, and a <yellow arrow / red circle> pointing at <what> from <0:05> to <0:08>. Show me where and when each one goes first and add them only after I say yes. Do not render.'),
      h('studioProject.comments', ['studio_list_comments', 'studio_add_comment'], 'Show the open review comments on Studio video {id} with their time on the timeline. Add a comment at <0:05 to 0:08>: "<what to change>". Do not change the video yet.'),
      h('studioProject.applyComments', ['studio_list_comments', 'studio_apply_comments'], 'Apply the open comments on Studio video {id}. First run it as a dry run and show me every planned change in plain words with the cost of each scene to make again. Apply it only after I say yes to that exact cost, then tell me the new version number.'),
      h('studioProject.versions', ['studio_list_versions', 'studio_compare_versions', 'studio_restore_version', 'studio_approve_version'], 'List the versions of Studio video {id} and what changed in each. Compare v<a> with v<b>. Restore or approve <version> only after I say yes.'),
      h('studioProject.qa', ['studio_run_qa', 'studio_apply_comments'], 'Run the QA check of Studio video {id} against its skills and the real product photos, and show me the ticks and crosses with notes. If anything fails, show me the fix-all plan as a dry run and apply it only after I say yes.'),
      h('studioProject.fixWord', ['studio_get_project', 'studio_fix_caption_word'], 'In the captions of Studio video {id}, change every <wrong word> to <right word> (Hinglish captions keep Hindi words in Devanagari and English words in Roman). Show me the change first and do it only after I say yes; then tell me to render again to see it.'),
      h('studioProject.captionScript', ['studio_get_project', 'studio_update_project', 'studio_render_project'], 'Write the captions of Studio video {id} in <Hinglish Roman letters (roman) / Hindi Devanagari (native) / as heard (auto)> with studio_update_project captionScript. Show me what will change first and do it only after I say yes; then offer a preview render. For captions in another language, show me studio_translate_quote for <language> first.'),
      h('studioProject.whatsapp', ['studio_get_project', 'studio_whatsapp_file'], 'Get Studio video {id} ready for WhatsApp / Status: a 9:16 MP4 under 16 MB. Give me the file link and the WhatsApp link with its size. Send nothing; I send it from my phone.'),
      h('studioProject.translate', ['studio_translate_languages', 'studio_translate_quote', 'studio_translate_video', 'studio_get_translation'], 'Translate Studio video {id} into <English / Hindi / …> with AI lip sync. Show me the languages that support lip sync and the cost quote first; start only after I say yes, then tell me when the new video is ready.'),
      h('studioProject.render', ['studio_get_project', 'studio_render_project'], 'Render a <preview / final> of Studio video {id} after I say yes, then check on it and give me the link when it is ready. Do not post it anywhere.'),
      h('studioProject.post', ['studio_get_project', 'studio_handoff_project'], 'Send the finished Studio video {id} to <Facebook / Instagram as a Reel / WhatsApp Status> at <time> with the caption <caption, or write one from the script>. Show me the channels, caption and time first and send it only after I say yes. Keep Facebook and Instagram as drafts.'),
    ],
  },
  '/dashboard/custom-dashboards': {
    hints: [
      h('dashboards.new', ['create_custom_dashboard'], 'Make a dashboard "<name>" that shows <what numbers, for whom>. Numbers only, no money.'),
      h('dashboards.find', ['list_custom_dashboards'], 'Find my dashboards about <topic> and list them with their group and who can see them.'),
      h('dashboards.group', ['list_custom_dashboards', 'update_custom_dashboard'], 'Sort my custom dashboards into groups like <Factory, Sales, Meta Ads>. Show me which dashboard goes in which group first, and file them only after I say yes.'),
    ],
  },
  '/dashboard/custom-dashboards/[id]': {
    hints: [
      h('dashboard.edit', ['get_custom_dashboard', 'update_custom_dashboard'], 'Change dashboard {id}: <what to add, move or remove>.'),
      h('dashboard.restore', ['list_custom_dashboard_versions', 'restore_custom_dashboard_version'], 'Show the old versions of dashboard {id} and bring back the one from <date>.'),
      h('dashboard.actions', ['get_custom_dashboard', 'update_custom_dashboard'], 'Add buttons to dashboard {id} that <what they should do, e.g. mark each AI mistake right or wrong with update_ai_mistake>. Show me the change before you save it.'),
    ],
  },

  '/dashboard/widget-studio': {
    hints: [
      h('widgets.new', ['generate_custom_widget'], 'Make me a widget for <what to see at a glance, e.g. today\x27s dispatch: trucks out, loads pending, late ones>. Show it to me first; publish it only when I say.'),
      h('widgets.change', ['list_custom_widgets', 'generate_custom_widget'], 'Change the widget "<widget name>": <what to change>. Save it as a new version and tell me what changed.'),
      h('widgets.fromDashboard', ['list_custom_dashboards', 'generate_widgets_from_dashboard'], 'Make widgets from the dashboard "<dashboard name>": its key numbers, short lists and charts. First list what you would make (dryRun), then make them when I say.'),
      h('widgets.place', ['list_custom_widgets', 'list_dashboard_desks', 'place_custom_widget'], 'Put the widget "<widget name>" on the <desk name> desk at <small / medium / large> size. Show me the desk first.'),
      h('widgets.publish', ['list_custom_widgets', 'update_custom_widget'], 'Publish the widget "<widget name>" for <roles or people>. Show me who will see it before you save.'),
      h('widgets.restore', ['list_custom_widget_versions', 'restore_custom_widget_version'], 'Show the old versions of the widget "<widget name>" and bring back the one from <date>.'),
    ],
  },

  // ---- Tasks and Operations (FMS)
  '/dashboard/tasks': {
    hints: [
      h('tasks.mine', ['list_tasks', 'get_tasks_summary'], 'Show my tasks for today and overdue, most urgent first, with the lead or work each one is about.'),
      h('tasks.create', ['create_task'], 'Create a task for <member name>: <what to do> by <date>, for lead <name or phone>.'),
      h('tasks.done', ['complete_task'], 'Mark the task "<task title>" done with the note "<what happened>".'),
      h('tasks.search', ['search_task_engine', 'get_task_overview'], 'Where is item <item / block number> in our work? Show the step it is on, who has it and what comes next.'),
      h('tasks.stuck', ['get_task_facets', 'list_tasks'], 'In the chain <chain name>, which step holds the most late work? Show the items at that step with who has each one and how late it is, most late first.'),
      h('tasks.give', ['get_task_facets', 'list_tasks', 'bulk_reassign_factory_tasks'], 'Which FMS tasks have no one to do them? Show them by step, then give the ones at <step name> to <member name>. Show me the list and the count first and move them only when I say.'),
      h('tasks.memberView', ['get_my_work', 'get_scoreboard'], 'Show <member name>\'s work as they see it: what is due today, what is late and their score this week.'),
      h('tasks.ask', ['get_question_options', 'ask_question'], 'Ask the office about task "<task title>": <question>. Show me who it will go to before you send it.'),
      h('tasks.form', ['get_factory_task', 'submit_task_form'], 'Fill the form on my task "<task title>" with <answers>. Show me the answers first and submit only when I say.'),
      h('tasks.pickUp', ['list_pick_up_blocks', 'pick_up_block'], 'Which blocks are waiting that I can pick for <step name>? Pick block <number> for me. Show me the list first and pick only when I say.'),
    ],
  },
  '/dashboard/my-work': { same: '/dashboard/tasks' },
  '/dashboard/tasks/history': {
    hints: [
      h('history.person', ['get_work_history'], 'Show what <person name> did <today / this week>: stage slips with block numbers, other forms, checklists and delegations, late ones first.'),
      h('history.block', ['get_work_history', 'get_ops_form_submission'], 'Show every slip of block <block number> from the last <30> days, stage by stage, with who filled it and the key answers.'),
      h('history.edits', ['list_slip_edits'], 'Who changed old slips this week? Show each change old → new, how long after submit, and whose slip it was.'),
      h('history.print', ['get_work_history', 'get_slip_print'], 'Show my <stage / form> slip for block <block number> from <date> exactly as it prints on the slip printer.'),
      h('history.printSet', ['update_task_engine_settings'], 'Set slip printing: header line "<address, phone>", footer line "<thank you line>", QR <on / off>, every answer <on / off>. Show me the settings before you save them.'),
      h('history.fix', ['get_work_history', 'update_ops_form_submission'], 'Find my <stage / form> slip for block <block number> from <date> and change <question> to <new value>. Show me the change before you save it.'),
    ],
  },
  '/dashboard/operations': {
    hints: [
      h('ops.today', ['get_my_work', 'get_team_work'], 'Show today\'s work across the team: what is done, what is late and who is stuck.'),
      h('ops.board', ['get_production_board'], 'Show the production board: how many pieces are at each step and where the work is piling up.'),
    ],
  },
  '/dashboard/operations/board': {
    hints: [
      h('opsBoard.view', ['get_production_board', 'list_factory_tasks'], 'Which steps have work waiting longer than 2 days? List block number, step and who has it.'),
    ],
  },
  '/dashboard/operations/records': {
    hints: [
      h('records.board', ['get_chain_records'], 'Show the records board of chain <chain name>: how many items wait at each step, and the oldest pending ones with who has them.'),
      h('records.one', ['get_chain_records', 'get_chain_record'], 'Open record <number>: its answers, linked entries, what the current step still needs ("done when") and its history.'),
      h('records.fill', ['get_chain_record', 'get_ops_form', 'submit_ops_form'], 'For record <number>, fill <form name> with: <answers>. Show me the entry before you submit it.'),
      h('records.hold', ['get_free_stock', 'hold_stock_for_record'], 'Hold <qty> of stock item <item> for record <number>. Show free stock first and ask me before holding.'),
      h('records.starter', ['list_chain_starters', 'install_chain_starter'], 'Show the ready setups (e.g. Order to Dispatch), preview what one would make, and install it only after I agree.'),
      h('records.adapt', ['get_chain_starter_blueprint', 'preview_flow_blueprint', 'apply_flow_blueprint'], 'Take the <starter name> starter and change it for us: <changes>. Preview it, show me the forms and steps, and apply only after I agree.'),
      h('records.gate', ['get_task_engine_setup', 'update_process_step'], 'On chain <chain name>, make step <step> stay open until <question> is at least <other question> (done when). Show me the change first.'),
    ],
  },
  '/dashboard/operations/blocks': {
    hints: [
      h('blocks.find', ['search_blocks', 'get_block_journey'], 'Find block <number> and show where it is now and every step it went through, with dates.'),
    ],
  },
  '/dashboard/operations/blocks/[instanceId]': {
    hints: [
      h('block.journey', ['get_block_journey'], 'Show the full journey of block {instanceId}: steps done, who did them, and what is next.'),
      h('block.move', ['move_block_to_step'], 'Move block {instanceId} to step <step name> because <reason>. Confirm with me first.'),
      h('block.fill', ['get_block_step_forms', 'fill_block_step'], 'For block {instanceId}, which steps have no form filled? Fill the form of step <step name> with <answers>. Show me the form and the answers first and save only when I say.'),
      h('block.edit', ['get_block_step_forms', 'edit_block_step_slip', 'get_slip_changes'], 'On block {instanceId}, change <question> on the <step name> slip to <new answer>, then show who changed what on that slip. Show me the change first.'),
    ],
  },
  '/dashboard/operations/delegations': {
    hints: [
      h('delegations.list', ['list_delegations', 'remind_overdue'], 'List delegated work that is overdue, by person, and send them a reminder after I agree.'),
      h('delegations.new', ['create_delegation'], 'Give <member name> this work: <what> by <date and time>.'),
      h('delegations.mine', ['list_delegations', 'mark_delegation_done', 'ask_delegation_time', 'add_delegation_progress'], 'Show the work given to me. Mark "<work>" done with the note "<what I did>", or ask for time till <date> because <reason>. Show me what you will send first.'),
    ],
  },
  '/dashboard/operations/kaam-do': {
    hints: [
      h('kaamDo.new', ['create_delegation'], 'Give <member name> this work: <what> by <date and time>, and ask them to send a photo when done.'),
      h('kaamDo.form', ['list_ops_forms', 'create_delegation'], 'Give <member name> this work: <what> by <date>. Done means filling the form "<form name>" (find it in my forms). Show me the task first, then send it.'),
    ],
  },
  '/dashboard/operations/checklists': {
    hints: [
      h('checklists.make', ['save_checklist'], 'Make a daily checklist for <member name>: <items>, due at <time>.'),
      h('checklists.form', ['list_ops_forms', 'list_checklists', 'save_checklist'], 'Make the checklist "<checklist>" need the form "<form name>" each day, so <member name> fills it to finish. Show me the change first.'),
      h('checklists.status', ['list_checklists', 'get_checklist'], 'Which checklists were not done today, and by whom?'),
    ],
  },
  '/dashboard/operations/ek-nazar': {
    hints: [
      h('ekNazar.week', ['get_scoreboard'], 'Show last week\'s scoreboard for the whole team, worst first, with each person\'s promise for this week.'),
      h('ekNazar.help', ['list_help_slips', 'answer_help_slip'], 'Which help slips are waiting for me? Read them and suggest a short answer for each.'),
    ],
  },
  '/dashboard/operations/follow-up': {
    hints: [
      h('opsFollowUp.today', ['get_follow_up', 'remind_overdue'], 'Show today\'s follow-up list: who is late on what. Send reminders to the late ones after I agree.'),
      h('opsFollowUp.due', ['change_task_due'], 'Move the due date of <task> for <member> to <date> because <reason>.'),
    ],
  },
  '/dashboard/operations/forms': {
    hints: [
      h('forms.summary', ['list_ops_forms', 'get_ops_forms_summary'], 'List my forms with how many entries each got this week.'),
      h('forms.create', ['create_ops_form'], 'Make a form "<name>" with these fields: <field name and type, one per line>.'),
      h('forms.flow', ['get_flow_building_guide', 'preview_flow_blueprint', 'apply_flow_blueprint'], 'Build this flow for us: <how the work runs, who does what, when it is finished>. Read the flow guide, preview the whole blueprint, show me the forms and steps, and apply only after I agree.'),
      h('forms.flowUndo', ['undo_flow_blueprint'], 'Remove the flow you just made (<flow name>) while nothing is filled in it. Show me what will go first.'),
      h('forms.aiSetup', ['get_forms_ai_guide', 'check_form_setup', 'suggest_form_ai_setup', 'update_form_ai_setup'], 'Set up the form <form name> so AI fills it right: run check_form_setup, then write a short purpose, a hint and the other names people use for each question (you write them, do not use server AI). Show me the changes as a preview and save only when I say.'),
      h('forms.template', ['list_form_templates', 'create_form_from_template'], 'Show me the ready forms for a <industry> business and make a draft of <template name> for us. Do not publish it until I say.'),
      h('forms.fromGroup', ['get_forms_ai_guide', 'get_whatsapp_group_messages', 'get_whatsapp_group_message_images', 'pick_form_for_message', 'messages_to_form_entries'], 'Read the messages in the WhatsApp group <group name> since <date> that are not entries yet (onlyUnlinked, compact). Pick the right form, read the photos yourself and show me the entries with any guessed answers. Save them only when I say.'),
      h('forms.aiSwitches', ['get_ops_ai_settings', 'update_ops_ai_settings'], 'Show me how many tools my AI sees (full list or short list). Change nothing until I say.'),
    ],
    tabs: {
      'forms': [
        h('forms.tab.list', ['list_ops_forms', 'get_ops_forms_summary'], 'List my forms with how many entries each got this week. Which forms are not being filled?'),
        h('forms.tab.folders', ['list_ops_forms', 'update_ops_form'], 'Sort my forms into folders: <folder name: form names, one folder per line>. Show me the plan first and move them only after I agree.'),
      ],
      'activity': [
        h('forms.activity.recent', ['list_ops_form_activity'], 'Show the form activity of the last 24 hours: who filled, edited or deleted what.'),
      ],
      'dashboard': [
        h('forms.dashboard.widgets', ['get_ops_form_dashboard_widgets', 'update_ops_form_dashboard_widgets'], 'Show my forms dashboard widgets and add one that counts <what> from <form>. Counts only.'),
      ],
    },
  },
  '/dashboard/operations/forms/[id]': {
    hints: [
      h('form.entries', ['get_ops_form', 'list_ops_form_submissions'], 'Show the latest entries of form {id} and point out anything unusual.'),
      h('form.analytics', ['get_ops_form_analytics', 'query_ops_answers'], 'For form {id}, give me totals for <field> by <day / person> this month.'),
      h('form.dataHealth', ['get_ops_form_data_health', 'fix_ops_form_data'], 'Check the data health of form {id}: old-version entries, numbers saved as text, missing units, odd numbers. Show me first, then fix only what I say.'),
    ],
    tabs: {
      'submissions': [
        h('form.tab.entries', ['list_ops_form_submissions', 'export_ops_form_csv'], 'Show the entries of form {id} from <date> to <date>, and give me a CSV if I ask.'),
      ],
      'history': [
        h('form.tab.history', ['list_ops_form_submission_versions', 'restore_ops_form_submission'], 'Show what changed in entry <entry> of form {id} and who changed it. Restore the old version only if I say yes.'),
      ],
    },
  },
  '/dashboard/operations/forms/builder': {
    hints: [
      h('formBuilder.build', ['create_ops_form', 'update_ops_form', 'publish_ops_form'], 'Build a form for <purpose> with the fields <list>. Show it to me, then publish it when I say.'),
      h('formBuilder.sale', ['list_sale_forms', 'update_sale_form_mapping'], 'Make entries of the form <form name> record a sale: map customer name, phone, product, quantity, rate and amount to its questions. Show me which question you picked for each part and save only after I say yes.'),
    ],
  },
  '/dashboard/operations/groups': {
    hints: [
      h('workGroups.overview', ['list_work_groups', 'get_group_overview'], 'Show my work groups with their people and how much work each has open.'),
    ],
  },
  '/dashboard/operations/groups/[id]': {
    hints: [
      h('workGroup.view', ['get_group_overview', 'save_work_group'], 'Show work group {id} and add <member name> to it.'),
    ],
    tabs: {
      'work': [
        h('workGroup.work.today', ['get_group_overview', 'list_tasks'], 'Show what group {id} has to do today: open and overdue tasks by person.'),
      ],
      'chains': [
        h('workGroup.chains.health', ['get_chain_health'], 'Check the chains of group {id}: which steps are stuck or missed, and why?'),
      ],
      'people': [
        h('workGroup.people.edit', ['list_work_groups', 'save_work_group'], 'Show who is in group {id} and add <member> / remove <member>. Show the change before saving.'),
      ],
    },
  },
  '/dashboard/operations/people': {
    hints: [
      h('people.teams', ['list_teams', 'get_teams_overview'], 'Show my teams, who is in each, and their roles.'),
      h('people.save', ['save_team'], 'Make a team "<name>" with <members>, led by <member>.'),
    ],
  },
  '/dashboard/operations/teams': { same: '/dashboard/operations/people' },
  '/dashboard/operations/planning': {
    hints: [
      h('planning.view', ['list_planning', 'get_plan_calendar'], 'Show the work planned for this week, by step and by day.'),
      h('planning.plan', ['plan_open_tasks', 'plan_items'], 'Plan the open items for <step name> for the next 3 days. Show me the plan before saving.'),
      h('planning.urgent', ['list_planning', 'set_task_urgent'], 'Mark items <item numbers> as urgent in planning so they go first. Show me the items before you change them.'),
    ],
  },
  '/dashboard/operations/planning/[stepId]': {
    hints: [
      h('planningStep.plan', ['list_planning', 'plan_items', 'replan_task'], 'For step {stepId}, show what is planned and move <item> to <date>.'),
    ],
  },
  '/dashboard/operations/workflows': {
    hints: [
      h('workflows.setup', ['get_task_engine_setup', 'go_live_report'], 'Show my FMS chains and what is missing before each one can go live.'),
      h('workflows.chain', ['create_chain', 'add_process_step'], 'Make an FMS chain "<name>" with these steps: <step, who does it, time limit — one per line>. Show it before saving.'),
    ],
  },
  '/dashboard/operations/masters': {
    hints: [
      h('masters.list', ['list_ops_masters'], 'Show all my master lists: how many items each has, how many are inactive, and which forms pick from each one.'),
      h('masters.items', ['list_ops_masters', 'get_ops_master'], 'Show every item of master <master name> with its details, A to Z. Point out names that look like the same item spelled differently.'),
      h('masters.make', ['list_ops_forms', 'get_ops_form', 'update_ops_form', 'set_ops_form_master'], 'Make a master list called <master name> (for example product quality) with a name question and these detail questions: <details, e.g. Category as a dropdown of A, B, C>. Use an existing form if one fits. Show me the plan before you change anything.'),
      h('masters.add', ['get_ops_master', 'save_ops_master_item'], 'Add these items to master <master name>: <name — details, one per line>. Skip any that already exist and show me the list before you save.'),
      h('masters.edit', ['get_ops_master', 'save_ops_master_item'], 'In master <master name>, change <item> so that <detail> is <new value>. Show me the change first.'),
      h('masters.match', ['match_ops_master_names'], 'Check these names against master <master name>: <names, one per line>. Tell me which match exactly, which match an Also-called spelling, which only look like a close spelling, and which are new.'),
      h('masters.alias', ['get_ops_master', 'add_ops_master_alias', 'dismiss_ops_master_new_name'], 'In master <master name>, go through the "New names to check" list. For each, suggest whether it is another spelling of an existing item, a new item, or a typo. Show me your suggestions before you change anything.'),
      h('masters.convert', ['get_ops_form', 'preview_master_conversion', 'apply_master_conversion', 'undo_master_conversion'], 'Turn the question <question> of form <form name> into a pick from master <master name>. First show me every old answer and how it matches (exact, other spelling, unknown) and what you suggest for the unknown ones. Only convert after I say yes, and give me the undo id.'),
      h('masters.merge', ['get_ops_master', 'merge_ops_master_items'], 'In master <master name>, merge <item that goes away> into <item that stays>. First tell me how many entries in which forms would move. Merge only after I say yes.'),
      h('masters.inactive', ['get_ops_master', 'set_ops_master_item_active'], 'In master <master name>, take <item> out of the lists (inactive); old entries keep it. Confirm with me first.'),
    ],
  },
  '/dashboard/operations/buttons': {
    hints: [
      h('buttons.list', ['list_action_buttons'], 'Show all my buttons: where each one shows, who sees it, what it does, and which ones are not working and why.'),
      h('buttons.make', ['preview_action_button', 'save_action_button'], 'Make a button "<button name>" on <screen: Tasks page / home / records / inside a task / lead / chat / menu> for <who> that <what it should do: start chain X / save an entry in form Y with these answers / open page Z / give a task / alert people or a WhatsApp group>. Show me how it will look and work before saving.'),
      h('buttons.press', ['list_action_buttons', 'press_action_button'], 'Press the button "<button name>" for me. Tell me what it will do first.'),
    ],
  },
  '/dashboard/operations/task-engine': {
    hints: [
      h('taskEngine.health', ['get_chain_health', 'fix_chain_health'], 'Check the health of my FMS chains: broken links, missed slips, stuck tasks. Fix only what I approve.'),
    ],
  },
  '/dashboard/operations/settings': {
    hints: [
      h('opsSettings.view', ['get_task_engine_setup', 'update_task_engine_settings'], 'Show my Operations settings (alerts, reminders, permissions) and change <setting> to <value>.'),
    ],
  },
  '/dashboard/operations/stock': {
    hints: [
      h('stock.low', ['get_ops_stock_overview', 'list_ops_low_stock'], 'Which stock items are low or out? Show item, quantity left and place.'),
      h('stock.costByMaster', ['list_ops_cost_keys', 'get_ops_master', 'get_ops_cost_report'], 'Show my cost grouped by <master detail, e.g. product category> through the <cost level, e.g. Batch> and its <master question, e.g. Quality> (get_ops_cost_report with groupBy master). Then list which cost levels have no master item set yet.'),
      h('stock.move', ['move_ops_stock'], 'Record stock: <in / out> <quantity> of <item> at <place>, reason <reason>.'),
      h('stock.purchase', ['list_ops_stock_items', 'record_ops_stock_purchase'], 'Record a purchase: <quantity> of <item> at <rate> per unit. Show me the entry first and save it only when I say.'),
      h('stock.units', ['list_ops_stock_units', 'create_ops_stock_unit'], 'Show my stock units and add a unit <unit name> (<count / weight / area>) if it is missing.'),
    ],
  },

  // ---- Team
  '/dashboard/team/[userId]': {
    hints: [
      h('member.config', ['get_member_config', 'update_member'], 'Show the app setup of member {userId} (pages, tabs, call capture, target) and change <setting> to <value>.'),
      h('member.saveConfig', ['get_member_config', 'get_member_app_preview', 'save_member_config'], 'Change the app setup of member {userId}: <pages / home screen / buttons to change>. Show me a preview first and save only after I say yes.'),
      h('member.performance', ['get_team_performance'], 'How did member {userId} do this week compared to the team?'),
      h('member.phoneHealth', ['get_agent_health', 'get_agent_activity_details'], 'Check the phone app of member {userId}: which setup checks fail (login gate, app version, recordings, background) and what did they do today hour by hour? Tell me what to fix first.'),
      h('member.brief', ['get_member_brief', 'preview_member_brief', 'update_member_brief', 'list_lead_filter_presets'], 'Show the Morning Brief setup of member {userId}. Change it like this: <which sections to show or hide, the order, a pinned note, ready time, days, or a new section such as leads from a saved filter or a question the AI answers>. Show me a preview of the new brief first and save it only after I say yes.'),
    ],
  },
  '/dashboard/team/templates': {
    hints: [
      h('memberTemplates.apply', ['list_member_templates', 'apply_member_template'], 'Apply the member template "<template name>" to <member names>.'),
    ],
  },
  '/dashboard/team/templates/[id]': {
    hints: [
      h('memberTemplate.edit', ['list_member_templates', 'save_member_template'], 'Change member template {id}: <what to change>. Tell me who it will affect first.'),
    ],
  },

  // ---- Settings
  '/dashboard/settings': {
    hints: [
      h('settings.overview', ['get_org_settings'], 'Show my organization settings in short and tell me anything that looks unset or wrong.'),
    ],
  },
  '/dashboard/settings/organization': {
    hints: [
      h('org.identity', ['get_business_identity', 'update_business_identity'], 'Show my business details the AI uses (name, what we sell, address, hours) and change <field> to <value>.'),
    ],
  },
  '/dashboard/settings/organization/team': {
    hints: [
      h('orgTeam.list', ['list_members'], 'List my team members with role, phone and when they last used the app.'),
      h('orgTeam.invite', ['invite_team_member', 'change_member_role'], 'Invite <name>, WhatsApp number <phone>, as <role>. Show me the invite first; after I say yes, send it and give me the share link if it could not go from our WhatsApp number.'),
      h('orgTeam.bulk', ['list_members', 'bulk_add_team_members'], 'Add these people to my team as <role>, with password <password>: <name, phone number, designation (optional), manager (optional) for each person>. Find each manager in list_members. Show me the list first; after I say yes, add them and tell me who was added and who failed and why.'),
      h('orgTeam.team', ['start_browser_playbook', 'do_browser_playbook_step', 'get_browser_playbook'], 'Add my team with the setup helper team_members: <name, email, role for each person>. Show me the list first; after I say yes, ask for the invites (the owner approves them in Leadhood) and give me the invite links to share.'),
    ],
  },
  '/dashboard/settings/team': { same: '/dashboard/settings/organization/team' },
  // Moved to Social Media tabs (these pages only redirect there).
  '/dashboard/settings/instagram': { same: '/dashboard/social' },
  '/dashboard/settings/messenger': { same: '/dashboard/social' },
  '/dashboard/settings/whatsapp': { same: '/dashboard/social' },
  '/dashboard/settings/organization/ai': {
    hints: [
      h('orgAi.models', ['get_ai_model_settings', 'list_ai_models', 'update_ai_model_settings'], 'Show which AI model each service uses and the cost. Suggest cheaper choices that keep quality.'),
    ],
    tabs: {
      'keys': [
        h('orgAi.keys.check', ['get_ai_model_settings'], 'Which AI providers have a key saved, and which services use each one? Do not show the keys.'),
        h('orgAi.keys.geminiKey', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper gemini_key. Tell me how to make the key in Google AI Studio in 3 short steps; I will paste it on the Leadhood page myself. Then check that it is saved.'),
        h('orgAi.keys.claudeKey', ['start_browser_playbook', 'get_browser_playbook'], 'Start the setup helper claude_key and guide me on console.anthropic.com. I sign in and pay myself and save the key on the Leadhood page. Then check that it is saved.'),
      ],
      'providers': [
        h('orgAi.providers.models', ['list_ai_models', 'get_ai_model_settings', 'update_ai_model_settings'], 'Show which model each AI service uses and its cost, and switch <service> to <model>. Show the change first.'),
        h('orgAi.providers.brainV3Show', ['get_chat_brain_v3_settings'], 'Show my chat brain v3 settings: mode (off / shadow / live), share of chats, model and effort, and what it did in the last 7 days (turns by status, average cost and time).'),
        h('orgAi.providers.brainV3Change', ['get_chat_brain_v3_settings', 'update_chat_brain_v3_settings'], 'Change chat brain v3 to <mode off / shadow / live> for <percent>% of chats. Show me the current and new values first, warn me if live means the new AI answers real customers, and save only after I say yes.'),
        h('orgAi.providers.oldAiFallback', ['get_chat_brain_v3_settings', 'update_chat_brain_v3_settings'], 'Show whether "Old AI fallback when the new AI fails" is on. Then switch oldAiFallback to <on / off>. Explain that off means the old AI never answers and a failed turn goes to my team as a task. Show old and new values and save only after I say yes.'),
        h('orgAi.providers.rateRequests', ['get_chat_brain_v3_settings', 'list_whatsapp_groups', 'update_chat_brain_v3_settings'], 'Show my "Rate on request" settings (rate requests instead of a hand-over, price ranges, the group that hears about requests). Then set <rateRequests / showRateRanges / rateRequestGroupId> to <value>. Show me old and new values and save only after I say yes.'),
        h('orgAi.providers.brainV3Turns', ['list_chat_brain_v3_turns'], 'Show the last <number> chat brain v3 turns<, for conversation <id>>: what it drafted or sent, its private stage and move, which tools and checks ran, and the cost. Point out drafts the checks held back.'),
      ],
      'advanced': [
        h('orgAi.advanced.cap', ['get_ai_spend_cap', 'get_ai_usage_logs'], 'How much AI did we use this month and what is my spend limit? Which service used the most?'),
        h('orgAi.providers.setupShow', ['get_new_ai_setup'], 'Show the new AI setup waiting for me: the briefing, the handbook topics, the business facts with where each came from, the facts that need my check, the limits and the warnings. Tell me in short what I should fix before going live.'),
        h('orgAi.providers.setupDraft', ['get_new_ai_setup', 'draft_new_ai_setup'], 'Draft the new AI setup from my business data. Tell me the cost estimate first and start only after I say yes.'),
        h('orgAi.providers.setupEdit', ['get_new_ai_setup', 'edit_new_ai_setup'], 'In the waiting new AI setup, change <the briefing part / handbook topic> to say <what I want>. Show me the new text first and save only after I say yes.'),
        h('orgAi.providers.setupGoLive', ['get_new_ai_setup', 'go_live_new_ai_setup'], 'Approve the waiting new AI setup and switch it to <shadow / live> for <percent>% of chats. Show me the warnings and what changes first, and do it only after I say yes.'),
      h('orgAi.cap', ['get_ai_spend_cap'], 'What are my daily and monthly AI credit limits and how many credits are used?'),
      ],
    },
  },
  '/dashboard/settings/organization/ai/monitoring': {
    hints: [
      h('aiMonitoring.calls', ['get_ai_monitoring', 'inspect_ai_calls'], 'Show failed or slow AI calls in the last 24 hours and what caused them.'),
    ],
  },
  '/dashboard/settings/organization/ai-memory': {
    hints: [
      h('aiMemory.show', ['get_memory_settings'], 'Show my AI memory settings: mode (off / learn only / live), which parts use it (AI Agent, AI employees, customer reply AI, onboarding), retention days and nightly tidy-up.'),
      h('aiMemory.change', ['get_memory_settings', 'update_memory_settings'], 'Change my AI memory settings: <mode to live / turn off memory for the customer reply AI / retention to <days> days / nightly tidy-up off>. Show me the current and new values and save only after I say yes.'),
      h('aiMemory.customerFile', ['get_memory_settings', 'update_memory_settings'], 'Turn the customer file and buyer\'s mind <on / off>. Tell me first that, when on, every chat that goes quiet gets one small AI read (it uses AI budget), and save only after I say yes.'),
      h('aiMemory.businessFacts', ['search_memory_facts', 'import_business_facts'], 'Load these business facts as things the AI may say: <paste the facts file or a list of key: value lines>. Run it as a dry run first, show me what will be added or replaced, and import only after I say yes.'),
      h('aiMemory.ledgerShow', ['get_ledger_settings', 'get_lead_ledger'], 'Show my experience log settings (on / off, months kept, nightly archive) and how many events it recorded in the last 30 days. Then show the experience log of lead <lead name or phone>: who did what and when.'),
      h('aiMemory.episodes', ['get_episode_settings', 'update_episode_settings'], 'Show my Episodes and background thinking settings and totals (episodes by outcome, last 30 days cost). Then change: <builder hour to <hour> / quiet minutes to <n> / morning list off>. Show current and new values and save only after I say yes.'),
      h('aiMemory.episodesBuild', ['estimate_episode_build', 'run_episode_build'], 'Write up my finished chats from the last <30> days as episodes, at most <50>. Run the estimate first, tell me the cost, and start only after I say yes.'),
      h('aiMemory.ledgerChange', ['get_ledger_settings', 'update_ledger_settings'], 'Change my experience log settings: <turn the full log on / keep events for <months> months / nightly archive on or off>. Show me the current and new values and save only after I say yes.'),
    ],
  },
  '/dashboard/settings/organization/ai-agent': {
    hints: [
      h('orgAiAgent.watch', ['get_agent_watch_settings', 'update_agent_watch_settings'], 'Show the AI Agent watch settings and change <setting> to <value>.'),
      h('orgAiAgent.budget', ['get_agent_budget_status'], 'How much AI Agent budget is used this month?'),
    ],
  },
  '/dashboard/settings/organization/ai-employees': {
    hints: [
      h('aiEmployees.list', ['list_ai_employees', 'list_ai_employee_reports'], 'List my AI employees: what each one does, who it reports to, who it looks after, what it spent this week and its last report.'),
      h('aiEmployees.character', ['get_ai_employee', 'update_ai_employee'], 'Give <employee name> a personality for team chats: tone <warm / crisp / cheerful / calm>, energy <low / medium / high>, emoji <none / light> and this style: <how they talk>. Keep customers on the business tone. Show me the change first.'),
      h('aiEmployees.hire', ['list_ai_employees', 'list_team', 'create_ai_employee'], 'Hire an AI employee from the <sales_supervisor / followup_desk / quality_auditor> template, reporting to me and looking after <member names>. Show me the full setup (job, duties, tools, daily budget) before you create it.'),
      h('aiEmployees.hireSkill', ['list_ai_employee_presets', 'create_ai_employee'], 'Hire a ready AI employee with a new skill: <collections_desk (Payment Collector) / lead_intake (Lead Intake Desk) / purchase_desk (Purchase & Stock Desk) / reputation_desk (Reputation Desk)> template, preset assistant, reporting to me. Show me its job, duties and tools before you create it.'),
      h('aiEmployees.change', ['list_ai_employees', 'update_ai_employee', 'pause_ai_employee'], 'For the AI employee <name>: <change its job / duty times / who it looks after / daily budget, or pause it>. Show me what will change first, and change only that.'),
      h('aiEmployees.run', ['run_ai_employee_duty', 'get_ai_employee_thread', 'answer_ai_employee_suggestion'], 'Run the <check_in / audit / report> duty of the AI employee <name> now and show me what it wrote. If it suggested changes, list them and approve only the ones I say yes to.'),
      h('aiEmployees.ask', ['message_ai_employee'], 'Ask the AI employee <name>: <question, e.g. what is blocking Palak today?> and show me its answer.'),
      h('aiEmployees.approvals', ['list_ai_employee_holds', 'get_ai_employee_hold'], 'What are my AI employees waiting for me to approve? For each one show the employee, the action, the lead, how many people it reaches, any rupee amount, why it asks and when it expires. I will approve them in Leadhood.'),
      h('aiEmployees.powers', ['get_ai_employee_grants', 'list_ai_employee_presets', 'update_ai_employee_grants'], 'Show the powers of the AI employee <name> (each tier: off / suggest / ask / do it, with limits). Then change <tier or preset> to <mode>. Show me the change first and save only after I say yes.'),
      h('aiEmployees.probation', ['get_ai_employee_probation', 'list_ai_employee_journal', 'make_ai_employee_live'], 'How is the AI employee <name> doing in probation? List what it would have done this week and its score. Make it live only after I say yes.'),
      h('aiEmployees.timeline', ['list_ai_employee_journal', 'get_ai_employee_diary', 'undo_ai_employee_action'], 'What did the AI employee <name> do today? Group it into done, held, blocked and denied. If I ask to undo something, show me the row first and undo it only after I say yes.'),
      h('aiEmployees.budget', ['get_ai_employee_budget', 'update_ai_employee_budget', 'list_ai_employee_memory'], 'Show the AI employee <name>: its rupee budget spent today and this week, and what it remembers. Change its daily budget to ₹<amount> only after I say yes.'),
      h('aiEmployees.guard', ['get_ai_send_guard_settings', 'update_ai_send_guard_settings', 'get_ai_employee_number_health'], 'Show the AI customer send guard settings and which WhatsApp numbers are paused for AI. Change <setting> to <value> only after I say yes.'),
      h('aiEmployees.growth', ['list_ai_employee_promotions', 'get_ai_employee_weekly_sample', 'get_ai_employee_daily_digest'], 'Show yesterday\'s AI team report, any promotion offers (tools an AI employee could now do on its own) and this week\'s sample of its actions to check. I will accept offers and mark the sample in Leadhood.'),
      h('aiEmployees.wakes', ['list_ai_employee_subscriptions', 'list_ai_employee_event_types', 'save_ai_employee_subscription', 'test_ai_employee_subscription'], 'For the AI employee <name>: list what wakes it up. Add one: when <event> happens, it should <instruction>. Test it on the last 7 days and show me the result before it goes live.'),
      h('aiEmployees.stop', ['stop_all_ai_employees'], 'Stop all my AI employees now (or only <name>). Tell me how many runs, approvals and wake-ups were stopped.'),
      h('aiEmployees.runs', ['get_ai_employee', 'list_ai_employee_runs', 'get_ai_employee_run'], 'Show the last runs of the AI employee <name>: which duty, when, what it cost and what it wrote. Open any run that failed and tell me why.'),
      h('aiEmployees.threadJob', ['message_ai_employee', 'get_ai_employee_thread', 'answer_ai_employee_suggestion'], 'Give the AI employee <name> this job in my thread with it: <job>. Show me its answer. If it is waiting for an approval card, show me the card first and approve only after I say yes.'),
      h('aiEmployees.botAudit', ['update_ai_employee', 'list_ai_reply_samples', 'list_categories'], 'Set up the AI employee <name> to audit the AI bot: tool pack bot_quality and permission to read every chat the bot answered (watches.aiBotChats). Show me the change first. Then show me 10 bot replies from the last 7 days for the <category, e.g. Italian> category.'),
      h('aiEmployees.overview', ['get_ai_employees_status', 'list_ai_employee_summaries', 'get_ai_employee_subscription_stats'], 'Is AI Employees v2 on for us? List each AI employee with its phase (probation or live), approvals waiting, and for <name> how often each wake-up rule fired today and what it cost.'),
    ],
  },
  '/dashboard/settings/organization/app-domain': {
    hints: [
      h('appDomain.setup', ['get_app_domain', 'set_app_domain'], 'Help me open Leadhood on my own domain <app.mycompany.com>. Show me what it changes for my team first, wait for my yes before you set it, then give me the exact DNS records (CNAME or A, plus the TXT code) to add at my domain company.'),
      h('appDomain.check', ['check_app_domain'], 'Check my Leadhood app domain now and tell me in plain words what is still missing and what I should do next.'),
      h('appDomain.brand', ['get_app_domain', 'set_app_domain'], 'Show the branding of my Leadhood app domain (name, main colour, logo, favicon). Then change <field> to <value>. Show me what will change and wait for my yes before you save it.'),
      h('appDomain.remove', ['get_app_domain', 'remove_app_domain'], 'Show my current Leadhood app domain and what happens if I stop using it. Remove it only after I say yes.'),
    ],
  },
  '/dashboard/settings/organization/connected-apps': {
    hints: [
      h('connectedApps.list', ['list_connected_apps', 'get_connected_app_activity'], 'Which outside apps are connected and what did they do this week?'),
      h('connectedApps.shared', ['get_shared_connected_apps', 'set_shared_connected_app'], 'Leadhood super admin: show which organization\'s <service, e.g. HeyGen> connection is shared with every organization. Then share the one from <organization> instead. Show me the change first and wait for my yes.'),
    ],
  },
  '/dashboard/settings/organization/escalations': {
    hints: [
      h('escalationRules.list', ['list_escalation_rules', 'create_escalation_rule'], 'Show my escalation rules and add one: when <situation>, hand the chat to <member>.'),
    ],
  },
  '/dashboard/settings/organization/integrations': {
    hints: [
      h('integrations.catalog', ['get_catalog_sync_status', 'sync_catalog'], 'When did my product catalog last sync? Start a new sync if it is older than a day.'),
    ],
  },
  '/dashboard/settings/organization/live-connect': {
    hints: [
      h('liveConnect.test', ['list_capabilities'], 'Call list_capabilities and tell me in 5 short lines what you can do in my Leadhood workspace. This checks that the connection works.'),
      h('liveConnect.browser', ['get_webmcp_settings', 'update_webmcp_settings'], 'Show my Browser AI (WebMCP) settings and turn it <on / off>.'),
    ],
  },
  '/dashboard/settings/organization/modules': {
    hints: [
      h('modules.list', ['list_capabilities', 'get_org_settings'], 'Which optional modules are on for my organization, and what can I do with each?'),
    ],
  },
  '/dashboard/settings/organization/phone-numbers': {
    hints: [
      h('phoneNumbers.edit', ['list_org_phone_numbers', 'update_org_phone_numbers'], 'Show my organization phone numbers and add <number> as <label>.'),
      h('phoneNumbers.cleanup', ['cleanup_org_phone_numbers'], 'Count the chats and leads still open on my organization phone numbers (dry run), then hide them after I confirm.'),
    ],
  },
  '/dashboard/settings/organization/product-fields': {
    hints: [
      h('productFields.edit', ['get_product_field_settings', 'update_product_field_settings'], 'Show my product fields and add a field "<name>" of type <text / number / list>.'),
      h('productFields.units', ['get_product_field_settings', 'update_product_field_settings'], 'Show how a thickness written without a unit is read. Set it so a bare number is <mm / cm / in><, and numbers below <N> are <cm>>. Show me old and new values and save only after I say yes.'),
    ],
  },
  '/dashboard/settings/organization/product-sharing': {
    hints: [
      h('productSharing.edit', ['get_product_sharing_settings', 'update_product_sharing_settings'], 'Show how products are shared with customers (price, photos, logo) and change <setting> to <value>.'),
    ],
  },
  '/dashboard/settings/organization/tags': {
    hints: [
      h('tags.list', ['list_lead_tags', 'get_quick_notes'], 'List my lead tags with how many leads have each, and the quick notes.'),
      h('tags.notes', ['update_quick_notes'], 'Add the quick note "<note>".'),
    ],
  },
  '/dashboard/settings/lead-routing': {
    hints: [
      h('routing.new', ['preview_routing_rule', 'create_routing_rule'], 'Make a lead routing rule: leads from <source / city / country> go to <member>. Preview how many recent leads it would match first.'),
      h('routing.test', ['list_routing_rules', 'test_routing_rule', 'get_routing_rule_hits'], 'Show my routing rules in order and which one a lead from <source>, <city> would hit.'),
      h('routing.taskLoad', ['get_task_load', 'update_task_load_settings'], 'Show today\'s task load per agent and who hit the daily limit. Then propose a daily limit of <number> (and <member>: <number>) and show me the change before you save it.'),
    ],
  },
  '/dashboard/settings/connections': {
    hints: [
      h('connections.status', ['get_meta_connection', 'check_meta_connection'], 'Is my Meta connection working? Show which WhatsApp numbers, Facebook Pages, Instagram accounts, ad account and catalog Leadhood uses, check the sign-in now and tell me if it expires soon or a permission is missing.'),
      h('connections.assets', ['get_meta_connection', 'update_meta_connection_assets'], 'Show the Pages, Instagram accounts, ad accounts and catalogs my Meta sign-in can reach. Then change what Leadhood uses to <assets>. Show me the change before you save it.'),
      h('connections.channels', ['social_list_accounts', 'social_get_setup_status'], 'Which channels are connected (Facebook, Instagram, LinkedIn, YouTube) and does any sign-in need to be renewed?'),
      h('connections.disconnect', ['get_meta_connection', 'disconnect_meta_connection'], 'Disconnect my Meta connection. First show me what stops working, and disconnect only after I say yes.'),
    ],
  },
  '/dashboard/settings/meta-ads': {
    hints: [
      h('metaSettings.capi', ['get_meta_capi_status', 'update_meta_capi_settings', 'find_meta_capi_whatsapp_dataset', 'send_meta_capi_events'], 'Is Meta Conversions API sending lead stages back to Meta? Show the last events and any errors.'),
      h('metaSettings.capiOrders', ['get_meta_capi_status', 'update_meta_capi_settings'], 'Show my Meta Conversions API setup: is real-time sending on, how fast do events reach Meta, how many of each event went in the last 30 days and how much Purchase value. Then propose the order settings (InitiateCheckout when a PI is sent, what a payment sends, Disqualified for lost leads) and change them only when I say.'),
      h('metaSettings.signalHealth', ['get_meta_signal_health'], 'Show my Meta signal health for the last <30 or 90> days: per channel and stage, how many ad-lead outcomes Meta got, will get, refused or cannot get and why, the sale value sent, and the match strength per channel. Tell me the three biggest gaps first.'),
      h('metaSettings.signalSettings', ['get_meta_capi_status', 'update_meta_capi_settings'], 'Show my Conversions API settings for sales and matching (each sale as a Purchase, which amounts, using the same person\'s ad click, more customer details, ad chats without a click id). Propose what to switch on for my business, with the reason, and change nothing until I say yes.'),
      h('metaSettings.catchUp', ['catch_up_meta_signals', 'get_meta_signal_health'], 'Run the Meta catch-up as a dry run first and show me how many events can still go, how many are too late and why. Send them only after I say yes.'),
      h('metaSettings.sitePixel', ['get_site_pixel_settings', 'check_site_pixel_pages', 'update_site_pixel_settings'], 'Show my Meta pixel settings for my hosted pages (website, catalogs, pitches) and check which of my pages load the pixel and why not. Then propose the settings for my business (consent mode, which pages, the dataset) and change nothing until I say yes. Never choose "load without asking" for me: I confirm that myself.'),
      h('metaSettings.sitePixelHealth', ['get_site_pixel_health'], 'Show my website pixel for the last <24> hours: which pages it fired on, browser vs server events per event, how many Meta counted once (deduplication rate) and the last server error. Tell me what to fix first.'),
      h('metaSettings.sync', ['sync_meta_ads'], 'Sync my Meta ads data now.'),
      h('metaSettings.connection', ['get_meta_connection', 'check_meta_connection'], 'Which Meta sign-in and ad account does Meta Ads use? Check the Meta connection now and tell me if it expires soon or needs a new sign-in.'),
      h('metaSettings.leadForms', ['get_lead_form_settings', 'update_lead_form_settings', 'list_whatsapp_instances'], 'Show my Meta lead form settings: are form leads created in real time, and what is the auto-reply? Then turn on lead creation and set the auto-reply from <WhatsApp number> with <template or message>. Show me the change before you save it.'),
      h('metaSettings.badLeads', ['get_lead_form_settings', 'update_lead_form_settings', 'get_meta_capi_status', 'update_meta_capi_settings'], 'Teach Meta which of my form leads are bad. Show my service areas and the Conversions API settings for Disqualified and no-reply days. Then set my service areas to <cities and states>, and the no-reply days to <2 to 5>. Show me the change before you save it.'),
      h('metaSettings.leadFormsImport', ['import_meta_form_leads', 'get_meta_lead_forms'], 'Check the Meta form leads of the last <number> days: how many would become new leads, join a lead that exists or be skipped? Show me the list first and import only after I say yes.'),
      h('metaSettings.adsConnection', ['get_meta_ads_connection', 'test_meta_ads_connection'], 'Is my Meta Ads connection working? Show the ad account, the last sync and test the connection.'),
      h('metaSettings.catalog', ['get_meta_catalog', 'sync_meta_catalog'], 'Show my Meta catalogue setup and the last sync result. Send the products to Meta now only after I say yes.'),
      h('metaSettings.audiencesDryRun', ['dry_run_meta_audiences', 'get_meta_audiences'], 'Run a dry run of my Meta audiences and show me, for each list (buyers, buyers with value, qualified, visitors, exclusion, lookalikes), how many people it would hold, whether it is too small yet, how many would be added or removed, and how many contacts are kept out (opted out, blocked, vendors, my team). Send nothing.'),
      h('metaSettings.audiences', ['get_meta_audiences', 'update_meta_audiences', 'dry_run_meta_audiences'], 'Show my Meta audience settings and propose changes for my business: lookalike size <1 to 10>%, countries <countries or "from my data">, lost leads excluded for <days> days. Show me the change and the new dry-run counts before you save, and do not switch the daily sync on unless I say so.'),
      h('metaSettings.audiencesSync', ['dry_run_meta_audiences', 'sync_meta_audiences', 'exclude_meta_audience_in_ad_sets'], 'Sync my Meta audiences now: first show me the dry-run counts, then sync only after I say yes. After that, ask me before adding the exclusion list to my active ad sets.'),
    ],
  },
  '/dashboard/settings/indiamart': {
    hints: [
      h('indiamart.pull', ['get_indiamart_connection', 'pull_indiamart_leads'], 'Is IndiaMART connected? Pull the latest leads now and tell me how many came in.'),
      h('indiamart.list', ['list_indiamart_leads'], 'Show the IndiaMART leads from the last 3 days with product asked and city.'),
    ],
  },
  '/dashboard/settings/email': {
    hints: [
      h('email.addresses', ['list_email_addresses', 'create_email_address'], 'List my email addresses and make a new one <name>@<domain> for <member>.'),
      h('email.dns', ['list_email_domains', 'get_email_dns_records'], 'Show the DNS records I must add for my email domain <domain>, and which are still missing.'),
      h('email.sendDomains', ['list_send_domains', 'verify_send_domain'], 'List my sending domains with their Amazon SES, DKIM, SPF and DMARC status. Check <domain> again now and tell me in simple words which DNS records are still missing, with the exact values to add.'),
      h('email.addSendDomain', ['add_send_domain'], 'I want my Leadhood mail to go out from <name>@<domain>. Show me first what you will add; after I say yes, add <domain> as a sending domain and give me the DNS records to put at my domain company as a short table.'),
      h('email.rates', ['list_send_domains', 'list_email_suppressions'], 'How healthy is my email sending? Show the last 30 days per domain: mails sent, bounce rate and complaint rate, and warn me if any is close to the Amazon SES limits (5% bounces, 0.1% complaints).'),
    ],
  },
  '/dashboard/settings/email/suppressions': {
    hints: [
      h('emailSuppressions.list', ['list_email_suppressions'], 'Show my email do-not-send list grouped by reason (bounced, marked as spam, added by hand), newest first, with the details for each.'),
      h('emailSuppressions.add', ['add_email_suppression'], 'Stop all Leadhood email to <email address> because <reason>. Show me the address first and add it only after I say yes.'),
      h('emailSuppressions.remove', ['list_email_suppressions', 'remove_email_suppression'], 'Find <email address> on my do-not-send list and tell me why it is there. Remove it only after I confirm, and remind me that mailing a bounced or complaining address can hurt delivery.'),
    ],
  },
  '/dashboard/settings/trading': {
    hints: [
      h('tradingSettings.show', ['get_trading_settings'], 'Show my trading desk settings in plain words: on or off, autonomy (and per step), RFQ rules, margins per category, negotiation limits, approval limit, advance, QC minimum, timings and who approves.'),
      h('tradingSettings.change', ['get_trading_settings', 'update_trading_settings'], 'Change my trading desk settings: <e.g. min margin for <category> 20 per unit, autonomy assisted, approval above 300000>. Show me the old and new values and save only after I say yes.'),
      h('tradingSettings.ops', ['get_trading_ops_settings', 'search_leads', 'update_trading_ops_settings'], 'Show when my daily trading brief goes out and which transporters get transport rate requests. Then set the brief to <on / off> at <hour, e.g. 8> and the transporters to <names or phones>. Find their contacts, run update_trading_ops_settings with dryRun first, show me the change and save only after I say yes.'),
    ],
  },
  '/dashboard/settings/sales': {
    hints: [
      h('salesSettings.show', ['get_sales_settings', 'list_sale_forms'], 'Show my sales settings in plain words: is the sales ledger on, does a linked sale mark the lead Won by itself, the repeat-sale gap in days, the default currency, and which forms record a sale.'),
      h('salesSettings.change', ['get_sales_settings', 'update_sales_settings'], 'Change my sales settings: <e.g. turn the sales ledger on, repeat-sale gap 45 days, currency INR>. Show me the old and new values and save only after I say yes.'),
      h('salesSettings.forms', ['list_sale_forms', 'update_sale_form_mapping'], 'Show my forms and which ones record a sale. Make <form name> record a sale with its questions mapped to customer, phone, product, quantity, rate and amount. Show me the mapping and save only after I say yes.'),
      h('salesSettings.values', ['get_sale_value_settings', 'update_sale_value_settings'], 'Show my sale value settings (estimates, asking in the WhatsApp group, the confirm reminder, reporting currency and rates), then change them to: <change>. Show me the old and new values and save only after I say yes.'),
      h('salesSettings.amountQuestions', ['list_sale_forms', 'preview_sale_form_amount_questions', 'add_sale_form_amount_questions'], 'Add rate and amount questions to my sale form <form name>. Show me the questions it would add and the mapping after, and add them only after I say yes.'),
      h('salesSettings.wonNotice', ['get_sales_settings', 'update_sales_settings'], 'Show who is told when a sale marks a lead Won and how (wonNoticeOn, wonNoticeTo, wonNoticeChannel), then change it to: <e.g. owner and admins, app and WhatsApp>. Show me the old and new values and save only after I say yes.'),
      h('salesSettings.reminder', ['get_sales_value_reminder'], 'How many sales have an estimated or missing value right now, per salesperson? Do not send anything.'),
    ],
  },
  '/dashboard/settings/proforma': {
    hints: [
      h('proformaSettings.edit', ['get_document_settings', 'update_document_settings'], 'Show my proforma settings (firm details, bank, terms) and change <field> to <value>.'),
      h('proformaSettings.hsn', ['search_hsn', 'set_hsn_rate'], 'Find the HSN code for <product> and save it with GST rate <rate>%.'),
      h('proformaSettings.logo', ['get_document_settings', 'upload_document_image'], 'Use this image as the <logo / signature> on my proformas: <attach image>. Show me which firm it goes on first.'),
      h('proformaSettings.upi', ['get_document_settings', 'update_document_settings'], 'Add the business UPI ID <name@bank> to my <bank account label> bank account so payment reminders carry a UPI pay link. Show me the change first.'),
      h('proformaSettings.dues', ['get_payment_dues', 'draft_payment_reminder', 'check_gstin'], 'Who owes me money on accepted proformas? List them oldest first with balance and days, then draft a payment reminder with a UPI link for <customer>. Do not send anything.'),
    ],
  },
  '/dashboard/settings/billing': {
    hints: [
      h('billing.status', ['get_billing_status', 'get_billing_plans'], 'What plan am I on, when is the next payment, and what are my limits?'),
      h('billing.limits', ['get_plan_limits'], 'How many users and WhatsApp numbers does my plan allow, how many do I use, and can I add one more?'),
      h('billing.aiCredits', ['get_ai_credits'], 'How many AI credits are left this month, when do they reset, and which areas used the most in the last 30 days?'),
      h('billing.buyCredits', ['get_ai_credits', 'create_ai_topup_link'], 'Show me the AI credit packs I can buy with their prices. After I pick one, show it again and only then create the payment link.'),
      h('billing.invoices', ['list_billing_invoices', 'get_billing_invoice_pdf'], 'List my Leadhood invoices with date, amount and GST, and give me the PDF link of invoice <number>.'),
      h('billing.details', ['get_billing_details', 'update_billing_details'], 'Show the company name, GSTIN and address on my Leadhood invoices, then change them to <details>. Show me the change first and only save after I say yes.'),
    ],
  },
  '/dashboard/settings/onboarding-costs': {
    hints: [
      h('onboardingCosts.report', ['get_onboarding_costs'], 'Show the onboarding AI cost report for workspaces that signed up from <YYYY-MM-DD> to <YYYY-MM-DD> (plan: <all or a plan>): total and average real cost in ₹ and $, split by text, photo, embedding, website, voice and video, and the most expensive onboardings.'),
      h('onboardingCosts.csv', ['get_onboarding_costs'], 'Give me the onboarding AI cost report for the last <number> days as CSV (format=csv) so I can paste it into a spreadsheet.'),
      h('onboardingCosts.settings', ['get_ai_platform_settings', 'update_ai_credit_settings'], 'Show the onboarding settings (window days, cap per workspace, operations Leadhood pays for). Then change them to: <change>. Show me the change first and only save after I say yes.'),
    ],
  },
  '/dashboard/settings/android-app': {
    hints: [
      h('androidApp.link', ['get_mobile_app_download_link', 'get_mobile_app_release'], 'Give me the download link of the newest Android app and its build number, so I can share it with my team.'),
    ],
  },
  '/dashboard/onboarding': {
    hints: [
      h('onboarding.setup', ['get_ai_orchestration_status', 'update_business_identity'], 'Help me finish setup: check what is missing (business details, products, team, WhatsApp) and ask me for each missing thing one by one.'),
      h('onboarding.checklist', ['get_setup_checklist'], 'Read my setup checklist with get_setup_checklist and tell me, group by group (Today, This week, Later), what is still open, why it matters and how long it takes. Start with the first open step of Today and help me do it; change nothing until I say yes.'),
      h('onboarding.products', ['create_product'], 'Add these products: <name, category, price, size — one per line>.'),
      h('onboarding.aiKey', ['get_ai_model_settings', 'update_ai_model_settings'], 'Check whether a Gemini key is saved. If not, save this Gemini key: <key> (and this Claude key if I give one: <key>). Test it first and tell me if it works before saving.'),
      h('onboarding.waRecharge', ['get_whatsapp_balance'], 'I just connected my WhatsApp API number. Check its balance or credit and give me the link to recharge it. Do not pay anything yourself.'),
      h('onboarding.agentChat', ['get_onboarding_session', 'send_onboarding_message'], 'Open my onboarding chat, show which step I am on and what is still missing, then send this answer: "<my answer in my own words>". Show me the reply.'),
      h('onboarding.agentEdit', ['get_onboarding_session', 'goto_onboarding_step', 'update_onboarding_answer', 'confirm_onboarding_change'], 'In onboarding, go back to <step, e.g. business details> and change <field> to "<new value>". Show me the old and new value and confirm only after I say yes.'),
      h('onboarding.agentUndo', ['get_onboarding_session', 'undo_onboarding_change'], 'List my recent onboarding changes with before and after. Undo <the last one / the change to field> only after I confirm.'),
    ],
  },

  '/dashboard/video-studio/avatar-demo': {
    hints: [
      h('videoAvatar.make', ['get_avatar_video_options', 'create_avatar_video'], 'Make an avatar video: <presenter, e.g. priya> says this script in <9:16 / 1:1 / 16:9> on the <background, e.g. studio> background: "<script>". Show me the script and settings first and make it only after I say yes.'),
      h('videoAvatar.status', ['get_avatar_video', 'list_avatar_videos'], 'Show my latest avatar videos with their status. For the newest finished one, give me the video link and its Timeline v1 A-roll take key.'),
      h('videoAvatar.product', ['search_products', 'get_avatar_video_options', 'create_avatar_video'], 'Write a 20 second presenter script about <product name> from its details (no invented facts), then show it to me. After I approve, make it as an avatar video with <presenter> in 9:16.'),
    ],
  },

  // ---- No button
  '/dashboard/system-flow': { none: 'Live system view only; nothing to do from an AI.' },
  '/dashboard/video-studio/captions-demo': { none: 'Caption style demo on mock words; nothing is saved or sent.' },
  '/dashboard/settings/organization/api-latency': { none: 'Speed numbers for admins only; nothing to do from an AI.' },
  '/dashboard/video-studio/editor-demo': { none: 'Demo of the Video Studio editor on sample data; it saves nothing, so there is nothing to do from an AI.' },
  '/dashboard/website': {
    hints: [
      h('website.domain', ['get_site_domain', 'set_site_domain'], 'Help me put my blog on my own domain: either <blog.mycompany.com> (one DNS record) or <mycompany.com/blog> (my server or a Cloudflare Worker forwards /blog). Explain the two choices first, wait for my yes before setting it, then show me the exact steps to do.'),
      h('website.domainCheck', ['check_site_domain'], 'Check my website\'s own domain now and tell me in plain words what is still missing and what I should do next.'),
      h('website.aiSearch', ['get_ai_search_status'], 'How does my business show up in AI answers (ChatGPT, Gemini, Perplexity, Claude)? Show me how many visits AI answers sent in the last 30 days and which pages they landed on, read my llms.txt, and tell me in plain words what I should improve first. Do not change anything.'),
      h('website.aiTraining', ['get_ai_search_status', 'set_ai_training'], 'Explain whether AI companies may train their models on my website now, and what changes if I allow or block it (AI answers and Google keep showing my site either way). Change it to <allow or block> only after I say yes.'),
    ],
  },
  '/dashboard/website/blog': {
    hints: [
      h('blog.write', ['create_blog_post'], 'Write a draft blog post for my business about <topic>, in simple English, using only facts you can check in Leadhood (products, prices). Mark what I must add as "[Fill in: …]". Show me the title and outline first, then save it as a draft.'),
      h('blog.fix', ['get_blog_health', 'get_blog_post'], 'Check which of my older blog posts need work (losing Google clicks, same keyphrase, no links from other posts, broken links) and suggest what to change in each. Do not change anything yet.'),
      h('blog.import', ['get_blog_website', 'import_blog_posts_from_website'], 'Check that my website is connected, then tell me how many posts are on it and what bringing them into Leadhood will do. Start the import only after I say yes, and tell me the result when it is done.'),
      h('blog.settings', ['get_blog_publishing_settings'], 'Explain how my blog publishes now (main address for Google, draft or publish on my website, RSS feed) and whether you would change anything. Do not change it yet.'),
    ],
  },
  '/dashboard/website/blog/[id]': {
    hints: [
      h('blog.post.review', ['get_blog_post', 'get_blog_post_performance'], 'Read blog post {id} and its results. Tell me the 3 changes that would bring the most readers and enquiries. Do not change anything yet.'),
      h('blog.post.publish', ['get_blog_post', 'publish_blog_post'], 'Get blog post {id} ready to publish on my Leadhood site and as a draft on my website. Show me exactly what will go where and wait for my yes before publishing.'),
      h('blog.post.update', ['update_blog_post', 'update_blog_post_everywhere'], 'In blog post {id}, change <what> to <new text>. Show me the change; after my yes, save it and update it everywhere.'),
    ],
  },
  '/dashboard/website/forms': {
    hints: [
      h('siteForms.create', ['create_site_form', 'list_lead_stages', 'list_members'], 'Make a website form called <name> that asks <questions>. New leads get the tag <tag>, go to <agent or "the routing rules"> and get this WhatsApp reply: <text>. Show me the fields and routing first and save only after I say yes.'),
      h('siteForms.review', ['list_site_forms', 'get_site_conversion'], 'Which of my website forms convert best and worst in the last <30> days (views, submissions, %)? Suggest one change for the weakest form. Do not change anything yet.'),
      h('siteForms.archive', ['list_site_forms', 'update_site_form'], 'Archive the website form <name> so it stops taking submissions. Show me which pages it is on first and archive it only after I say yes.'),
    ],
  },
  '/dashboard/website/submissions': {
    hints: [
      h('siteForms.submissions', ['list_form_submissions'], 'Show the website form submissions of the last <7> days: who, which form and page, their answers and the campaign (UTM) they came from. Group them by form.'),
      h('siteForms.conversion', ['get_site_conversion'], 'Give me the conversion of my website for the last <30> days: per page and per form, views, submissions and %. Point out the page with many views and few submissions.'),
    ],
  },
  '/dashboard/website/landing': {
    hints: [
      h('landing.generate', ['generate_landing_page', 'get_landing_page'], 'Draft a landing page for this goal: <goal, e.g. new range launch in Jaipur, Diwali offer>, with utm_source <qr / facebook>. Use only facts from my Leadhood data. Show me the sections and the campaign link; do not publish.'),
      h('landing.review', ['list_landing_pages'], 'List my landing pages with live / draft, views, leads and conversion for the last 30 days, best first, and the campaign link of each.'),
      h('landing.domain', ['list_site_domains', 'add_site_domain'], 'Put landing page <name> on its own domain <offer.mycompany.com>. Explain what DNS record I must add, and add the domain only after I say yes.'),
    ],
  },
  '/dashboard/website/landing/[id]': {
    hints: [
      h('landing.page.review', ['get_landing_page', 'list_form_submissions'], 'Read landing page {id} and its submissions. Tell me the 3 changes most likely to bring more enquiries. Do not change anything yet.'),
      h('landing.page.cta', ['get_landing_page', 'add_site_cta_block'], 'On landing page {id}, add a button row with <Call us, Chat on WhatsApp, Download brochure (link)>. Show me where it goes first and save it to the draft only after I say yes.'),
      h('landing.page.publish', ['get_landing_page', 'publish_landing_page'], 'Check landing page {id} is ready (form placed, no empty sections, campaign tags set), show me what is missing, and publish it only after I say yes.'),
    ],
  },
  '/dashboard/website/domains': {
    hints: [
      h('siteDomains.list', ['list_site_domains', 'check_extra_site_domain'], 'Check all my website domains now and tell me in plain words which are live and what is still missing for the others.'),
      h('siteDomains.add', ['add_site_domain', 'list_landing_pages'], 'Add the domain <offer.mycompany.com> to my website, opening the landing page <name>. Tell me the DNS record to add and add the domain only after I say yes.'),
    ],
  },
  '/dashboard/website/ai-answers': {
    hints: [
      h('aiAnswers.where', ['get_ai_answers'], 'How often do AI answers name my business? Show me, for each question I track, whether I was named and in which place, whether my website was cited, and who was named instead. Then tell me in plain words the 3 things that would help most. Do not change anything.'),
      h('aiAnswers.add', ['suggest_ai_questions', 'add_ai_questions'], 'Suggest questions customers might ask an AI assistant before buying from a business like mine (without my business name), from my Google searches and customer questions. Show me the list and add only the ones I pick.'),
      h('aiAnswers.website', ['get_website_ai_readiness', 'check_website_for_ai'], 'Is my own website <www.mywebsite.com> ready for AI answers? Show me the latest check (which AI crawlers it lets in, firewall, llms.txt, structured data) and the fixes in order, with the exact steps for my platform. Run a new check only after I say yes.'),
      h('aiAnswers.listings', ['get_ai_listings', 'set_ai_listing'], 'Show me which listing sites I am on and which I am missing (Google Business Profile, JustDial, IndiaMART and the sites AI cited), and where my name, phone or city do not match. When I give you my profile link for <site>, save it only after I say yes.'),
      h('aiAnswers.listed', ['get_ai_answers'], 'Which sites do AI answers read for my questions (directories, marketplaces, review sites)? List them with what I should do on each to be named there. Do not change anything.'),
    ],
  },
  '/dashboard/website/check': { none: WEBSITE_NONE },
  '/dashboard/website/import': { none: WEBSITE_NONE },
  '/dashboard/website/local': { none: WEBSITE_NONE },
  '/dashboard/website/local/[id]': { none: WEBSITE_NONE },
  '/dashboard/website/redirects': { none: WEBSITE_NONE },
  '/dashboard/website/search': { none: WEBSITE_NONE },
  '/dashboard/website/visual': {
    hints: [
      h('siteVisual.cta', ['list_site_pages', 'add_site_cta_block'], 'On my website page <page name>, add a <form block with form "<form name>" / row of call, WhatsApp and download buttons>. Show me where it goes and save it to the draft only after I say yes.'),
    ],
  },
  '/dashboard/website/widget': { none: WEBSITE_NONE },
  '/dashboard/data-health': {
    hints: [
      h('dataHealth.summary', ['get_data_health', 'list_data_health_rows'], 'Show my data health: for each check how many rows need fixing. Then list the 10 biggest duplicate groups by phone with the lead names, stage and owner.'),
      h('dataHealth.names', ['list_data_health_rows', 'update_lead'], 'List my leads whose name is an email, a phone number or a link (check name_not_a_name). For each, show the chat name; change a name only to one I give you, one by one.'),
      h('dataHealth.stages', ['list_data_health_rows', 'fix_stage_change_activity'], 'List the leads whose stage changed without a history entry. Show them to me and write the missing entries only for the ones I approve.'),
    ],
    tabs: {
      checks: [
        h('dataHealth.checks.dupes', ['list_data_health_rows', 'merge_duplicate_leads'], 'Show the duplicate leads for phone <last 10 digits>. Tell me which one to keep and why. Merge only after I say yes.'),
        h('dataHealth.checks.entries', ['list_data_health_rows', 'relink_form_entry'], 'List form entries that point at deleted leads. For each, show the live lead with the same phone and relink only the ones I approve.'),
      ],
      lists: [
        h('dataHealth.lists.city', ['propose_value_list_from_data', 'get_value_list', 'set_value_list_item_status'], 'Group the cities my leads typed by spelling and show me the names that are not on my city list yet. Add the ones I approve and accept them.'),
        h('dataHealth.lists.resolve', ['normalise_lead_values', 'get_normalised_breakdown'], 'Do a dry run of mapping my leads to the <city / customer_type / lead_source> list and show the counts. Apply it only after I say yes, then show the breakdown.'),
      ],
      proposals: [
        h('dataHealth.proposals.review', ['list_structured_proposals', 'confirm_structured_proposal', 'reject_structured_proposal'], 'Show the sales, payments, dispatches, visits and complaints found in notes and group messages that wait for me. For each tell me the lead and amount; confirm or reject only the ones I name.'),
      ],
      settings: [
        h('dataHealth.settings.job', ['get_data_health_settings', 'update_data_health_settings', 'run_structuring_job'], 'Show my data health settings. Do a dry run of the structuring job for the last <days> days and tell me how many texts it would read; switch the nightly job on only after I say yes.'),
      ],
    },
  },
  '/dashboard/sales/unlinked': {
    hints: [
      h('saleLinking.count', ['list_unlinked_sales'], 'How many of my sales have no customer yet? Show them with the best candidate lead, its confidence and the reasons in plain words.'),
      h('saleLinking.settings', ['get_sale_linking_settings', 'update_sale_linking_settings'], 'Show my sale linking settings in plain words. Then change <setting, e.g. link by itself from 90%>. Show me old and new values and save only after I say yes.'),
    ],
    tabs: {
      'unlinked': [
        h('saleLinking.unlinked.link', ['list_unlinked_sales', 'link_unlinked_sale'], 'Go through my unlinked sales. For each, show the sale and its best candidate lead with the reasons; link only the ones I approve, one by one.'),
        h('saleLinking.unlinked.find', ['get_sale_link_candidates', 'search_leads', 'link_unlinked_sale'], 'Find the customer of the sale to <customer as written> on <date>. Show the candidates with reasons, search leads for <name or phone> if none fits, and link only after I say yes.'),
        h('saleLinking.unlinked.create', ['list_unlinked_sales', 'create_customer_for_sale', 'mark_sale_not_customer_sale'], 'For the unlinked sale to <customer as written>: <create the customer with phone <phone> / mark it as not a customer sale because <reason>>. Show me the sale first and do it only after I say yes.'),
      ],
      'old': [
        h('saleLinking.old.run', ['run_sale_link_backfill'], 'Check my old sale records: run the sale link backfill as a dry run and show the counts by confidence band per form. Do not write anything.'),
        h('saleLinking.old.approve', ['list_sale_link_proposals', 'approve_sale_link_proposals'], 'Show the open old-record link proposals in band <high / medium / low> with the best lead and reasons. Approve only the ones I name, after I say yes.'),
      ],
      'merge': [
        h('saleLinking.merge.do', ['search_leads', 'preview_lead_merge', 'merge_leads'], 'Merge the two leads of <name or phone>: find both, show me both leads and what would move (preview_lead_merge), keep <the older / the one with the chat>, and merge only after I say yes.'),
        h('saleLinking.merge.undo', ['list_lead_merges', 'undo_lead_merge'], 'Show my recent lead merges. Undo the merge of <name> only after I confirm.'),
      ],
    },
  },
  '/dashboard/settings/morning-em': {
    hints: [
      h('morningEm.setup', ['get_morning_em_settings', 'update_morning_em_settings', 'list_members'], 'Show my Morning EM setup. Then change it: <switch it on or off / which members get it / minimum calls or visits a day / late tasks a day / number of warnings / office hours / switch a part of the EM on or off>. Tell me what will change and wait for my yes before you save.'),
      h('morningEm.questions', ['get_morning_em_settings', 'update_morning_em_settings'], 'Show the lists of my Morning EM: my own questions, the extra numbers to plan with their minimum, the practice questions with the right answer, and the reasons when leads are not good with their tip. Then <add / change / remove> this: <text>. Each list is saved whole, so show me the full new list and wait for my yes before you save.'),
      h('morningEm.coachScore', ['get_morning_em_settings', 'update_morning_em_settings'], 'Show the call rules the AI checks my team\'s call recordings against (and the default when mine are empty), the five score weights and the two score goals of my Morning EM. Change them to: <new call rules / weights / goals>. Show me the change and wait for my yes before you save.'),
      h('morningEm.member', ['get_morning_em_settings', 'update_morning_em_settings', 'list_members'], 'Show which members have their own Morning EM rules and what differs from the shared setup. For <member name>, set <rule> to <value>, or put <rule / all rules> back to the shared value. Show me the change and wait for my yes before you save.'),
      h('morningEm.report', ['get_morning_em_settings', 'list_whatsapp_groups', 'update_morning_em_settings', 'get_group_actions', 'update_group_actions'], 'Send the daily Morning EM report to the WhatsApp group <group name> at <HH:MM>. Find the group first and show me which one you picked. If its AI action is not em_meeting, ask me whether to set it so messages typed there are also taken. Save only after I say yes.'),
      h('morningEm.team', ['list_morning_em'], 'Show my team\'s Morning EM for <today / YYYY-MM-DD>: who has not opened it, who finished it, who was let in without it, who planned fewer calls than their minimum, scores, and the weakest written answers. Flagged members first, as a short table.'),
      h('morningEm.mistakes', ['list_morning_em'], 'From the Morning EM of <today / YYYY-MM-DD>, list the call mistakes the AI found for each member and what they wrote they will say next time. Group the same mistake across members and tell me which one to coach the team on first.'),
      h('morningEm.skip', ['list_morning_em', 'list_members', 'skip_morning_em'], 'Show who has not opened or not finished the Morning EM today. Let <member name> into the app today without the EM. Tell me who it is and wait for my yes before you do it.'),
    ],
  },
};

const ROUTES = Object.keys(MCP_HINT_PAGES)
  .map((route) => {
    const names: string[] = [];
    const source = route.replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/\\?\[([^\]]+)\\?\]/g, (_m, name: string) => {
      names.push(name);
      return '([^/]+)';
    });
    return { route, names, re: new RegExp(`^${source}/?$`) };
  })
  // Fixed routes win over [param] ones (`/leads/segment-review` before `/leads/[id]`).
  .sort((a, b) => a.names.length - b.names.length);

/**
 * The page key of a pathname (`/dashboard/leads/abc` → `/dashboard/leads/[id]`), or null for a
 * route not listed here. Guide videos (How it works) use the same keys.
 */
export function pageKeyForPath(pathname: string): string | null {
  return ROUTES.find(({ re }) => re.test(pathname))?.route ?? null;
}

/** True when the open tab has its own prompts. */
export function hasTabHints(pathname: string, tab?: string | null): boolean {
  if (!tab) return false;
  const hit = ROUTES.find(({ re }) => re.test(pathname));
  if (!hit) return false;
  let page = MCP_HINT_PAGES[hit.route];
  if (page.same) page = MCP_HINT_PAGES[page.same] ?? {};
  return !!page.tabs?.[tab]?.length;
}

/** The hints for a pathname (and open tab), with URL params filled into the prompts; null = no button. */
export function hintsForPath(pathname: string, tab?: string | null): McpHint[] | null {
  for (const { route, names, re } of ROUTES) {
    const m = re.exec(pathname);
    if (!m) continue;
    let page = MCP_HINT_PAGES[route];
    if (page.same) page = MCP_HINT_PAGES[page.same] ?? {};
    const list = (tab && page.tabs?.[tab]?.length ? page.tabs[tab] : page.hints) ?? [];
    if (!list.length) return null;
    const params: Record<string, string> = {};
    names.forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); });
    return list.map((hint) => ({
      ...hint,
      prompt: hint.prompt.replace(/\{(\w+)\}/g, (all, n: string) => params[n] ?? all),
    }));
  }
  return null;
}
