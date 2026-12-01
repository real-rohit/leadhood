// Demo workspace data for capturing the real VentaIQ web UI.
//
// Every customer-facing line in the hero conversation comes from VentaIQ's own landing
// page demo (frontend/src/i18n/landing.ts: mockName, mockIn, mockAi, mockOut, featAiQuote).
// The handful of extra lines are written to stay consistent with that story. There are
// no metrics, revenue figures, customer logos or testimonials here.

export const NOW = '2026-10-09T08:06:00+05:30';

const at = (iso) => new Date(iso).toISOString();
const NIGHT = (hm, ss = '00') => at(`2026-10-08T${hm}:${ss}+05:30`);
const MORNING = (hm) => at(`2026-10-09T${hm}:00+05:30`);

export const ORG_ID = 'org-demo';

export const TEAM = [
  { id: 'u-ankit', name: 'Ankit', email: 'ankit@demo.ventaiq.in', role: 'admin' },
  { id: 'u-priyanka', name: 'Priyanka', email: 'priyanka@demo.ventaiq.in', role: 'agent' },
  { id: 'u-rahul', name: 'Rahul', email: 'rahul@demo.ventaiq.in', role: 'agent' },
];

export const ME = {
  id: 'u-ankit',
  email: 'ankit@demo.ventaiq.in',
  name: 'Ankit',
  role: 'admin',
  organizationId: ORG_ID,
  organizationName: 'VentaIQ Demo',
  organizationTimezone: 'Asia/Kolkata',
  subscription: { plan: 'growth', status: 'active', trialEndsAt: null, daysRemaining: null },
  onboardingSummary: {
    orgComplete: true,
    orgSkipped: false,
    userComplete: true,
    needsOrgSetup: false,
    needsUserTour: false,
    locked: false,
  },
};

export const STAGES = [
  { id: 'st-new', name: 'New', kind: 'open', order: 1 },
  { id: 'st-qualified', name: 'Qualified', kind: 'open', order: 2 },
  { id: 'st-quote', name: 'Quotation sent', kind: 'open', order: 3 },
  { id: 'st-won', name: 'Won', kind: 'won', order: 4 },
  { id: 'st-lost', name: 'Lost', kind: 'lost', order: 5 },
];

export const WA_INSTANCES = [
  {
    id: 'wa-1',
    providerInstanceId: 'sales-floor',
    name: 'Sales floor',
    phoneNumber: '919876500000',
    status: 'connected',
    provider: 'doubletick',
  },
];

// ── Hero conversation: Ramesh Granite ─────────────────────────────────────────────
const RAMESH_MSGS = [
  {
    id: 'm1',
    senderType: 'customer',
    content: 'Bhai black galaxy slab rate? 10pm order chahiye.', // landing.ts mockIn
    createdAt: NIGHT('22:14'),
  },
  {
    id: 'm2',
    senderType: 'ai',
    content:
      "Ji! Black Galaxy polished slabs available. Share size & city — I'll send rates + photos.", // landing.ts mockAi
    createdAt: NIGHT('22:14', '09'),
  },
  {
    id: 'm3',
    senderType: 'customer',
    content: 'Polished finish. Site is in Jaipur.',
    createdAt: NIGHT('22:17'),
  },
  {
    id: 'm4',
    senderType: 'ai',
    content:
      'Noted — polished Black Galaxy for your Jaipur site. Share the slab size you need and I will send the rate card with photos.',
    createdAt: NIGHT('22:17', '11'),
  },
  {
    id: 'm5',
    senderType: 'user',
    isInternal: true,
    content: 'Photos + price list shared. Assigning to Priyanka for morning close.', // landing.ts mockOut
    createdAt: MORNING('08:02'),
  },
].map((m) => ({
  isInternal: false,
  metadata: { deliveryStatus: m.senderType === 'customer' ? undefined : 'read' },
  instanceName: 'Sales floor',
  instanceChannel: 'whatsapp',
  ...m,
}));

/** Which slice of the hero thread is visible — lets the capture step through the story. */
export const STORY_STEPS = {
  enquiry: 1, // customer asks at 10:14 PM
  autoReply: 2, // AI answers instantly
  context: 4, // customer adds detail, AI answers with context
  handoff: 5, // morning: internal note + assignment
};

const AI_SUMMARY =
  'Lead asked for Black Galaxy slabs after hours. Shared interest in polished finish. City: Jaipur. High intent — follow up with rate card in the morning.'; // landing.ts featAiQuote

function rameshLead({ step, assignedTo, nfdDueAt }) {
  const knowsCity = step >= STORY_STEPS.context;
  return {
    id: 'lead-ramesh',
    name: 'Ramesh Granite',
    email: null,
    phone: '919876543210',
    company: null,
    stage: 'New',
    stageId: 'st-new',
    stageKind: 'open',
    priority: 'high',
    tags: [],
    segment: { id: 'seg-project', slug: 'project-buyer', label: 'Project buyer', description: '' },
    engagementStatus: { id: 'es-engaged', slug: 'engaged', label: 'Engaged', description: '', isTerminal: false },
    nurtureSummary: knowsCity
      ? {
          who: 'Granite buyer for a site in Jaipur',
          wants: 'Black Galaxy polished slabs — rates + photos',
          stuck: 'Slab size not shared yet',
        }
      : null,
    nfdDueAt: nfdDueAt || null,
    nurtureDeliveryState: 'automatic',
    fieldRoles: knowsCity ? { city: { key: 'city', label: 'City', value: 'Jaipur' } } : undefined,
    leadFields: [
      { key: 'material', label: 'Material', value: 'Black Galaxy granite', display: 'Black Galaxy granite', storage: 'facts', source: 'ai' },
      ...(knowsCity
        ? [
            { key: 'finish', label: 'Finish', value: 'Polished', display: 'Polished', storage: 'facts', source: 'ai' },
            { key: 'city', label: 'City', value: 'Jaipur', display: 'Jaipur', role: 'city', storage: 'facts', source: 'ai' },
          ]
        : []),
    ],
    aiMemory: {
      summary: step >= STORY_STEPS.context ? AI_SUMMARY : undefined,
      buying_signals: step >= STORY_STEPS.context ? 72 : 35,
    },
    _assignedTo: assignedTo,
  };
}

function rameshConversation(state) {
  const msgs = RAMESH_MSGS.slice(0, state.step);
  const last = msgs[msgs.length - 1];
  const assignee = TEAM.find((t) => t.id === state.assignedTo) || null;
  return {
    id: 'conv-ramesh',
    customerPhone: '919876543210',
    customerId: null,
    activeLeadId: 'lead-ramesh',
    customer: null,
    assignedUserId: assignee?.id || null,
    assigneeName: assignee?.name || null,
    assigneeEmail: assignee?.email || null,
    status: 'open',
    unreadCount: state.selected ? 0 : msgs.filter((m) => m.senderType === 'customer').length,
    labels: [],
    lastMessageAt: last.createdAt,
    createdAt: NIGHT('22:14'),
    updatedAt: last.createdAt,
    aiStatus: 'active',
    lead: rameshLead(state),
    lastMessage: {
      id: last.id,
      content: last.content,
      senderType: last.senderType,
      isInternal: !!last.isInternal,
      createdAt: last.createdAt,
    },
    channel: 'whatsapp',
    channelName: 'Sales floor',
    lastInstanceId: 'wa-1',
  };
}

// ── The rest of the inbox (generic demo contacts, short and plausible) ─────────────
function row(id, name, { preview, sender = 'customer', time, unread = 0, channel = 'whatsapp', assignee = 'u-ankit', score, city, aiStatus = 'active', escalation = null }) {
  const a = TEAM.find((t) => t.id === assignee) || null;
  return {
    id,
    customerPhone: '91' + String(9800000000 + id.length * 7919).slice(0, 10),
    customerId: null,
    activeLeadId: `lead-${id}`,
    customer: null,
    assignedUserId: a?.id || null,
    assigneeName: a?.name || null,
    assigneeEmail: a?.email || null,
    status: 'open',
    unreadCount: unread,
    labels: [],
    lastMessageAt: time,
    createdAt: time,
    updatedAt: time,
    aiStatus,
    escalationCategory: escalation,
    lead: {
      id: `lead-${id}`,
      name,
      email: null,
      company: null,
      priority: 'medium',
      tags: [],
      fieldRoles: city ? { city: { key: 'city', label: 'City', value: city } } : undefined,
      aiMemory: score ? { buying_signals: score } : undefined,
    },
    lastMessage: { id: `${id}-last`, content: preview, senderType: sender, isInternal: false, createdAt: time },
    channel,
    channelName: channel === 'instagram' ? 'Showroom' : 'Sales floor',
    lastInstanceId: channel === 'whatsapp' ? 'wa-1' : null,
  };
}

const OTHER_CONVERSATIONS = [
  row('conv-sharma', 'Sharma Tiles', { preview: 'Can you share the catalogue for 600×1200 tiles?', time: NIGHT('21:48'), unread: 1, score: 40, city: 'Ajmer' }),
  row('conv-kavita', 'Kavita Mehta', { preview: 'Is Statuario marble available in 18 mm?', sender: 'customer', time: NIGHT('21:05'), channel: 'instagram', score: 34 }),
  row('conv-balaji', 'Shree Balaji Builders', { preview: 'Quotation sent — let me know once you review.', sender: 'user', time: NIGHT('19:32'), assignee: 'u-priyanka', city: 'Kishangarh' }),
  row('conv-imran', 'Imran Qureshi', { preview: 'Please call me after 5 pm.', time: NIGHT('18:10'), aiStatus: 'paused_by_system', escalation: 'handoff', assignee: 'u-rahul' }),
  row('conv-deepak', 'Deepak Traders', { preview: 'Sharing photos of Rajasthan Green slabs now.', sender: 'ai', time: NIGHT('17:44'), city: 'Udaipur' }),
  row('conv-anjali', 'Anjali Interiors', { preview: 'Thanks! Will confirm the quantity tomorrow.', time: NIGHT('16:20'), assignee: 'u-priyanka' }),
  row('conv-vikas', 'Vikas Stone Works', { preview: 'Need delivery to the site by Friday.', time: NIGHT('15:02'), score: 38, city: 'Jodhpur' }),
  row('conv-neha', 'Neha Arora', { preview: 'Do you have Kota stone in 2 ft × 2 ft?', time: NIGHT('13:47'), assignee: 'u-rahul' }),
];

function aiState(step) {
  const knowsCity = step >= STORY_STEPS.context;
  return {
    customerType: { label: 'Project buyer', hasScript: true, needsReview: false },
    stage: { name: 'New enquiry', handoffToHuman: false },
    buyingSignals: knowsCity
      ? {
          score: 72,
          tier: 'hot',
          hits: [
            { intent: 'Asked for price', weight: 25, at: NIGHT('22:14') },
            { intent: 'Urgent order', weight: 20, at: NIGHT('22:14') },
            { intent: 'Shared site city', weight: 15, at: NIGHT('22:17') },
            { intent: 'Chose a finish', weight: 12, at: NIGHT('22:17') },
          ],
        }
      : {
          score: 45,
          tier: 'warm',
          hits: [
            { intent: 'Asked for price', weight: 25, at: NIGHT('22:14') },
            { intent: 'Urgent order', weight: 20, at: NIGHT('22:14') },
          ],
        },
    knownInfo: [
      { key: 'material', label: 'Material', value: 'Black Galaxy granite', source: 'ai' },
      ...(knowsCity
        ? [
            { key: 'finish', label: 'Finish', value: 'Polished', source: 'ai' },
            { key: 'city', label: 'City', value: 'Jaipur', source: 'ai' },
          ]
        : []),
    ],
    stillToCollect: [
      { key: 'size', label: 'Slab size', source: 'stage' },
      { key: 'quantity', label: 'Quantity', source: 'stage' },
      ...(knowsCity ? [] : [{ key: 'city', label: 'City', source: 'stage' }]),
    ],
    template: null,
    stageProgress: {
      pendingMove: null,
      autoAdvance: { toStageName: 'Qualified', missing: ['Slab size'] },
      exitCriteriaMissing: [],
    },
    lastReply: null,
  };
}

const MATERIALS = [
  {
    id: 'mm-rate-card',
    name: 'Black Galaxy — rate card & slab photos',
    description: '',
    mediaType: 'image',
    url: '',
    storageKey: null,
    fileName: 'black-galaxy-rate-card.jpg',
    mimeType: 'image/jpeg',
    fileSize: 1,
    tags: ['granite'],
    isActive: true,
    sendCount: 0,
    lastSentAt: null,
    createdAt: NIGHT('09:00'),
  },
];

/**
 * Install the demo API on a Playwright BrowserContext. `state` is mutable so a capture can
 * advance the story (more messages, reassignment, follow-up set) and then trigger a refetch.
 */
export async function installDemoApi(ctx, state, { log } = {}) {
  await ctx.route('http://localhost:4000/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api/, '');
    const method = req.method();
    if (log) log(`${method} ${p}`);
    if (p.startsWith('/socket.io') || url.pathname.startsWith('/socket.io')) return route.abort();

    const json = (body) => route.fulfill({ json: body });

    if (p === '/auth/me') return json(ME);
    if (p === '/team') return json(TEAM);
    if (p === '/lead-stages') return json(STAGES);
    if (p === `/organizations/${ORG_ID}/whatsapp-instances`) return json(WA_INSTANCES);
    if (p === '/marketing-materials') return json(MATERIALS);

    if (p === '/inbox/conversations' && method === 'GET') {
      const items = [rameshConversation(state), ...OTHER_CONVERSATIONS];
      return json({ items, total: items.length });
    }
    if (p === '/inbox/conversations/conv-ramesh/messages') {
      return json({ items: RAMESH_MSGS.slice(0, state.step), hasMore: false });
    }
    if (/^\/inbox\/conversations\/conv-[a-z]+\/messages$/.test(p)) return json({ items: [], hasMore: false });
    if (p === '/leads/lead-ramesh' && method === 'GET') {
      const lead = rameshLead(state);
      return json({ ...lead, interestedProducts: [] });
    }
    if (p === '/ai/leads/lead-ramesh/state') return json(aiState(state.step));
    if (p === '/inbox/conversations/conv-ramesh/assign' && method === 'PUT') {
      const body = req.postDataJSON() || {};
      state.assignedTo = body.userId ?? body.assignedUserId ?? state.assignedTo;
      return json(rameshConversation(state));
    }
    if (p === '/v1/followups' && method === 'POST') {
      state.nfdDueAt = MORNING('11:30');
      return json({ id: 'fu-1', ...(req.postDataJSON() || {}) });
    }
    if (p.endsWith('/read')) return json({ ok: true });

    // Everything else: empty but well-formed.
    return json(method === 'GET' ? [] : {});
  });
}

export function initialState(overrides = {}) {
  return {
    step: STORY_STEPS.enquiry,
    assignedTo: 'u-ankit',
    nfdDueAt: null,
    selected: false,
    ...overrides,
  };
}

/** Snapshot of the whole demo workspace for a given story state (used by the mobile capture). */
export function buildDemo(state) {
  return {
    now: NOW,
    me: ME,
    team: TEAM,
    stages: STAGES,
    waInstances: WA_INSTANCES,
    conversations: [rameshConversation(state), ...OTHER_CONVERSATIONS],
    messages: { 'conv-ramesh': RAMESH_MSGS.slice(0, state.step) },
    leads: { 'lead-ramesh': { ...rameshLead(state), interestedProducts: [] } },
    aiState: { 'lead-ramesh': aiState(state.step) },
    materials: MATERIALS,
  };
}
