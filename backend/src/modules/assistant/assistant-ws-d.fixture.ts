/** Test fixtures for the WS-D specs (coach / call summary / drafts): a LeadPack and small fakes. */
import type { LeadPack } from './assistant.types.js';

export const LEAD_ID = '11111111-1111-4111-8111-111111111111';
export const CONV_ID = '22222222-2222-4222-8222-222222222222';
export const NOTE_ID = '33333333-3333-4333-8333-333333333333';
export const ORG_ID = '44444444-4444-4444-8444-444444444444';
export const USER_ID = '55555555-5555-4555-8555-555555555555';

export function wsdPack(over: Partial<LeadPack> = {}): LeadPack {
  return {
    card: {
      id: LEAD_ID,
      name: 'Sharma ji',
      displayName: 'Sharma ji',
      conversationId: CONV_ID,
      providerInstanceId: 'inst-card',
      stage: 'Qualified',
      aiStatus: 'paused_by_human',
      aiAutoResumeAt: null,
    },
    handoff: null,
    memory: { summary: 'Wants Makrana for 2000 sqft', internal: '', facts: [] },
    wants: { products: ['Makrana White'], productInterest: 'Flooring 2000 sqft', city: 'Jaipur' },
    openTasks: [],
    followups: [],
    quotes: [],
    commitments: [],
    calls: [],
    notes: [],
    lastMessages: [
      { id: 'm1', from: 'us', at: '2026-11-02T08:00:00.000Z', text: 'Namaste, photos bhej diye', kind: 'text' },
      { id: 'm2', from: 'customer', at: '2026-11-02T09:00:00.000Z', text: 'Makrana ka rate kya hai? bahut mehenga lag raha', kind: 'text' },
    ],
    pricing: { listed: [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', listPrice: 220, currency: 'INR' }], rules: [], authority: null, observed: [] },
    signals: ['price_ask', 'objection'],
    bestWindow: null,
    language: 'hinglish',
    colleagues: [],
    sources: [],
    loadedAt: '2026-11-02T09:05:00.000Z',
    ...over,
  };
}

/** In-memory Redis with the calls the services use. */
export function fakeRedis() {
  const kv = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const counters = new Map<string, number>();
  const client = {
    incr: (async (k: string) => {
      const n = (counters.get(k) ?? 0) + 1;
      counters.set(k, n);
      return n;
    }),
    expire: async () => 1,
  };
  return {
    kv,
    hashes,
    get: async (k: string) => kv.get(k) ?? null,
    set: async (k: string, v: string, _ttl?: number) => {
      kv.set(k, v);
      return 'OK' as const;
    },
    hset: async (k: string, f: string, v: string) => {
      const h = hashes.get(k) ?? new Map<string, string>();
      h.set(f, v);
      hashes.set(k, h);
      return 1;
    },
    getClient: () => client,
  };
}
