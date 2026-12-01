/** Messy-but-typical lead pack for specs (not a test file). */
import type { LeadPack } from './assistant.types.js';

export const fixturePack = (over: Partial<LeadPack> = {}): LeadPack => ({
  card: {
    id: 'l1',
    name: 'Sharma ji',
    displayName: 'Sharma ji',
    phone: '+919876543210',
    stage: 'Qualified',
    city: 'Jaipur',
    aiStatus: 'paused_by_human',
    aiAutoResumeAt: null,
  },
  handoff: null,
  memory: { summary: 'Wants Makrana White for a 2000 sqft flat. Budget tight.', internal: '', facts: ['Decision maker: wife', 'Prefers calls after 11'] },
  wants: { products: ['Makrana White'], productInterest: 'Flooring', qtyText: '2000 sqft', budgetText: null, city: 'Jaipur', timeline: null },
  openTasks: [{ id: 't1', title: 'Send rate card', dueAt: '2026-11-03T06:00:00.000Z', overdue: true, kind: 'promise' }],
  followups: [],
  quotes: [{ id: 'q1', number: 'PI-12', status: 'sent', total: 240000, currency: 'INR', sentAt: '2026-11-01T09:00:00.000Z' }],
  commitments: [{ by: 'us', text: 'Send rate card by Monday', at: '2026-10-31T09:00:00.000Z', dueAt: '2026-11-03T06:00:00.000Z', source: 'chat' }],
  calls: [{ id: 'c1', at: '2026-10-30T09:00:00.000Z', byName: 'Ravi', seconds: 240, outcome: 'interested', summary: 'Asked for 2x2 slabs' }],
  notes: [{ at: '2026-10-29T09:00:00.000Z', byName: 'Ravi', text: 'Met at the yard' }],
  lastMessages: [
    { id: 'm1', from: 'us', at: '2026-11-01T09:00:00.000Z', text: 'PI sent', kind: 'text' },
    { id: 'm2', from: 'customer', at: '2026-11-02T09:00:00.000Z', text: 'rate kya hai 18mm ka', kind: 'text' },
  ],
  pricing: {
    listed: [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', listPrice: 140, currency: 'INR' }],
    rules: [],
    authority: null,
    observed: [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', min: 110, max: 120, count: 2, lastAt: '2026-11-01T09:00:00.000Z', source: 'proforma' }],
  },
  signals: ['price_ask', 'quote_waiting', 'promise_open'],
  bestWindow: '7–9 PM',
  language: 'hinglish',
  colleagues: [],
  sources: [],
  loadedAt: '2026-11-03T10:00:00.000Z',
  ...over,
});
