import { MCP_TOOLS } from '../../mcp/mcp-tools.catalog.js';
import { BROWSER_TOOLS, type Tier } from '../contracts.js';
import { TIER_OVERRIDES } from './tier-overrides.js';
import { TOOL_TIERS } from './tool-tiers.js';
import { tierBump, toolTier, toolTierInfo } from './tiers.js';

/**
 * The tier table assertion (plan §3, §5 "Hard denies: the tier map matches §3"). Every MCP tool has a
 * tier, and each tool the plan names resolves to the plan's tier.
 */
describe('AI Employees v2 tool tiers', () => {
  it('tiers every MCP tool (an untiered tool would be denied)', () => {
    const missing = MCP_TOOLS.map((t) => t.name).filter((n) => !TOOL_TIERS[n]);
    expect(missing).toEqual([]);
  });

  it('has no stale rows: every entry is an MCP tool or a planned one', () => {
    const live = new Set(MCP_TOOLS.map((t) => t.name));
    const stale = Object.keys(TOOL_TIERS).filter(
      (n) => !live.has(n) && !TIER_OVERRIDES[n]?.planned,
    );
    expect(stale).toEqual([]);
  });

  it('matches the generated table to tier-overrides.ts (run check-employee-tiers --write)', () => {
    for (const [name, o] of Object.entries(TIER_OVERRIDES)) {
      expect([name, TOOL_TIERS[name]?.[0]]).toEqual([name, o.tier]);
    }
  });

  const PLAN: Record<Tier, string[]> = {
    0: [
      'export_vendors',
      'export_ops_form_csv',
      'get_packing_csv',
      'draft_lead_reply',
      'coach_lead',
      'assist_lead',
      'ai_filter_leads',
      'generate_business_rule',
      'refine_ai_rule',
      'generate_broadcast_variants',
      'draft_social_post_ai',
      'extract_capture_page',
      'browser_read_page',
      'browser_screenshot',
      'browser_scroll',
      'browser_wait_for',
      'browser_open_tab',
    ],
    1: [
      'add_lead_note',
      'create_task',
      'update_task',
      'change_task_due',
      'set_lead_field_values',
      'update_lead_ai_facts',
      'snooze_followup',
      'schedule_my_wakeup',
      'cancel_my_wakeup',
      // Owner decision 2026-11-11 (bot quality audit): the mistake log moved T8 → T1.
      'log_ai_mistake',
      'update_ai_mistake',
    ],
    2: [
      // Owner decision 2026-11-11: a rule proposal is T2 (was T7), capped at Suggest by the gate.
      'create_ai_rule_review',
      'check_rule_watch',
      'assign_lead',
      'update_lead',
      'submit_ops_form',
      'create_product',
      'update_product',
      'bulk_reassign_leads',
      'import_leads',
      'fix_chain_health',
      'rewrite_task_briefs',
      'apply_master_conversion',
      'bulk_vendor_action',
      'go_live_apply',
      'tag_not_on_whatsapp',
      'take_open_into_planning',
      'remind_overdue',
      'browser_click',
      'browser_type',
      'browser_select',
      'browser_run_recipe',
      'import_capture_dataset',
    ],
    3: [
      'send_message',
      'send_whatsapp_template',
      'send_proforma',
      'send_product_message',
      'send_marketing_material',
      'send_email',
      'send_mailbox_email',
      'reply_social_comment',
      'force_followup',
      'retry_failed_message',
      'send_vendor_outreach_request',
      'run_agent_autopilot_item',
      'create_followup',
      'update_followup',
      'press_action_button',
      'pause_ai',
      'resume_ai',
      'set_lead_ai_status',
    ],
    4: [
      'broadcast_template',
      'create_broadcast',
      'start_broadcast',
      'resume_broadcast',
      'retry_broadcast_failed',
      'kickoff_followup_campaign',
      'create_followup_campaign',
      'bulk_nudge_cold_leads',
      'resume_ai_provider_waiting',
      'backfill_social_comments',
      'create_catalog',
      'update_catalog',
    ],
    5: [
      'create_proforma',
      'update_proforma',
      'generate_proforma',
      'add_proforma_payment',
      'draft_lead_quote',
      'create_pricing_rule',
      'update_pricing_rule',
      'set_hsn_rate',
      'submit_enquiry_market_quote',
      'add_vendor_offering',
      'update_vendor_offering',
      'social_boost_post',
      'reserve_buylead_purchase',
      'record_buylead_purchase',
      'create_heygen_video',
      'generate_product_media',
      'describe_all_products',
      'start_transcription_backfill',
    ],
    6: ['cleanup_org_phone_numbers', 'checklist_action'],
    7: [
      'update_lead_stage',
      'set_whatsapp_ai_mode',
      'set_instagram_ai_mode',
      'set_messenger_ai_mode',
      'retag_general_rules',
      'update_ai_stop_labels',
      'update_paused_reply_ignore_words',
      'update_ai_orchestration_settings',
      'update_ai_tuneup_settings',
      'update_business_identity',
      'change_member_role',
      'invite_team_member',
      'update_member',
      'apply_member_template',
      'get_billing_plans',
      'get_billing_status',
      'create_billing_payment_link',
    ],
    8: [
      // team
      'remove_member',
      'block_member',
      'unblock_member',
      'suspend_user',
      'update_team_role',
      'save_team_role',
      'save_member_template',
      'reset_member_to_template',
      'detach_member_template',
      'set_member_whatsapp_instances',
      // approvals
      'approve_request',
      'reject_request',
      'counter_approval_request',
      'approve_proforma',
      'approve_buylead_picks',
      'approve_ops_purchase_order',
      'social_approve_post',
      'approve_ai_rule_review',
      'reject_ai_rule_review',
      'rollback_ai_rule_review',
      'decide_vendor_verdict',
      'release_held_task',
      'review_enquiry',
      'sign_commitment',
      'answer_agent_directive_ask',
      'decide_ai_tuneup_task',
      'release_spam_email',
      'approve_heygen_video_draft',
      'social_use_review',
      'social_dismiss_review',
      // delegating to other AI
      'create_agent_directive',
      'confirm_agent_directive',
      'run_agent_directive_assign',
      'run_ai_tuneup_task',
      'add_agent_memory',
      'update_agent_memory',
      'delete_agent_memory',
      'update_agent_memory_summary',
      'update_agent_schedule',
      'update_agent_watch_settings',
      // exfiltration and standing rules
      'create_forwarding_address',
      'update_forwarding_address',
      'create_email_address',
      'update_email_address',
      'update_connected_app',
      'social_save_oauth_app',
      'reregister_whatsapp_webhook',
      'update_whatsapp_instance',
      // outbound URL fetches
      'test_capture_recipe',
      'propose_capture_repair',
      'upload_product_media',
      'browser_fetch_in_page',
      // sensitive reads
      'get_connected_app',
      'get_indiamart_connection',
      'get_webmcp_settings',
      'get_razorpay_wallet',
      'get_meta_capi_status',
      'get_email_dns_records',
      'inspect_ai_calls',
      'get_ai_usage_logs',
      'get_ai_decision_trace',
      'get_agent_logs',
      'get_call_recording',
      'get_ai_model_settings',
      // acting as the sponsor
      'mark_notification_read',
      'mark_all_notifications_read',
      'mark_conversation_read',
      'update_my_agent_settings',
      'update_quick_notes',
      'create_personal_reminder',
      'delete_personal_reminder',
      'get_my_work',
      // control
      'update_ai_model_settings',
      'update_webmcp_settings',
      'update_org_modules',
      'update_negotiation_authority',
      'clear_agent_memory',
      'stop_all_ai_employees',
    ],
  };

  for (const [tier, tools] of Object.entries(PLAN)) {
    it(`puts the plan's T${tier} tools at T${tier}`, () => {
      const wrong = tools
        .filter((t) => toolTier(t) !== Number(tier))
        .map((t) => `${t}=${toolTier(t)}`);
      expect(wrong).toEqual([]);
    });
  }

  // Owner decision 2026-11-10: starting a plan upgrade is an owner hold (T7), not T8.
  const PLAN_UPGRADE = [
    'get_billing_plans',
    'get_billing_status',
    'create_billing_payment_link',
  ];

  it('denies every *_ai_employee*, undo_*, restore_*, billing and platform tool (T8), except the plan upgrade (T7)', () => {
    const names = Object.keys(TOOL_TIERS).filter((n) =>
      /_ai_employee|^undo_|^restore_|billing|^create_organization$|^set_workspace_type$/.test(
        n,
      ),
    );
    expect(names.length).toBeGreaterThan(20);
    expect(
      names.filter((n) => !PLAN_UPGRADE.includes(n) && toolTier(n) !== 8),
    ).toEqual([]);
    expect(PLAN_UPGRADE.map((n) => toolTier(n))).toEqual([7, 7, 7]);
  });

  it('tiers every browser tool, with page reads tainting', () => {
    for (const t of BROWSER_TOOLS) expect(toolTierInfo(t)).not.toBeNull();
    expect(toolTierInfo('browser_read_page')?.taints).toBe(true);
    expect(toolTierInfo('browser_screenshot')?.taints).toBe(true);
    expect(toolTierInfo('browser_fetch_in_page')?.tier).toBe(8);
  });

  it('flags exports and real spend as always Ask, AI-cost reads as aiCost', () => {
    expect(toolTierInfo('export_vendors')?.ask).toBe(true);
    expect(toolTierInfo('social_boost_post')).toMatchObject({
      tier: 5,
      spend: true,
      ask: true,
    });
    expect(toolTierInfo('draft_lead_reply')).toMatchObject({
      tier: 0,
      aiCost: true,
    });
  });

  it('keeps every rule decision owner-only (T8) and the bot audit reads at T0', () => {
    for (const t of ['approve_ai_rule_review', 'reject_ai_rule_review', 'rollback_ai_rule_review'])
      expect([t, toolTier(t)]).toEqual([t, 8]);
    for (const t of [
      'list_ai_reply_samples',
      'get_messages',
      'search_products',
      'list_ai_mistakes',
      'get_ai_mistake_clusters',
      'list_ai_behavior_rules',
      'check_rule_conflicts',
      'list_ai_rule_reviews',
      'get_rule_effect',
      'list_tasks',
    ])
      expect([t, toolTier(t)]).toEqual([t, 0]);
  });

  it('gives untiered names no tier (denied by the gate)', () => {
    expect(toolTierInfo('not_a_tool')).toBeNull();
    expect(toolTierInfo('constructor')).toBeNull();
    expect(toolTierInfo('__proto__')).toBeNull();
  });

  describe('tierBump', () => {
    it('raises a product price edit to T5 and leaves a plain edit at T2', () => {
      expect(
        tierBump('update_product', { productId: 'p', price: 120 }, 2).tier,
      ).toBe(5);
      expect(
        tierBump('update_product', { productId: 'p', name: 'Marble' }, 2).tier,
      ).toBe(2);
    });
    it('raises a contact edit on a lead to T6 with a diff reason', () => {
      const out = tierBump(
        'update_lead',
        { leadId: 'l', phone: '9811111111' },
        2,
      );
      expect(out.tier).toBe(6);
      expect(out.reason?.kind).toBe('hold.contact_edit');
      expect(
        tierBump('update_lead', { leadId: 'l', stageId: 's' }, 2).tier,
      ).toBe(2);
    });
    it('raises a customer send to more than one person to T4', () => {
      expect(tierBump('send_message', { leadIds: ['a', 'b'] }, 3).tier).toBe(4);
      expect(tierBump('send_message', { conversationId: 'c' }, 3).tier).toBe(3);
    });
    it('never lowers a tier', () => {
      expect(tierBump('delete_lead', {}, 6).tier).toBe(6);
    });
  });
});
