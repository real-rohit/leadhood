/**
 * "What should Leadhood do for you?": the features screen of the sign-up pop-up (after the business
 * questions) and the few setup questions of each feature, with industry-wise defaults. Extends
 * signup-brief-questions.ts (same BriefQuestion shape; schema in the onb-p1 note for the mobile app).
 * The AI Bot asks nothing more here: the business questions already cover prices, repeated questions,
 * objections, lead questions, hand-over and hours. Marketing only records interest.
 * Every text is an i18n key in i18n/app/onboardingFeatures.ts. Generated once from the reference design.
 */
import type { AppKey } from '@/i18n/app';
import type { BriefIndustry, BriefQuestion } from './signup-brief-questions';

export type FeatureId = 'bot' | 'leads' | 'quotes' | 'work' | 'marketing';
export type FeatureTile = { id: FeatureId; icon: string; title: AppKey; desc: AppKey; examples: AppKey[] };

export const FEATURES = [
  {
    "id": "bot",
    "icon": "🤖",
    "title": "onboardingFeatures.feat.bot.title",
    "desc": "onboardingFeatures.feat.bot.desc",
    "examples": [
      "onboardingFeatures.feat.bot.ex0",
      "onboardingFeatures.feat.bot.ex1",
      "onboardingFeatures.feat.bot.ex2"
    ]
  },
  {
    "id": "leads",
    "icon": "📇",
    "title": "onboardingFeatures.feat.leads.title",
    "desc": "onboardingFeatures.feat.leads.desc",
    "examples": [
      "onboardingFeatures.feat.leads.ex0",
      "onboardingFeatures.feat.leads.ex1",
      "onboardingFeatures.feat.leads.ex2"
    ]
  },
  {
    "id": "quotes",
    "icon": "🧾",
    "title": "onboardingFeatures.feat.quotes.title",
    "desc": "onboardingFeatures.feat.quotes.desc",
    "examples": [
      "onboardingFeatures.feat.quotes.ex0",
      "onboardingFeatures.feat.quotes.ex1",
      "onboardingFeatures.feat.quotes.ex2"
    ]
  },
  {
    "id": "work",
    "icon": "🏭",
    "title": "onboardingFeatures.feat.work.title",
    "desc": "onboardingFeatures.feat.work.desc",
    "examples": [
      "onboardingFeatures.feat.work.ex0",
      "onboardingFeatures.feat.work.ex1",
      "onboardingFeatures.feat.work.ex2"
    ]
  },
  {
    "id": "marketing",
    "icon": "📣",
    "title": "onboardingFeatures.feat.marketing.title",
    "desc": "onboardingFeatures.feat.marketing.desc",
    "examples": [
      "onboardingFeatures.feat.marketing.ex0",
      "onboardingFeatures.feat.marketing.ex1",
      "onboardingFeatures.feat.marketing.ex2"
    ]
  }
] as unknown as FeatureTile[];

/** Ticked by default: AI Bot and Leads & follow-up. */
export const DEFAULT_FEATURES: number[] = [0, 1];

export const FEATURE_UI = {
  "title": "onboardingFeatures.ui.title",
  "hint": "onboardingFeatures.ui.hint",
  "examples": "onboardingFeatures.ui.examples",
  "hideExamples": "onboardingFeatures.ui.hideExamples",
  "pickOrder": "onboardingFeatures.ui.pickOrder",
  "extraSteps": "onboardingFeatures.ui.extraSteps",
  "secFeatures": "onboardingFeatures.ui.secFeatures",
  "secLeads": "onboardingFeatures.ui.secLeads",
  "secQuotes": "onboardingFeatures.ui.secQuotes",
  "secWork": "onboardingFeatures.ui.secWork",
  "marketingNote": "onboardingFeatures.ui.marketingNote",
  "workTitle": "onboardingFeatures.ui.workTitle",
  "workText": "onboardingFeatures.ui.workText",
  "workYes": "onboardingFeatures.ui.workYes",
  "workLater": "onboardingFeatures.ui.workLater",
  "workDone": "onboardingFeatures.ui.workDone",
  "workLaterNote": "onboardingFeatures.ui.workLaterNote",
  "oneFeature": "onboardingFeatures.ui.oneFeature"
} as unknown as Record<'title' | 'hint' | 'examples' | 'hideExamples' | 'pickOrder' | 'extraSteps' | 'secFeatures' | 'secLeads' | 'secQuotes' | 'secWork' | 'marketingNote' | 'workTitle' | 'workText' | 'workYes' | 'workLater' | 'workDone' | 'workLaterNote' | 'oneFeature', AppKey>;

export const FEATURES_QUESTION: BriefQuestion = {
  id: 'features',
  kind: 'features',
  sec: FEATURE_UI.secFeatures,
  q: FEATURE_UI.title,
  h: FEATURE_UI.hint,
  required: true,
  def: DEFAULT_FEATURES,
};

/** Lead stages by industry (in order; the last is "Lost"). */
export const LEAD_STAGES = {
  "trading": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.rate_sent",
    "onboardingFeatures.opt.negotiation",
    "onboardingFeatures.opt.order_confirmed",
    "onboardingFeatures.opt.lost"
  ],
  "manufacturing": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.details_drawing_received",
    "onboardingFeatures.opt.quote_sent",
    "onboardingFeatures.opt.sample_sent",
    "onboardingFeatures.opt.order_confirmed",
    "onboardingFeatures.opt.lost"
  ],
  "retail": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.price_shared",
    "onboardingFeatures.opt.shop_visit_planned",
    "onboardingFeatures.opt.purchased",
    "onboardingFeatures.opt.lost"
  ],
  "services": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.quote_shared",
    "onboardingFeatures.opt.booked",
    "onboardingFeatures.opt.job_done",
    "onboardingFeatures.opt.lost"
  ],
  "hospitality": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.options_sent",
    "onboardingFeatures.opt.advance_pending",
    "onboardingFeatures.opt.booked",
    "onboardingFeatures.opt.lost"
  ],
  "insurance": [
    "onboardingFeatures.opt.new_lead",
    "onboardingFeatures.opt.needs_collected",
    "onboardingFeatures.opt.quote_sent",
    "onboardingFeatures.opt.documents_pending",
    "onboardingFeatures.opt.policy_issued",
    "onboardingFeatures.opt.lost"
  ],
  "realestate": [
    "onboardingFeatures.opt.new_lead",
    "onboardingFeatures.opt.site_visit_booked",
    "onboardingFeatures.opt.visited",
    "onboardingFeatures.opt.negotiation",
    "onboardingFeatures.opt.booked_token",
    "onboardingFeatures.opt.lost"
  ],
  "health": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.appointment_booked",
    "onboardingFeatures.opt.visited",
    "onboardingFeatures.opt.follow_up_due",
    "onboardingFeatures.opt.lost"
  ],
  "education": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.demo_booked",
    "onboardingFeatures.opt.demo_attended",
    "onboardingFeatures.opt.admission_done",
    "onboardingFeatures.opt.lost"
  ],
  "other": [
    "onboardingFeatures.opt.new_enquiry",
    "onboardingFeatures.opt.quote_sent",
    "onboardingFeatures.opt.won",
    "onboardingFeatures.opt.lost"
  ]
} as unknown as Record<BriefIndustry, AppKey[]>;
/** Work steps by industry (in order). */
export const WORK_STEPS = {
  "trading": [
    "onboardingFeatures.opt.order_received",
    "onboardingFeatures.opt.rate_confirmed",
    "onboardingFeatures.opt.stock_check",
    "onboardingFeatures.opt.godown_loading",
    "onboardingFeatures.opt.dispatch",
    "onboardingFeatures.opt.delivered",
    "onboardingFeatures.opt.payment_collected"
  ],
  "manufacturing": [
    "onboardingFeatures.opt.order_received",
    "onboardingFeatures.opt.design_approval",
    "onboardingFeatures.opt.raw_material",
    "onboardingFeatures.opt.cutting",
    "onboardingFeatures.opt.machining_processing",
    "onboardingFeatures.opt.polishing_finishing",
    "onboardingFeatures.opt.quality_check",
    "onboardingFeatures.opt.packing",
    "onboardingFeatures.opt.dispatch",
    "onboardingFeatures.opt.payment"
  ],
  "retail": [
    "onboardingFeatures.opt.enquiry",
    "onboardingFeatures.opt.shop_visit",
    "onboardingFeatures.opt.billing",
    "onboardingFeatures.opt.home_delivery",
    "onboardingFeatures.opt.installation",
    "onboardingFeatures.opt.after_sales"
  ],
  "services": [
    "onboardingFeatures.opt.booking",
    "onboardingFeatures.opt.staff_assigned",
    "onboardingFeatures.opt.on_the_way",
    "onboardingFeatures.opt.work_done",
    "onboardingFeatures.opt.payment",
    "onboardingFeatures.opt.feedback"
  ],
  "hospitality": [
    "onboardingFeatures.opt.enquiry",
    "onboardingFeatures.opt.booking_confirmed",
    "onboardingFeatures.opt.advance_received",
    "onboardingFeatures.opt.check_in",
    "onboardingFeatures.opt.housekeeping_kitchen",
    "onboardingFeatures.opt.check_out",
    "onboardingFeatures.opt.review"
  ],
  "insurance": [
    "onboardingFeatures.opt.lead",
    "onboardingFeatures.opt.needs_collected",
    "onboardingFeatures.opt.quote_sent",
    "onboardingFeatures.opt.documents",
    "onboardingFeatures.opt.payment",
    "onboardingFeatures.opt.policy_issued",
    "onboardingFeatures.opt.renewal"
  ],
  "realestate": [
    "onboardingFeatures.opt.lead",
    "onboardingFeatures.opt.site_visit",
    "onboardingFeatures.opt.negotiation",
    "onboardingFeatures.opt.token",
    "onboardingFeatures.opt.agreement",
    "onboardingFeatures.opt.loan",
    "onboardingFeatures.opt.possession"
  ],
  "health": [
    "onboardingFeatures.opt.appointment",
    "onboardingFeatures.opt.visit_consultation",
    "onboardingFeatures.opt.tests",
    "onboardingFeatures.opt.report",
    "onboardingFeatures.opt.follow_up_visit"
  ],
  "education": [
    "onboardingFeatures.opt.enquiry",
    "onboardingFeatures.opt.demo_class",
    "onboardingFeatures.opt.admission",
    "onboardingFeatures.opt.fee_paid",
    "onboardingFeatures.opt.classes",
    "onboardingFeatures.opt.tests",
    "onboardingFeatures.opt.result"
  ],
  "other": [
    "onboardingFeatures.opt.enquiry",
    "onboardingFeatures.opt.quote",
    "onboardingFeatures.opt.order",
    "onboardingFeatures.opt.work_delivery",
    "onboardingFeatures.opt.payment"
  ]
} as unknown as Record<BriefIndustry, AppKey[]>;
/** Where work gets stuck by industry (+ the common ones). */
export const WORK_STUCK = {
  "trading": [
    "onboardingFeatures.opt.stock_doesn_t_match_records",
    "onboardingFeatures.opt.vehicle_not_available",
    "onboardingFeatures.opt.rate_approval_takes_time",
    "onboardingFeatures.opt.godown_loading_is_slow",
    "onboardingFeatures.opt.payment_recovery_is_slow",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "manufacturing": [
    "onboardingFeatures.opt.raw_material_comes_late",
    "onboardingFeatures.opt.machine_breakdown_downtime",
    "onboardingFeatures.opt.workers_absent",
    "onboardingFeatures.opt.quality_rejection_rework",
    "onboardingFeatures.opt.order_details_don_t_reach_the_floor",
    "onboardingFeatures.opt.dispatch_gets_late",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "retail": [
    "onboardingFeatures.opt.stock_is_not_tracked",
    "onboardingFeatures.opt.home_delivery_gets_late",
    "onboardingFeatures.opt.installation_delays",
    "onboardingFeatures.opt.billing_queue_at_counter",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "services": [
    "onboardingFeatures.opt.staff_technician_not_free",
    "onboardingFeatures.opt.spare_parts_not_available",
    "onboardingFeatures.opt.wrong_address_timing_mix_ups",
    "onboardingFeatures.opt.payment_collection_pending",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "hospitality": [
    "onboardingFeatures.opt.housekeeping_is_slow",
    "onboardingFeatures.opt.kitchen_orders_delayed",
    "onboardingFeatures.opt.overbooking_double_booking",
    "onboardingFeatures.opt.staff_shortage",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "insurance": [
    "onboardingFeatures.opt.documents_pending_from_customer",
    "onboardingFeatures.opt.company_approval_delay",
    "onboardingFeatures.opt.payment_pending",
    "onboardingFeatures.opt.renewal_dates_not_tracked",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "realestate": [
    "onboardingFeatures.opt.loan_approval_delay",
    "onboardingFeatures.opt.paperwork_delays",
    "onboardingFeatures.opt.construction_delay",
    "onboardingFeatures.opt.site_visit_scheduling",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "health": [
    "onboardingFeatures.opt.reports_come_late",
    "onboardingFeatures.opt.doctor_runs_late",
    "onboardingFeatures.opt.billing_reception_queue",
    "onboardingFeatures.opt.medicine_stock_runs_out",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "education": [
    "onboardingFeatures.opt.teacher_absent",
    "onboardingFeatures.opt.fees_pending",
    "onboardingFeatures.opt.low_attendance",
    "onboardingFeatures.opt.test_results_delayed",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ],
  "other": [
    "onboardingFeatures.opt.material_stock_late",
    "onboardingFeatures.opt.staff_not_available",
    "onboardingFeatures.opt.payment_pending",
    "onboardingFeatures.opt.info_doesn_t_reach_the_team",
    "onboardingFeatures.opt.don_t_know_where_work_is_stuck",
    "onboardingFeatures.opt.team_doesn_t_give_updates"
  ]
} as unknown as Record<BriefIndustry, AppKey[]>;

const LEADS_QS = [
  {
    "id": "f.leads.sources",
    "kind": "multi",
    "feature": "leads",
    "sec": "onboardingFeatures.ui.secLeads",
    "q": "onboardingFeatures.q.leads.sources.q",
    "opts": [
      "onboardingFeatures.opt.whatsapp",
      "onboardingFeatures.opt.facebook_instagram_ads",
      "onboardingFeatures.opt.indiamart_justdial",
      "onboardingFeatures.opt.website",
      "onboardingFeatures.opt.phone_calls",
      "onboardingFeatures.opt.walk_in",
      "onboardingFeatures.opt.references"
    ]
  },
  {
    "id": "f.leads.stages",
    "kind": "multi",
    "feature": "leads",
    "sec": "onboardingFeatures.ui.secLeads",
    "q": "onboardingFeatures.q.leads.stages.q",
    "h": "onboardingFeatures.q.leads.stages.h",
    "ordered": true,
    "write": "onboardingFeatures.ui.extraSteps"
  },
  {
    "id": "f.leads.gap",
    "kind": "single",
    "feature": "leads",
    "sec": "onboardingFeatures.ui.secLeads",
    "q": "onboardingFeatures.q.leads.gap.q",
    "opts": [
      "onboardingFeatures.opt.same_day",
      "onboardingFeatures.opt.next_day",
      "onboardingFeatures.opt.after_2_3_days",
      "onboardingFeatures.opt.once_a_week"
    ],
    "vals": [
      "same_day",
      "next_day",
      "two_three_days",
      "weekly"
    ]
  },
  {
    "id": "f.leads.handlers",
    "kind": "single",
    "feature": "leads",
    "sec": "onboardingFeatures.ui.secLeads",
    "q": "onboardingFeatures.q.leads.handlers.q",
    "p": "onboardingFeatures.q.leads.handlers.p",
    "noAuto": true,
    "opts": [
      "onboardingFeatures.opt.only_me",
      "onboardingFeatures.opt.my_sales_team",
      "onboardingFeatures.opt.both"
    ],
    "vals": [
      "me",
      "team",
      "both"
    ]
  },
  {
    "id": "f.leads.lost",
    "kind": "single",
    "feature": "leads",
    "sec": "onboardingFeatures.ui.secLeads",
    "q": "onboardingFeatures.q.leads.lost.q",
    "opts": [
      "onboardingFeatures.opt.no_reply_for_7_days",
      "onboardingFeatures.opt.no_reply_for_15_days",
      "onboardingFeatures.opt.no_reply_for_30_days",
      "onboardingFeatures.opt.never_keep_following_up"
    ],
    "vals": [
      "7",
      "15",
      "30",
      "never"
    ]
  }
] as unknown as BriefQuestion[];
const QUOTES_QS = [
  {
    "id": "f.quotes.catalog",
    "kind": "single",
    "feature": "quotes",
    "sec": "onboardingFeatures.ui.secQuotes",
    "q": "onboardingFeatures.q.quotes.catalog.q",
    "h": "onboardingFeatures.q.quotes.catalog.h",
    "opts": [
      "onboardingFeatures.opt.yes_pdf_excel",
      "onboardingFeatures.opt.only_photos_on_phone",
      "onboardingFeatures.opt.no_help_me_make_one"
    ],
    "vals": [
      "file",
      "photos",
      "help"
    ]
  },
  {
    "id": "f.quotes.gst",
    "kind": "single",
    "feature": "quotes",
    "sec": "onboardingFeatures.ui.secQuotes",
    "q": "onboardingFeatures.q.quotes.gst.q",
    "p": "onboardingFeatures.q.quotes.gst.p",
    "noAuto": true,
    "opts": [
      "onboardingFeatures.opt.yes",
      "onboardingFeatures.opt.no",
      "onboardingFeatures.opt.some_items_only"
    ],
    "vals": [
      "yes",
      "no",
      "some"
    ]
  },
  {
    "id": "f.quotes.quoteBy",
    "kind": "single",
    "feature": "quotes",
    "sec": "onboardingFeatures.ui.secQuotes",
    "q": "onboardingFeatures.q.quotes.quoteBy.q",
    "opts": [
      "onboardingFeatures.opt.bot_makes_a_draft_i_approve",
      "onboardingFeatures.opt.my_team_makes_it",
      "onboardingFeatures.opt.only_me"
    ],
    "vals": [
      "bot_draft",
      "team",
      "owner"
    ]
  }
] as unknown as BriefQuestion[];
const WORK_QS = [
  {
    "id": "f.work.steps",
    "kind": "multi",
    "feature": "work",
    "sec": "onboardingFeatures.ui.secWork",
    "q": "onboardingFeatures.q.work.steps.q",
    "h": "onboardingFeatures.q.work.steps.h",
    "ordered": true,
    "write": "onboardingFeatures.ui.extraSteps"
  },
  {
    "id": "f.work.stuck",
    "kind": "multi",
    "feature": "work",
    "sec": "onboardingFeatures.ui.secWork",
    "q": "onboardingFeatures.q.work.stuck.q",
    "h": "onboardingFeatures.q.work.stuck.h",
    "write": "onboardingFeatures.q.work.stuck.w"
  },
  {
    "id": "f.work.updaters",
    "kind": "multi",
    "feature": "work",
    "sec": "onboardingFeatures.ui.secWork",
    "q": "onboardingFeatures.q.work.updaters.q",
    "opts": [
      "onboardingFeatures.opt.supervisor_manager",
      "onboardingFeatures.opt.workers_staff",
      "onboardingFeatures.opt.me_owner",
      "onboardingFeatures.opt.accounts_office",
      "onboardingFeatures.opt.dispatch_delivery"
    ]
  },
  {
    "id": "f.work.now",
    "kind": "single",
    "feature": "work",
    "sec": "onboardingFeatures.ui.secWork",
    "q": "onboardingFeatures.q.work.now.q",
    "opts": [
      "onboardingFeatures.opt.whatsapp_group_messages",
      "onboardingFeatures.opt.register_notebook",
      "onboardingFeatures.opt.excel_google_sheet",
      "onboardingFeatures.opt.phone_calls",
      "onboardingFeatures.opt.no_proper_way"
    ]
  },
  {
    "id": "f.work.reports",
    "kind": "multi",
    "feature": "work",
    "sec": "onboardingFeatures.ui.secWork",
    "q": "onboardingFeatures.q.work.reports.q",
    "opts": [
      "onboardingFeatures.opt.today_s_work_done",
      "onboardingFeatures.opt.pending_orders",
      "onboardingFeatures.opt.stuck_late_items",
      "onboardingFeatures.opt.staff_attendance",
      "onboardingFeatures.opt.material_stock",
      "onboardingFeatures.opt.dispatch_delivery",
      "onboardingFeatures.opt.payments_due"
    ]
  },
  {
    "id": "f.work.reportTime",
    "kind": "single",
    "feature": "work",
    "sec": "onboardingFeatures.ui.secWork",
    "q": "onboardingFeatures.q.work.reportTime.q",
    "opts": [
      "onboardingFeatures.opt.morning_9_am",
      "onboardingFeatures.opt.evening_7_pm",
      "onboardingFeatures.opt.both"
    ],
    "vals": [
      "morning",
      "evening",
      "both"
    ]
  }
] as unknown as BriefQuestion[];

const all = (n: number) => Array.from({ length: n }, (_, i) => i);

/** The setup questions of the ticked features, in feature order, with this industry's options and defaults. */
export function featureQuestions(chosen: FeatureId[], industry: BriefIndustry): BriefQuestion[] {
  const out: BriefQuestion[] = [];
  if (chosen.includes('leads'))
    out.push(...LEADS_QS.map((q) => (q.id === 'f.leads.stages' ? { ...q, opts: LEAD_STAGES[industry], def: all(LEAD_STAGES[industry].length) } : q)));
  if (chosen.includes('quotes')) out.push(...QUOTES_QS);
  if (chosen.includes('work'))
    out.push(
      ...WORK_QS.map((q) =>
        q.id === 'f.work.steps'
          ? { ...q, opts: WORK_STEPS[industry], def: all(WORK_STEPS[industry].length) }
          : q.id === 'f.work.stuck'
            ? { ...q, opts: WORK_STUCK[industry] }
            : q,
      ),
    );
  return out;
}
