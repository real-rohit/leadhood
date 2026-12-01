// Demo workspace for filming the real VentaIQ AI Agent screens (frontend/ running locally).
//
// A made-up marble & granite trader in Kishangarh: owner Harshit, members Saurabh and Ankit.
// Every lead, message, number and product here is invented for the film. Shapes follow
// docs/ai-agent/CONTRACT.md and frontend/src/services/assistant.service.ts; step labels are the
// backend's own English strings (backend/src/modules/task-engine/i18n/messages.ts).

import { fileURLToPath } from 'node:url';

export const NOW = '2026-11-02T09:12:00+05:30';
export const DAY = '2026-11-02';
export const API_ORIGIN = 'http://localhost:4199';
export const ORG_ID = 'org-demo';

const at = (iso) => new Date(iso).toISOString();
const T = (hm) => at(`${DAY}T${hm}:00+05:30`);
const Y = (hm) => at(`2026-11-01T${hm}:00+05:30`);
const D = (date, hm) => at(`${date}T${hm}:00+05:30`);
const media = (name) => `${API_ORIGIN}/demo-media/${name}`;

export const PEOPLE = {
  harshit: { id: 'u-harshit', name: 'Harshit', email: 'harshit@demo.ventaiq.in', role: 'owner' },
  saurabh: { id: 'u-saurabh', name: 'Saurabh', email: 'saurabh@demo.ventaiq.in', role: 'agent' },
  ankit: { id: 'u-ankit', name: 'Ankit', email: 'ankit@demo.ventaiq.in', role: 'agent' },
  neha: { id: 'u-neha', name: 'Neha', email: 'neha@demo.ventaiq.in', role: 'manager' },
};
const TEAM = Object.values(PEOPLE);

function me(who) {
  const p = PEOPLE[who];
  return {
    ...p,
    organizationId: ORG_ID,
    organizationName: 'Shree Marble House',
    organizationTimezone: 'Asia/Kolkata',
    organizationsCount: 1,
    appConfig: { aiAgent: true },
    subscription: { plan: 'growth', status: 'active', trialEndsAt: null, daysRemaining: null },
    onboardingSummary: { orgComplete: true, orgSkipped: false, userComplete: true, needsOrgSetup: false, needsUserTour: false, locked: false },
  };
}

// ── Leads (LeadCard) ───────────────────────────────────────────────────────────────
const L = {
  sharma: {
    id: 'lead-sharma', name: 'Sharma Builders', phone: '+91 98290 41122', conversationId: 'conv-sharma',
    stage: 'Quotation sent', stageColor: '#f59e0b', city: 'Jaipur', country: 'India',
    lastMessage: 'Sir 2000 sqft Makrana White ka best rate bata do, site pe kal se kaam start hai',
    lastMessageAt: T('08:52'), nextFollowupAt: T('09:30'), productInterest: 'Makrana White marble · 2,000 sq ft',
    assignedToName: 'Saurabh', health: 'hot', healthWhy: 'replied', reason: 'Harshit asked for this',
  },
  mehta: {
    id: 'lead-mehta', name: 'Mehta Constructions', phone: '+91 94141 77310', conversationId: 'conv-mehta',
    stage: 'Interested', stageColor: '#d946ef', city: 'Jodhpur', country: 'India',
    lastMessage: 'Monday ko showroom aa ke final karte hain', lastMessageAt: D('2026-10-30', '18:40'),
    nextFollowupAt: Y('11:00'), productInterest: 'Kishangarh White · 3,500 sq ft', assignedToName: 'Saurabh',
    health: 'risk', healthWhy: 'followup_missed', reason: 'Harshit asked for this',
  },
  rahul: {
    id: 'lead-rahul', name: 'Rahul Verma', phone: '+91 99280 15560', conversationId: 'conv-rahul',
    stage: 'New Lead', stageColor: '#94a3b8', city: 'Udaipur', country: 'India',
    lastMessage: 'Bhai white marble ke designs bhejo, kal showroom aa sakta hoon?', lastMessageAt: T('07:04'),
    productInterest: 'White marble for a new home', assignedToName: 'Saurabh', health: 'risk', healthWhy: 'unanswered',
    reason: 'Waiting 2 h for your reply',
  },
  kavita: {
    id: 'lead-kavita', name: 'Kavita Mehta', phone: '+91 98870 23451', conversationId: 'conv-kavita',
    stage: 'New Lead', stageColor: '#94a3b8', city: 'Ajmer', country: 'India',
    lastMessage: 'Statuario 18 mm available hai?', lastMessageAt: T('08:31'), assignedToName: 'Saurabh',
    health: 'risk', healthWhy: 'unanswered', reason: 'Waiting 40 min for your reply',
  },
  gupta: {
    id: 'lead-gupta', name: 'Gupta Interiors', phone: '+91 97830 66218', conversationId: 'conv-gupta',
    stage: 'Interested', stageColor: '#d946ef', city: 'Ajmer', country: 'India', nextFollowupAt: T('11:00'),
    productInterest: 'Rajasthan Green · sample seen', assignedToName: 'Saurabh', health: 'hot', healthWhy: 'engaged',
  },
  jain: {
    id: 'lead-jain', name: 'Jain Associates', phone: '+91 94606 11873', conversationId: 'conv-jain',
    stage: 'Quotation sent', stageColor: '#f59e0b', city: 'Bhilwara', country: 'India', assignedToName: 'Saurabh',
    health: 'risk', healthWhy: 'followup_missed',
  },
  priya: {
    id: 'lead-priya', name: 'Priya Agarwal', phone: '+91 98281 90034', conversationId: 'conv-priya',
    stage: 'Interested', stageColor: '#d946ef', city: 'Jaipur', country: 'India', assignedToName: 'Saurabh',
    health: 'cold', healthWhy: 'quiet',
  },
  alnoor: {
    id: 'lead-alnoor', name: 'Al Noor Interiors', phone: '+971 50 418 2290', conversationId: 'conv-alnoor',
    stage: 'Interested', stageColor: '#d946ef', city: 'Dubai', country: 'UAE', productInterest: 'Statuario · villa project',
    assignedToName: 'Neha', health: 'hot', healthWhy: 'replied',
  },
  khalid: {
    id: 'lead-khalid', name: 'Khalid Al Mansoori', phone: '+971 55 902 7713', conversationId: 'conv-khalid',
    stage: 'New Lead', stageColor: '#94a3b8', city: 'Abu Dhabi', country: 'UAE', productInterest: 'Indian Onyx',
    assignedToName: null, health: 'risk', healthWhy: 'unanswered',
  },
  emirates: {
    id: 'lead-emirates', name: 'Emirates Stone Trading', phone: '+971 6 557 3301', conversationId: 'conv-emirates',
    stage: 'Quotation sent', stageColor: '#f59e0b', city: 'Sharjah', country: 'UAE', productInterest: 'Black Galaxy · 2 containers',
    assignedToName: 'Neha', health: 'cold', healthWhy: 'quiet',
  },
};
export const LEADS = L;

// ── Products ───────────────────────────────────────────────────────────────────────
const PRODUCT_LIST = [
  ['p-makrana', 'Makrana White Marble', 'makrana-white', 'Indian Marble', 145],
  ['p-kishangarh', 'Kishangarh White Marble', 'kishangarh-white', 'Indian Marble', 95],
  ['p-statuario', 'Statuario Marble (Italian)', 'statuario', 'Italian Marble', 420],
  ['p-lilac', 'Lilac White Marble (Italian)', 'lilac-white', 'Italian Marble', 360],
  ['p-carrara', 'Carrara White Marble (Italian)', 'carrara-white', 'Italian Marble', 310],
  ['p-green', 'Rajasthan Green Marble', 'rajasthan-green', 'Indian Marble', 110],
  ['p-galaxy', 'Black Galaxy Granite', 'black-galaxy', 'Granite', 160],
  ['p-onyx', 'Indian Onyx', 'indian-onyx', 'Onyx', 540],
].map(([id, name, img, categoryName, price]) => ({
  id, name, slug: id, categoryName, category: categoryName, basePrice: price, currency: 'INR',
  description: `${categoryName} · ₹${price}/sq ft · 18 mm`, images: [media(`${img}.jpg`)], imageUrl: media(`${img}.jpg`),
  isActive: true, price: `₹${price}/sq ft`,
}));
export const PRODUCTS = PRODUCT_LIST;
const productCard = (p) => ({ id: p.id, name: p.name, imageUrl: p.imageUrl, price: p.price, category: p.categoryName });

// ── Morning Edition (member: Saurabh) ──────────────────────────────────────────────
const DIRECTIVE_SAURABH = {
  id: 'dir-1', text: 'Sharma Builders and Mehta Constructions are ready to buy. Call them before 12 and fix a showroom visit.',
  fromName: 'Harshit', createdAt: T('07:45'), leadCount: 2, voiceUrl: media('voice-note.m4a'), voiceSeconds: 7,
};

const memberEdition = {
  id: 'ed-saurabh', role: 'assistant', kind: 'edition', day: DAY, createdAt: T('09:00'), imageUrl: null,
  text: 'Good morning Saurabh — Harshit wants Sharma Builders and Mehta Constructions called first.',
  blocks: [
    { type: 'edition', day: DAY, title: 'Monday, 2 November', subtitle: '3 things matter today' },
    { type: 'directive', directive: DIRECTIVE_SAURABH },
    { type: 'leads', title: 'From Harshit', queue: true, leads: [L.sharma, L.mehta] },
    {
      type: 'plan', title: "Today's plan", items: [
        { time: null, title: 'Send the revised quotation', kind: 'task', leadId: L.jain.id, leadName: 'Jain Associates', overdue: true },
        { time: '09:30', title: 'Call Sharma Builders', kind: 'directive', leadId: L.sharma.id, leadName: 'Sharma Builders' },
        { time: '10:00', title: 'Reply to Rahul Verma', kind: 'reply', leadId: L.rahul.id, leadName: 'Rahul Verma', conversationId: 'conv-rahul' },
        { time: '11:00', title: 'Follow-up call', kind: 'followup', leadId: L.gupta.id, leadName: 'Gupta Interiors' },
        { time: '12:30', title: 'Showroom visit', kind: 'visit', leadId: L.mehta.id, leadName: 'Mehta Constructions' },
        { time: '15:00', title: 'Send Statuario samples', kind: 'task', leadId: L.priya.id, leadName: 'Priya Agarwal' },
        { time: '17:30', title: 'Payment reminder', kind: 'task', leadName: 'Vikas Stone Works' },
      ],
    },
    { type: 'leads', title: 'Waiting for your reply', leads: [L.rahul, L.kavita] },
    {
      type: 'pulse', pulse: {
        headline: 'Strong start — 2 customers are waiting for you',
        metrics: [
          { key: 'leads', label: 'New leads', today: 3, avg7: 2.1 },
          { key: 'replies', label: 'Customer replies', today: 5, avg7: 3.4 },
          { key: 'calls', label: 'Calls', today: 2, avg7: 6.1 },
          { key: 'tasksDone', label: 'Tasks done', today: 1, avg7: 4.0 },
        ],
        insights: ['Rahul Verma has waited 2 hours for a reply', 'Your calls this week are 20% above your average'],
        behind: [],
      },
    },
    { type: 'recap', title: 'Yesterday', done: 9, pending: 2, lines: ['7 calls · 3 customers interested', 'Proforma sent to Sharma Builders', '2 tasks moved to today'] },
    { type: 'chips', items: ['Start my leads one by one', "Autopilot: let me prepare today's work", 'Who is waiting for my reply?', 'Fill a form from a photo'] },
  ],
};

// ── Morning Edition (owner: Harshit) ───────────────────────────────────────────────
const ownerEdition = {
  id: 'ed-harshit', role: 'assistant', kind: 'edition', day: DAY, createdAt: T('09:00'), imageUrl: null,
  text: 'Good morning Harshit — 6 new leads came in overnight and Ankit has 3 replies waiting.',
  blocks: [
    { type: 'edition', day: DAY, title: 'Monday, 2 November', subtitle: 'Your business this morning' },
    {
      type: 'plan', title: "Today's plan", items: [
        { time: '10:30', title: 'Review the Al Noor quotation', kind: 'task', leadId: L.alnoor.id, leadName: 'Al Noor Interiors' },
        { time: '16:00', title: 'Showroom visit', kind: 'visit', leadId: L.mehta.id, leadName: 'Mehta Constructions' },
      ],
    },
    {
      type: 'pulse', pulse: {
        headline: '6 new leads, 14 replies, 9 calls so far today',
        metrics: [
          { key: 'leads', label: 'New leads', today: 6, avg7: 4.3 },
          { key: 'replies', label: 'Customer replies', today: 14, avg7: 11.2 },
          { key: 'calls', label: 'Calls', today: 9, avg7: 22.5 },
          { key: 'won', label: 'Won deals', today: 1, avg7: 0.6 },
          { key: 'tasksDone', label: 'Tasks done', today: 7, avg7: 12.1 },
          { key: 'escalations', label: 'Open escalations', today: 2, avg7: 3 },
        ],
        insights: ['New leads up 40% vs the 7-day average', 'Ankit has 3 customer replies waiting', '3 UAE leads have no owner yet'],
        behind: [
          { userId: 'u-ankit', name: 'Ankit', overdue: 4, hotWaiting: 3 },
          { userId: 'u-neha', name: 'Neha', overdue: 1, hotWaiting: 0 },
        ],
      },
    },
    {
      type: 'team', title: 'Team yesterday', rows: [
        { userId: 'u-saurabh', name: 'Saurabh', calls: 7, tasksDone: 9, overdue: 0 },
        { userId: 'u-neha', name: 'Neha', calls: 5, tasksDone: 6, overdue: 1 },
        { userId: 'u-ankit', name: 'Ankit', calls: 2, tasksDone: 3, overdue: 4 },
      ],
    },
    { type: 'recap', title: 'Yesterday', done: 18, pending: 5, lines: ['14 calls · 6 customers interested', '1 deal won — Gupta Interiors', '₹4.2 L in proformas sent'] },
    { type: 'chips', items: ['How is the business today?', 'Who needs a push?', 'Give the UAE leads to Ankit', 'Show my overdue tasks'] },
  ],
};

// ── Briefing / status / nudges ─────────────────────────────────────────────────────
function briefing(who) {
  const owner = who === 'harshit';
  return {
    userName: PEOPLE[who].name,
    language: 'english',
    canDirect: owner,
    directives: owner ? [] : [{ ...DIRECTIVE_SAURABH, leads: [L.sharma, L.mehta], seen: true }],
    counts: owner ? { tasksToday: 2, overdue: 0, directiveLeads: 0, unreadChats: 4 } : { tasksToday: 6, overdue: 1, directiveLeads: 2, unreadChats: 2 },
    tasks: [],
    chips: owner ? ownerEdition.blocks.at(-1).items : memberEdition.blocks.at(-1).items,
  };
}

const NUDGES_MEMBER = [
  { key: 'hot_reply:conv-rahul', kind: 'hot_reply', urgency: 'urgent', title: 'Rahul Verma is waiting for your reply', detail: '2 h without an answer', leadId: L.rahul.id, conversationId: 'conv-rahul', since: T('07:04') },
  { key: 'directive:dir-1', kind: 'directive', urgency: 'important', title: 'Instruction from Harshit', detail: 'Call Sharma Builders and Mehta Constructions before 12', directiveId: 'dir-1', since: T('07:45') },
  { key: 'followup_due:lead-gupta', kind: 'followup_due', urgency: 'info', title: 'Follow-up due: Gupta Interiors', detail: null, leadId: L.gupta.id, dueAt: T('11:00') },
];
const NUDGES_OWNER = [
  { key: 'task_overdue:t-9', kind: 'task_overdue', urgency: 'critical', title: 'Ankit has 4 overdue tasks for 2 h+', detail: 'Team lead alert', leadId: null, since: T('07:00') },
];

// ── Chat turns (streamed) ──────────────────────────────────────────────────────────
let seq = 0;
const mid = (p) => `${p}-${++seq}`;
const userMsg = (text, extra = {}) => ({ id: mid('u'), role: 'user', text, blocks: [], createdAt: T('09:14'), day: DAY, imageUrl: null, ...extra });
const botMsg = (text, blocks, extra = {}) => ({ id: mid('a'), role: 'assistant', text, blocks, createdAt: T('09:14'), day: DAY, imageUrl: null, ...extra });

const SHARMA_BRIEF = "Why now: Harshit's instruction · replied 20 min ago · Wants Makrana White, 2,000 sq ft for a Jaipur site · Last call: 3 days ago, asked for the best rate · Proforma PI-0142 sent, not accepted yet";

export const TURNS = {
  whoFirst: {
    ask: 'Who should I call first today?',
    steps: [
      { id: 's1', tool: 'think', label: 'Thinking…' },
      { id: 's2', tool: 'next_lead', label: 'Picking your next lead…', detail: '5 found' },
      { id: 's3', tool: 'think', label: 'Putting it together…' },
    ],
    reply: () => botMsg(
      'Start with Sharma Builders. Harshit asked for them, and they replied 20 minutes ago asking for the Makrana White rate.',
      [
        { type: 'lead', lead: L.sharma, index: 1, total: 5, brief: SHARMA_BRIEF },
        { type: 'chips', items: ['Call him', 'Send WhatsApp message', 'Next lead'] },
      ],
    ),
  },
  products: {
    ask: 'Send Rahul the white marble designs',
    steps: [
      { id: 'p1', tool: 'think', label: 'Thinking…' },
      { id: 'p2', tool: 'search_products', label: 'Searching products…', detail: '3 found' },
      { id: 'p3', tool: 'open_product_picker', label: 'Opening the product picker…' },
    ],
    reply: () => botMsg('I picked 3 white marbles for Rahul — check them and send.', [
      { type: 'products', lead: L.rahul, query: 'white marble', products: ['p-makrana', 'p-kishangarh', 'p-statuario'].map((id) => productCard(PRODUCT_LIST.find((p) => p.id === id))), preselectedIds: ['p-makrana', 'p-kishangarh', 'p-statuario'] },
    ]),
  },
  slip: {
    ask: 'Fill packing entry from a slip',
    steps: [
      { id: 'c1', tool: 'think', label: 'Thinking…' },
      { id: 'c2', tool: 'list_ops_forms', label: 'Looking up your forms…', detail: '1 found' },
      { id: 'c3', tool: 'open_camera', label: 'Opening the camera…' },
    ],
    reply: () => botMsg('Camera is open — take a clear photo of the packing slip.', [
      { type: 'camera', purpose: 'form', formId: 'form-packing', formName: 'Packing entry', hint: 'Keep the whole slip in the photo, with the rows readable.' },
    ]),
  },
  slipRead: {
    steps: [
      { id: 'r1', tool: 'read_photo', label: 'Reading the photo…', detail: '3 rows' },
      { id: 'r2', tool: 'show_form', label: 'Filling the form…' },
    ],
    reply: () => botMsg('I read the slip and filled the packing entry — 3 rows, 1,590 sq ft. Check it and submit.', [
      {
        type: 'form', formId: 'form-packing', formName: 'Packing entry', missing: [],
        fields: [
          { key: 'party', label: 'Party', type: 'text', required: true },
          { key: 'pi_no', label: 'PI no', type: 'text', required: true },
          { key: 'lot_no', label: 'Lot no', type: 'text' },
          { key: 'rows', label: 'Rows', type: 'subform' },
        ],
        values: SLIP_VALUES,
      },
    ]),
  },
  assignUae: {
    ask: 'Give the UAE leads to Ankit and tell him to call today',
    steps: [
      { id: 'o1', tool: 'think', label: 'Thinking…' },
      { id: 'o2', tool: 'search_leads', label: 'Searching leads…', detail: '3 found' },
      { id: 'o3', tool: 'bulk_reassign_leads', label: 'Working on it…', detail: 'Waiting for your OK' },
    ],
    reply: () => botMsg('I found 3 UAE leads. Confirm and I will move them to Ankit and tell him to call them today.', [
      { type: 'leads', title: 'UAE leads', leads: [L.alnoor, L.khalid, L.emirates] },
      {
        type: 'confirm', actionId: 'act-uae', tool: 'bulk_reassign_leads',
        summary: 'Move 3 leads to Ankit — Al Noor Interiors (Dubai), Khalid Al Mansoori (Abu Dhabi), Emirates Stone Trading (Sharjah) — and tell him: "Harshit says: call these UAE leads today."',
      },
    ]),
  },
};

const SLIP_VALUES = {
  party: 'Sharma Builders, Jaipur',
  pi_no: 'SME/PI/26-27/0142',
  lot_no: 'B-2417',
  __repeat_rows: 3,
  item_1: 'Makrana White', slabs_1: 14, size_1: '9 x 5 ft', sqft_1: 630,
  item_2: 'Statuario', slabs_2: 8, size_2: '8 x 5 ft', sqft_2: 320,
  item_3: 'Kishangarh White', slabs_3: 20, size_3: '8 x 4 ft', sqft_3: 640,
};
TURNS.slipRead.values = SLIP_VALUES;

const PACKING_FORM = {
  id: 'form-packing', name: 'Packing entry', description: '', status: 'published', kind: 'standalone',
  fields: [
    { key: 'party', label: 'Party', type: 'text', required: true },
    { key: 'pi_no', label: 'PI no', type: 'text', required: true },
    { key: 'lot_no', label: 'Lot no', type: 'text' },
    {
      key: 'rows', label: 'Rows', type: 'group', repeatMode: 'manual', repeatItemLabel: 'Row', repeatMax: 20,
      fields: [
        { key: 'item', label: 'Item', type: 'text' },
        { key: 'slabs', label: 'Slabs', type: 'integer' },
        { key: 'size', label: 'Size', type: 'text' },
        { key: 'sqft', label: 'Total sq ft', type: 'number' },
      ],
    },
  ],
  settings: {}, audience: {}, stages: [],
};

export const CALL_SAVED = () => [botMsg('Saved. I will remind you tomorrow at 11:00. Next is Mehta Constructions — shall we?', [
  { type: 'done', ok: true, text: 'Call saved · follow-up tomorrow 11:00' },
  { type: 'chips', items: ['Next lead', 'Send WhatsApp message'] },
])];

export const RAHUL_THREAD_TAIL = () => [
  userMsg('Show me Rahul Verma', { createdAt: T('09:10') }),
  botMsg('Rahul asked for white marble designs at 7:04 and nobody has answered yet.', [
    { type: 'lead', lead: L.rahul, brief: 'Waiting 2 h for a reply · Asked for white marble designs and wants to visit the showroom tomorrow · New lead from Instagram' },
  ], { createdAt: T('09:10') }),
];

export const DRAFT_REPLY = {
  text: 'Ji Rahul ji, white marble ke latest designs abhi bhej raha hoon. Kal 11 baje showroom aa jaiye — main khud aapko slabs dikha dunga. 🙏',
  conversationId: 'conv-rahul', language: 'hinglish',
};

// ── Autopilot ──────────────────────────────────────────────────────────────────────
export const AUTOPILOT_PLAN = {
  planId: 'plan-1',
  summary: 'I prepared 7 things for today. Check them, change anything, then approve.',
  items: [
    { id: 'i1', kind: 'reply', leadId: L.rahul.id, leadName: 'Rahul Verma', conversationId: 'conv-rahul', title: 'Reply to Rahul Verma', why: 'Waiting 2 h for an answer', selected: true,
      preview: 'Ji Rahul ji, white marble ke latest designs bhej raha hoon. Kal 11 baje showroom aa jaiye, main khud dikha dunga. 🙏' },
    { id: 'i2', kind: 'reply', leadId: L.kavita.id, leadName: 'Kavita Mehta', conversationId: 'conv-kavita', title: 'Reply to Kavita Mehta', why: 'Asked about Statuario 18 mm, 40 min ago', selected: true,
      preview: 'Namaste Kavita ji, Statuario 18 mm stock mein hai. Site ka size bata dijiye, main slab photos aur rate bhej deta hoon.' },
    { id: 'i3', kind: 'followup_message', leadId: L.gupta.id, leadName: 'Gupta Interiors', conversationId: 'conv-gupta', title: 'Follow-up to Gupta Interiors', why: 'Follow-up due today at 11:00', selected: true,
      preview: 'Good morning Gupta ji! Rajasthan Green ka jo sample dekha tha, uska final rate bhej doon?' },
    { id: 'i4', kind: 'followup_message', leadId: L.jain.id, leadName: 'Jain Associates', conversationId: 'conv-jain', title: 'Quotation follow-up — Jain Associates', why: 'Quotation sent 3 days ago, no reply', selected: true,
      preview: 'Jain sahab, quotation dekh liya? Koi change chahiye toh batayein, aaj hi revise kar dunga.' },
    { id: 'i5', kind: 'call', leadId: L.sharma.id, leadName: 'Sharma Builders', conversationId: 'conv-sharma', title: 'Call Sharma Builders', why: "Harshit's instruction · replied 20 min ago", selected: true },
    { id: 'i6', kind: 'call', leadId: L.mehta.id, leadName: 'Mehta Constructions', conversationId: 'conv-mehta', title: 'Call Mehta Constructions', why: "Harshit's instruction · follow-up missed yesterday", selected: true },
    { id: 'i7', kind: 'reminder', leadId: L.priya.id, leadName: 'Priya Agarwal', title: 'Remind me: Priya Agarwal', why: 'Follow-up date passed 5 days ago — nothing planned', selected: true },
  ],
};

// ── Owner: directives page, audience, watch settings, impact ───────────────────────
const DIRECTIVES_ADMIN = [
  {
    id: 'dir-uae', text: 'Harshit says: call these UAE leads today.', audience: { userIds: ['u-ankit'] }, leadIds: [L.alnoor.id, L.khalid.id, L.emirates.id],
    priority: 1, expiresAt: null, status: 'active', createdAt: T('09:16'), createdByName: 'Harshit', reach: 1, assigned: 3,
    leads: [{ id: L.alnoor.id, name: 'Al Noor Interiors' }, { id: L.khalid.id, name: 'Khalid Al Mansoori' }, { id: L.emirates.id, name: 'Emirates Stone Trading' }],
    reads: [{ userId: 'u-ankit', name: 'Ankit', seenAt: T('09:18'), doneAt: null }],
  },
  {
    id: 'dir-1', text: DIRECTIVE_SAURABH.text, audience: { userIds: ['u-saurabh'] }, leadIds: [L.sharma.id, L.mehta.id], priority: 1, expiresAt: null,
    status: 'active', createdAt: T('07:45'), createdByName: 'Harshit', reach: 1, voiceKey: 'demo/voice.m4a', voiceSeconds: 7, voiceUrl: media('voice-note.m4a'),
    leads: [{ id: L.sharma.id, name: 'Sharma Builders' }, { id: L.mehta.id, name: 'Mehta Constructions' }],
    reads: [{ userId: 'u-saurabh', name: 'Saurabh', seenAt: T('09:02'), doneAt: T('09:41') }],
  },
  {
    id: 'dir-2', text: 'Every enquiry for Italian marble: share the new Statuario photos before quoting.', audience: { all: true }, leadIds: [], priority: 0,
    expiresAt: D('2026-11-09', '21:00'), status: 'active', createdAt: D('2026-10-31', '10:05'), createdByName: 'Harshit', reach: 3, voiceKey: 'demo/voice2.m4a', voiceSeconds: 12, voiceUrl: media('voice-note.m4a'),
    reads: [
      { userId: 'u-saurabh', name: 'Saurabh', seenAt: D('2026-10-31', '10:20'), doneAt: D('2026-10-31', '12:02') },
      { userId: 'u-ankit', name: 'Ankit', seenAt: D('2026-10-31', '11:44'), doneAt: null },
      { userId: 'u-neha', name: 'Neha', seenAt: D('2026-10-31', '10:09'), doneAt: D('2026-10-31', '15:30') },
    ],
  },
];

const AUDIENCE = {
  members: [
    { id: 'u-saurabh', name: 'Saurabh', role: 'agent', aiAgent: true },
    { id: 'u-ankit', name: 'Ankit', role: 'agent', aiAgent: true },
    { id: 'u-neha', name: 'Neha', role: 'manager', aiAgent: true },
  ],
  teams: [{ id: 'team-sales', name: 'Sales floor', memberIds: ['u-saurabh', 'u-ankit'] }],
  roles: ['owner', 'admin', 'manager', 'agent'],
};

const WATCH = { enabled: true, startHour: 9, endHour: 21, hotReplyMinutes: 15, escalateAfterMinutes: 60, notifyManagers: true };

function impactMember(userId, name, role, o) {
  return {
    userId, name, role, agentOn: true, switchedOnAt: D('2026-10-19', '10:00'), chatTurns: o.turns, activeDays: o.days, cost: o.cost,
    directives: { given: o.dg, seen: o.dg, done: o.dd, medianMinutesToDone: o.med },
    actions: { callsLogged: o.calls, messagesSent: o.msgs, productsSent: o.prods, tasksCompleted: o.tasks, followupsCreated: o.fu, byTool: [], total: o.calls + o.msgs + o.prods + o.tasks + o.fu },
    editions: { written: 7, opened: o.opened },
    beforeAfter: { callsPerDayBefore: o.cb, callsPerDayAfter: o.ca, tasksPerDayBefore: o.tb, tasksPerDayAfter: o.ta, beforeDays: 14, afterDays: 14 },
  };
}
const IMPACT = (days) => {
  const members = [
    impactMember('u-saurabh', 'Saurabh', 'agent', { turns: 212, days: 7, cost: 0.71, dg: 4, dd: 4, med: 46, calls: 58, msgs: 74, prods: 21, tasks: 39, fu: 26, opened: 7, cb: 5.1, ca: 8.4, tb: 3.2, ta: 5.6 }),
    impactMember('u-neha', 'Neha', 'manager', { turns: 140, days: 6, cost: 0.47, dg: 3, dd: 3, med: 62, calls: 37, msgs: 51, prods: 12, tasks: 27, fu: 18, opened: 6, cb: 4.2, ca: 6.0, tb: 2.9, ta: 4.1 }),
    impactMember('u-ankit', 'Ankit', 'agent', { turns: 96, days: 5, cost: 0.32, dg: 4, dd: 2, med: 135, calls: 22, msgs: 30, prods: 9, tasks: 14, fu: 11, opened: 4, cb: 3.0, ca: 3.9, tb: 1.8, ta: 2.4 }),
  ];
  const sum = (f) => members.reduce((a, m) => a + f(m), 0);
  const act = (k) => sum((m) => m.actions[k]);
  return {
    days, from: D('2026-10-27', '00:00'), to: T('09:12'), timezone: 'Asia/Kolkata', auditTaggedSince: D('2026-10-19', '00:00'), members,
    total: {
      membersOn: 3, activeMembers: 3, chatTurns: sum((m) => m.chatTurns), activeDays: sum((m) => m.activeDays), cost: sum((m) => m.cost), unassignedCost: 0,
      costPerActiveMember: sum((m) => m.cost) / 3,
      directives: { count: 11, given: 11, seen: 11, done: 9, medianMinutesToDone: 58 },
      actions: { callsLogged: act('callsLogged'), messagesSent: act('messagesSent'), productsSent: act('productsSent'), tasksCompleted: act('tasksCompleted'), followupsCreated: act('followupsCreated'), byTool: [], total: 0 },
      editions: { written: 21, opened: 17 },
      beforeAfter: { callsPerDayBefore: 12.3, callsPerDayAfter: 18.3, tasksPerDayBefore: 7.9, tasksPerDayAfter: 12.1, members: 3 },
    },
  };
};

// ── State + route handler ──────────────────────────────────────────────────────────
export function initialState(overrides = {}) {
  return {
    who: 'saurabh',
    thread: null, // null = [edition of `who`]
    pending: [], // gated responses: { kind, resolve }
    gateRunItems: false,
    log: [],
    ...overrides,
  };
}

export function threadFor(state) {
  if (state.thread) return state.thread;
  return [state.who === 'harshit' ? ownerEdition : memberEdition];
}

/** Gate: the route waits until the capture releases it (lets us film "in progress"). */
function gate(state, kind) {
  return new Promise((resolve) => state.pending.push({ kind, resolve }));
}

export async function installDemoApi(ctx, state) {
  await ctx.route(`${API_ORIGIN}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api/, '');
    const method = req.method();
    state.log.push(`${method} ${p}`);
    if (url.pathname.startsWith('/socket.io')) return route.abort();
    if (p.startsWith('/demo-media/')) {
      return route.fulfill({ path: fileURLToPath(new URL(`../media/out/${p.slice('/demo-media/'.length)}`, import.meta.url)) });
    }
    const json = (body, status = 200) => route.fulfill({ status, json: body });
    const who = state.who;

    if (p === '/auth/me') return json(me(who));
    if (p === '/team' || p === '/users' || p === '/team/members') return json(TEAM);
    if (p === `/organizations/${ORG_ID}/whatsapp-instances`) return json([{ id: 'wa-1', providerInstanceId: 'sales', name: 'Sales floor', phoneNumber: '919829000000', status: 'connected', provider: 'doubletick' }]);

    // AI Agent
    if (p === '/assistant/status') return json({ enabled: true, canDirect: who === 'harshit', language: 'english', userName: PEOPLE[who].name });
    if (p === '/assistant/briefing') return json(briefing(who));
    if (p === '/assistant/messages' && method === 'GET') return json({ messages: threadFor(state) });
    if (p === '/assistant/nudges') return json({ items: who === 'harshit' ? NUDGES_OWNER : NUDGES_MEMBER });
    if (/^\/assistant\/directives\/[^/]+\/seen$/.test(p)) return json({ ok: true });
    if (p === '/assistant/directives' && method === 'GET') return json({ directives: DIRECTIVES_ADMIN });
    if (p === '/assistant/audience') return json(AUDIENCE);
    if (p === '/assistant/watch-settings') return json(WATCH);
    if (p === '/assistant/impact') return json(IMPACT(Number(url.searchParams.get('days')) || 7));
    if (p === '/assistant/autopilot/plan') {
      await new Promise((r) => setTimeout(r, 300));
      return json(AUTOPILOT_PLAN);
    }
    if (p === '/assistant/autopilot/run-item') {
      const body = req.postDataJSON() || {};
      if (state.gateRunItems) await gate(state, `run:${body.itemId}`);
      const item = AUTOPILOT_PLAN.items.find((i) => i.id === body.itemId);
      if (item?.kind === 'call') return json({ ok: true, result: { lead: Object.values(L).find((l) => l.id === item.leadId) } });
      return json({ ok: true, result: {} });
    }
    if (p === '/assistant/events') {
      const body = req.postDataJSON() || {};
      if (body.type === 'call_ended' && state.callSaved) return json({ messages: CALL_SAVED() });
      if (body.type === 'form_submitted') return json({ messages: [botMsg('Packing entry saved. Want me to send the packing list to Sharma Builders on WhatsApp?', [{ type: 'chips', items: ['Yes, send it', 'Not now'] }])] });
      return json({ messages: [] });
    }
    if (p === '/assistant/draft-reply') {
      await new Promise((r) => setTimeout(r, state.draftDelay ?? 400));
      return json(DRAFT_REPLY);
    }
    if (p === '/assistant/actions/act-uae/confirm') {
      return json({ messages: [botMsg('Done. Ankit has the 3 UAE leads and your instruction — I will tell you when he has called them.', [
        { type: 'done', ok: true, text: '3 leads moved to Ankit' },
        { type: 'done', ok: true, text: 'Instruction sent to Ankit' },
      ])] });
    }

    // Products + forms used by the agent's sheets
    if (/^\/products\/[^/]+$/.test(p)) return json(PRODUCT_LIST.find((x) => x.id === p.split('/')[2]) || {}, 200);
    if (p === '/products') return json({ items: PRODUCT_LIST, total: PRODUCT_LIST.length });
    if (p === '/operations/forms/form-packing') return json(PACKING_FORM);
    if (p === '/operations/forms/form-packing/submit') return json({ id: 'sub-1', formId: 'form-packing', payload: SLIP_VALUES });
    if (p.endsWith('/read')) return json({ ok: true });

    return json(method === 'GET' ? [] : {});
  });
}

/** Browser-side: chat/stream answered from the page so the capture can push SSE events one by one. */
export const SSE_SHIM = () => {
  const realFetch = window.fetch.bind(window);
  const enc = new TextEncoder();
  window.__sse = { ctrl: null, bodies: [] };
  window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/assistant/chat/stream')) {
      window.__sse.bodies.push(init && init.body);
      const stream = new ReadableStream({ start: (c) => { window.__sse.ctrl = c; } });
      return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    }
    return realFetch(input, init);
  };
  window.__ssePush = (event, data) => {
    window.__sse.ctrl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  };
};

export function editionFor(who) {
  return who === 'harshit' ? ownerEdition : memberEdition;
}

/** Everything the Flutter harness needs (same story as the web). */
export function buildMobileDemo() {
  return {
    now: NOW,
    status: { enabled: true, canDirect: false, language: 'english', userName: 'Saurabh' },
    briefing: briefing('saurabh'),
    messages: { messages: [memberEdition] },
    ownerMessages: { messages: [ownerEdition] },
    nudges: { items: NUDGES_MEMBER },
    autopilot: AUTOPILOT_PLAN,
    whoFirst: [userMsg(TURNS.whoFirst.ask), TURNS.whoFirst.reply()],
  };
}
