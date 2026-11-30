/**
 * Messy-data fixtures for the companion blocks (spec §3.5 empty / partial-state rules): no name, a
 * 60-char name, no phone, no stage, and every empty state. Used by the Playwright smoke tests (mocked
 * API) and handy for a manual look. Type-only import so Playwright can load this file directly.
 */
import type { AssistantBlock, LeadCard, LeadPanel, TodayLine } from '../../services/assistant.service';

export const LEAD_NO_NAME: LeadCard = { id: 'lead-noname', name: '', displayName: '+91 98765 43210', phone: '+919876543210', conversationId: 'conv-1', stage: null };
export const LEAD_LONG_NAME: LeadCard = {
  id: 'lead-long',
  name: 'Shree Ganesh Marble and Granite Traders Private Limited Jaipur',
  displayName: 'Shree Ganesh Marble and Granite Traders Private Limited Jaipur',
  phone: null,
  conversationId: null,
  stage: 'Qualified',
  stageColor: 'primary',
};
export const LEAD: LeadCard = {
  id: 'lead-1',
  name: 'Rahul Sharma',
  displayName: 'Rahul Sharma',
  phone: '+919812345678',
  conversationId: 'conv-1',
  stage: 'Contacted',
  aiStatus: 'paused_by_human',
  signals: ['price_ask'],
};

export const FIXTURE_BLOCKS: Record<string, AssistantBlock> = {
  handoffRuleOnly: {
    type: 'handoff',
    lead: LEAD_NO_NAME,
    reason: 'Customer asked for a discount',
    customerSaid: 'Rate thoda kam karo',
    agentShould: '',
    briefState: 'rule',
    sources: [{ type: 'message', id: 'm1', state: 'link' }],
  },
  nextNothingDue: {
    type: 'next',
    lead: LEAD_LONG_NAME,
    primary: { id: 'n0', kind: 'wait', label: 'Nothing urgent — nurture', why: '', sources: [] },
    alternatives: [],
    chips: [],
  },
  nextSoftPaused: {
    type: 'next',
    lead: LEAD,
    primary: { id: 'n1', kind: 'reply', label: 'Reply to the rate question', why: 'Customer asked for the rate 2 h ago', sources: [{ type: 'message', id: 'm2', excerpt: 'Rate kya hai?', state: 'excerpt' }] },
    alternatives: [{ id: 'n2', kind: 'call', label: 'Call Rahul', why: '', sources: [] }],
    botAnswersAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    similar: [{ leadId: 'x', displayName: 'Verma ji', outcome: 'won', stagePath: ['New', 'Visit', 'Won'], daysToWin: 9, lastOutboundKind: 'visit' }],
    chips: [],
  },
  pricingNoProducts: { type: 'pricing', lead: LEAD, rows: [], authority: null, configured: false, verdict: 'no_data' },
  pricingNoData: {
    type: 'pricing',
    lead: LEAD,
    rows: [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', currency: 'INR' }],
    authority: null,
    configured: false,
    verdict: 'no_data',
    authorityNote: 'Floors not set — ask the boss to set them',
  },
  pricingObserved: {
    type: 'pricing',
    lead: LEAD,
    rows: [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', currency: 'INR', observed: { min: 120, max: 145, count: 3, lastAt: '2026-10-12T10:00:00Z', source: 'proforma' } }],
    authority: null,
    configured: false,
    verdict: 'ok',
  },
  prepEmpty: { type: 'prep', lead: LEAD_NO_NAME, goal: 'Ask what size they need', facts: [], objections: [], questions: ['Which area?'], nonTrivial: false, sources: [] },
  timelineEmpty: { type: 'timeline', lead: LEAD, items: [] },
  summaryNoOutcome: {
    type: 'summary',
    lead: LEAD,
    noteId: 'note-1',
    summary: '',
    outcome: null,
    commitments: [],
    objections: [],
    autoApplied: { noteId: null, commitments: 0 },
    needsConfirm: null,
    sources: [],
  },
  summaryNeedsConfirm: {
    type: 'summary',
    lead: LEAD,
    noteId: 'note-2',
    summary: 'Talked about the 18 mm slabs; visit on Friday.',
    outcome: 'interested',
    priceQuoted: '₹135 /sqft',
    commitments: ['Send the catalogue'],
    objections: [],
    nextStep: 'Visit Friday',
    autoApplied: { noteId: 'note-2', commitments: 1 },
    needsConfirm: { stageName: 'Visit', followUp: { dueAt: '2026-11-07T05:30:00Z', subject: 'Visit' } },
    sources: [],
  },
  templateNone: { type: 'template', lead: LEAD, options: [], windowClosed: true },
  templateOpenWindow: { type: 'template', lead: LEAD, options: [{ id: 't1', name: 'followup_1', preview: 'Hi' }], windowClosed: false },
  draftWithNumber: {
    type: 'draft',
    lead: LEAD,
    variants: [{ id: 'v1', label: 'suggested', text: 'Namaste Rahul ji, Makrana White ka rate ₹135 per sqft hai.', language: 'hinglish' }],
    why: 'Customer asked for the rate',
    hasNumber: true,
    cacheKey: 'ck-1',
    sources: [],
  },
  quoteNoPreview: {
    type: 'quote',
    lead: LEAD,
    draft: { items: [{ name: 'Makrana White', qty: 500, unit: 'sqft', rate: 135 }], subtotal: 67500, gst: 12150, total: 79650, currency: 'INR' },
    preview: null,
    verdict: 'ok',
    actionId: 'hold-1',
  },
  stockEmpty: { type: 'stock', items: [], query: 'Italian beige 18mm' },
};

export const FIXTURE_PANEL: LeadPanel = {
  lead: LEAD,
  blocks: [FIXTURE_BLOCKS.nextSoftPaused, FIXTURE_BLOCKS.timelineEmpty],
  chips: [],
  cached: false,
};

export const FIXTURE_TODAY: TodayLine = {
  line: 'First: Rahul Sharma (quote waiting 2 d) · Verma (promised today) · +1',
  items: [
    { leadId: 'lead-1', displayName: 'Rahul Sharma', reason: 'quote waiting 2 d' },
    { leadId: 'lead-2', displayName: 'Verma', reason: 'promised today' },
  ],
  directive: null,
};
