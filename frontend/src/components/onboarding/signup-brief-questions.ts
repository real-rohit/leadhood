/**
 * The questions of the "Leadhood – Your Business" step-by-step form (SignupBriefModal), by type of
 * business. Every text is an i18n key in i18n/app/webSignupBrief.ts. Generated once; edit freely.
 */
import type { AppKey } from '@/i18n/app';

/** 'features' = the 'What should Leadhood do for you?' tiles (signup-brief-features.ts). */
export type BriefQuestionKind = 'text' | 'textarea' | 'single' | 'multi' | 'industry' | 'features';
export type BriefQuestion = {
  /** Stable id: the answer key sent to the backend. */
  id: string;
  kind: BriefQuestionKind;
  /** Section label shown above the question. */
  sec: AppKey;
  q: AppKey;
  h?: AppKey;
  /** Placeholder of the text box (or of the "write in your own words" box under options). */
  p?: AppKey;
  opts?: AppKey[];
  required?: boolean;
  /** Options ticked by default (indexes). */
  def?: number[];
  /** A single choice that also has a text box: do not move on by itself. */
  noAuto?: boolean;
  /** Tap-to-add lines for a text box. */
  quick?: { label: AppKey; items: AppKey[]; tpl: 'faq' | 'obj' };
  /** Label of the text box under the options. */
  write?: AppKey;
  /** Multi choice where the tap order is the answer (stages, work steps); chips show 1, 2, 3 … */
  ordered?: boolean;
  /** Stable codes sent to the backend, index-aligned with opts (else the English label is sent). */
  vals?: string[];
  /** Shown only when this feature is ticked on the features screen. */
  feature?: string;
};

export const BRIEF_INDUSTRIES = ["trading", "manufacturing", "retail", "services", "hospitality", "insurance", "realestate", "health", "education", "other"] as const;
export type BriefIndustry = (typeof BRIEF_INDUSTRIES)[number];

export const INDUSTRY_LABEL = {
  "trading": "webSignupBrief.industry.trading",
  "manufacturing": "webSignupBrief.industry.manufacturing",
  "retail": "webSignupBrief.industry.retail",
  "services": "webSignupBrief.industry.services",
  "hospitality": "webSignupBrief.industry.hospitality",
  "insurance": "webSignupBrief.industry.insurance",
  "realestate": "webSignupBrief.industry.realestate",
  "health": "webSignupBrief.industry.health",
  "education": "webSignupBrief.industry.education",
  "other": "webSignupBrief.industry.other"
} as Record<BriefIndustry, AppKey>;

export const INDUSTRY_ICON: Record<BriefIndustry, string> = {"trading": "🚚", "manufacturing": "🏭", "retail": "🛍️", "services": "🛠️", "hospitality": "🏨", "insurance": "🛡️", "realestate": "🏠", "health": "🩺", "education": "🎓", "other": "✨"};

export const COMMON_QUESTIONS = {
  "industry": {
    "id": "industry",
    "kind": "industry",
    "sec": "webSignupBrief.ui.secBusiness",
    "q": "webSignupBrief.q.industry.q",
    "h": "webSignupBrief.q.industry.h",
    "p": "webSignupBrief.q.industry.p",
    "required": true
  },
  "city": {
    "id": "city",
    "kind": "single",
    "sec": "webSignupBrief.ui.secBusiness",
    "q": "webSignupBrief.q.city.q",
    "h": "webSignupBrief.q.city.h",
    "p": "webSignupBrief.q.city.p",
    "opts": [
      "webSignupBrief.q.city.o0",
      "webSignupBrief.q.city.o1",
      "webSignupBrief.q.city.o2",
      "webSignupBrief.q.city.o3",
      "webSignupBrief.q.city.o4"
    ],
    "noAuto": true
  },
  "about": {
    "id": "about",
    "kind": "textarea",
    "sec": "webSignupBrief.ui.secBusiness",
    "q": "webSignupBrief.q.about.q",
    "h": "webSignupBrief.q.about.h",
    "required": true
  },
  "usp": {
    "id": "usp",
    "kind": "multi",
    "sec": "webSignupBrief.ui.secBusiness",
    "q": "webSignupBrief.q.usp.q",
    "h": "webSignupBrief.q.usp.h",
    "p": "webSignupBrief.q.usp.p",
    "opts": [
      "webSignupBrief.q.usp.o0",
      "webSignupBrief.q.usp.o1",
      "webSignupBrief.q.usp.o2",
      "webSignupBrief.q.usp.o3",
      "webSignupBrief.q.usp.o4",
      "webSignupBrief.q.usp.o5",
      "webSignupBrief.q.usp.o6",
      "webSignupBrief.q.usp.o7",
      "webSignupBrief.q.usp.o8"
    ]
  },
  "customers": {
    "id": "customers",
    "kind": "multi",
    "sec": "webSignupBrief.ui.secCustomers",
    "q": "webSignupBrief.q.customers.q",
    "h": "webSignupBrief.q.customers.h",
    "p": "webSignupBrief.q.customers.p",
    "opts": [
      "webSignupBrief.q.customers.o0",
      "webSignupBrief.q.customers.o1",
      "webSignupBrief.q.customers.o2",
      "webSignupBrief.q.customers.o3",
      "webSignupBrief.q.customers.o4",
      "webSignupBrief.q.customers.o5",
      "webSignupBrief.q.customers.o6"
    ],
    "required": true
  },
  "pricePolicy": {
    "id": "pricePolicy",
    "kind": "single",
    "sec": "webSignupBrief.ui.secPrice",
    "q": "webSignupBrief.q.pricePolicy.q",
    "h": "webSignupBrief.q.pricePolicy.h",
    "opts": [
      "webSignupBrief.q.pricePolicy.o0",
      "webSignupBrief.q.pricePolicy.o1",
      "webSignupBrief.q.pricePolicy.o2"
    ]
  },
  "payment": {
    "id": "payment",
    "kind": "single",
    "sec": "webSignupBrief.ui.secPrice",
    "q": "webSignupBrief.q.payment.q",
    "p": "webSignupBrief.q.payment.p",
    "opts": [
      "webSignupBrief.q.payment.o0",
      "webSignupBrief.q.payment.o1",
      "webSignupBrief.q.payment.o2",
      "webSignupBrief.q.payment.o3"
    ],
    "noAuto": true
  },
  "faq": {
    "id": "faq",
    "kind": "textarea",
    "sec": "webSignupBrief.ui.secQuestions",
    "q": "webSignupBrief.q.faq.q",
    "h": "webSignupBrief.q.faq.h",
    "quick": {
      "label": "webSignupBrief.ui.tapQuestion",
      "items": [
        "webSignupBrief.faqq.0",
        "webSignupBrief.faqq.1",
        "webSignupBrief.faqq.2",
        "webSignupBrief.faqq.3",
        "webSignupBrief.faqq.4",
        "webSignupBrief.faqq.5"
      ],
      "tpl": "faq"
    }
  },
  "objections": {
    "id": "objections",
    "kind": "textarea",
    "sec": "webSignupBrief.ui.secQuestions",
    "q": "webSignupBrief.q.objections.q",
    "h": "webSignupBrief.q.objections.h",
    "quick": {
      "label": "webSignupBrief.ui.tapObjection",
      "items": [],
      "tpl": "obj"
    }
  },
  "leadBasic": {
    "id": "leadBasic",
    "kind": "multi",
    "sec": "webSignupBrief.ui.secLeads",
    "q": "webSignupBrief.q.leadBasic.q",
    "h": "webSignupBrief.q.leadBasic.h",
    "opts": [
      "webSignupBrief.q.leadBasic.o0",
      "webSignupBrief.q.leadBasic.o1",
      "webSignupBrief.q.leadBasic.o2",
      "webSignupBrief.q.leadBasic.o3",
      "webSignupBrief.q.leadBasic.o4",
      "webSignupBrief.q.leadBasic.o5",
      "webSignupBrief.q.leadBasic.o6"
    ],
    "def": [
      0,
      1,
      2
    ]
  },
  "leadQualify": {
    "id": "leadQualify",
    "kind": "multi",
    "sec": "webSignupBrief.ui.secLeads",
    "q": "webSignupBrief.q.leadQualify.q",
    "h": "webSignupBrief.q.leadQualify.h",
    "def": [
      0,
      1,
      2
    ]
  },
  "hotLead": {
    "id": "hotLead",
    "kind": "multi",
    "sec": "webSignupBrief.ui.secLeads",
    "q": "webSignupBrief.q.hotLead.q",
    "h": "webSignupBrief.q.hotLead.h",
    "opts": [
      "webSignupBrief.q.hotLead.o0",
      "webSignupBrief.q.hotLead.o1",
      "webSignupBrief.q.hotLead.o2",
      "webSignupBrief.q.hotLead.o3",
      "webSignupBrief.q.hotLead.o4",
      "webSignupBrief.q.hotLead.o5",
      "webSignupBrief.q.hotLead.o6"
    ],
    "def": [
      0,
      2,
      3,
      4
    ]
  },
  "hours": {
    "id": "hours",
    "kind": "single",
    "sec": "webSignupBrief.ui.secCustomers",
    "q": "webSignupBrief.q.hours.q",
    "p": "webSignupBrief.q.hours.p",
    "opts": [
      "webSignupBrief.q.hours.o0",
      "webSignupBrief.q.hours.o1",
      "webSignupBrief.q.hours.o2",
      "webSignupBrief.q.hours.o3"
    ],
    "noAuto": true
  },
  "problem": {
    "id": "problem",
    "kind": "multi",
    "sec": "webSignupBrief.ui.secProblems",
    "q": "webSignupBrief.q.problem.q",
    "h": "webSignupBrief.q.problem.h",
    "required": true,
    "write": "webSignupBrief.ui.notListed"
  }
} as unknown as Record<string, BriefQuestion>;

export const INDUSTRY_QUESTIONS = {
  "trading": [
    {
      "id": "trading.items",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.trading.items.q",
      "h": "webSignupBrief.q.trading.items.h",
      "p": "webSignupBrief.q.trading.items.p"
    },
    {
      "id": "trading.mode",
      "kind": "single",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.trading.mode.q",
      "opts": [
        "webSignupBrief.q.trading.mode.o0",
        "webSignupBrief.q.trading.mode.o1",
        "webSignupBrief.q.trading.mode.o2"
      ]
    }
  ],
  "manufacturing": [
    {
      "id": "manufacturing.products",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.manufacturing.products.q",
      "h": "webSignupBrief.q.manufacturing.products.h",
      "p": "webSignupBrief.q.manufacturing.products.p"
    },
    {
      "id": "manufacturing.time",
      "kind": "single",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.manufacturing.time.q",
      "p": "webSignupBrief.q.manufacturing.time.p",
      "opts": [
        "webSignupBrief.q.manufacturing.time.o0",
        "webSignupBrief.q.manufacturing.time.o1",
        "webSignupBrief.q.manufacturing.time.o2",
        "webSignupBrief.q.manufacturing.time.o3",
        "webSignupBrief.q.manufacturing.time.o4"
      ],
      "noAuto": true
    }
  ],
  "retail": [
    {
      "id": "retail.products",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.retail.products.q",
      "h": "webSignupBrief.q.retail.products.h",
      "p": "webSignupBrief.q.retail.products.p"
    },
    {
      "id": "retail.delivery",
      "kind": "single",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.retail.delivery.q",
      "opts": [
        "webSignupBrief.q.retail.delivery.o0",
        "webSignupBrief.q.retail.delivery.o1",
        "webSignupBrief.q.retail.delivery.o2",
        "webSignupBrief.q.retail.delivery.o3"
      ]
    }
  ],
  "services": [
    {
      "id": "services.list",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.services.list.q",
      "h": "webSignupBrief.q.services.list.h",
      "p": "webSignupBrief.q.services.list.p"
    },
    {
      "id": "services.booking",
      "kind": "multi",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.services.booking.q",
      "opts": [
        "webSignupBrief.q.services.booking.o0",
        "webSignupBrief.q.services.booking.o1",
        "webSignupBrief.q.services.booking.o2",
        "webSignupBrief.q.services.booking.o3",
        "webSignupBrief.q.services.booking.o4",
        "webSignupBrief.q.services.booking.o5"
      ]
    }
  ],
  "hospitality": [
    {
      "id": "hospitality.offer",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.hospitality.offer.q",
      "h": "webSignupBrief.q.hospitality.offer.h",
      "p": "webSignupBrief.q.hospitality.offer.p"
    },
    {
      "id": "hospitality.booking",
      "kind": "multi",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.hospitality.booking.q",
      "opts": [
        "webSignupBrief.q.hospitality.booking.o0",
        "webSignupBrief.q.hospitality.booking.o1",
        "webSignupBrief.q.hospitality.booking.o2",
        "webSignupBrief.q.hospitality.booking.o3",
        "webSignupBrief.q.hospitality.booking.o4",
        "webSignupBrief.q.hospitality.booking.o5"
      ]
    }
  ],
  "insurance": [
    {
      "id": "insurance.products",
      "kind": "multi",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.insurance.products.q",
      "p": "webSignupBrief.q.insurance.products.p",
      "opts": [
        "webSignupBrief.q.insurance.products.o0",
        "webSignupBrief.q.insurance.products.o1",
        "webSignupBrief.q.insurance.products.o2",
        "webSignupBrief.q.insurance.products.o3",
        "webSignupBrief.q.insurance.products.o4",
        "webSignupBrief.q.insurance.products.o5",
        "webSignupBrief.q.insurance.products.o6"
      ]
    },
    {
      "id": "insurance.documents",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.insurance.documents.q",
      "h": "webSignupBrief.q.insurance.documents.h",
      "p": "webSignupBrief.q.insurance.documents.p"
    }
  ],
  "realestate": [
    {
      "id": "realestate.projects",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.realestate.projects.q",
      "h": "webSignupBrief.q.realestate.projects.h",
      "p": "webSignupBrief.q.realestate.projects.p"
    },
    {
      "id": "realestate.visit",
      "kind": "multi",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.realestate.visit.q",
      "opts": [
        "webSignupBrief.q.realestate.visit.o0",
        "webSignupBrief.q.realestate.visit.o1",
        "webSignupBrief.q.realestate.visit.o2",
        "webSignupBrief.q.realestate.visit.o3",
        "webSignupBrief.q.realestate.visit.o4"
      ]
    }
  ],
  "health": [
    {
      "id": "health.services",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.health.services.q",
      "h": "webSignupBrief.q.health.services.h",
      "p": "webSignupBrief.q.health.services.p"
    },
    {
      "id": "health.emergency",
      "kind": "text",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.health.emergency.q",
      "h": "webSignupBrief.q.health.emergency.h",
      "p": "webSignupBrief.q.health.emergency.p"
    }
  ],
  "education": [
    {
      "id": "education.courses",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.education.courses.q",
      "h": "webSignupBrief.q.education.courses.h",
      "p": "webSignupBrief.q.education.courses.p"
    },
    {
      "id": "education.batch",
      "kind": "multi",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.education.batch.q",
      "p": "webSignupBrief.q.education.batch.p",
      "opts": [
        "webSignupBrief.q.education.batch.o0",
        "webSignupBrief.q.education.batch.o1",
        "webSignupBrief.q.education.batch.o2",
        "webSignupBrief.q.education.batch.o3",
        "webSignupBrief.q.education.batch.o4"
      ],
      "noAuto": true
    }
  ],
  "other": [
    {
      "id": "other.offer",
      "kind": "textarea",
      "sec": "webSignupBrief.ui.secWork",
      "q": "webSignupBrief.q.other.offer.q",
      "h": "webSignupBrief.q.other.offer.h",
      "p": "webSignupBrief.q.other.offer.p"
    }
  ]
} as unknown as Record<BriefIndustry, BriefQuestion[]>;

/** Objections customers raise: common ones first, then the ones of this type of business. */
export const OBJECTIONS = {
  "base": [
    "webSignupBrief.obj.0",
    "webSignupBrief.obj.1",
    "webSignupBrief.obj.2",
    "webSignupBrief.obj.3",
    "webSignupBrief.obj.4",
    "webSignupBrief.obj.5"
  ],
  "trading": [
    "webSignupBrief.obj.trading0",
    "webSignupBrief.obj.trading1"
  ],
  "manufacturing": [
    "webSignupBrief.obj.manufacturing0",
    "webSignupBrief.obj.manufacturing1"
  ],
  "retail": [
    "webSignupBrief.obj.retail0",
    "webSignupBrief.obj.retail1"
  ],
  "services": [
    "webSignupBrief.obj.services0",
    "webSignupBrief.obj.services1"
  ],
  "hospitality": [
    "webSignupBrief.obj.hospitality0",
    "webSignupBrief.obj.hospitality1"
  ],
  "insurance": [
    "webSignupBrief.obj.insurance0",
    "webSignupBrief.obj.insurance1"
  ],
  "realestate": [
    "webSignupBrief.obj.realestate0",
    "webSignupBrief.obj.realestate1"
  ],
  "health": [
    "webSignupBrief.obj.health0",
    "webSignupBrief.obj.health1"
  ],
  "education": [
    "webSignupBrief.obj.education0",
    "webSignupBrief.obj.education1"
  ],
  "other": []
} as unknown as Record<'base' | BriefIndustry, AppKey[]>;

/** Questions that show if a lead is serious, by type of business. */
export const LEAD_QUALIFY = {
  "trading": [
    "webSignupBrief.lq.trading0",
    "webSignupBrief.lq.trading1",
    "webSignupBrief.lq.trading2",
    "webSignupBrief.lq.trading3",
    "webSignupBrief.lq.trading4",
    "webSignupBrief.lq.trading5"
  ],
  "manufacturing": [
    "webSignupBrief.lq.manufacturing0",
    "webSignupBrief.lq.manufacturing1",
    "webSignupBrief.lq.manufacturing2",
    "webSignupBrief.lq.manufacturing3",
    "webSignupBrief.lq.manufacturing4",
    "webSignupBrief.lq.manufacturing5"
  ],
  "retail": [
    "webSignupBrief.lq.retail0",
    "webSignupBrief.lq.retail1",
    "webSignupBrief.lq.retail2",
    "webSignupBrief.lq.retail3",
    "webSignupBrief.lq.retail4"
  ],
  "services": [
    "webSignupBrief.lq.services0",
    "webSignupBrief.lq.services1",
    "webSignupBrief.lq.services2",
    "webSignupBrief.lq.services3",
    "webSignupBrief.lq.services4"
  ],
  "hospitality": [
    "webSignupBrief.lq.hospitality0",
    "webSignupBrief.lq.hospitality1",
    "webSignupBrief.lq.hospitality2",
    "webSignupBrief.lq.hospitality3",
    "webSignupBrief.lq.hospitality4"
  ],
  "insurance": [
    "webSignupBrief.lq.insurance0",
    "webSignupBrief.lq.insurance1",
    "webSignupBrief.lq.insurance2",
    "webSignupBrief.lq.insurance3",
    "webSignupBrief.lq.insurance4",
    "webSignupBrief.lq.insurance5"
  ],
  "realestate": [
    "webSignupBrief.lq.realestate0",
    "webSignupBrief.lq.realestate1",
    "webSignupBrief.lq.realestate2",
    "webSignupBrief.lq.realestate3",
    "webSignupBrief.lq.realestate4",
    "webSignupBrief.lq.realestate5"
  ],
  "health": [
    "webSignupBrief.lq.health0",
    "webSignupBrief.lq.health1",
    "webSignupBrief.lq.health2",
    "webSignupBrief.lq.health3",
    "webSignupBrief.lq.health4"
  ],
  "education": [
    "webSignupBrief.lq.education0",
    "webSignupBrief.lq.education1",
    "webSignupBrief.lq.education2",
    "webSignupBrief.lq.education3",
    "webSignupBrief.lq.education4",
    "webSignupBrief.lq.education5"
  ],
  "other": [
    "webSignupBrief.lq.other0",
    "webSignupBrief.lq.other1",
    "webSignupBrief.lq.other2",
    "webSignupBrief.lq.other3"
  ]
} as unknown as Record<BriefIndustry, AppKey[]>;

/** Problems: the ones of this type of business first, then the common ones. */
export const PROBLEMS = {
  "base": [
    "webSignupBrief.pb.0",
    "webSignupBrief.pb.1",
    "webSignupBrief.pb.2",
    "webSignupBrief.pb.3",
    "webSignupBrief.pb.4",
    "webSignupBrief.pb.5",
    "webSignupBrief.pb.6",
    "webSignupBrief.pb.7"
  ],
  "trading": [
    "webSignupBrief.pb.trading0",
    "webSignupBrief.pb.trading1",
    "webSignupBrief.pb.trading2",
    "webSignupBrief.pb.trading3",
    "webSignupBrief.pb.trading4"
  ],
  "manufacturing": [
    "webSignupBrief.pb.manufacturing0",
    "webSignupBrief.pb.manufacturing1",
    "webSignupBrief.pb.manufacturing2",
    "webSignupBrief.pb.manufacturing3",
    "webSignupBrief.pb.manufacturing4"
  ],
  "retail": [
    "webSignupBrief.pb.retail0",
    "webSignupBrief.pb.retail1",
    "webSignupBrief.pb.retail2",
    "webSignupBrief.pb.retail3",
    "webSignupBrief.pb.retail4"
  ],
  "services": [
    "webSignupBrief.pb.services0",
    "webSignupBrief.pb.services1",
    "webSignupBrief.pb.services2",
    "webSignupBrief.pb.services3",
    "webSignupBrief.pb.services4"
  ],
  "hospitality": [
    "webSignupBrief.pb.hospitality0",
    "webSignupBrief.pb.hospitality1",
    "webSignupBrief.pb.hospitality2",
    "webSignupBrief.pb.hospitality3",
    "webSignupBrief.pb.hospitality4"
  ],
  "insurance": [
    "webSignupBrief.pb.insurance0",
    "webSignupBrief.pb.insurance1",
    "webSignupBrief.pb.insurance2",
    "webSignupBrief.pb.insurance3",
    "webSignupBrief.pb.insurance4"
  ],
  "realestate": [
    "webSignupBrief.pb.realestate0",
    "webSignupBrief.pb.realestate1",
    "webSignupBrief.pb.realestate2",
    "webSignupBrief.pb.realestate3",
    "webSignupBrief.pb.realestate4"
  ],
  "health": [
    "webSignupBrief.pb.health0",
    "webSignupBrief.pb.health1",
    "webSignupBrief.pb.health2",
    "webSignupBrief.pb.health3",
    "webSignupBrief.pb.health4"
  ],
  "education": [
    "webSignupBrief.pb.education0",
    "webSignupBrief.pb.education1",
    "webSignupBrief.pb.education2",
    "webSignupBrief.pb.education3",
    "webSignupBrief.pb.education4"
  ],
  "other": []
} as unknown as Record<'base' | BriefIndustry, AppKey[]>;

/** Industry examples for the "what does your business do" and "repeated questions" boxes. */
export const EXAMPLES = {
  "trading": {
    "about": "webSignupBrief.ex.trading.about",
    "faq": "webSignupBrief.ex.trading.faq"
  },
  "manufacturing": {
    "about": "webSignupBrief.ex.manufacturing.about",
    "faq": "webSignupBrief.ex.manufacturing.faq"
  },
  "retail": {
    "about": "webSignupBrief.ex.retail.about",
    "faq": "webSignupBrief.ex.retail.faq"
  },
  "services": {
    "about": "webSignupBrief.ex.services.about",
    "faq": "webSignupBrief.ex.services.faq"
  },
  "hospitality": {
    "about": "webSignupBrief.ex.hospitality.about",
    "faq": "webSignupBrief.ex.hospitality.faq"
  },
  "insurance": {
    "about": "webSignupBrief.ex.insurance.about",
    "faq": "webSignupBrief.ex.insurance.faq"
  },
  "realestate": {
    "about": "webSignupBrief.ex.realestate.about",
    "faq": "webSignupBrief.ex.realestate.faq"
  },
  "health": {
    "about": "webSignupBrief.ex.health.about",
    "faq": "webSignupBrief.ex.health.faq"
  },
  "education": {
    "about": "webSignupBrief.ex.education.about",
    "faq": "webSignupBrief.ex.education.faq"
  },
  "other": {
    "about": "webSignupBrief.ex.other.about",
    "faq": "webSignupBrief.ex.other.faq"
  }
} as unknown as Record<BriefIndustry, { about: AppKey; faq: AppKey }>;

/** UI text keys. */
export const UI = {
  "title": "webSignupBrief.ui.title",
  "intro": "webSignupBrief.ui.intro",
  "language": "webSignupBrief.ui.language",
  "step": "webSignupBrief.ui.step",
  "next": "webSignupBrief.ui.next",
  "back": "webSignupBrief.ui.back",
  "skip": "webSignupBrief.ui.skip",
  "skipNote": "webSignupBrief.ui.skipNote",
  "required": "webSignupBrief.ui.required",
  "pickOne": "webSignupBrief.ui.pickOne",
  "pickMany": "webSignupBrief.ui.pickMany",
  "orWrite": "webSignupBrief.ui.orWrite",
  "notListed": "webSignupBrief.ui.notListed",
  "more": "webSignupBrief.ui.more",
  "tapQuestion": "webSignupBrief.ui.tapQuestion",
  "tapObjection": "webSignupBrief.ui.tapObjection",
  "qPrefix": "webSignupBrief.ui.qPrefix",
  "aPrefix": "webSignupBrief.ui.aPrefix",
  "custSays": "webSignupBrief.ui.custSays",
  "weSay": "webSignupBrief.ui.weSay",
  "reviewTitle": "webSignupBrief.ui.reviewTitle",
  "reviewText": "webSignupBrief.ui.reviewText",
  "edit": "webSignupBrief.ui.edit",
  "skipped": "webSignupBrief.ui.skipped",
  "submit": "webSignupBrief.ui.submit",
  "doneTitle": "webSignupBrief.ui.doneTitle",
  "doneText": "webSignupBrief.ui.doneText",
  "continue": "webSignupBrief.ui.continue",
  "basicsTitle": "webSignupBrief.ui.basicsTitle",
  "secBusiness": "webSignupBrief.ui.secBusiness",
  "secWork": "webSignupBrief.ui.secWork",
  "secCustomers": "webSignupBrief.ui.secCustomers",
  "secPrice": "webSignupBrief.ui.secPrice",
  "secQuestions": "webSignupBrief.ui.secQuestions",
  "secLeads": "webSignupBrief.ui.secLeads",
  "secProblems": "webSignupBrief.ui.secProblems"
} as unknown as Record<"title" | "intro" | "language" | "step" | "next" | "back" | "skip" | "skipNote" | "required" | "pickOne" | "pickMany" | "orWrite" | "notListed" | "more" | "tapQuestion" | "tapObjection" | "qPrefix" | "aPrefix" | "custSays" | "weSay" | "reviewTitle" | "reviewText" | "edit" | "skipped" | "submit" | "doneTitle" | "doneText" | "continue" | "basicsTitle" | "secBusiness" | "secWork" | "secCustomers" | "secPrice" | "secQuestions" | "secLeads" | "secProblems", AppKey>;
