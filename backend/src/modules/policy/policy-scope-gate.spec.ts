/**
 * F1: the discount limit is resolved for the product under discussion (product > category > business),
 * through the brain v3 negotiation path (runNegotiation → PolicyGateService.nextOffer) and the reply gate,
 * even when the caller knows only the product id. Org 5 %, category 8 %, product 3 %.
 */
import { PolicyGateService } from './policy-gate.service.js';
import { PolicyService } from './policy.service.js';
import type { ActivePolicyRow } from './policy-resolve.util.js';
import type { NegotiationHistoryItem } from './negotiation-engine.js';
import { runNegotiation } from '../ai/brain-v3/brain-v3-integrations.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const OWN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; // has its own 3 % limit, in category "sofas"
const SIB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; // same category, no own limit
const OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // no category

const row = (
  id: string,
  scope: Partial<Pick<ActivePolicyRow, 'productId' | 'productFamily' | 'customerType'>>,
  maxPercent: number,
): ActivePolicyRow => ({
  policyId: id,
  versionId: `${id}-v1`,
  version: 1,
  kind: 'discount_limit',
  productId: scope.productId ?? null,
  productFamily: scope.productFamily ?? null,
  customerType: scope.customerType ?? null,
  value: { maxPercent },
});

function makeStore(): PolicyService {
  const store = Object.create(PolicyService.prototype) as PolicyService;
  const rows = [
    row('org', {}, 5),
    row('cat', { productFamily: 'sofas' }, 8),
    row('prod', { productId: OWN }, 3),
    // Full room on every ask, so only the limit decides how low an offer goes.
    {
      ...row('steps', {}, 0),
      kind: 'concession_schedule',
      value: { steps: [100], fullLimitNeedsTrade: false },
    } as ActivePolicyRow,
  ];
  Object.assign(store, {
    activeRows: async () => rows,
    legacy: async () => ({ maxDiscountPercent: null, floors: [] }),
    familiesFor: async (_org: string, ids: Array<string | null | undefined>) =>
      new Map(ids.filter((i): i is string => i === OWN || i === SIB).map((i) => [i, 'sofas'] as [string, string])),
    customerTypeOfLead: async () => null,
  });
  return store;
}

const gate = () => new PolicyGateService(makeStore(), {} as any);
const turn = {
  organizationId: ORG,
  leadId: null,
  conversationId: null,
  turnId: null,
  record: false,
  noHistory: true,
};

describe('discount limit scopes on the brain v3 path (F1)', () => {
  it('effective(): product 3 % beats category 8 % and business 5 %; a sibling gets 8 %; no category gets 5 %', async () => {
    const s = makeStore();
    expect((await s.effective(ORG, { productId: OWN })).values.discount_limit.maxPercent).toBe(3);
    expect((await s.effective(ORG, { productId: SIB })).values.discount_limit.maxPercent).toBe(8);
    expect((await s.effective(ORG, { productId: OTHER })).values.discount_limit.maxPercent).toBe(5);
    expect((await s.effective(ORG, null)).values.discount_limit.maxPercent).toBe(5);
  });

  it('runNegotiation (product id only) never offers more than 3 % off for the product with its own limit', async () => {
    const g = gate();
    const listPrice = 1000;
    for (const percent of [2, 5, 8, 12, 20, 40]) {
      const { result } = await runNegotiation(g, turn, { id: OWN, name: 'Grey sofa', basePrice: listPrice }, { percent, tradeOffered: true });
      if (result.action === 'offer' || result.action === 'accept')
        expect(Number(result.price)).toBeGreaterThanOrEqual(listPrice * 0.97 - 1e-9);
    }
  });

  it('nextOffer over a whole haggle stays at or above 3 % off (own limit) and reaches the 8 % category room for a sibling', async () => {
    const g = gate();
    const haggle = async (productId: string) => {
      const history: NegotiationHistoryItem[] = [];
      let lowest = Infinity;
      for (const percent of [5, 10, 10, 15, 20, 30]) {
        const d = await g.nextOffer({
          organizationId: ORG,
          listPrice: 1000,
          productId,
          productName: 'x',
          ask: { percent, tradeOffered: true },
          history,
          record: false,
        });
        history.push({ kind: 'counter_offer', price: 1000 * (1 - percent / 100), pastLimit: d.pastLimit });
        if (d.action === 'offer' || d.action === 'accept') {
          history.push({ kind: 'offer', price: d.price });
          lowest = Math.min(lowest, d.price);
        }
        if (d.action === 'hand_over') break;
      }
      return lowest;
    };
    expect(await haggle(OWN)).toBeGreaterThanOrEqual(970);
    const sib = await haggle(SIB);
    expect(sib).toBeGreaterThanOrEqual(920);
    expect(sib).toBeLessThan(970);
  });

  it('checkReply blocks a 5 % off price for the 3 % product even when the caller passes no category', async () => {
    const r = await gate().checkReply({
      organizationId: ORG,
      reply: 'For you the Grey sofa is ₹950.',
      products: [{ name: 'Grey sofa', listPrice: 1000, productId: OWN }],
      mode: 'enforce',
    });
    expect(r.allowed[0].limitPercent).toBe(3);
    expect(r.allowed[0].lowestAllowed).toBe(970);
    expect(r.verdict).toBe('block');
  });

  it('checkReply lets the sibling product go to 8 % off (category limit)', async () => {
    const r = await gate().checkReply({
      organizationId: ORG,
      reply: 'For you the Blue sofa is ₹930.',
      products: [{ name: 'Blue sofa', listPrice: 1000, productId: SIB }],
      mode: 'enforce',
    });
    expect(r.allowed[0].limitPercent).toBe(8);
    expect(r.verdict).toBe('pass');
  });
});
