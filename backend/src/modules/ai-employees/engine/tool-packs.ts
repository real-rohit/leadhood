import { BROWSER_TOOLS } from '../contracts.js';
import { SKILL_ROLE_KEYS, SKILL_ROLE_PACKS } from './skill-roles.js';

/**
 * Small, on-topic tool packs per role (plan §1 "Cheap", §8 D16): the model only sees these. The
 * WS1 gate still decides every call by tier and grant; a tool missing here is simply not offered.
 */
const READS = ['get_lead', 'search_leads', 'get_lead_timeline', 'list_tasks', 'get_task_board', 'get_team_work', 'list_followups', 'get_followup_buckets', 'get_team_activity'];
const NOTES_TASKS = ['add_lead_note', 'create_task', 'update_task', 'change_task_due', 'set_lead_field_values', 'snooze_followup'];
const INTERNAL = ['assign_lead', 'update_lead', 'remind_overdue'];

export const TOOL_PACKS: Record<string, readonly string[]> = {
  sales_supervisor: [...READS, ...NOTES_TASKS, ...INTERNAL, 'get_team_performance', 'get_agent_reports_summary'],
  followup_desk: [...READS, ...NOTES_TASKS, 'create_followup', 'update_followup', 'get_cold_leads'],
  quality_auditor: [...READS, 'add_lead_note', 'create_task', 'get_calls_list', 'get_call_recordings_report', 'list_ai_reply_samples'],
  order_desk: [...READS, ...NOTES_TASKS, 'list_proformas', 'get_proforma', 'prefill_proforma', 'get_production_board'],
  blank: [...READS, ...NOTES_TASKS],
  /**
   * Audits the AI bot's customer replies (Bot Auditor / Bot Fixer / Fix Verifier): reads of reply
   * samples, chats, products, mistakes, rules and rule effects; writes only its mistake log, tasks
   * and rule proposals (T2, Suggest: the owner decides). check_rule_watch stays T2 (it marks
   * mistakes fixed and can queue a proposal, so it is not a read). No customer tool at all.
   */
  bot_quality: [
    'list_ai_reply_samples',
    'get_messages',
    'search_products',
    'list_categories',
    'list_ai_mistakes',
    'get_ai_mistake_clusters',
    'list_ai_behavior_rules',
    'check_rule_conflicts',
    'list_ai_rule_reviews',
    'list_rule_watches',
    'get_rule_effect',
    'get_rule_replay',
    'list_tasks',
    'log_ai_mistake',
    'update_ai_mistake',
    'create_task',
    'create_ai_rule_review',
    'check_rule_watch',
  ],
  /**
   * Keeps the vendor library clean and filter-ready (Vendor Manager): reads vendors, photos and
   * categories; fixes a vendor's city / kind / company (update_vendor), links photos to the right
   * product, makes missing product categories, re-runs the AI profiler and tags the vendor's lead.
   * All T0–T2. No customer or vendor message, no delete / merge / not-vendor decision (those stay
   * with the owner), no bulk tool. Offering edits (add / update_vendor_offering) are T5 and not here.
   */
  vendor_manager: [
    'list_vendors',
    'get_vendor',
    'get_vendor_for_lead',
    'get_vendor_stats',
    'list_vendor_filters',
    'list_vendor_categories',
    'list_vendor_photos',
    'list_vendor_duplicates',
    'review_vendor_verdicts',
    'list_categories',
    'get_lead',
    'search_leads',
    'list_tasks',
    'update_vendor',
    'update_vendor_photo',
    'reprofile_vendor',
    'check_vendor',
    'create_category',
    'update_lead',
    'set_lead_field_values',
    'add_lead_note',
    'create_task',
  ],
  /**
   * Forms & groups desk: reads the WhatsApp groups and turns messages into form entries, and keeps
   * forms set up for AI. Reads cost nothing; saving entries is T2 (preview first). Paid modes of
   * these tools work only when the owner turned the switch on (Operations AI settings).
   */
  ops_forms_desk: [
    'get_forms_ai_guide',
    'list_whatsapp_groups',
    'get_whatsapp_groups_digest',
    'get_whatsapp_group_messages',
    'get_whatsapp_group_message_images',
    'save_group_photo_text',
    'list_ops_forms',
    'describe_form_for_ai',
    'check_form_setup',
    'pick_form_for_message',
    'parse_form_values',
    'messages_to_form_entries',
    'list_tasks',
    'create_task',
  ],
  /** WS8 side-panel runs (kind `extension`): the person's browser hands, capture saves, help. */
  /** Superpower roles built on existing tools (skill-roles.ts). */
  ...SKILL_ROLE_PACKS,
  browser_panel: [...BROWSER_TOOLS, 'save_capture_rows', 'save_capture_detail', 'list_capture_sources', 'extract_capture_page', 'raise_help_slip'],
};

/** Template of the hidden per-person employee behind the side panel. */
export const BROWSER_PANEL_TEMPLATE = 'browser_panel';
export const isPanelEmployee = (e: { template?: string | null }) => e.template === BROWSER_PANEL_TEMPLATE;

/** Packs an owner may pick per employee (`ai_employees.tools.pack`); the panel pack is internal. */
export const TOOL_PACK_KEYS = ['sales_supervisor', 'followup_desk', 'quality_auditor', 'order_desk', 'blank', 'bot_quality', 'vendor_manager', 'ops_forms_desk', ...SKILL_ROLE_KEYS] as const;
export type ToolPackKey = (typeof TOOL_PACK_KEYS)[number];
export const isToolPackKey = (v: unknown): v is ToolPackKey => typeof v === 'string' && (TOOL_PACK_KEYS as readonly string[]).includes(v);

/** The pack for an employee: the one picked for it (`tools.pack`), else its role (`template`), else blank. */
export function toolPackFor(employee: { template?: string | null; tools?: { pack?: string | null } | null }): readonly string[] {
  const picked = employee.tools?.pack;
  if (isToolPackKey(picked)) return TOOL_PACKS[picked];
  return TOOL_PACKS[employee.template ?? ''] ?? TOOL_PACKS.blank;
}
