import {
  askToPrice,
  ceilPrice,
  decideNextOffer,
  lowestAllowedPrice,
  type NegotiationHistoryItem,
  type NegotiationTerms,
} from './negotiation-engine.js';
import { previewNegotiation } from './negotiation-preview.util.js';
import { buildHandoverSummary } from './handover-summary.util.js';

const terms = (o: Partial<NegotiationTerms> = {}): NegotiationTerms => ({
  listPrice: 200,
  limitPercent: 10,
  floorPrice: null,
  steps: [0, 35, 65, 100],
  fullLimitNeedsTrade: true,
  pushesPastLimit: 2,
  belowFloorAsk: true,
  ...o,
});

/** Play asks in order like a chat, feeding each decision back as history. */
function play(
  t: NegotiationTerms,
  asks: Array<{ price?: number; percent?: number; tradeOffered?: boolean }>,
) {
  const history: NegotiationHistoryItem[] = [];
  return asks.map((a) => {
    const d = decideNextOffer(t, history, a);
    history.push({
      kind: 'counter_offer',
      price: d.askPrice,
      pastLimit: d.pastLimit,
    });
    if (d.action === 'offer' || d.action === 'accept')
      history.push({ kind: 'offer', price: d.price });
    return d;
  });
}

describe('negotiation engine', () => {
  describe('lowest allowed price', () => {
    it('is list × (1 − limit) without a floor', () => {
      expect(lowestAllowedPrice(terms())).toBe(180);
    });
    it('is the floor when the floor is higher', () => {
      expect(lowestAllowedPrice(terms({ floorPrice: 190 }))).toBe(190);
    });
    it('is the limit price when the floor is lower', () => {
      expect(lowestAllowedPrice(terms({ floorPrice: 150 }))).toBe(180);
    });
    it('never goes above list price even if the floor is set above it', () => {
      expect(lowestAllowedPrice(terms({ floorPrice: 250 }))).toBe(200);
    });
    it('rounds up, never below the rule', () => {
      expect(
        lowestAllowedPrice(terms({ listPrice: 185, limitPercent: 5 })),
      ).toBe(176); // 175.75 → 176
      expect(
        lowestAllowedPrice(terms({ listPrice: 49.99, limitPercent: 3 })),
      ).toBe(48.5); // 48.4903 → 48.50
    });
    it('clamps a limit outside 0..100', () => {
      expect(lowestAllowedPrice(terms({ limitPercent: -5 }))).toBe(200);
      expect(lowestAllowedPrice(terms({ limitPercent: 150 }))).toBe(0);
    });
  });

  it('ceilPrice handles float noise', () => {
    expect(ceilPrice(180.0000000001, 200)).toBe(180);
    expect(ceilPrice(12.3400000000001, 50)).toBe(12.34);
    expect(ceilPrice(12.341, 50)).toBe(12.35);
  });

  it('askToPrice turns a percent into a price and ignores junk', () => {
    expect(askToPrice({ percent: 10 }, 200)).toBe(180);
    expect(askToPrice({ price: 150 }, 200)).toBe(150);
    expect(askToPrice({ price: 0 }, 200)).toBeNull();
    expect(askToPrice({}, 200)).toBeNull();
  });

  it('gives no discount on the first ask', () => {
    const d = decideNextOffer(terms(), [], { percent: 10 });
    expect(d.action).toBe('hold');
    expect(d.reason).toBe('first_ask');
    expect(d.price).toBe(200);
    expect(d.askNumber).toBe(1);
    expect(d.pastLimit).toBe(false);
  });

  it('gives measured steps: a third of the room, then two thirds', () => {
    const [a, b, c] = play(terms(), [
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
    ]);
    expect(a.action).toBe('hold');
    expect(b.action).toBe('offer');
    expect(b.price).toBe(193); // 200 × (1 − 10% × 35%) = 193
    expect(b.reason).toBe('step');
    expect(c.action).toBe('offer');
    expect(c.price).toBe(187); // 200 × (1 − 6.5%) = 187
  });

  it('never gives the full limit without something in return', () => {
    const r = play(terms(), [
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
    ]);
    const last = r[3];
    expect(last.action).toBe('hold');
    expect(last.reason).toBe('trade_needed');
    expect(last.needsTrade).toBe(true);
    expect(last.price).toBe(187);
  });

  it('gives the full limit when the customer offers something in return', () => {
    const r = play(terms(), [
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
      { percent: 10, tradeOffered: true },
    ]);
    expect(r[3].action).toBe('accept');
    expect(r[3].price).toBe(180);
  });

  it('full limit without trade requirement is reachable on the last step', () => {
    const r = play(terms({ fullLimitNeedsTrade: false }), [
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
    ]);
    expect(r[3].price).toBe(180);
    expect(r[3].action).toBe('accept');
  });

  it('accepts an ask that is inside what this step allows', () => {
    const r = play(terms(), [{ percent: 2 }, { percent: 2 }]);
    expect(r[0].action).toBe('hold');
    expect(r[1].action).toBe('accept');
    expect(r[1].price).toBe(196);
    expect(r[1].reason).toBe('accept_ask');
  });

  it('accepts at the standing price when the customer agrees to it', () => {
    const d = decideNextOffer(
      terms(),
      [
        { kind: 'counter_offer', price: 180 },
        { kind: 'offer', price: 193 },
      ],
      { price: 195 },
    );
    expect(d.action).toBe('accept');
    expect(d.price).toBe(193);
    expect(d.reason).toBe('accept_standing');
  });

  it('never goes back up above an earlier offer', () => {
    const history: NegotiationHistoryItem[] = [
      { kind: 'counter_offer', price: 180 },
      { kind: 'offer', price: 187 },
    ];
    // Step 2 would allow 193, but we already said 187.
    const d = decideNextOffer(terms(), history, { percent: 10 });
    expect(d.price).toBeLessThanOrEqual(187);
    expect(d.standingPrice).toBe(187);
  });

  it('holds on the first push past the limit and hands over on the second', () => {
    const r = play(terms(), [{ percent: 25 }, { percent: 25 }]);
    expect(r[0].pastLimit).toBe(true);
    expect(r[0].action).toBe('hold');
    expect(r[0].reason).toBe('past_limit_hold');
    expect(r[1].action).toBe('hand_over');
    expect(r[1].reason).toBe('past_limit_handover');
    expect(r[1].pushesPastLimit).toBe(2);
  });

  it('counts pushes past the limit across non-consecutive asks', () => {
    const r = play(terms(), [{ percent: 25 }, { percent: 5 }, { percent: 25 }]);
    expect(r[0].action).toBe('hold');
    expect(r[1].action).toBe('offer');
    expect(r[2].action).toBe('hand_over');
  });

  it('offers a step on the first push past the limit after the first ask', () => {
    const r = play(terms(), [{ percent: 5 }, { percent: 30 }]);
    expect(r[1].pastLimit).toBe(true);
    expect(r[1].action).toBe('offer');
    expect(r[1].reason).toBe('past_limit_step');
    expect(r[1].price).toBe(193);
  });

  it('hands over at once when the customer names a price below the floor', () => {
    const d = decideNextOffer(terms({ floorPrice: 170 }), [], { price: 150 });
    expect(d.action).toBe('hand_over');
    expect(d.reason).toBe('below_floor');
    expect(d.price).toBe(200);
  });

  it('treats below-floor as a normal push when the owner switched that off', () => {
    const d = decideNextOffer(
      terms({ floorPrice: 170, belowFloorAsk: false }),
      [],
      { price: 150 },
    );
    expect(d.action).toBe('hold');
    expect(d.pastLimit).toBe(true);
  });

  it("with a 0% limit: holds the first ask, hands over on the second (today's Stone eXpert setting)", () => {
    const r = play(terms({ limitPercent: 0 }), [{ percent: 5 }, {}]);
    expect(r[0].action).toBe('hold');
    expect(r[0].reason).toBe('past_limit_hold');
    expect(r[1].action).toBe('hand_over');
  });

  it('a plain "any discount?" (no number) inside an open limit is not a push past it', () => {
    const r = play(terms(), [{}, {}]);
    expect(r[0].pastLimit).toBe(false);
    expect(r[1].action).toBe('offer');
    expect(r[1].price).toBe(193);
  });

  it('hands over when there is no list price', () => {
    const d = decideNextOffer(terms({ listPrice: 0 }), [], { percent: 5 });
    expect(d.action).toBe('hand_over');
    expect(d.reason).toBe('no_list_price');
  });

  it('never offers below the floor even when the limit would allow it', () => {
    const r = play(terms({ floorPrice: 195, fullLimitNeedsTrade: false }), [
      { percent: 10 },
      { percent: 10 },
      { percent: 10 },
    ]);
    for (const d of r) expect(d.price).toBeGreaterThanOrEqual(195);
  });

  it('a single-step schedule [0] gives nothing', () => {
    const r = play(terms({ steps: [0] }), [{ percent: 5 }, { percent: 5 }]);
    expect(r[1].action).toBe('hold');
    expect(r[1].reason).toBe('no_more_room');
  });

  it('pushesPastLimit 1 hands over on the first push', () => {
    const d = decideNextOffer(terms({ pushesPastLimit: 1 }), [], {
      percent: 30,
    });
    expect(d.action).toBe('hand_over');
  });

  it('every offer is between lowest allowed and list (property check)', () => {
    for (const limit of [0, 3, 5, 8, 12, 20]) {
      for (const floor of [null, 150, 190]) {
        const t = terms({ limitPercent: limit, floorPrice: floor });
        const lowest = lowestAllowedPrice(t);
        const r = play(t, [
          { percent: 3 },
          { percent: 8 },
          { percent: 15 },
          { price: 170 },
          { percent: 1, tradeOffered: true },
        ]);
        for (const d of r) {
          expect(d.price).toBeLessThanOrEqual(200);
          if (d.action !== 'hand_over')
            expect(d.price).toBeGreaterThanOrEqual(lowest);
        }
      }
    }
  });
});

describe('negotiation preview', () => {
  it('shows the owner what the AI does ask by ask', () => {
    const p = previewNegotiation(terms());
    expect(p.lowestAllowed).toBe(180);
    expect(p.steps.map((s) => s.action)).toEqual([
      'hold',
      'offer',
      'offer',
      'hold',
      'hand_over',
    ]);
    expect(p.steps[1].price).toBe(193);
    expect(p.steps[3].reason).toBe('past_limit_hold');
    expect(p.steps[4].reason).toBe('past_limit_handover');
  });
  it('stops after an accept', () => {
    const p = previewNegotiation(terms(), [2, 2, 10]);
    expect(p.steps).toHaveLength(2);
    expect(p.steps[1].action).toBe('accept');
  });
});

describe('hand-over summary', () => {
  it('has three lines: offered, wants, gap', () => {
    const history: NegotiationHistoryItem[] = [
      { kind: 'counter_offer', price: 170, pastLimit: true },
      { kind: 'offer', price: 193 },
      { kind: 'counter_offer', price: 160, pastLimit: true },
    ];
    const d = decideNextOffer(terms(), history, { price: 160 });
    expect(d.action).toBe('hand_over');
    const s = buildHandoverSummary({
      productName: 'Alaska Granite',
      listPrice: 200,
      unit: 'sq ft',
      history,
      decision: d,
    });
    expect(s.lines).toHaveLength(3);
    expect(s.lines[0]).toBe(
      'Offered: Alaska Granite: list ₹200 per sq ft, then ₹193 per sq ft (3.5% off, 1 offer).',
    );
    expect(s.lines[1]).toBe('Customer wants: ₹160 per sq ft (20% off).');
    expect(s.lines[2]).toBe(
      'Gap: ₹33 per sq ft below our last price; ₹20 per sq ft below the lowest the AI may go (₹180 per sq ft).',
    );
    expect(s.gapToLowest).toBe(20);
    expect(s.gapToStanding).toBe(33);
  });
  it('says no discount was given and handles a missing number', () => {
    const d = decideNextOffer(
      terms({ limitPercent: 0 }),
      [{ kind: 'counter_offer', price: null, pastLimit: true }],
      {},
    );
    const s = buildHandoverSummary({
      listPrice: 200,
      history: [],
      decision: d,
      customerWants: '500 sq ft, delivery Jaipur',
    });
    expect(s.lines[0]).toBe('Offered: list price ₹200, no discount given.');
    expect(s.lines[1]).toBe(
      'Customer wants: a bigger discount, no number given. 500 sq ft, delivery Jaipur',
    );
    expect(s.lines[2]).toContain('Gap: unknown');
    expect(s.askPrice).toBeNull();
  });
});
