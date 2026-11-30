import {
  DEFAULT_FOLLOWUPS_V3_SETTINGS,
  featureOn,
  type FollowupDraftInput,
} from './contracts.js';
import {
  checkFollowupDraft,
  customerLanguage,
  isMediaPlaceholder,
  languageOfText,
  realCustomerName,
  slotsAnsweredInChat,
  slotsAsked,
  templateFitsTruthfully,
} from './followup-context.util.js';
import { parsePromisedTime, hotSignalsIn } from './promised-time.util.js';
import { buildHandoverContext } from './handover-context.util.js';
import { lostReasonFromText } from './lost-reasons.util.js';
import { detectWinbackChange, type CurrentProduct } from './winback.util.js';
import { draftFollowup, type DraftModel } from './followup-drafter.core.js';
import { resolveFollowupsV3Settings } from './followups-v3-settings.service.js';
import { seedVocabulary } from '../../products/business-vocabulary/testing/seed-vocab.js';

const STONE = seedVocabulary('stone-expert');

const DROPPED = '​';

describe('P14 settings', () => {
  it('is off by default: every feature off', () => {
    const s = resolveFollowupsV3Settings(undefined);
    expect(s.enabled).toBe(false);
    for (const f of [
      'contextDrafts',
      'truthfulTemplates',
      'bestTime',
      'promisedTimes',
      'handoverContext',
      'holdingLine',
      'hotLeadAlert',
      'lostReasons',
      'winBack',
    ] as const) {
      expect(featureOn(s, f)).toBe(false);
    }
  });
  it('needs the master switch and the feature switch', () => {
    expect(
      featureOn(
        { ...DEFAULT_FOLLOWUPS_V3_SETTINGS, enabled: true },
        'contextDrafts',
      ),
    ).toBe(true);
    expect(
      featureOn({ ...DEFAULT_FOLLOWUPS_V3_SETTINGS, enabled: true }, 'winBack'),
    ).toBe(false);
    expect(
      featureOn(
        { ...DEFAULT_FOLLOWUPS_V3_SETTINGS, enabled: false, winBack: true },
        'winBack',
      ),
    ).toBe(false);
  });
  it('clamps numbers and drops unknown keys', () => {
    const s = resolveFollowupsV3Settings({
      winBackDailyCap: 9999,
      junk: 1,
      enabled: 'yes',
    });
    expect(s.winBackDailyCap).toBe(200);
    expect((s as any).junk).toBeUndefined();
    expect(s.enabled).toBe(false);
  });
});

describe('real customer name', () => {
  it.each([
    'Mr_Rishav_Thakur_027',
    'rishav.thakur',
    '@rishav',
    'rishav027',
    '+91 98290 12345',
    'WhatsApp User',
    'Lead 1234',
    'Unknown',
    'Sir',
  ])('drops the handle or placeholder %s', (n) =>
    expect(realCustomerName(n)).toBeNull(),
  );
  it.each([
    ['Rishav Thakur', 'Rishav Thakur'],
    ['Mr. Sharma', 'Mr. Sharma'],
    ['सुनील', 'सुनील'],
  ])('keeps %s', (n, out) => expect(realCustomerName(n)).toBe(out));
});

describe('language', () => {
  it('reads Hinglish, Hindi and English', () => {
    expect(languageOfText('bhai rate kya hai flooring ke liye')).toBe(
      'hinglish',
    );
    expect(languageOfText('कितने का है यह पत्थर')).toBe('hindi');
    expect(languageOfText('What is the price of this marble per sqft')).toBe(
      'english',
    );
  });
  it('follows the customer, not our messages', () => {
    expect(
      customerLanguage([
        {
          role: 'ai',
          text: 'Hello, how can I help you today with your stone?',
        },
        { role: 'customer', text: 'mujhe flooring ke liye chahiye' },
        { role: 'customer', text: 'rate batao' },
      ]),
    ).toBe('hinglish');
  });
});

describe('nothing already answered is asked again', () => {
  const chat = [
    {
      role: 'ai' as const,
      text: 'Sahi options bhejne ke liye bata dijiye ki material kis kaam ke liye chahiye?',
    },
    { role: 'customer' as const, text: 'Flooring' },
    { role: 'ai' as const, text: 'Aap kis city se hain?' },
    { role: 'customer' as const, text: 'Gurugram' },
  ];
  it('learns answers from the chat', () => {
    const known = slotsAnsweredInChat(chat);
    expect(known.use).toBe('Flooring');
    expect(known.city).toBe('Gurugram');
  });
  it('flags a draft that re-asks the use (the real Stone eXpert case)', () => {
    const hits = checkFollowupDraft({
      text: 'Namaste ji, material kis kaam ke liye chahiye?',
      known: { use: 'Flooring' },
      rawName: null,
      cleanName: null,
      language: 'hinglish',
      unanswered: [],
    });
    expect(hits.map((h) => h.kind)).toContain('asks_known');
  });
  it('lets a draft that uses the answer through', () => {
    expect(
      checkFollowupDraft({
        text: 'Aapki flooring ke liye Burberry Beige ki 2 nayi photos bheji hain, kal 11 baje call karun ya 4 baje?',
        known: { use: 'Flooring', city: 'Gurugram' },
        rawName: null,
        cleanName: null,
        language: 'hinglish',
        unanswered: [],
      }),
    ).toEqual([]);
  });
  it('knows which slot a question asks', () => {
    // The unit is the business's own (Stone eXpert sells by sqft): with its data loaded, as before.
    expect(
      slotsAsked('Roughly how many sqft is the flooring?', STONE),
    ).toContain('quantity');
    expect(slotsAsked('Marble ya granite, kaunsa chahiye?', STONE)).toContain(
      'product',
    );
    // Without it, a unit word is not a quantity question; "how much quantity" still is.
    expect(slotsAsked('Roughly how many sqft is the flooring?')).not.toContain(
      'quantity',
    );
    expect(slotsAsked('Kitni quantity chahiye?')).toContain('quantity');
    expect(slotsAsked('Which city are you from?')).toContain('city');
    expect(slotsAsked('We have Burberry Beige in stock.')).toEqual([]);
  });
});

describe('name, language, reason and repeat checks', () => {
  const base = {
    known: {},
    cleanName: null,
    language: 'hinglish' as const,
    unanswered: [] as string[],
  };
  it('never addresses the raw handle', () => {
    const hits = checkFollowupDraft({
      ...base,
      rawName: 'Mr_Rishav_Thakur_027',
      text: 'Namaste Mr_Rishav_Thakur_027 ji, photos bhej doon?',
    });
    expect(hits.map((h) => h.kind)).toContain('raw_handle');
  });
  it('flags a language flip', () => {
    const hits = checkFollowupDraft({
      ...base,
      rawName: null,
      text: 'Hello, we have new beige marble in stock for your flooring project, shall I share photos?',
    });
    expect(hits.map((h) => h.kind)).toContain('wrong_language');
  });
  it('flags a bare check-in', () => {
    const hits = checkFollowupDraft({
      ...base,
      rawName: null,
      language: 'english',
      text: 'Hi, just checking in!',
    });
    expect(hits.map((h) => h.kind)).toContain('no_reason');
  });
  it('flags re-asking a question the customer ignored, in other words', () => {
    const hits = checkFollowupDraft({
      ...base,
      rawName: null,
      unanswered: ['Roughly how many sqft is the flooring?'],
      text: 'Aapka kaam kitne sqft ka hai? Bata dein to rate bhej dunga.',
      vocab: STONE,
    });
    expect(hits.map((h) => h.kind)).toContain('repeats_unanswered');
  });
  it('flags a repeat of an unanswered message', () => {
    const u =
      'Kya main aapko Burberry Beige ki photos bhej doon flooring ke liye?';
    const hits = checkFollowupDraft({
      ...base,
      rawName: null,
      unanswered: [u],
      text: u,
    });
    expect(hits.map((h) => h.kind)).toContain('repeats_unanswered');
  });
});

describe('window-closed templates must be truthful', () => {
  const p = (over: Partial<Parameters<typeof templateFitsTruthfully>[0]>) => ({
    id: 't1',
    name: 'nudge',
    bodyText: 'Namaste {{1}} ji, aapne {{2}} ke liye enquiry ki thi.',
    bodyVariables: ['1', '2'],
    values: [DROPPED, 'Silvia beige'],
    fallbacks: ['1'],
    missing: [],
    blockedReason: null,
    text: 'Namaste ji, aapne Silvia beige ke liye enquiry ki thi.',
    ...over,
  });
  it('accepts a dropped name', () =>
    expect(templateFitsTruthfully(p({}), {}, DROPPED).ok).toBe(true));
  it('rejects a stand-in product', () =>
    expect(
      templateFitsTruthfully(
        p({ values: [DROPPED, 'Marble / Granite'], fallbacks: ['1', '2'] }),
        {},
        DROPPED,
      ).ok,
    ).toBe(false));
  it('rejects one that asks what is known', () =>
    expect(
      templateFitsTruthfully(
        p({ text: 'Namaste ji, material kis kaam ke liye chahiye?' }),
        { use: 'Flooring' },
        DROPPED,
      ).ok,
    ).toBe(false));
  it('rejects a missing value and an unsafe text', () => {
    expect(templateFitsTruthfully(p({ missing: ['3'] }), {}, DROPPED).ok).toBe(
      false,
    );
    expect(
      templateFitsTruthfully(
        p({ blockedReason: 'your requirement' }),
        {},
        DROPPED,
      ).ok,
    ).toBe(false);
  });
  it('rejects a handle as the name', () =>
    expect(
      templateFitsTruthfully(
        p({ text: 'Namaste Mr_Rishav_Thakur_027 ji, photos ready hain.' }),
        {},
        DROPPED,
      ).ok,
    ).toBe(false));
});

describe('promised times', () => {
  const sent = new Date('2026-11-24T06:00:00Z'); // 11:30 IST, Tuesday
  const now = new Date('2026-11-24T06:05:00Z');
  it('"kal 4 baje call karna" → tomorrow 16:00 IST, a call', () => {
    const p = parsePromisedTime('kal 4 baje call karna', sent, 'customer', {
      now,
    })!;
    expect(p.kind).toBe('call');
    expect(p.exactTime).toBe(true);
    expect(p.at.toISOString()).toBe('2026-11-25T10:30:00.000Z');
  });
  it('"after Diwali" said before Diwali → a few days after it', () => {
    const p = parsePromisedTime(
      'Diwali ke baad call karna',
      new Date('2026-11-01T06:00:00Z'),
      'customer',
      { now: new Date('2026-11-01T06:05:00Z') },
    )!;
    expect(p.at.toISOString().slice(0, 10)).toBe('2026-11-13');
  });
  it('a weekday visit by the customer', () => {
    const p = parsePromisedTime('friday ko aaunga showroom', sent, 'customer', {
      now,
    })!;
    expect(p.kind).toBe('visit');
    expect(p.at.toISOString().slice(0, 10)).toBe('2026-11-27');
  });
  it('ignores a date without a promise and the past', () => {
    expect(
      parsePromisedTime('kal ka rate kya tha', sent, 'customer', { now }),
    ).toBeNull();
    expect(
      parsePromisedTime('kal bheja tha photo', sent, 'customer', { now }),
    ).toBeNull();
  });
});

describe('hot-lead signals', () => {
  it('reads final rate, advance and visit', () => {
    expect(hotSignalsIn('final rate kya hoga?')).toContain('final_rate');
    expect(hotSignalsIn('advance kitna dena hoga')).toContain(
      'advance_payment',
    );
    expect(hotSignalsIn('kal visit pakka, address bhejo')).toContain(
      'visit_confirmed',
    );
    expect(hotSignalsIn('photos bhejo')).toEqual([]);
  });
});

describe('media placeholders are not customer words', () => {
  it('drops [Audio] / [Image] lines', () => {
    expect(isMediaPlaceholder('[Audio] / [Image]')).toBe(true);
    expect(isMediaPlaceholder('[Image]')).toBe(true);
    expect(isMediaPlaceholder('rate batao [Image]')).toBe(false);
  });
});

describe('hand-over summary', () => {
  it('has the three lines with what is known, offered and open', () => {
    const ctx = buildHandoverContext({
      facts: [{ topic: 'objection', text: 'Thinks the price is high' }],
      known: { use: 'flooring', city: 'Gurugram', product: 'Burberry Beige' },
      deal: {
        items: [
          {
            kind: 'price_quote',
            productName: 'Burberry Beige',
            amount: 285,
            unit: 'sqft',
          },
          {
            kind: 'customer_ask',
            productName: 'Burberry Beige',
            amount: 250,
            unit: 'sqft',
          },
          { kind: 'promise', status: 'open', note: 'send video of slab' },
        ],
        summary: 'Burberry Beige ₹285/sqft quoted',
      },
      lastCustomerMessages: ['final kitna?'],
      reason: 'AI Escalated: customer wants a lower price',
      customerName: null,
      language: 'hinglish',
    });
    expect(ctx.lines[0]).toMatch(
      /^Wants: Burberry Beige, for flooring, in Gurugram/,
    );
    expect(ctx.lines[1]).toMatch(/quoted Burberry Beige ₹285\/sqft/);
    expect(ctx.lines[2]).toMatch(/customer asks ₹250/);
    expect(ctx.lines[2]).toMatch(/we promised: send video of slab/);
    expect(ctx.lines[2]).toMatch(/not known yet: quantity, timeline/);
  });
});

describe('lost reasons from staff notes', () => {
  it.each([
    ['rate zyada laga', 'price_too_high'],
    ['kahi aur se le liya', 'bought_elsewhere'],
    ['phone nahi utha raha, no response', 'no_response'],
    ['diwali ke baad dekhenge', 'not_now'],
    ['transport bhada zyada', 'freight_or_distance'],
  ])('%s → %s', (t, code) => expect(lostReasonFromText(t)?.code).toBe(code));
  it('is not sure when two reasons appear', () =>
    expect(lostReasonFromText('price high and no response')?.sure).toBe(false));
});

describe('win-back needs a true changed reason', () => {
  const lostAt = new Date('2026-10-01T00:00:00Z');
  const prod = (over: Partial<CurrentProduct>): CurrentProduct => ({
    id: 'p1',
    name: 'Burberry Beige',
    price: 285,
    isActive: true,
    createdAt: new Date('2026-01-01'),
    categoryId: null,
    text: 'beige marble',
    ...over,
  });
  const base = {
    lostAt,
    stillNotStocked: false,
    freightChanges: [],
    minDropPercent: 5,
  };
  it('price drop above the minimum → proposal with old and new price', () => {
    const ev = detectWinbackChange({
      ...base,
      reason: 'price_too_high',
      snapshot: {
        products: [{ id: 'p1', name: 'Burberry Beige', price: 300 }],
      },
      products: [prod({})],
    });
    expect(ev?.kind).toBe('price_drop');
    expect(ev?.reason).toMatch(/₹300 to ₹285/);
  });
  it('no drop (or a small one) → nothing', () => {
    expect(
      detectWinbackChange({
        ...base,
        reason: 'price_too_high',
        snapshot: { products: [{ id: 'p1', name: 'x', price: 290 }] },
        products: [prod({})],
      }),
    ).toBeNull();
    expect(
      detectWinbackChange({
        ...base,
        reason: 'price_too_high',
        snapshot: { products: [{ id: 'p1', name: 'x', price: 285 }] },
        products: [prod({})],
      }),
    ).toBeNull();
  });
  it('not stocked → only a matching product added after the loss, and not while D2 still says not stocked', () => {
    const fresh = prod({
      id: 'p2',
      name: 'Silvia Beige Marble',
      createdAt: new Date('2026-11-10'),
    });
    const snap = { wanted: 'silvia beige' };
    expect(
      detectWinbackChange({
        ...base,
        reason: 'not_stocked',
        snapshot: snap,
        products: [fresh],
      })?.kind,
    ).toBe('now_in_stock');
    expect(
      detectWinbackChange({
        ...base,
        reason: 'not_stocked',
        snapshot: snap,
        products: [
          prod({
            id: 'p3',
            name: 'Silvia Beige',
            createdAt: new Date('2026-09-01'),
          }),
        ],
      }),
    ).toBeNull();
    expect(
      detectWinbackChange({
        ...base,
        stillNotStocked: true,
        reason: 'not_stocked',
        snapshot: snap,
        products: [fresh],
      }),
    ).toBeNull();
  });
  it('freight → only a recorded change for their city after the loss', () => {
    const fc = [
      {
        id: 'f1',
        city: 'Gurugram',
        note: 'now ₹18,000 per truck',
        createdAt: new Date('2026-11-01'),
      },
    ];
    expect(
      detectWinbackChange({
        ...base,
        freightChanges: fc,
        reason: 'freight_or_distance',
        snapshot: { city: 'gurugram' },
        products: [],
      })?.kind,
    ).toBe('freight_changed');
    expect(
      detectWinbackChange({
        ...base,
        freightChanges: fc,
        reason: 'freight_or_distance',
        snapshot: { city: 'Jaipur' },
        products: [],
      }),
    ).toBeNull();
  });
  it('reasons that cannot change give nothing', () =>
    expect(
      detectWinbackChange({
        ...base,
        reason: 'bought_elsewhere',
        snapshot: {},
        products: [prod({})],
      }),
    ).toBeNull());
});

describe('drafter core', () => {
  const input: FollowupDraftInput & { rawName: string | null } = {
    customerName: null,
    rawName: 'Mr_Rishav_Thakur_027',
    language: 'hinglish',
    customerFileText: '<customer_file>Use: flooring</customer_file>',
    dealSummary: 'Burberry Beige ₹285/sqft quoted',
    preparedText: '',
    nextMove: 'offer a call time',
    known: { use: 'Flooring' },
    chat: [{ role: 'customer', text: 'Flooring' }],
    unanswered: [],
    plannedIdea: null,
    trueReason: null,
    productName: null,
    ruleBlock: '',
    businessName: 'Shree Ram Stones',
  };
  const model = (answers: string[]): DraftModel & { calls: string[] } => {
    const calls: string[] = [];
    return {
      model: 'fake',
      calls,
      async generate(_s, prompt) {
        calls.push(prompt);
        return {
          data: { message: answers.shift() || '', reason_given: 'r' },
          costUsd: 0.01,
        };
      },
    };
  };
  it('rewrites once with fix notes when the first draft re-asks a known slot', async () => {
    const m = model([
      'Namaste ji, material kis kaam ke liye chahiye?',
      'Aapki flooring ke liye Burberry Beige ₹285 wala rate abhi bhi hai, kal 4 baje call karun?',
    ]);
    const d = await draftFollowup(input, m);
    expect(d.hits).toEqual([]);
    expect(d.attempts).toBe(2);
    expect(m.calls[1]).toMatch(/FIX THESE/);
    expect(d.costUsd).toBeCloseTo(0.02);
  });
  it('the prompt carries the customer file, deal memory, next move and the known list, and no handle', async () => {
    const m = model([
      'Aapki flooring ke liye Burberry Beige ka rate ₹285 hi hai, kal 4 baje call karun?',
    ]);
    await draftFollowup(input, m);
    expect(m.calls[0]).toMatch(/<customer_file>/);
    expect(m.calls[0]).toMatch(/DEAL MEMORY:\nBurberry Beige/);
    expect(m.calls[0]).toMatch(/PREPARED NEXT MOVE: offer a call time/);
    expect(m.calls[0]).toMatch(/- use: Flooring/);
    expect(m.calls[0]).not.toMatch(/Rishav/);
  });
  it('a policy gate hit counts as a failed check', async () => {
    const m = model([
      'Aapki flooring ke liye 30% discount de dete hain, kal 4 baje call karun?',
      'Aapki flooring ke liye 30% discount de dete hain, kal 4 baje call karun?',
    ]);
    const d = await draftFollowup(input, m, async (t) =>
      /discount/.test(t) ? [{ kind: 'policy', detail: 'past the limit' }] : [],
    );
    expect(d.hits.map((h) => h.kind)).toContain('policy');
  });
});
