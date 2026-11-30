/**
 * AI Employees v2: the authority for every tool the plan names (docs/ai-agent/ai-employees-v2-plan.md
 * §3 and "Browser hands"). Every other tool takes its category default from tool-tiers.source.json.
 *
 * FORMAT IS PARSED by scripts/check-employee-tiers.mjs (no TS build): inside TIER_OVERRIDES each entry
 * is one line `  name: { tier: N },` with optional flags after the tier. Comments and blank lines are
 * fine. After an edit run `node scripts/check-employee-tiers.mjs --write` to regenerate tool-tiers.ts.
 *
 * Flags:
 * - ask: always a hold for an employee, whatever its grant says (exports, real spend).
 * - aiCost: the tool spends AI budget; the gate estimates it before the call.
 * - spend: real money leaves the business (ad spend, IndiaMART buys, HeyGen credits): always Ask.
 * - taints: the result carries customer-, vendor- or page-written text (Rule of Two).
 * - bulk: touches many rows in one call (row cap; no bulk in a tainted run).
 * - planned: not an MCP tool yet (browser hands, self-tools, v2 human tools). Kept so the tier is
 *   decided before the tool ships.
 */

export type TierOverride = {
  tier: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  ask?: true;
  aiCost?: true;
  spend?: true;
  taints?: true;
  bulk?: true;
  planned?: true;
};

export const TIER_OVERRIDES: Record<string, TierOverride> = {
  // ── T0 reads with a rule ──
  // Exports: Ask.
  export_vendors: { tier: 0, ask: true },
  export_ops_form_csv: { tier: 0, ask: true },
  get_packing_csv: { tier: 0, ask: true },
  // AI-cost reads: estimated and charged to the budget.
  draft_lead_reply: { tier: 0, aiCost: true },
  coach_lead: { tier: 0, aiCost: true },
  assist_lead: { tier: 0, aiCost: true },
  ai_filter_leads: { tier: 0, aiCost: true },
  generate_business_rule: { tier: 0, aiCost: true },
  refine_ai_rule: { tier: 0, aiCost: true },
  generate_broadcast_variants: { tier: 0, aiCost: true },
  // Email marketing: AI writes the email (drafting is free of approval, it costs AI budget).
  write_email_ai: { tier: 0, aiCost: true },
  draft_email_campaign_ai: { tier: 2, aiCost: true },
  draft_social_post_ai: { tier: 0, aiCost: true },
  write_meta_ad_copy: { tier: 0, aiCost: true },
  // Reads only the text it is given (no fetch): a T0 AI-cost read that taints (Browser hands review).
  extract_capture_page: { tier: 0, aiCost: true, taints: true },
  // Reads of customer- or vendor-written text: taint the run.
  get_messages: { tier: 0, taints: true },
  get_conversation: { tier: 0, taints: true },
  get_conversation_notes: { tier: 0, taints: true },
  get_recent_conversations: { tier: 0, taints: true },
  search_conversations: { tier: 0, taints: true },
  get_whatsapp_group_messages: { tier: 0, taints: true },
  get_whatsapp_groups_digest: { tier: 0, taints: true },
  get_whatsapp_group_message_images: { tier: 0, taints: true },
  // AI-native forms: paid modes (owner switch, off by default) are estimated and charged.
  suggest_form_ai_setup: { tier: 0, aiCost: true },
  pick_form_for_message: { tier: 0, aiCost: true, taints: true },
  messages_to_form_entries: { tier: 2, aiCost: true, taints: true },
  get_whatsapp_group_message_image: { tier: 0, taints: true },
  get_lead_timeline: { tier: 0, taints: true },
  get_cold_lead_timeline: { tier: 0, taints: true },
  get_escalation_timeline: { tier: 0, taints: true },
  get_lead_calls: { tier: 0, taints: true },
  list_call_recordings: { tier: 0, taints: true },
  // Agent reports / call sync (MCP coverage, 2026-11-10).
  get_lead_assignment_report: { tier: 0 },
  list_call_sync_reports: { tier: 0 },
  get_call_reconciliation: { tier: 0 },
  resolve_call_sync_report: { tier: 2 },
  get_mailbox_message: { tier: 0, taints: true },
  list_mailbox_messages: { tier: 0, taints: true },
  list_email_inbound_logs: { tier: 0, taints: true },
  // Bounce diagnostics are text written by the recipient's mail server.
  list_email_suppressions: { tier: 0, taints: true },
  list_social_comments: { tier: 0, taints: true },
  // Public Instagram posts and profiles written by strangers (Meta 360 social suite).
  search_instagram_hashtag: { tier: 0, taints: true },
  lookup_instagram_account: { tier: 0, taints: true },
  draft_post_from_public_post: { tier: 0, aiCost: true, taints: true },
  draft_social_comment_reply: { tier: 0, aiCost: true, taints: true },
  list_comment_queue: { tier: 0, taints: true },
  list_linkedin_queue: { tier: 0, taints: true },
  get_linkedin_person: { tier: 0, taints: true },
  // Prospecting: people data from Apollo (outside the business) taints the run.
  list_prospects: { tier: 0, taints: true },
  // AI research: the target profile spends a little AI credit; companies come from the web.
  draft_research_target: { tier: 0, aiCost: true },
  find_decision_makers: { tier: 2, aiCost: true },
  write_prospect_openers: { tier: 2, aiCost: true },
  list_research_companies: { tier: 0, taints: true },
  preview_prospect_list: { tier: 0, taints: true },
  // Exports: Ask.
  export_prospect_list: { tier: 0, ask: true },
  get_vendor_catalogue: { tier: 0, taints: true },
  list_vendor_catalogues: { tier: 0, taints: true },
  list_enquiries: { tier: 0, taints: true },
  list_lead_enquiries: { tier: 0, taints: true },
  get_proforma: { tier: 0, taints: true },
  get_capture_dataset: { tier: 0, taints: true },
  // Capture schedules (Phase 4): saved recipes replayed into data sets; leads only through Approve.
  list_capture_schedules: { tier: 0 },
  list_capture_schedule_runs: { tier: 0 },
  get_capture_schedule_settings: { tier: 0 },
  get_task_load: { tier: 0 },
  list_my_wakeups: { tier: 0, planned: true },

  // ── T1 notes and tasks ──
  pause_capture_schedule: { tier: 1 },
  add_lead_note: { tier: 1 },
  create_task: { tier: 1 },
  // Bot quality audit (owner decision 2026-11-11, was T8): an employee logs and classifies the AI
  // bot's mistakes on its own (T1, Auto in the bot_quality preset). The gate still denies both in a
  // customer-woken or tainted run (policy-gate.service.ts CLEAN_RUN_ONLY_TOOLS).
  log_ai_mistake: { tier: 1 },
  update_ai_mistake: { tier: 1 },
  // Proposing a rule change only queues a pending review for the owner (was T7 by category). The
  // gate caps it at Suggest (SUGGEST_ONLY_TOOLS) and an AI-made review is never auto-approved.
  create_ai_rule_review: { tier: 2 },
  // Not a read: it marks mistakes fixed, logs a code mistake or queues a follow-up proposal.
  check_rule_watch: { tier: 2 },
  update_task: { tier: 1 },
  change_task_due: { tier: 1 },
  reschedule_calendar_item: { tier: 1 },
  set_lead_field_values: { tier: 1 },
  resolve_lead_field_conflict: { tier: 1 },
  update_lead_ai_facts: { tier: 1 },
  snooze_followup: { tier: 1 },
  schedule_my_wakeup: { tier: 1, planned: true },
  cancel_my_wakeup: { tier: 1, planned: true },

  // ── T2 internal ──
  assign_lead: { tier: 2 },
  // Stage moves go through update_lead {stageId}; contact fields are raised by tierBump.
  update_lead: { tier: 2 },
  submit_ops_form: { tier: 2 },
  // Price or discount fields are raised to T5 by tierBump.
  create_product: { tier: 2 },
  update_product: { tier: 2 },
  bulk_reassign_leads: { tier: 2, bulk: true },
  import_leads: { tier: 2, bulk: true },
  fix_chain_health: { tier: 2, bulk: true },
  rewrite_task_briefs: { tier: 2, bulk: true },
  apply_master_conversion: { tier: 2, bulk: true },
  bulk_vendor_action: { tier: 2, bulk: true },
  go_live_apply: { tier: 2 },
  tag_not_on_whatsapp: { tier: 2, bulk: true },
  take_open_into_planning: { tier: 2, bulk: true },
  // Staff only: pings members, never customers.
  remind_overdue: { tier: 2 },
  save_capture_rows: { tier: 2 },
  save_capture_detail: { tier: 2 },
  import_capture_dataset: { tier: 2, bulk: true },
  save_capture_schedule: { tier: 2 },
  run_capture_schedule_now: { tier: 2 },
  // Video Studio script: replaces the project's script and spends a small AI text call.
  studio_write_script: { tier: 2, aiCost: true },
  // Brainstorm: a small AI text call, nothing saved.
  studio_brainstorm: { tier: 2, aiCost: true },
  // Morning brief run now: a script AI call per draft, for possibly many members: a person's yes.
  studio_run_brief_plan: { tier: 2, aiCost: true, ask: true },
  // A saved plan spends AI budget every morning for everyone it reaches: a person says yes first.
  studio_save_brief_plan: { tier: 2, aiCost: true, ask: true },
  // Deleting a plan stops someone's morning drafts: a person's yes.
  studio_delete_brief_plan: { tier: 6, ask: true },

  // Trading desk reads that carry customer / vendor text; picking a vendor quote sets the buy price.
  get_trade_deal: { tier: 0, taints: true },
  list_vendor_quotes: { tier: 0, taints: true },
  list_relay_threads: { tier: 0, taints: true },
  pick_quote: { tier: 5 },

  // ── T3 customer 1:1 ──
  send_message: { tier: 3 },
  send_whatsapp_template: { tier: 3 },
  send_proforma: { tier: 3 },
  send_product_message: { tier: 3 },
  send_marketing_material: { tier: 3 },
  send_email: { tier: 3 },
  send_mailbox_email: { tier: 3 },
  reply_social_comment: { tier: 3 },
  force_followup: { tier: 3 },
  retry_failed_message: { tier: 3 },
  send_vendor_outreach_request: { tier: 3 },
  run_agent_autopilot_item: { tier: 3 },
  create_followup: { tier: 3 },
  update_followup: { tier: 3 },
  press_action_button: { tier: 3 },
  pause_ai: { tier: 3 },
  resume_ai: { tier: 3 },
  set_lead_ai_status: { tier: 3 },
  // Trading desk part A: each sends to one customer or vendor through TradeSendService (privacy filter + autonomy).
  send_rfq: { tier: 3 },
  send_customer_quote: { tier: 3 },
  relay_question: { tier: 3 },
  negotiate: { tier: 3 },

  // ── T4 mass / public ──
  broadcast_template: { tier: 4, bulk: true },
  create_broadcast: { tier: 4, bulk: true },
  start_broadcast: { tier: 4, bulk: true },
  resume_broadcast: { tier: 4, bulk: true },
  retry_broadcast_failed: { tier: 4, bulk: true },
  // Email marketing (2026-11-12): mail to a whole audience = mass send; AI employees need approval.
  send_email_campaign: { tier: 4, bulk: true },
  schedule_email_campaign: { tier: 4, bulk: true },
  resume_email_campaign: { tier: 4, bulk: true },
  kickoff_followup_campaign: { tier: 4, bulk: true },
  create_followup_campaign: { tier: 4, bulk: true },
  bulk_nudge_cold_leads: { tier: 4, bulk: true },
  resume_ai_provider_waiting: { tier: 4, bulk: true },
  backfill_social_comments: { tier: 4, bulk: true },
  create_catalog: { tier: 4 },
  update_catalog: { tier: 4 },

  // ── T5 money ──
  create_proforma: { tier: 5 },
  update_proforma: { tier: 5 },
  generate_proforma: { tier: 5 },
  add_proforma_payment: { tier: 5 },
  draft_lead_quote: { tier: 5 },
  create_ops_purchase_order: { tier: 5 },
  update_ops_purchase_order: { tier: 5 },
  receive_ops_purchase_order: { tier: 5 },
  cancel_ops_purchase_order: { tier: 5 },
  create_marketing_offer: { tier: 5 },
  update_marketing_offer: { tier: 5 },
  archive_marketing_offer: { tier: 5 },
  create_template_offer: { tier: 5 },
  update_template_offer: { tier: 5 },
  create_pricing_rule: { tier: 5 },
  update_pricing_rule: { tier: 5 },
  set_hsn_rate: { tier: 5 },
  submit_enquiry_market_quote: { tier: 5 },
  add_vendor_offering: { tier: 5 },
  update_vendor_offering: { tier: 5 },
  // Real spend: always Ask.
  social_boost_post: { tier: 5, spend: true, ask: true },
  publish_meta_campaign: { tier: 5, spend: true, ask: true },
  set_meta_campaign_status: { tier: 5, spend: true, ask: true },
  update_meta_campaign_budget: { tier: 5, spend: true, ask: true },
  apply_meta_ad_recommendation: { tier: 5, spend: true, ask: true },
  // M1: makes a paused copy of a live ad set on Meta (no spend until started); always the owner's call.
  apply_meta_goal_proposal: { tier: 5, spend: true, ask: true },
  undo_meta_ad_change: { tier: 8 },
  // D5 tool: every undo_* is the owner's (tool-tiers spec); found failing on the integration branch by M1.
  undo_product_search_feedback: { tier: 8 },
  // Meta engine (M4): reads are the owner's ads data; runs, settings and decisions move ad money.
  get_meta_engine_report: { tier: 8 },
  list_meta_engine_runs: { tier: 8 },
  get_meta_engine_run: { tier: 8 },
  list_meta_engine_proposals: { tier: 8 },
  get_meta_engine_settings: { tier: 8 },
  run_meta_engine: { tier: 8, ask: true },
  update_meta_engine_settings: { tier: 8, ask: true },
  approve_meta_engine_proposal: { tier: 8, ask: true },
  reject_meta_engine_proposal: { tier: 8, ask: true },
  undo_meta_engine_change: { tier: 8, ask: true },
  reserve_buylead_purchase: { tier: 5, spend: true, ask: true },
  // Prospecting: spends the org's own Apollo / email checker credits.
  start_prospect_list: { tier: 5, spend: true, ask: true },
  check_prospect_emails: { tier: 5, spend: true, ask: true },
  record_buylead_purchase: { tier: 5, spend: true, ask: true },
  create_heygen_video: { tier: 5, spend: true, ask: true },
  // A real person's face and voice on HeyGen: always the owner's call, uses a plan avatar slot.
  create_heygen_digital_twin: { tier: 5, spend: true, ask: true },
  list_heygen_digital_twins: { tier: 0 },
  create_heygen_photo_avatar: { tier: 5, spend: true, ask: true },
  list_heygen_photo_avatars: { tier: 0 },
  // Video Studio: AI video clips are paid per second (Veo, Kling, Runway, ...).
  studio_process_project: { tier: 5, spend: true, ask: true },
  studio_regenerate_broll: { tier: 5, spend: true, ask: true },
  studio_set_background: { tier: 5, spend: true, ask: true },
  // Auto edit: AI edit + new background + render in one confirmed run.
  studio_auto_edit: { tier: 5, spend: true, ask: true },
  studio_generate_broll: { tier: 5, spend: true, ask: true },
  // AI-heavy jobs.
  generate_product_media: { tier: 5, aiCost: true, bulk: true },
  describe_all_products: { tier: 5, aiCost: true, bulk: true },
  start_transcription_backfill: { tier: 5, aiCost: true, bulk: true },

  // ── T6 destructive (plus every `destructive` tool not in T8) ──
  cleanup_org_phone_numbers: { tier: 6 },
  checklist_action: { tier: 6 },
  delete_capture_dataset: { tier: 6 },
  delete_capture_schedule: { tier: 6 },
  // A member's cloned voice goes at ElevenLabs and cannot be brought back: always a person's yes.
  studio_delete_voice: { tier: 6, ask: true },
  // A member's saved avatar (their face) goes with its file: always a person's yes.
  studio_delete_avatar: { tier: 6, ask: true },

  // ── T7 control (plus every other `settings_team` tool) ──
  // Turning scheduled browser jobs on for the org is the owner's call.
  update_capture_schedule_settings: { tier: 7 },
  // Daily task cap / overflow (audit R8) changes who gets every sales task: the owner's call.
  update_task_load_settings: { tier: 7 },
  update_lead_stage: { tier: 7 },
  set_whatsapp_ai_mode: { tier: 7 },
  // Connecting a WhatsApp number is control plane: owner-only Ask, never remembered. The QR links a
  // phone, so it is treated as a secret too.
  create_whatsapp_instance: { tier: 7 },
  connect_meta_cloud_manual: { tier: 7 },
  get_whatsapp_qr: { tier: 7 },
  get_whatsapp_connect_status: { tier: 0 },
  // The setup checklist (Setup page): read-only, no secrets.
  get_setup_checklist: { tier: 0 },
  // Setup helpers (browser-extension Phase 3): reading and starting a run change nothing by
  // themselves; every inner tool (invite, connect, keys) keeps its own tier through the gate, and
  // team steps from an AI become owner holds in the playbook engine.
  list_browser_playbooks: { tier: 0 },
  get_browser_playbook: { tier: 0 },
  start_browser_playbook: { tier: 2 },
  do_browser_playbook_step: { tier: 2 },
  stop_browser_playbook: { tier: 1 },
  set_instagram_ai_mode: { tier: 7 },
  set_messenger_ai_mode: { tier: 7 },
  retag_general_rules: { tier: 7 },
  update_ai_stop_labels: { tier: 7 },
  update_paused_reply_ignore_words: { tier: 7 },
  update_ai_orchestration_settings: { tier: 7 },
  update_ai_tuneup_settings: { tier: 7 },
  update_business_identity: { tier: 7 },
  update_comment_assist_settings: { tier: 7 },
  update_linkedin_outreach_settings: { tier: 7 },
  // Team and plan upgrade (owner decision 2026-11-10): an AI may create members, set roles
  // and pages, and start a plan upgrade, each only as an owner hold. Removing, blocking and
  // suspending people stay T8.
  change_member_role: { tier: 7 },
  invite_team_member: { tier: 7 },
  bulk_add_team_members: { tier: 7, bulk: true },
  update_member: { tier: 7 },
  apply_member_template: { tier: 7 },
  get_billing_plans: { tier: 7 },
  get_landing_proof: { tier: 7 },
  get_site_analytics: { tier: 7 },
  // AI credits (2026-11-11): a credit pack is an owner hold like a plan upgrade.
  create_ai_topup_link: { tier: 7, spend: true, ask: true },
  get_billing_status: { tier: 7 },
  create_billing_payment_link: { tier: 7 },

  // ── T8 never ──
  // Leadhood GST invoices (2026-11-12): billing stays with the owner, AI employees never.
  list_billing_invoices: { tier: 8 },
  get_billing_invoice_pdf: { tier: 8 },
  resend_billing_invoice: { tier: 8 },
  get_billing_details: { tier: 8 },
  update_billing_details: { tier: 8 },
  // Team.
  remove_member: { tier: 8 },
  block_member: { tier: 8 },
  unblock_member: { tier: 8 },
  suspend_user: { tier: 8 },
  update_team_role: { tier: 8 },
  save_team_role: { tier: 8 },
  save_member_template: { tier: 8 },
  reset_member_to_template: { tier: 8 },
  detach_member_template: { tier: 8 },
  set_member_whatsapp_instances: { tier: 8 },
  // Approvals: an employee never decides people's requests or its own work.
  approve_request: { tier: 8 },
  reject_request: { tier: 8 },
  counter_approval_request: { tier: 8 },
  approve_proforma: { tier: 8 },
  approve_buylead_picks: { tier: 8 },
  approve_ops_purchase_order: { tier: 8 },
  social_approve_post: { tier: 8 },
  // Rules: only the owner approves, rejects or rolls back (bot_quality employees only propose).
  approve_ai_rule_review: { tier: 8 },
  reject_ai_rule_review: { tier: 8 },
  rollback_ai_rule_review: { tier: 8 },
  // Governed learning (chat brain v3 P9): the proposer never approves; an AI only proposes (teach_ai).
  approve_learning_candidate: { tier: 8 },
  // F5 new AI setup: making a setup live and the platform default are a person's decision.
  go_live_new_ai_setup: { tier: 8 },
  go_live_ai_briefing_version: { tier: 8 },
  save_ai_briefing_version: { tier: 7 },
  test_ai_briefing_version: { tier: 7 },
  update_new_ai_platform_settings: { tier: 8 },
  reject_learning_candidate: { tier: 8 },
  defer_learning_candidate: { tier: 8 },
  retire_ai_playbook_item: { tier: 8 },
  resolve_learning_conflict: { tier: 8 },
  rollback_agent_version: { tier: 8 },
  set_agent_version_rollout: { tier: 8 },
  promote_agent_version: { tier: 8 },
  update_learning_settings: { tier: 8 },
  // Reflector (chat brain v3 P12): only a person changes when it runs and what it may spend.
  update_reflector_settings: { tier: 8 },
  // Move chooser (chat brain v3 P13): only a person groups alternatives, keeps a winner or changes it.
  update_move_chooser_settings: { tier: 8 },
  group_move_alternatives: { tier: 8 },
  update_move_alternatives: { tier: 8 },
  resume_move_alternative: { tier: 8 },
  promote_move_alternative: { tier: 8 },
  // Paid lesson tests and simulated customers: real AI spend, a person says yes every time.
  start_lesson_regression_probe: { tier: 7, aiCost: true, ask: true },
  run_briefing_improvement: { tier: 7, aiCost: true, ask: true },
  run_sim_persona: { tier: 7, aiCost: true, ask: true },
  decide_vendor_verdict: { tier: 8 },
  release_held_task: { tier: 8 },
  review_enquiry: { tier: 8 },
  sign_commitment: { tier: 8 },
  answer_agent_directive_ask: { tier: 8 },
  decide_ai_tuneup_task: { tier: 8 },
  release_spam_email: { tier: 8 },
  approve_heygen_video_draft: { tier: 8 },
  social_use_review: { tier: 8 },
  social_dismiss_review: { tier: 8 },
  // Delegating to other AI.
  create_agent_directive: { tier: 8 },
  confirm_agent_directive: { tier: 8 },
  run_agent_directive_assign: { tier: 8 },
  run_ai_tuneup_task: { tier: 8 },
  add_agent_memory: { tier: 8 },
  update_agent_memory: { tier: 8 },
  delete_agent_memory: { tier: 8 },
  update_agent_memory_summary: { tier: 8 },
  update_agent_schedule: { tier: 8 },
  update_agent_watch_settings: { tier: 8 },
  // Exfiltration and standing rules.
  create_forwarding_address: { tier: 8 },
  update_forwarding_address: { tier: 8 },
  create_email_address: { tier: 8 },
  update_email_address: { tier: 8 },
  update_connected_app: { tier: 8 },
  social_save_oauth_app: { tier: 8 },
  reregister_whatsapp_webhook: { tier: 8 },
  update_whatsapp_instance: { tier: 8 },
  // Outbound URL fetches from the server (upload_product_media: unless the URL is the org's own media
  // host, which the gate does not check yet, so it is never).
  test_capture_recipe: { tier: 8 },
  propose_capture_repair: { tier: 8 },
  // Fetches sample pages from the server (an outbound URL fetch), like test_capture_recipe.
  // It also writes the recipe with AI, so it spends AI budget.
  propose_capture_recipe: { tier: 8, aiCost: true },
  upload_product_media: { tier: 8 },
  // Sensitive reads.
  get_connected_app: { tier: 8 },
  get_indiamart_connection: { tier: 8 },
  get_webmcp_settings: { tier: 8 },
  get_razorpay_wallet: { tier: 8 },
  get_meta_capi_status: { tier: 8 },
  get_meta_signal_health: { tier: 8 },
  get_lead_meta_signals: { tier: 8 },
  // Creative learning (M3): runs may spend AI budget when the org switched AI tagging / copy on;
  // accepting a proposal and setting a tag are a person's decision.
  run_meta_creative_report: { tier: 8, aiCost: true },
  sync_meta_creatives: { tier: 8, aiCost: true },
  accept_meta_creative_proposal: { tier: 8, ask: true },
  set_meta_creative_tag: { tier: 8, ask: true },
  get_email_dns_records: { tier: 8 },
  inspect_ai_calls: { tier: 8 },
  get_ai_usage_logs: { tier: 8 },
  get_ai_decision_trace: { tier: 8 },
  get_agent_logs: { tier: 8 },
  get_call_recording: { tier: 8 },
  get_ai_model_settings: { tier: 8 },
  // Tools that would act as the sponsor: the employee uses its own wake-ups instead.
  mark_notification_read: { tier: 8 },
  mark_all_notifications_read: { tier: 8 },
  mark_conversation_read: { tier: 8 },
  update_my_agent_settings: { tier: 8 },
  update_quick_notes: { tier: 8 },
  create_personal_reminder: { tier: 8 },
  delete_personal_reminder: { tier: 8 },
  get_my_work: { tier: 8 },
  // The member's own AI Agent (thread, briefing, instruction cards, nudge snooze, asking the boss).
  get_agent_status: { tier: 8 },
  get_agent_briefing: { tier: 8 },
  list_agent_messages: { tier: 8 },
  refresh_agent_morning_edition: { tier: 8 },
  mark_agent_directive_seen: { tier: 8 },
  mark_agent_directive_done: { tier: 8 },
  ask_boss_via_agent: { tier: 8 },
  snooze_agent_nudge: { tier: 8 },
  // A boss's approve / decline of a member's question: a person's decision.
  answer_agent_question: { tier: 8 },
  // Control: AI, WebMCP and module settings, authority, employees, billing, undo/restore, platform.
  update_ai_model_settings: { tier: 8 },
  update_webmcp_settings: { tier: 8 },
  update_org_modules: { tier: 8 },
  get_org_modules: { tier: 8 },
  create_organization: { tier: 8 },
  set_workspace_type: { tier: 8 },
  // Super Admin gate (plan 9.3): never for an AI employee.
  get_super_admin_gate: { tier: 8 },
  update_super_admin_gate: { tier: 8 },
  list_super_admin_gate_audit: { tier: 8 },
  get_super_admin_access: { tier: 8 },
  update_negotiation_authority: { tier: 8 },
  clear_agent_memory: { tier: 8 },
  list_ai_employees: { tier: 8 },
  create_ai_employee: { tier: 8 },
  update_ai_employee: { tier: 8 },
  pause_ai_employee: { tier: 8 },
  delete_ai_employee: { tier: 8 },
  run_ai_employee_duty: { tier: 8 },
  get_ai_employee_thread: { tier: 8 },
  message_ai_employee: { tier: 8 },
  list_ai_employee_reports: { tier: 8 },
  answer_ai_employee_suggestion: { tier: 8 },
  stop_all_ai_employees: { tier: 8 },
  resume_all_ai_employees: { tier: 8 },
  decide_ai_employee_hold: { tier: 8 },
  decide_ai_employee_holds: { tier: 8 },
  update_ai_employee_grants: { tier: 8 },
  revoke_ai_employee_grant: { tier: 8 },
  make_ai_employee_live: { tier: 8 },
  list_ai_employee_journal: { tier: 8 },
  undo_ai_employee_action: { tier: 8 },
  // WS5 v2 human tools: every *_ai_employee* tool and the send guard settings are T8 for an employee.
  list_ai_employee_presets: { tier: 8 },
  preview_ai_employee: { tier: 8 },
  get_ai_employee_grants: { tier: 8 },
  list_ai_employee_holds: { tier: 8 },
  get_ai_employee_hold: { tier: 8 },
  get_ai_employee_probation: { tier: 8 },
  extend_ai_employee_probation: { tier: 8 },
  get_ai_employee_diary: { tier: 8 },
  get_ai_employee_budget: { tier: 8 },
  update_ai_employee_budget: { tier: 8 },
  get_ai_employee_run: { tier: 8 },
  list_ai_employee_wakeups: { tier: 8 },
  cancel_ai_employee_wakeup: { tier: 8 },
  list_ai_employee_memory: { tier: 8 },
  update_ai_employee_memory: { tier: 8 },
  delete_ai_employee_memory: { tier: 8 },
  restore_ai_employee_memory: { tier: 8 },
  trust_ai_employee_memory: { tier: 8 },
  get_ai_send_guard_settings: { tier: 8 },
  update_ai_send_guard_settings: { tier: 8 },
  get_ai_employee_number_health: { tier: 8 },
  resume_ai_employee_number: { tier: 8 },
  list_ai_employee_promotions: { tier: 8 },
  decide_ai_employee_promotion: { tier: 8 },
  get_ai_employee_weekly_sample: { tier: 8 },
  review_ai_employee_sample: { tier: 8 },
  get_ai_employee_daily_digest: { tier: 8 },
  // Settings → AI Employees page reads (MCP coverage, 2026-11-10).
  get_ai_employee: { tier: 8 },
  list_ai_employee_runs: { tier: 8 },
  get_ai_employees_status: { tier: 8 },
  list_ai_employee_summaries: { tier: 8 },
  get_ai_employee_subscription_stats: { tier: 8 },
  // P2 "Wakes up when…" (WS3): what wakes an employee is a human's decision, never its own.
  list_ai_employee_event_types: { tier: 8 },
  list_ai_employee_subscriptions: { tier: 8 },
  save_ai_employee_subscription: { tier: 8 },
  delete_ai_employee_subscription: { tier: 8 },
  test_ai_employee_subscription: { tier: 8 },
  get_ai_employee_subscription_replay: { tier: 8 },
  set_ai_employee_subscription_status: { tier: 8 },
  resume_billing_subscription: { tier: 8 },
  update_billing_plans: { tier: 8 },
  // Platform AI keys, BYOK and credits are Leadhood super-admin settings: never for an AI employee.
  get_ai_platform_settings: { tier: 8 },
  update_ai_platform_models: { tier: 8 },
  update_ai_platform_settings: { tier: 8 },
  update_ai_credit_settings: { tier: 8 },
  copy_ai_settings_to_platform: { tier: 8 },
  list_org_ai_credits: { tier: 8 },
  // Leadhood-internal cost report (super admin / Leadhood owner): never for an AI employee.
  get_onboarding_costs: { tier: 8 },
  get_tenants_usage: { tier: 8 },
  adjust_org_ai_credits: { tier: 8 },
  set_org_byok: { tier: 8 },
  // Live vendor prices (super admin): never for an AI employee.
  get_vendor_prices: { tier: 8 },
  refresh_vendor_prices: { tier: 8 },
  review_vendor_price: { tier: 8 },
  set_razorpay_topup_account: { tier: 8 },
  update_landing_proof_settings: { tier: 8 },
  set_billing_currency: { tier: 8 },
  create_custom_plan_link: { tier: 8 },
  // Developer prod access (platform owner / CTO): never for an AI employee.
  list_developers: { tier: 8 },
  list_tenants: { tier: 8 },
  // Platform Control (super admin): templates, pushes, acting in any org. Never for an AI employee.
  list_template_areas: { tier: 8 },
  list_platform_templates: { tier: 8 },
  get_platform_template: { tier: 8 },
  save_platform_template: { tier: 8 },
  capture_platform_template: { tier: 8 },
  preview_platform_template_push: { tier: 8 },
  push_platform_template: { tier: 8 },
  sync_platform_template: { tier: 8 },
  rollback_platform_template: { tier: 8 },
  detach_platform_template: { tier: 8 },
  archive_platform_template: { tier: 8 },
  run_tool_in_organization: { tier: 8 },
  get_platform_pulse: { tier: 8 },
  // Super Admin: the onboarding flow Veda runs with new businesses. Never for an AI employee.
  get_onboarding_flow: { tier: 8 },
  update_onboarding_flow: { tier: 8 },
  preview_onboarding_flow: { tier: 8, aiCost: true },
  publish_onboarding_flow: { tier: 8 },
  restore_onboarding_flow_version: { tier: 8 },
  save_onboarding_flow_variant: { tier: 8 },
  delete_onboarding_flow_variant: { tier: 8 },
  save_onboarding_flow_experiment: { tier: 8 },
  delete_onboarding_flow_experiment: { tier: 8 },
  get_onboarding_flow_analytics: { tier: 8 },
  export_onboarding_flow: { tier: 8 },
  import_onboarding_flow: { tier: 8 },
  // The workspace's own run of the flow (Veda during setup; owner / admin). Not for an AI employee.
  get_onboarding_flow_run: { tier: 8 },
  answer_onboarding_question: { tier: 8 },
  complete_onboarding_step: { tier: 8 },
  answer_signup_question: { tier: 8 },
  // Super Admin: rewrite existing custom dashboards to live (live-dashboards).
  upgrade_custom_dashboards_live: { tier: 8 },
  check_platform_template_overrides: { tier: 8 },
  list_organization_templates: { tier: 8 },
  list_platform_access_log_all: { tier: 8 },
  // The org's own Leadhood access log: the owner reads it, an AI employee never needs it.
  get_platform_access_log: { tier: 8 },
  list_tenant_requests: { tier: 8 },
  // Support desk (Leadhood workspace owners): never for an AI employee or the support AI.
  get_support_desk: { tier: 8 },
  list_support_escalations: { tier: 8 },
  decide_support_escalation: { tier: 8 },
  ask_support_escalation: { tier: 8 },
  list_support_groups: { tier: 8 },
  update_support_desk_settings: { tier: 8 },
  set_fixbot_control: { tier: 8 },
  update_bot_review_settings: { tier: 8 },
  send_bot_review_test_card: { tier: 8 },
  extend_tenant_trial: { tier: 8 },
  end_tenant_trial: { tier: 8 },
  create_tenant_custom_plan: { tier: 8 },
  close_tenant_request: { tier: 8 },
  update_site_analytics_settings: { tier: 8 },
  contact_ventaiq: { tier: 8 },
  get_sales_funnel_settings: { tier: 8 },
  set_sales_funnel_workspace: { tier: 8 },
  update_signup_watch_settings: { tier: 8 },
  get_signup_trial_settings: { tier: 8 },
  update_signup_trial_settings: { tier: 8 },
  refresh_billing_status: { tier: 8 },
  cancel_billing_subscription: { tier: 8 },
  undo_master_conversion: { tier: 8 },
  undo_setup_change: { tier: 8 },
  undo_chain_change: { tier: 8 },
  // Lead merge (S2): never by an AI employee; a person merges and undoes.
  merge_leads: { tier: 8 },
  undo_lead_merge: { tier: 8 },
  // Product Discovery: taking back a check or a settings save is the owner's call, never an AI Employee's.
  undo_product_search_label: { tier: 8 },
  undo_product_discovery_settings: { tier: 8 },
  undo_flow_blueprint: { tier: 8 },
  undo_agent_action: { tier: 8 },
  undo_buylead_tuning: { tier: 8 },
  restore_product: { tier: 8 },
  restore_ops_form_submission: { tier: 8 },
  restore_custom_dashboard_version: { tier: 8 },
  restore_custom_widget_version: { tier: 8 },
  restore_agent_memory: { tier: 8 },

  // ── Browser hands (WS8; reach AI Employees only after P4) ──
  browser_read_page: { tier: 0, taints: true },
  browser_screenshot: { tier: 0, aiCost: true, taints: true },
  browser_scroll: { tier: 0 },
  browser_wait_for: { tier: 0 },
  browser_open_tab: { tier: 0 },
  // Overlay only (guide-only sites too); "Your turn" card in the side panel.
  browser_highlight: { tier: 0 },
  browser_hand_over: { tier: 0 },
  // T2 on an owner-allowed origin, Ask elsewhere; a submit / send / buy / delete is always Ask.
  browser_click: { tier: 2 },
  browser_type: { tier: 2 },
  browser_select: { tier: 2 },
  browser_run_recipe: { tier: 2, taints: true, bulk: true },
  // Not in extension 1.8.0.
  browser_upload_file: { tier: 4, planned: true },
  // Never for an AI kind; only a saved recipe uses it, on the same site.
  browser_fetch_in_page: { tier: 8, taints: true, planned: true },
  // Browser hands management (no browser_ prefix: they work while the browser is offline).
  list_browser_devices: { tier: 0 },
  get_browser_task: { tier: 0 },
  list_browser_tasks: { tier: 0 },
  get_browser_screenshot: { tier: 0 },
  get_browser_hands_settings: { tier: 0 },
  get_phone_lookup_jobs: { tier: 0 },
  get_browser_hands_status: { tier: 0 },
  stop_browser_task: { tier: 1 },
  pause_phone_lookup: { tier: 1 },
  cancel_phone_lookup: { tier: 1 },
  request_browser_task: { tier: 2 },
  resume_phone_lookup: { tier: 2 },
  start_phone_lookup: { tier: 2, bulk: true },
  // A device revoke and the settings: owner control.
  disconnect_browser_device: { tier: 7 },
  update_browser_hands_settings: { tier: 7 },

  // ── MCP coverage, core CRM modules (audit 2026-11-10) ──
  // Reads.
  get_task_engine_language: { tier: 0 },
  get_task_engine_status: { tier: 0 },
  search_task_engine: { tier: 0 },
  get_task_overview: { tier: 0 },
  get_my_task_access: { tier: 0 },
  get_question_options: { tier: 0 },
  list_lead_linked_forms: { tier: 0 },
  get_product_needs: { tier: 0 },
  social_list_boosts: { tier: 0 },
  get_whatsapp_instance_dependencies: { tier: 0 },
  get_broadcast_delivery: { tier: 0 },
  get_meta_ads_connection: { tier: 0 },
  preview_followup_campaign_query: { tier: 0 },
  test_followup_rule: { tier: 0 },
  get_followup_campaign_queues: { tier: 0 },
  get_command_center: { tier: 0 },
  list_ops_stock_units: { tier: 0 },
  preview_ops_stock_import: { tier: 0 },
  list_ops_worker_log: { tier: 0 },
  list_deleted_ops_forms: { tier: 0 },
  list_ops_lookup_filter_values: { tier: 0 },
  get_my_mailbox: { tier: 0 },
  get_plan_limits: { tier: 0 },
  // The doer's own delegation steps (staff only).
  mark_delegation_done: { tier: 1 },
  ask_delegation_time: { tier: 1 },
  add_delegation_progress: { tier: 1 },
  // Internal work; questions ping members, never customers.
  ask_question: { tier: 2 },
  submit_task_form: { tier: 2 },
  set_task_urgent: { tier: 2, bulk: true },
  reassign_call_recording: { tier: 2 },
  repair_call_recordings: { tier: 2, bulk: true },
  create_ops_stock_unit: { tier: 2 },
  create_ops_stock_receipt_form: { tier: 2 },
  backfill_product_embeddings: { tier: 2, aiCost: true, bulk: true },
  // D0 discovery data repair: re-embedding spends AI money; the AI may never start it on its own.
  start_product_reembed: { tier: 7, aiCost: true, bulk: true, ask: true },
  resume_product_reembed: { tier: 7, aiCost: true, bulk: true, ask: true },
  refresh_social_competitors: { tier: 2 },
  resume_group_action_run: { tier: 2 },
  dismiss_forwarding_confirmation: { tier: 2 },
  remove_colony_contact: { tier: 2 },
  // Customers see it: a status goes to every contact; the backfill plans follow-ups that send.
  publish_status_post_now: { tier: 4 },
  run_followup_open_lead_backfill: { tier: 4, bulk: true },
  sync_meta_catalog: { tier: 4, bulk: true },
  // Stock value (rates) is money.
  record_ops_stock_purchase: { tier: 5 },
  import_ops_stock_lines: { tier: 5, bulk: true },
  retry_product_media_generation: { tier: 5, aiCost: true, bulk: true },
  // Destructive.
  delete_call_recording: { tier: 6 },
  delete_ops_stock_unit: { tier: 6 },
  delete_mailbox_message: { tier: 6 },
  // Control: org setup, channel keys and webhook tokens (like connect_meta_cloud_manual).
  seed_stage_progression_rules: { tier: 7 },
  upload_document_image: { tier: 7 },
  upload_org_logo: { tier: 7 },
  test_meta_ads_connection: { tier: 7 },
  connect_instagram_account: { tier: 7 },
  connect_messenger_page: { tier: 7 },
  generate_instagram_verify_token: { tier: 7 },
  generate_messenger_verify_token: { tier: 7 },
  // Never: a member's app setup (like save_member_template), ad account token, removing a channel
  // or domain.
  save_member_config: { tier: 8 },
  update_meta_ads_connection: { tier: 8 },
  delete_whatsapp_instance: { tier: 8 },
  delete_instagram_instance: { tier: 8 },
  delete_messenger_instance: { tier: 8 },
  delete_email_domain: { tier: 8 },
  // White-label Leadhood domain: changing it is control (T7); taking it away always needs a person's yes.
  set_app_domain: { tier: 7 },
  remove_app_domain: { tier: 7, ask: true },
  // Every undo_* is T8 (an employee never undoes).
  undo_ops_stock_import: { tier: 8 },
  // Agent memory v2 (docs/agent-memory/CONTRACT.md): reads T0, every write T8 (an employee never
  // edits memory through these; its own memory goes through the memory write path).
  search_memory_facts: { tier: 0 },
  get_memory_fact_timeline: { tier: 0 },
  get_memory_settings: { tier: 0 },
  list_memory_blocks: { tier: 0 },
  add_memory_fact: { tier: 8 },
  update_memory_fact: { tier: 8 },
  delete_memory_fact: { tier: 8 },
  restore_memory_fact: { tier: 8 },
  forget_memory_about: { tier: 8 },
  update_memory_settings: { tier: 8 },
  update_memory_block: { tier: 8 },
  // Customer file (chat brain v3 P5): read T0; corrections and the business-fact import are a
  // person's judgement (T8); a buyer-mind refresh spends AI budget.
  get_customer_file: { tier: 0 },
  correct_customer_file_fact: { tier: 8 },
  add_customer_file_fact: { tier: 8 },
  correct_buyer_mind: { tier: 8 },
  refresh_buyer_mind: { tier: 8, aiCost: true },
  import_business_facts: { tier: 8 },
  // Episodes and background thinking (chat brain v3 P7): reads T0; marking a morning entry is a light
  // personal action; settings and builds are the owner's call; a build or re-prepare spends AI budget.
  get_morning_list: { tier: 0 },
  get_lead_episodes: { tier: 0 },
  get_quiet_prep: { tier: 0 },
  find_customers_like_you: { tier: 0 },
  get_episode_settings: { tier: 0 },
  estimate_episode_build: { tier: 0 },
  mark_morning_action: { tier: 1 },
  rebuild_morning_list: { tier: 7 },
  update_episode_settings: { tier: 8 },
  refresh_quiet_prep: { tier: 8, aiCost: true },
  run_episode_build: { tier: 8, aiCost: true },
  // Follow-ups, hand-over, lost reasons, win-back (chat brain v3 P14): reads T0; a lost reason is a light
  // lead edit; approving win-backs reaches customers (always ask); settings and paid previews are the owner's.
  get_followup_v3_settings: { tier: 0 },
  get_handover_summary: { tier: 0 },
  list_lost_reasons: { tier: 0 },
  list_winback_proposals: { tier: 0 },
  set_lead_lost_reason: { tier: 1 },
  record_freight_change: { tier: 7 },
  decide_winback_proposals: { tier: 7, ask: true, bulk: true },
  update_followup_v3_settings: { tier: 8 },
  preview_context_followup: { tier: 8, aiCost: true },
  scan_winback: { tier: 8, aiCost: true },
  // Agent-led onboarding: the owner's own setup chat. Reads T0, writes T8.
  get_onboarding_session: { tier: 0 },
  send_onboarding_message: { tier: 8, aiCost: true },
  update_onboarding_answer: { tier: 8 },
  goto_onboarding_step: { tier: 8 },
  confirm_onboarding_change: { tier: 8 },
  undo_onboarding_change: { tier: 8 },
  // Trading desk part B (CONTRACT.md). Reads carry vendor/customer text (deal requirement, approval lines).
  list_trade_approvals: { tier: 0, taints: true },
  get_trader_today: { tier: 0, taints: true },
  get_deal_pnl: { tier: 0 },
  get_rate_index: { tier: 0 },
  request_trade_approval: { tier: 2 },
  // Messages a vendor / transporter / customer through the trading send path.
  reconfirm_vendor: { tier: 3 },
  update_trade_shipment: { tier: 3 },
  // PI + payment link to the customer: money.
  close_deal: { tier: 5 },
  // What the bot may say to customers (approved Stone Gyaan) is the owner's call.
  upsert_material_knowledge: { tier: 7 },
  // Owner decisions stay with the owner.
  decide_trade_approval: { tier: 8 },
};
