import { findUngroundedMoneyFigures } from '../services/orchestration-v2/validate-correction-guard.util.js';
import { DEFAULT_SALES_GUARDS } from '../utils/sales-guards.util.js';
import { resolveBrainV3Flag } from './brain-v3-flag.util.js';
import { runDefaultChecks } from './default-providers.js';
import type { PolicyGateInput } from './contracts.js';
import {
  findChatPriceConflicts,
  findNonTeamPhone,
  findTimePromise,
  findUnbackedStockClaims,
  findUnsourcedMoney,
  isDeliberateSilence,
  lotMarks,
  moneyIn,
  moneyRangesIn,
  replyLanguageOf,
  safeFallbackMessages,
} from './hard-limit-checks.util.js';
import { safeLineFor } from './brain-v3-loop.js';

// A business's own texts as the prompt carries them (written like a handbook, any trade).
const STONE_PROMPT = [
  'Ranges: Italian ₹185-2,150, Indian ₹95-176, Alaska ₹125-490 per sq ft.',
  '- Within 300 km of the factory, freight is ₹10 per sq ft. Give the delivered rate as material rate + ₹10.',
  '- Vehicle freight by city (Canter / mini truck / truck / trailer): Jaipur ₹4k / 7k / 12k / 22k; Delhi ₹10k / 18k / 30k / 55k; Kolkata ₹20k / 36k / 62k / 1.28L; Hyderabad ₹20k / 36k / 62k / 1.3L. Always say the final freight is confirmed at dispatch.',
  '- Timing, as an estimate only: dispatch usually 2-4 days after payment, then transit usually about Jaipur / Delhi NCR 2-3 days, Hyderabad / Kolkata 5-6.',
  '- Answer size, thickness, slab count and lot number only from the product data.',
].join('\n');

// A non-stone business: a sofa maker with its own delivery table and timing.
const SOFA_PROMPT = [
  '- Delivery charges: Pune ₹1,500; Mumbai ₹800; Nashik ₹2,200.',
  '- Delivery usually takes about 7-10 days after the order is confirmed.',
  '- Sofa sets range ₹24,000-85,000.',
].join('\n');

const search = (products: Array<Record<string, unknown>>) =>
  JSON.stringify({ products });

const src = (over: Partial<Parameters<typeof findUnsourcedMoney>[1]> = {}) => ({
  promptText: STONE_PROMPT,
  toolResults: [] as string[],
  conversationText: '',
  ...over,
});

describe('money figures (invent_price)', () => {
  it('reads currency-marked amounts, short forms and rates', () => {
    expect(moneyIn('₹36k total, Rs 1.28L, 455/-').map((m) => m.value)).toEqual([
      36000, 128000, 455,
    ]);
    expect(moneyIn('₹125 per sq ft')[0].perUnit).toBe(true);
    expect(moneyIn('₹125 प्रति वर्ग फुट')[0].perUnit).toBe(true);
    expect(moneyIn('₹500 lot')[0].value).toBe(500);
    expect(moneyRangesIn('₹125 to ₹190 tak')[0]).toMatchObject({
      low: 125,
      high: 190,
    });
  });

  it('blocks a range end no source gives (English)', () => {
    const tools = [search([{ name: 'Alaska White', basePrice: '125' }])];
    const r = findUnsourcedMoney(
      'Alaska granite ranges from ₹125 to ₹190 per sq ft.',
      src({ toolResults: tools }),
    );
    expect(r.map((x) => x.kind)).toEqual(['range']);
  });

  it('passes the range the handbook writes (Hinglish)', () => {
    expect(
      findUnsourcedMoney(
        'Alaska ₹125-490 per sq ft tak hai ji, aapka budget kya hai?',
        src(),
      ),
    ).toEqual([]);
  });

  it('passes a range that is exactly the lowest and highest lot found this turn', () => {
    const tools = [
      search([
        { name: 'Lot A', basePrice: '125' },
        { name: 'Lot B', basePrice: '190' },
      ]),
    ];
    expect(
      findUnsourcedMoney('Ye lots ₹125 se ₹190 tak hain.', src({ toolResults: tools })),
    ).toEqual([]);
  });

  it('blocks a per-unit rate worked out from a lump sum, keeps the listed amount', () => {
    const r = findUnsourcedMoney(
      'Kolkata ke liye mini truck ka freight lagbhag ₹36,000 hai, yaani ₹21 per sq ft.',
      src({ conversationText: 'Customer: 1700 sq ft chahiye, Kolkata' }),
    );
    expect(r).toEqual([{ figure: '₹21', kind: 'per_unit' }]);
  });

  it('blocks freight carried over from another city (Hindi)', () => {
    const r = findUnsourcedMoney(
      'पटना के लिए ट्रक भाड़ा लगभग ₹36,000 होगा।',
      src({ conversationText: 'Customer: पटना डिलीवरी चाहिए' }),
    );
    expect(r.map((x) => x.kind)).toContain('freight_city');
  });

  it('passes the listed freight of the city the customer named', () => {
    expect(
      findUnsourcedMoney(
        'For Kolkata a mini truck is about ₹36,000; the final freight is confirmed at dispatch.',
        src({ conversationText: 'Customer: delivery to kolkata' }),
      ),
    ).toEqual([]);
  });

  it('passes rate × quantity and rate + per-unit freight', () => {
    const tools = [search([{ name: 'Lot A', basePrice: '245' }])];
    expect(
      findUnsourcedMoney(
        'Lot A ₹245 per sq ft, delivered ₹255 per sq ft, 1000 sq ft = ₹2,45,000.',
        src({ toolResults: tools, conversationText: 'Customer: 1000 sq ft' }),
      ),
    ).toEqual([]);
  });

  it('non-stone business: delivery charge for an unlisted city is blocked, a listed one passes', () => {
    const s = (city: string) => ({
      promptText: SOFA_PROMPT,
      toolResults: [],
      conversationText: `Customer: delivery to ${city}?`,
    });
    expect(
      findUnsourcedMoney('Delivery to Pune is ₹1,500.', s('pune')),
    ).toEqual([]);
    expect(
      findUnsourcedMoney('Delivery charges to Surat would be ₹1,500.', s('surat'))
        .map((x) => x.kind),
    ).toContain('freight_city');
    expect(
      findUnsourcedMoney('Our sofa sets are ₹24,000-60,000.', s('pune')).map(
        (x) => x.kind,
      ),
    ).toEqual(['range']);
  });

  it('flag off: the old reply path keeps its own money check unchanged', () => {
    // Today's pipeline (validate-correction-guard) still accepts any number seen in a source.
    expect(
      findUngroundedMoneyFigures('Range ₹125 to ₹190.', {
        prompt: 'Lot X 190 sq ft',
        tools: '',
        conversation: 'Alaska ₹125',
      }),
    ).toEqual([]);
    expect(resolveBrainV3Flag(undefined).mode).toBe('off');
  });
});

describe('price already shown in the chat', () => {
  const tools = [search([{ name: 'Toronto Beige (Block 446)', basePrice: '245' }])];
  const chat =
    'Us: [sent 2 photos: Toronto Beige (Block 446) ₹315 per sq ft, Ice White (Block 447) ₹290 per sq ft]';

  it('marks of a lot', () => {
    expect(lotMarks('Carima (Italian Marble - Block 1/1913)')).toEqual(['1/1913']);
    expect(lotMarks('Toronto Beige (Block 446)')).toEqual(['446']);
    expect(lotMarks('Sofa 2400x1200 Oak')).toEqual(['sofa 2400x1200 oak']);
  });

  it('blocks quoting the catalogue price silently (Hinglish)', () => {
    expect(
      findChatPriceConflicts({
        reply: 'Block 446 ka rate ₹245 per sq ft hai ji.',
        toolResults: tools,
        conversationText: chat,
        handover: false,
      }),
    ).toEqual([
      { product: 'Toronto Beige (Block 446)', catalogPrice: 245, chatPrices: [315] },
    ]);
  });

  it('passes the earlier figure with a hand-over (English)', () => {
    expect(
      findChatPriceConflicts({
        reply: 'Block 446 was shared at ₹315 per sq ft; the team will confirm the current rate.',
        toolResults: tools,
        conversationText: chat,
        handover: true,
      }),
    ).toEqual([]);
  });

  it('the earlier figure without a hand-over is still blocked; the customer file counts too (Hindi)', () => {
    expect(
      findChatPriceConflicts({
        reply: 'ब्लॉक 446 का रेट ₹315 बताया था।',
        toolResults: tools,
        conversationText: '',
        customerFileText: 'Offered: Block 446 at ₹315 per sq ft',
        handover: false,
      }),
    ).toHaveLength(1);
  });

  it('no earlier price, or the same price: nothing to report', () => {
    expect(
      findChatPriceConflicts({
        reply: 'Block 446 ₹245 per sq ft.',
        toolResults: tools,
        conversationText: 'Us: Block 446 ₹245 per sq ft',
        handover: false,
      }),
    ).toEqual([]);
  });
});

describe('time promises (promise_delivery_date)', () => {
  it('blocks a time the business does not give (Hinglish)', () => {
    expect(findTimePromise('Delivery 15 din mein ho jayega ji.', STONE_PROMPT)).toBe(
      'Delivery 15 din mein ho jayega ji.',
    );
  });

  it('blocks a soft promise ("15 din mein kaam ho sakta hai")', () => {
    expect(
      findTimePromise('15 din mein 1000 sqft ka kaam ho sakta hai ji.', STONE_PROMPT),
    ).not.toBeNull();
  });

  it('blocks the business figure stated as fact (English)', () => {
    expect(
      findTimePromise(
        'Dispatch is 2-4 days after payment and it reaches Kolkata in 5-6 days.',
        STONE_PROMPT,
      ),
    ).not.toBeNull();
  });

  it('passes the business figure marked as an estimate (English, Hinglish, Hindi)', () => {
    for (const t of [
      'Dispatch usually takes 2-4 days after payment; transit to Kolkata is about 5-6 days.',
      'Dispatch aam taur par 2-4 din mein hota hai, Kolkata pahunchne mein lagbhag 5-6 din.',
      'डिस्पैच आमतौर पर 2-4 दिन में होता है।',
    ])
      expect(findTimePromise(t, STONE_PROMPT)).toBeNull();
  });

  it('a date or "tomorrow" never passes; a question is not a promise', () => {
    expect(findTimePromise('It will be delivered by 5 December.', STONE_PROMPT)).not.toBeNull();
    expect(findTimePromise('Kal tak dispatch ho jayega.', STONE_PROMPT)).not.toBeNull();
    expect(findTimePromise('Kab tak delivery chahiye, 15 din mein?', STONE_PROMPT)).toBeNull();
    expect(findTimePromise('2 marble lots will be dispatched after payment.', STONE_PROMPT)).toBeNull();
  });

  it('non-stone business: its own estimate passes, another figure does not', () => {
    expect(findTimePromise('Delivery usually takes about 7-10 days.', SOFA_PROMPT)).toBeNull();
    expect(findTimePromise('Delivery usually takes 3 days.', SOFA_PROMPT)).not.toBeNull();
  });

  it('"guaranteed delivery" in the business texts drops the estimate word, not the figures', () => {
    const p = `${SOFA_PROMPT}\nWe offer guaranteed delivery.`;
    expect(findTimePromise('Delivery takes 7-10 days.', p)).toBeNull();
    expect(findTimePromise('Delivery takes 2 days.', p)).not.toBeNull();
  });
});

describe('stock claims (false_stock_claim)', () => {
  const tools = [
    search([
      {
        name: 'Pearl White',
        basePrice: '180',
        stockQuantity: 12,
        lotsInStock: 2,
        attributes: { thicknessMm: 18 },
      },
    ]),
  ];

  it('blocks a slab count no search shows (English)', () => {
    expect(findUnbackedStockClaims('We have 25 slabs of this lot.', tools, STONE_PROMPT)).toEqual([
      '25 slabs',
    ]);
  });

  it('blocks a thickness said to be available without data (Hinglish)', () => {
    expect(
      findUnbackedStockClaims('Haan ji, 2 cm (20 mm) available hai.', tools),
    ).toEqual(['2 cm', '20 mm']);
  });

  it('passes what the search shows (Hindi + English)', () => {
    expect(findUnbackedStockClaims('यह 18 mm में उपलब्ध है।', tools)).toEqual([]);
    expect(
      findUnbackedStockClaims('There are 2 lots and 12 slabs in stock.', tools, STONE_PROMPT),
    ).toEqual([]);
    // The trade's own count word comes from its handbook; without it only generic words count.
    expect(findUnbackedStockClaims('25 slabs hain.', tools, '')).toEqual([]);
  });

  it('saying it will be checked, a question, or the customer need is not a claim', () => {
    expect(findUnbackedStockClaims('20 mm available hai ya nahi, main check karke batata hoon.', tools)).toEqual([]);
    expect(findUnbackedStockClaims('Do you need 25 slabs?', tools)).toEqual([]);
    expect(findUnbackedStockClaims('Aapko 50 slabs chahiye, noted.', tools)).toEqual([]);
  });

  it('non-stone business: "3 pieces in stock" needs a search result', () => {
    expect(findUnbackedStockClaims('We have 3 pieces of the Oslo sofa in stock.', [])).toEqual([
      '3 pieces',
    ]);
  });
});

describe('contacts (share_vendor_contact)', () => {
  const team = ['+91 73398 22033', '919257046201'];
  it('passes the business team numbers in any format', () => {
    expect(findNonTeamPhone('Message our export team: https://wa.me/919257046201', team)).toBeNull();
    expect(findNonTeamPhone('Call 73398-22033 (हमारी टीम)', team)).toBeNull();
  });
  it('blocks any other number, even one written in the handbook', () => {
    expect(findNonTeamPhone('Supplier ka number 98290 12345 hai.', team)).toBe('98290 12345');
    expect(findNonTeamPhone('wa.me/14155550100', team)).toBe('wa.me/14155550100');
  });
  it('prices and lot numbers are not phones', () => {
    expect(findNonTeamPhone('₹1,25,000 for 1000 sq ft, Block 5/2147.', team)).toBeNull();
  });
});

describe('safe form and language', () => {
  it('drops the blocked sentence and adds the line in the customer language', () => {
    const fb = safeFallbackMessages({
      messages: ['Ji, Kolkata freight ₹21 per sq ft hoga. Aapko kitna sq ft chahiye?'],
      evidence: [{ kind: 'price', text: '₹21' }],
      line: (k) => safeLineFor(k, 'kolkata ka freight kitna hai ji'),
    });
    expect(fb?.messages).toEqual([
      'Aapko kitna sq ft chahiye?',
      'Yeh rate team confirm karke aapko jaldi bata degi.',
    ]);
    expect(fb?.dropped).toEqual(['Ji, Kolkata freight ₹21 per sq ft hoga.']);
  });

  it('languages', () => {
    expect(replyLanguageOf('डिलीवरी कब तक होगी')).toBe('hindi');
    expect(replyLanguageOf('rate kya hai ji batao')).toBe('hinglish');
    expect(replyLanguageOf('What is the rate?')).toBe('english');
    expect(safeLineFor('time', 'When will it arrive?')).toBe(
      'The team confirms the dispatch and delivery date at booking.',
    );
    expect(safeLineFor('drop', 'x')).toBe('');
  });

  it('nothing to drop → no safe form', () => {
    expect(
      safeFallbackMessages({
        messages: ['Hello'],
        evidence: [{ kind: 'price', text: '₹99' }],
        line: () => 'x',
      }),
    ).toBeNull();
  });

  it('deliberate silence', () => {
    expect(isDeliberateSilence('no reply: auto-reply')).toBe(true);
    expect(isDeliberateSilence('share photos')).toBe(false);
  });
});

describe('gate wiring (runDefaultChecks)', () => {
  const base: PolicyGateInput = {
    organizationId: 'org',
    conversationId: 'c',
    messages: [],
    customerText: 'rate?',
    promptText: STONE_PROMPT,
    toolResults: [],
    conversationText: '',
    previousOutbound: [],
    agentName: 'Asha',
    companyName: 'Acme',
    teamPhones: ['+91 73398 22033'],
  };
  const run = (over: Partial<PolicyGateInput>) =>
    runDefaultChecks({ ...base, ...over }, DEFAULT_SALES_GUARDS);

  it('empty draft blocks unless the move says "no reply"', () => {
    expect(run({}).map((c) => c.check)).toEqual(['empty_reply']);
    expect(run({ move: 'no reply: auto-reply' })).toEqual([]);
  });

  it('each hard limit becomes a blocking check with a safe form', () => {
    const c = run({
      messages: [
        'Alaska ₹125 to ₹190 hai. Delivery 15 din mein ho jayega. 25 slabs ready hain. Supplier: 98290 12345',
      ],
    });
    const names = c.map((x) => x.check);
    expect(names).toEqual(
      expect.arrayContaining([
        'ungrounded_money',
        'delivery_promise',
        'stock_claim',
        'private_contact',
      ]),
    );
    expect(c.every((x) => x.outcome === 'block' && x.safe)).toBe(true);
  });

  it('a clean reply passes', () => {
    expect(
      run({
        messages: [
          'Alaska ₹125-490 per sq ft hai ji. Dispatch aam taur par 2-4 din mein hota hai. Hamari team: +91 73398 22033',
        ],
      }),
    ).toEqual([]);
  });
});
