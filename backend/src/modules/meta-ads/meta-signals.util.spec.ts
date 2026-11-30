import { createHash } from 'node:crypto';
import {
  buildCapiCandidates,
  buildCapiEvent,
  capiEventId,
  hashPhone,
  readCapiSettings,
  type CapiLeadRow,
} from './meta-capi.util.js';
import {
  countryFromPhone,
  matchKeysOf,
  matchStrength,
  metaPhoneDigits,
  nameParts,
  pickPersonLink,
  saleEventTime,
  saleHold,
  signalGrid,
  type CapiSaleRow,
  type PersonClick,
} from './meta-signals.util.js';

const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const now = new Date('2026-11-24T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86400_000);

const ctwaRow = (over: Partial<CapiLeadRow> = {}): CapiLeadRow => ({
  leadId: 'lead-1',
  source: 'referral',
  metaLeadId: null,
  ctwaClid: 'CLID-1',
  phone: '9876543210',
  createdTime: daysAgo(3),
  qualifiedAt: null,
  firstVisitAt: null,
  wonAt: null,
  saleValue: null,
  ...over,
});
const formRow = (over: Partial<CapiLeadRow> = {}): CapiLeadRow => ({
  ...ctwaRow(),
  source: 'lead_ads',
  metaLeadId: '4123456789012345',
  ctwaClid: null,
  ...over,
});
const sale = (over: Partial<CapiSaleRow> = {}): CapiSaleRow => ({
  saleId: 'sale-1',
  leadId: 'lead-1',
  orderKey: null,
  value: 125000,
  currency: 'INR',
  standing: 'exact',
  status: 'booked',
  at: daysAgo(1),
  ...over,
});
const ON = { salesLedgerPurchases: true } as const;

describe('M0: Purchase from the sales ledger', () => {
  it('one Purchase per sale, with the sale value and currency and a stable event id', () => {
    const rows = [ctwaRow({ wonAt: daysAgo(1), saleValue: 999 })];
    const sales = [
      sale(),
      sale({
        saleId: 'sale-2',
        value: 50000,
        currency: 'USD',
        at: daysAgo(0.5),
      }),
    ];
    const c = buildCapiCandidates(rows, now, { sales, toggles: ON }).filter(
      (x) => x.eventName === 'Purchase',
    );
    expect(c.map((x) => [x.milestone, x.value, x.currency])).toEqual([
      ['purchase:sale:sale-1', 125000, 'INR'],
      ['purchase:sale:sale-2', 50000, 'USD'],
    ]);
    // The won stage sends no Purchase of its own when the ledger reports the sales.
    expect(c.some((x) => x.milestone === 'purchase')).toBe(false);
    expect(capiEventId(c[0])).toBe('ctwa:sale:sale-1');
    // The same sale on another lead (re-linked / merged) keeps its event id.
    expect(capiEventId({ ...c[0], leadId: 'lead-9' })).toBe('ctwa:sale:sale-1');
    const ev = buildCapiEvent(c[0], { wabaId: '111111111', currency: 'INR' })!;
    expect(ev.custom_data).toEqual({
      value: 125000,
      currency: 'INR',
      order_id: 'sale-1',
    });
  });

  it('a PI sale keeps the PI order id, so the PI Purchase is never doubled', () => {
    const rows = [ctwaRow()];
    const orders = [
      {
        leadId: 'lead-1',
        orderKey: 'pi-root',
        currency: 'INR',
        grandTotal: 80000,
        sentAt: daysAgo(2),
        orderAt: daysAgo(1),
        payments: [],
      },
    ];
    const c = buildCapiCandidates(rows, now, {
      orders,
      sales: [sale({ orderKey: 'pi-root', value: 80000 })],
      toggles: ON,
    });
    expect(
      c.filter((x) => x.eventName === 'Purchase').map((x) => x.milestone),
    ).toEqual(['purchase:pi-root']);
    expect(c.filter((x) => x.eventName === 'InitiateCheckout')).toHaveLength(1);
  });

  it('estimated values go by default, wait with exact_only; missing never goes; cancelled is dropped', () => {
    const rows = [ctwaRow()];
    const sales = [
      sale({ saleId: 'e', standing: 'estimated', value: 1000 }),
      sale({ saleId: 'm', standing: 'missing', value: null }),
      sale({ saleId: 'x', status: 'cancelled' }),
    ];
    const def = buildCapiCandidates(rows, now, { sales, toggles: ON }).filter(
      (x) => x.eventName === 'Purchase',
    );
    expect(def.map((x) => [x.saleId, x.value, x.valueStanding])).toEqual([
      ['e', 1000, 'estimated'],
    ]);
    const exact = buildCapiCandidates(rows, now, {
      sales,
      toggles: { ...ON, saleValueMode: 'exact_only' },
    });
    expect(exact.filter((x) => x.eventName === 'Purchase')).toEqual([]);
    const audit = buildCapiCandidates(rows, now, {
      sales,
      toggles: ON,
      audit: true,
    }).filter((x) => x.eventName === 'Purchase');
    expect(audit.map((x) => [x.saleId, x.notSendable])).toEqual([
      ['e', null],
      ['m', 'no_value'],
      ['x', 'cancelled'],
    ]);
    expect(
      saleHold(
        { status: 'booked', standing: 'estimated', value: 5 },
        'exact_only',
      ),
    ).toBe('estimated_off');
  });

  it('a sale dated before the ad click is not reported (audit: no ad attribution)', () => {
    const rows = [ctwaRow({ createdTime: daysAgo(2) })];
    const sales = [sale({ at: daysAgo(10) })];
    expect(
      buildCapiCandidates(rows, now, { sales, toggles: ON }).filter(
        (x) => x.eventName === 'Purchase',
      ),
    ).toEqual([]);
    const audit = buildCapiCandidates(rows, now, {
      sales,
      toggles: ON,
      audit: true,
    });
    expect(audit.find((x) => x.saleId === 'sale-1')?.notSendable).toBe(
      'no_ad_attribution',
    );
  });

  it('the won-stage Purchase already sent counts as the first sale', () => {
    const rows = [ctwaRow({ legacyPurchaseSent: true })];
    const c = buildCapiCandidates(rows, now, {
      sales: [sale(), sale({ saleId: 's2', at: daysAgo(0.2) })],
      toggles: ON,
    });
    expect(
      c.filter((x) => x.eventName === 'Purchase').map((x) => x.saleId),
    ).toEqual(['s2']);
  });

  it('settings off = today: no sale events, the won stage reports the lead value', () => {
    const rows = [ctwaRow({ wonAt: daysAgo(1), saleValue: 999 })];
    const c = buildCapiCandidates(rows, now, { sales: [sale()] });
    expect(
      c
        .filter((x) => x.eventName === 'Purchase')
        .map((x) => [x.milestone, x.value]),
    ).toEqual([['purchase', 999]]);
    expect(capiEventId(c.find((x) => x.milestone === 'purchase')!)).toBe(
      'ctwa:lead-1:purchase',
    );
  });

  it('a back-dated sale uses noon IST of its date; a same-day sale its recording time', () => {
    const created = new Date('2026-11-24T05:00:00Z');
    expect(saleEventTime('2026-11-24', created, now).toISOString()).toBe(
      created.toISOString(),
    );
    expect(saleEventTime('2026-11-10', created, now).toISOString()).toBe(
      '2026-11-10T06:30:00.000Z',
    );
  });
});

describe('M0: late outcomes (Meta takes events from the last 7 days only)', () => {
  it('a sale recorded 9 days after it happened is not sent; audit counts it as too late', () => {
    const rows = [ctwaRow({ createdTime: daysAgo(20) })];
    const sales = [sale({ at: daysAgo(9) })];
    expect(
      buildCapiCandidates(rows, now, { sales, toggles: ON }).filter(
        (x) => x.eventName === 'Purchase',
      ),
    ).toEqual([]);
    const audit = buildCapiCandidates(rows, now, {
      sales,
      toggles: ON,
      audit: true,
    });
    expect(audit.find((x) => x.saleId === 'sale-1')?.notSendable).toBe(
      'too_late',
    );
    expect(audit.find((x) => x.milestone === 'lead')?.notSendable).toBe(
      'too_late',
    );
  });

  it('a chat without a click id is only reported within 7 days of the ad chat', () => {
    const row = ctwaRow({
      ctwaClid: null,
      ctwaHashed: { pageId: '1234567' },
      createdTime: daysAgo(10),
      qualifiedAt: daysAgo(1),
    });
    const audit = buildCapiCandidates([row], now, { audit: true });
    expect(audit.find((x) => x.milestone === 'qualified')?.notSendable).toBe(
      'click_too_old',
    );
  });

  it('visit on a chat ad is not an event Meta takes (audit says so)', () => {
    const audit = buildCapiCandidates(
      [ctwaRow({ firstVisitAt: daysAgo(1) })],
      now,
      { audit: true },
    );
    expect(audit.find((x) => x.milestone === 'visit')?.notSendable).toBe(
      'not_on_channel',
    );
    expect(
      buildCapiCandidates([ctwaRow({ firstVisitAt: daysAgo(1) })], now).some(
        (x) => x.milestone === 'visit',
      ),
    ).toBe(false);
  });
});

describe('M0: attribution across a person’s records', () => {
  const lead = { leadId: 'new-deal', createdAt: daysAgo(1) };
  const click = (over: Partial<PersonClick>): PersonClick => ({
    attributionId: 'a1',
    leadId: 'old',
    clickAt: daysAgo(30),
    rule: 'same_phone',
    adId: '9',
    ...over,
  });

  it('the strongest rule wins, then the newest click', () => {
    const link = pickPersonLink(
      lead,
      [
        click({
          attributionId: 'phone-new',
          rule: 'same_phone',
          clickAt: daysAgo(2),
        }),
        click({
          attributionId: 'deal-old',
          rule: 'previous_deal',
          clickAt: daysAgo(60),
        }),
        click({
          attributionId: 'deal-new',
          rule: 'previous_deal',
          clickAt: daysAgo(20),
        }),
      ],
      now,
    );
    expect(link).toMatchObject({
      originAttributionId: 'deal-new',
      rule: 'previous_deal',
    });
  });

  it('a click older than the limit, the org’s own number or the lead itself is never used', () => {
    expect(
      pickPersonLink(lead, [click({ clickAt: daysAgo(200) })], now, 90),
    ).toBeNull();
    expect(pickPersonLink(lead, [click({ internal: true })], now)).toBeNull();
    expect(
      pickPersonLink(lead, [click({ leadId: 'new-deal' })], now),
    ).toBeNull();
    expect(pickPersonLink(lead, [], now)).toBeNull();
  });

  it('a linked lead reports its own stages and sales with the origin click; never Lead or Disqualified', () => {
    const row = ctwaRow({
      leadId: 'new-deal',
      linked: { originLeadId: 'old', rule: 'previous_deal' },
      createdTime: daysAgo(30),
      qualifiedAt: daysAgo(1),
      lostAt: daysAgo(1),
    });
    const c = buildCapiCandidates([row], now, {
      sales: [sale({ leadId: 'new-deal' })],
      toggles: ON,
    });
    expect(c.map((x) => x.eventName).sort()).toEqual([
      'Purchase',
      'QualifiedLead',
    ]);
    const q = c.find((x) => x.eventName === 'QualifiedLead')!;
    expect(q.ctwaClid).toBe('CLID-1');
    // Same id the clicking lead's own QualifiedLead would have: Meta drops a repeat.
    expect(capiEventId(q)).toBe('ctwa:old:qualified');
  });

  it('a linked click older than personAttributionDays at the outcome is not sent', () => {
    const row = ctwaRow({
      linked: { originLeadId: 'old', rule: 'same_phone' },
      createdTime: daysAgo(100),
      qualifiedAt: daysAgo(1),
    });
    expect(
      buildCapiCandidates([row], now, {
        toggles: { personAttributionDays: 90 },
      }),
    ).toEqual([]);
    expect(
      buildCapiCandidates([row], now, {
        toggles: { personAttributionDays: 120 },
      }).map((x) => x.milestone),
    ).toEqual(['qualified']);
  });

  it('a person with no ad click sends nothing', () => {
    const row = {
      ...ctwaRow(),
      ctwaClid: null,
      source: 'referral',
    } as CapiLeadRow;
    expect(
      buildCapiCandidates([row], now, { sales: [sale()], toggles: ON }),
    ).toEqual([]);
  });
});

describe('M0: identifiers', () => {
  it('one phone rule: bare 10 digits are Indian, + keeps its code, too short or long is nothing', () => {
    expect(metaPhoneDigits('98765 43210')).toBe('919876543210');
    expect(metaPhoneDigits('+1 415 555 0100')).toBe('14155550100');
    expect(metaPhoneDigits('0091 98765 43210')).toBe('919876543210');
    expect(metaPhoneDigits('1234')).toBeNull();
    expect(hashPhone('9876543210')).toBe(sha('919876543210'));
    expect(countryFromPhone('9876543210')).toBe('in');
    expect(countryFromPhone('+14155550100')).toBeNull();
  });

  it('names: lower case letters only; phone-like or filler names give nothing', () => {
    expect(nameParts('  Ramesh K. Sharma ')).toEqual({
      fn: 'ramesh',
      ln: 'sharma',
    });
    expect(nameParts('रमेश शर्मा')).toEqual({ fn: 'रमेश', ln: 'शर्मा' });
    expect(nameParts('+91 98765 43210')).toEqual({ fn: null, ln: null });
    expect(nameParts('Customer')).toEqual({ fn: null, ln: null });
  });

  it('form events add hashed email, name, country and a person id only with extraIdentifiers', () => {
    const [c] = buildCapiCandidates(
      [formRow({ email: ' Ramesh@Example.com ', name: 'Ramesh Sharma' })],
      now,
    );
    const plain = buildCapiEvent(
      c,
      { wabaId: null, currency: 'INR' },
      { organizationId: 'org-1' },
    )!;
    expect(matchKeysOf(plain)).toEqual(['lead_id', 'ph']);
    const rich = buildCapiEvent(
      c,
      { wabaId: null, currency: 'INR', extraIdentifiers: true },
      { organizationId: 'org-1' },
    )!;
    expect(matchKeysOf(rich)).toEqual([
      'country',
      'em',
      'external_id',
      'fn',
      'lead_id',
      'ln',
      'ph',
    ]);
    expect(rich.user_data.em).toEqual([sha('ramesh@example.com')]);
    expect(rich.user_data.fn).toEqual([sha('ramesh')]);
    expect(rich.user_data.country).toEqual([sha('in')]);
    expect(rich.user_data.external_id).toEqual([sha('org-1:lead-1')]);
    expect(matchStrength('lead_ads', matchKeysOf(rich))).toBe('strong');
  });

  it('ctwa_clid is never hashed and chat events never carry contact data', () => {
    const [c] = buildCapiCandidates(
      [ctwaRow({ email: 'a@b.co', name: 'Ramesh Sharma' })],
      now,
    );
    const ev = buildCapiEvent(
      c,
      { wabaId: '111111111', currency: 'INR', extraIdentifiers: true },
      { organizationId: 'o' },
    )!;
    expect(ev.user_data).toEqual({
      whatsapp_business_account_id: '111111111',
      ctwa_clid: 'CLID-1',
    });
    expect(matchStrength('ctwa', matchKeysOf(ev))).toBe('strong');
  });

  it('a chat without a click id goes by hashed phone + Page id, never external_id', () => {
    const [c] = buildCapiCandidates(
      [
        ctwaRow({
          ctwaClid: null,
          ctwaHashed: { pageId: '1234567' },
          name: 'Ramesh Sharma',
        }),
      ],
      now,
    );
    const ev = buildCapiEvent(
      c,
      { wabaId: '111111111', currency: 'INR' },
      { organizationId: 'o' },
    )!;
    expect(ev.user_data).toMatchObject({
      page_id: '1234567',
      ph: [sha('919876543210')],
      fn: [sha('ramesh')],
    });
    expect(ev.user_data.ctwa_clid).toBeUndefined();
    expect(ev.user_data.external_id).toBeUndefined();
    expect(matchStrength('ctwa', matchKeysOf(ev))).toBe('good');
  });
});

describe('M0: settings', () => {
  it('HighIntent is off unless the org saved it on; new switches default off', () => {
    expect(readCapiSettings({ capi: {} })).toMatchObject({
      sendHighIntent: false,
      salesLedgerPurchases: false,
      saleValueMode: 'exact_and_estimated',
      personAttribution: false,
      personAttributionDays: 90,
      extraIdentifiers: false,
      ctwaHashedFallback: false,
      ctwaPageId: null,
    });
    expect(
      readCapiSettings({ capi: { sendHighIntent: true } }).sendHighIntent,
    ).toBe(true);
    expect(
      readCapiSettings({ capi: { personAttributionDays: 9999 } })
        .personAttributionDays,
    ).toBe(365);
  });

  it('HighIntent goes only when switched on', () => {
    const row = formRow({ hotAt: daysAgo(1) });
    expect(
      buildCapiCandidates([row], now).some(
        (x) => x.milestone === 'high_intent',
      ),
    ).toBe(false);
    expect(
      buildCapiCandidates([row], now, {
        toggles: { sendHighIntent: true },
      }).some((x) => x.milestone === 'high_intent'),
    ).toBe(true);
  });
});

describe('M0: health grid', () => {
  it('folds outcomes per channel and stage with reasons and value sent', () => {
    const grid = signalGrid([
      {
        channel: 'ctwa',
        stage: 'purchase',
        status: 'sent',
        value: 100,
        currency: 'INR',
      },
      {
        channel: 'ctwa',
        stage: 'purchase',
        status: 'sent',
        value: 50,
        currency: 'INR',
      },
      {
        channel: 'ctwa',
        stage: 'purchase',
        status: 'not_sendable',
        reason: 'too_late',
      },
      { channel: 'ctwa', stage: 'lead', status: 'pending' },
      {
        channel: 'lead_ads',
        stage: 'qualified',
        status: 'blocked',
        reason: 'failed',
      },
    ]);
    expect(
      grid.find((g) => g.channel === 'ctwa' && g.stage === 'purchase'),
    ).toMatchObject({
      eligible: 3,
      sent: 2,
      notSendable: 1,
      reasons: { too_late: 1 },
      valueSent: { INR: 150 },
    });
    expect(grid.map((g) => `${g.channel}:${g.stage}`)).toEqual([
      'ctwa:lead',
      'ctwa:purchase',
      'lead_ads:qualified',
    ]);
  });
});
