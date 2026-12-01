/**
 * "Superpower" roles (research 2026-11-18, side-session notes aie-research.md): ready AI employees
 * built only on tools Leadhood already has, so they need no new paid account. Each role = a tool pack
 * (what the model is offered) + a hire template (name, job, duties). The policy gate still decides
 * every call by tier and grant: customer messages and money writes wait for the owner unless granted.
 *
 * Kept apart from tool-packs.ts / assistant-employees.util.ts so those stay small; both spread these in.
 */
import type {
  AiEmployeeAvatar,
  AiEmployeeDuty,
  AiEmployeeDutyKind,
} from '../../../core/database/schema/ai_employees.js';

export const SKILL_ROLE_KEYS = [
  'collections_desk',
  'lead_intake',
  'purchase_desk',
  'reputation_desk',
] as const;
export type SkillRoleKey = (typeof SKILL_ROLE_KEYS)[number];

const LEAD_READS = [
  'get_lead',
  'search_leads',
  'get_lead_timeline',
  'list_tasks',
  'list_followups',
];
const NOTE_TASK = [
  'add_lead_note',
  'create_task',
  'update_task',
  'create_followup',
];

export const SKILL_ROLE_PACKS: Record<SkillRoleKey, readonly string[]> = {
  /** Money owed on accepted proformas: find it, draft the reminder (UPI link), record what comes in. */
  collections_desk: [
    ...LEAD_READS,
    ...NOTE_TASK,
    'get_payment_dues',
    'draft_payment_reminder',
    'check_gstin',
    'list_proformas',
    'get_proforma',
    'get_proforma_report',
    'get_messages',
    'send_message',
    'add_proforma_payment',
  ],
  /** New enquiries from IndiaMART, BuyLeads and Meta lead forms: pull, score, assign, first reply fast. */
  lead_intake: [
    ...LEAD_READS,
    ...NOTE_TASK,
    'get_indiamart_connection',
    'get_indiamart_pull_details',
    'list_indiamart_leads',
    'pull_indiamart_leads',
    'get_buylead_settings',
    'list_buylead_queue',
    'list_buylead_decisions',
    'evaluate_buyleads',
    'get_buylead_roi',
    'get_meta_lead_forms',
    'list_meta_lead_forms',
    'import_meta_form_leads',
    'get_ad_speed_to_lead',
    'list_enquiries',
    'review_enquiry',
    'get_lead_next_move',
    'draft_lead_reply',
    'assign_lead',
  ],
  /** Stock that runs low: reorder list, supplier prices, draft purchase orders for the owner. */
  purchase_desk: [
    'list_tasks',
    ...NOTE_TASK.filter(
      (t) => t !== 'add_lead_note' && t !== 'create_followup',
    ),
    'get_ops_stock_overview',
    'list_ops_stock_items',
    'list_ops_low_stock',
    'list_ops_reorder_suggestions',
    'get_free_stock',
    'list_ops_purchase_orders',
    'create_ops_purchase_order',
    'find_suppliers_for_product',
    'list_vendor_quotes',
    'rank_vendors_for_item',
    'list_vendors',
    'get_vendor',
    'search_products',
  ],
  /** Comments, reviews and testimonials: reply drafts, review requests, proof for the website. */
  reputation_desk: [
    'get_lead',
    'search_leads',
    'list_tasks',
    'create_task',
    'add_lead_note',
    'list_social_comments',
    'draft_social_comment_reply',
    'reply_social_comment',
    'social_list_review_requests',
    'social_use_review',
    'social_dismiss_review',
    'list_testimonials',
    'create_testimonial',
    'get_social_insights',
  ],
};

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const duty = (
  id: string,
  kind: AiEmployeeDutyKind,
  at: string,
  text: string | null = null,
  days = DAYS,
): AiEmployeeDuty => ({ id, kind, at, days: [...days], on: true, text });

export type SkillRoleTemplate = {
  name: string;
  title: string;
  avatar: AiEmployeeAvatar;
  job: string;
  duties: AiEmployeeDuty[];
};

/** Hire templates (English; the owner edits name / job / duties after hiring). */
export const SKILL_ROLE_TEMPLATES: Record<SkillRoleKey, SkillRoleTemplate> = {
  collections_desk: {
    name: 'Anaya',
    title: 'Payment Collector',
    avatar: { icon: 'star', color: 'success' },
    job: 'You collect money customers owe. Use get_payment_dues to find accepted proformas with a balance, oldest first. For each one, draft_payment_reminder (gentle first, firm after 30 days) and put the reminder in front of the owner, or send it with send_message when you are allowed to. Never promise discounts or new dates. When a customer says they paid, ask for the UTR and record it with add_proforma_payment only when the owner confirms. Each evening tell the owner what is owed by age, what was collected and who promised to pay when.',
    duties: [
      duty(
        'dues',
        'task',
        '11:00',
        'Run get_payment_dues. For every due older than 7 days with no reminder in the last 3 days, draft_payment_reminder and send it (or hold it for the owner). Add a lead note with what you asked for.',
      ),
      duty(
        'quotes',
        'task',
        '16:00',
        'From get_payment_dues `waiting`: quotes sent more than 3 days ago and not accepted. Create a follow-up for the lead owner with the PI number and amount.',
      ),
      duty('report', 'report', '18:30'),
    ],
  },
  lead_intake: {
    name: 'Vihaan',
    title: 'Lead Intake Desk',
    avatar: { icon: 'search', color: 'info' },
    job: 'You make sure no new enquiry waits. Pull IndiaMART leads and Meta lead form leads, check the BuyLead queue, and for every new lead: check it is real (not spam or a supplier), note what they want, assign it to the right member and line up the first reply with draft_lead_reply. Watch speed to lead with get_ad_speed_to_lead and tell the owner which leads waited too long. Facts only, with the lead named.',
    duties: [
      duty(
        'pull-am',
        'task',
        '10:00',
        'Pull new IndiaMART leads (pull_indiamart_leads) and Meta form leads (import_meta_form_leads). For every lead with no owner, assign it and create a follow-up for today with a short subject.',
      ),
      duty(
        'pull-pm',
        'task',
        '15:00',
        'Check list_buylead_queue and evaluate new BuyLeads. Pull IndiaMART again. Any lead older than 2 hours with no reply: create a task for its owner.',
      ),
      duty('report', 'report', '18:30'),
    ],
  },
  purchase_desk: {
    name: 'Arjun',
    title: 'Purchase & Stock Desk',
    avatar: { icon: 'clipboard', color: 'warning' },
    job: 'You keep raw material and stock from running out. Each morning read low stock and reorder suggestions, compare supplier prices you already have, and draft purchase orders for the owner to approve. You never confirm or pay a purchase order yourself. Tell the owner what is short, what you drafted and which supplier is cheapest.',
    duties: [
      duty(
        'stock',
        'task',
        '09:30',
        'Run list_ops_low_stock and list_ops_reorder_suggestions. For each item, look up rank_vendors_for_item / list_vendor_quotes / find_suppliers_for_product and draft a purchase order with create_ops_purchase_order (the owner approves).',
      ),
      duty('report', 'report', '18:00'),
    ],
  },
  reputation_desk: {
    name: 'Kiara',
    title: 'Reputation Desk',
    avatar: { icon: 'star', color: 'accent' },
    job: 'You look after what customers say in public. Reply to comments with draft_social_comment_reply (questions, price asks and complaints first), turn happy customers into review requests and testimonials, and flag complaints to the owner the same day. Never argue in public and never share prices you are not sure of.',
    duties: [
      duty(
        'comments',
        'task',
        '12:00',
        'Read new social comments. Draft a reply for each question or complaint; for complaints also create a task for the owner. Mark spam with a note.',
      ),
      duty(
        'reviews',
        'task',
        '17:00',
        'Check social_list_review_requests and list_testimonials. Use good new reviews as testimonials; list customers who were happy this week so the owner can ask them for a review.',
        ['mon', 'thu'],
      ),
      duty('report', 'report', '18:30'),
    ],
  },
};

export const isSkillRoleKey = (v: unknown): v is SkillRoleKey =>
  typeof v === 'string' && (SKILL_ROLE_KEYS as readonly string[]).includes(v);
