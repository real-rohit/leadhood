import { createHash } from 'node:crypto';
import {
  buildCapiCandidates,
  buildCapiEvent,
  capiEventId,
  capiEventName,
  capiRealtimeJobId,
  capiRoute,
  channelOf,
  disqualifyAt,
  cleanMetaWebClick,
  hashEmail,
  isMetaAdClick,
  milestoneKind,
  readAttributionQuality,
  readNoReplyDays,
  type CapiLeadRow,
  type CapiOrderRow,
} from './meta-capi.util.js';
import { foldRevenue, withRoas } from './meta-ads-dashboard.service.js';

/** Meta 360 WS3: event mapping, order value / currency and dedupe keys. */

const now = new Date('2026-11-11T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function row(over: Partial<CapiLeadRow> = {}): CapiLeadRow {
  return {
    leadId: 'L1',
    source: 'lead_ads',
    metaLeadId: '1234567890123456',
    ctwaClid: null,
    phone: '919876543210',
    createdTime: hoursAgo(72),
    qualifiedAt: null,
    firstVisitAt: null,
    wonAt: null,
    saleValue: null,
    ...over,
  };
}

function order(over: Partial<CapiOrderRow> = {}): CapiOrderRow {
  return {
    leadId: 'L1',
    orderKey: 'pi-1',
    currency: 'USD',
    grandTotal: 12500,
    sentAt: hoursAgo(30),
    orderAt: hoursAgo(10),
    payments: [],
    ...over,
  };
}

const names = (list: ReturnType<typeof buildCapiCandidates>) => list.map((c) => `${c.milestone}=${c.eventName}`);

describe('event mapping', () => {
  it('names per channel: CRM names for forms and website, standard names for messaging', () => {
    for (const ch of ['lead_ads', 'website'] as const) {
      expect(capiEventName(ch, 'lead')).toBe('Lead');
      expect(capiEventName(ch, 'qualified')).toBe('Qualified');
      expect(capiEventName(ch, 'visit')).toBe('Visit');
      expect(capiEventName(ch, 'checkout')).toBe('InitiateCheckout');
      expect(capiEventName(ch, 'payment')).toBe('AddPaymentInfo');
      expect(capiEventName(ch, 'purchase')).toBe('Purchase');
      expect(capiEventName(ch, 'lost')).toBe('Disqualified');
    }
    for (const ch of ['ctwa', 'messenger', 'instagram'] as const) {
      expect(capiEventName(ch, 'lead')).toBe('LeadSubmitted');
      expect(capiEventName(ch, 'qualified')).toBe('QualifiedLead');
      expect(capiEventName(ch, 'checkout')).toBe('InitiateCheckout');
      expect(capiEventName(ch, 'purchase')).toBe('Purchase');
      // Business Messaging has no standard name for these.
      expect(capiEventName(ch, 'visit')).toBeNull();
      expect(capiEventName(ch, 'payment')).toBeNull();
      expect(capiEventName(ch, 'lost')).toBeNull();
    }
  });

  it('a payment is a Purchase when the org counts money received, and nothing when off', () => {
    expect(capiEventName('lead_ads', 'payment', 'purchase')).toBe('Purchase');
    expect(capiEventName('ctwa', 'payment', 'purchase')).toBe('Purchase');
    expect(capiEventName('lead_ads', 'payment', 'off')).toBeNull();
  });

  it('channel of a lead: form, WhatsApp click, Messenger / Instagram chat, website click', () => {
    expect(channelOf(row())).toBe('lead_ads');
    expect(channelOf(row({ source: 'referral', metaLeadId: 'referral:x', ctwaClid: 'clid' }))).toBe('ctwa');
    const chat = { source: 'referral', metaLeadId: 'referral:x' };
    expect(channelOf(row({ ...chat, messaging: { channel: 'messenger', pageId: '1', userId: '2' } }))).toBe('messenger');
    expect(channelOf(row({ ...chat, messaging: { channel: 'instagram', pageId: '1', userId: '2' } }))).toBe('instagram');
    expect(channelOf(row({ ...chat, messaging: { channel: 'instagram', pageId: '', userId: '2' } }))).toBeNull();
    const web = { fbc: 'fb.1.1.abc', fbp: null, userAgent: 'UA', ip: null, url: null };
    expect(channelOf(row({ source: 'website', metaLeadId: 'web:L1', web }))).toBe('website');
    expect(channelOf(row({ source: 'website', metaLeadId: 'web:L1', web: { ...web, fbc: null } }))).toBeNull();
  });

  it('a lost lead sends Disqualified on forms, nothing on WhatsApp; a won lead is never disqualified', () => {
    expect(names(buildCapiCandidates([row({ lostAt: hoursAgo(2) })], now))).toEqual(['lead=Lead', 'lost=Disqualified']);
    expect(
      names(buildCapiCandidates([row({ source: 'referral', ctwaClid: 'c', lostAt: hoursAgo(2) })], now)),
    ).toEqual(['lead=LeadSubmitted']);
    expect(
      names(buildCapiCandidates([row({ lostAt: hoursAgo(2) })], now, { toggles: { sendDisqualified: false } })),
    ).toEqual(['lead=Lead']);
    const won = buildCapiCandidates([row({ wonAt: hoursAgo(5), lostAt: hoursAgo(2), saleValue: 100 })], now);
    expect(names(won)).toEqual(['lead=Lead', 'purchase=Purchase']);
  });

  it('lead-quality flags: test sends nothing, duplicate no Lead, spam a Disqualified', () => {
    const q = (quality: CapiLeadRow['quality']) => row({ qualifiedAt: hoursAgo(20), quality });
    expect(buildCapiCandidates([q({ test: true })], now)).toEqual([]);
    expect(names(buildCapiCandidates([q({ duplicate: true })], now))).toEqual(['qualified=Qualified']);
    expect(names(buildCapiCandidates([row({ quality: { spam: true } })], now))).toEqual(['lead=Lead', 'lost=Disqualified']);
    // Switched off: flags are ignored.
    expect(names(buildCapiCandidates([q({ test: true })], now, { toggles: { skipLowQuality: false } }))).toEqual([
      'lead=Lead',
      'qualified=Qualified',
    ]);
    expect(readAttributionQuality({ quality: { duplicate: true } })).toEqual({ duplicate: true });
    expect(readAttributionQuality({ isTest: true })).toEqual({ test: true });
    expect(readAttributionQuality({})).toBeNull();
  });

  it('reads the quality_flags column (lead form intake) and keeps metadata as the older place', () => {
    expect(readAttributionQuality({}, { duplicate: true })).toEqual({ duplicate: true });
    expect(readAttributionQuality(null, { test: true, organic: true, invalidPhone: true, noContact: true })).toEqual({
      test: true,
      invalidPhone: true,
      noContact: true,
    });
    // Either place sets a flag; false / junk values never do.
    expect(readAttributionQuality({ quality: { spam: true } }, { internalPhone: true, duplicate: false })).toEqual({
      spam: true,
      internalPhone: true,
    });
    expect(readAttributionQuality({ quality: { duplicate: 'yes' } }, {})).toBeNull();
    expect(readAttributionQuality(undefined, null)).toBeNull();
  });

  it('column flags: own number sends nothing, a lead nobody can reach is Disqualified until it moves', () => {
    expect(buildCapiCandidates([row({ qualifiedAt: hoursAgo(20), quality: { internalPhone: true } })], now)).toEqual([]);
    for (const quality of [{ noContact: true, invalidPhone: true }, { noContact: true }, { invalidPhone: true }]) {
      expect(names(buildCapiCandidates([row({ quality })], now))).toEqual(['lead=Lead', 'lost=Disqualified']);
      // The team reached and qualified the lead: no Disqualified.
      expect(names(buildCapiCandidates([row({ quality, qualifiedAt: hoursAgo(20) })], now))).toEqual([
        'lead=Lead',
        'qualified=Qualified',
      ]);
      // "Send Disqualified" off, or the quality switch off: a normal lead.
      expect(names(buildCapiCandidates([row({ quality })], now, { toggles: { sendDisqualified: false } }))).toEqual(['lead=Lead']);
      expect(names(buildCapiCandidates([row({ quality })], now, { toggles: { skipLowQuality: false } }))).toEqual(['lead=Lead']);
    }
    // Click-to-WhatsApp has no Disqualified event: only the Lead goes.
    expect(
      names(buildCapiCandidates([row({ source: 'referral', ctwaClid: 'c', quality: { invalidPhone: true } })], now)),
    ).toEqual(['lead=LeadSubmitted']);
  });
});

describe('order value and currency', () => {
  it('PI sent → InitiateCheckout, PI accepted → Purchase, both with the PI total in the PI currency', () => {
    const list = buildCapiCandidates([row({ wonAt: hoursAgo(9), saleValue: 999 })], now, { orders: [order()] });
    expect(names(list)).toEqual(['lead=Lead', 'checkout:pi-1=InitiateCheckout', 'purchase:pi-1=Purchase']);
    const purchase = list.find((c) => c.milestone === 'purchase:pi-1')!;
    expect(purchase).toMatchObject({ value: 12500, currency: 'USD', eventTime: hoursAgo(10) });
    // The won-stage value (999) is not sent: the PI is the order.
    expect(list.some((c) => c.milestone === 'purchase')).toBe(false);
    const event = buildCapiEvent(purchase, { wabaId: null, currency: 'INR' })!;
    expect(event.custom_data).toMatchObject({ value: 12500, currency: 'USD', order_id: 'pi-1' });
  });

  it('a won lead without a PI keeps the old Purchase, in the org currency', () => {
    const [, purchase] = buildCapiCandidates([row({ wonAt: hoursAgo(9), saleValue: 40000 })], now);
    expect(purchase).toMatchObject({ milestone: 'purchase', value: 40000, currency: null });
    expect(buildCapiEvent(purchase, { wabaId: null, currency: 'AED' })!.custom_data).toMatchObject({
      value: 40000,
      currency: 'AED',
    });
  });

  it('a sent PI that is not accepted yet sends only the checkout', () => {
    const list = buildCapiCandidates([row()], now, { orders: [order({ orderAt: null })] });
    expect(names(list)).toEqual(['lead=Lead', 'checkout:pi-1=InitiateCheckout']);
    expect(names(buildCapiCandidates([row()], now, { orders: [order({ orderAt: null })], toggles: { sendCheckout: false } }))).toEqual([
      'lead=Lead',
    ]);
  });

  it('payments: AddPaymentInfo by default, a Purchase each when the org counts money received, none when off', () => {
    const o = order({
      payments: [
        { id: 'pay-1', amount: 5000, at: hoursAgo(8) },
        { id: 'pay-2', amount: 7500, at: hoursAgo(3) },
      ],
    });
    const def = buildCapiCandidates([row()], now, { orders: [o] });
    expect(names(def)).toEqual([
      'lead=Lead',
      'checkout:pi-1=InitiateCheckout',
      'purchase:pi-1=Purchase',
      'payment:pay-1=AddPaymentInfo',
      'payment:pay-2=AddPaymentInfo',
    ]);
    expect(def.find((c) => c.milestone === 'payment:pay-2')).toMatchObject({ value: 7500, currency: 'USD' });

    const perPayment = buildCapiCandidates([row()], now, { orders: [o], toggles: { paymentEvent: 'purchase' } });
    expect(names(perPayment)).toEqual([
      'lead=Lead',
      'checkout:pi-1=InitiateCheckout',
      'payment:pay-1=Purchase',
      'payment:pay-2=Purchase',
    ]);
    // Purchase value in total = money received, never the PI total on top.
    expect(perPayment.filter((c) => c.eventName === 'Purchase').reduce((s, c) => s + (c.value || 0), 0)).toBe(12500);

    const off = buildCapiCandidates([row()], now, { orders: [o], toggles: { paymentEvent: 'off' } });
    expect(names(off)).toEqual(['lead=Lead', 'checkout:pi-1=InitiateCheckout', 'purchase:pi-1=Purchase']);
  });

  it('WhatsApp: no AddPaymentInfo (no standard name), Purchase with the PI value', () => {
    const o = order({ payments: [{ id: 'pay-1', amount: 5000, at: hoursAgo(8) }] });
    const list = buildCapiCandidates([row({ source: 'referral', metaLeadId: 'referral:x', ctwaClid: 'clid' })], now, { orders: [o] });
    expect(names(list)).toEqual(['lead=LeadSubmitted', 'checkout:pi-1=InitiateCheckout', 'purchase:pi-1=Purchase']);
    const event = buildCapiEvent(list[2], { wabaId: '555000111222', currency: 'INR' })!;
    expect(event).toMatchObject({
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      custom_data: { value: 12500, currency: 'USD', order_id: 'pi-1' },
    });
  });

  it('an order older than 7 days is not sent', () => {
    const list = buildCapiCandidates([row({ createdTime: hoursAgo(24 * 30) })], now, {
      orders: [order({ sentAt: hoursAgo(24 * 9), orderAt: hoursAgo(24 * 8) })],
    });
    expect(list).toEqual([]);
  });
});

describe('dedupe keys', () => {
  it('each order of a repeat buyer is its own Purchase with its own stable event id', () => {
    const orders = [
      order({ orderKey: 'pi-1', orderAt: hoursAgo(40), sentAt: hoursAgo(50) }),
      order({ orderKey: 'pi-2', orderAt: hoursAgo(5), sentAt: hoursAgo(6), grandTotal: 300, currency: 'INR' }),
    ];
    const list = buildCapiCandidates([row()], now, { orders });
    const purchases = list.filter((c) => c.eventName === 'Purchase');
    expect(purchases.map((c) => capiEventId(c))).toEqual(['lead_ads:L1:purchase:pi-1', 'lead_ads:L1:purchase:pi-2']);
    expect(purchases.map((c) => [c.value, c.currency])).toEqual([[12500, 'USD'], [300, 'INR']]);
    // Building again gives the same keys: the dedupe table (lead, channel, milestone) blocks a resend.
    const again = buildCapiCandidates([row()], now, { orders });
    expect(again.map((c) => c.milestone)).toEqual(list.map((c) => c.milestone));
    expect(new Set(list.map((c) => `${c.leadId}:${c.channel}:${c.milestone}`)).size).toBe(list.length);
  });

  it('the won-stage Purchase already sent covers the first order only', () => {
    const orders = [
      order({ orderKey: 'pi-1', orderAt: hoursAgo(40) }),
      order({ orderKey: 'pi-2', orderAt: hoursAgo(5) }),
    ];
    const list = buildCapiCandidates([row({ legacyPurchaseSent: true })], now, { orders });
    expect(list.filter((c) => c.eventName === 'Purchase').map((c) => c.milestone)).toEqual(['purchase:pi-2']);
  });

  it('milestone kind and event id', () => {
    expect(milestoneKind('purchase')).toBe('purchase');
    expect(milestoneKind('payment:abc')).toBe('payment');
    expect(capiEventId({ leadId: 'L9', channel: 'website', milestone: 'checkout:pi-7' })).toBe('website:L9:checkout:pi-7');
    // Fits meta_capi_events.milestone varchar(96) with a UUID key.
    expect('purchase:3f0e2c1a-7b4d-4e6f-9a1b-2c3d4e5f6a7b'.length).toBeLessThanOrEqual(96);
  });

  it('real-time job id: one per org and minute', () => {
    const t = Date.UTC(2026, 10, 11, 10, 0, 5);
    expect(capiRealtimeJobId('org', t)).toBe(capiRealtimeJobId('org', t + 40_000));
    expect(capiRealtimeJobId('org', t)).not.toBe(capiRealtimeJobId('org', t + 60_000));
    expect(capiRealtimeJobId('org', t)).not.toBe(capiRealtimeJobId('org2', t));
  });
});

describe('Messenger / Instagram / website events', () => {
  const base = { source: 'referral', metaLeadId: 'referral:m1' };

  it('Messenger: page_id + page-scoped user id', () => {
    const [lead] = buildCapiCandidates(
      [row({ ...base, messaging: { channel: 'messenger', pageId: '100200300', userId: '7788' } })],
      now,
    );
    expect(buildCapiEvent(lead, { wabaId: null, currency: 'INR' })).toEqual({
      event_name: 'LeadSubmitted',
      event_time: Math.floor(hoursAgo(72).getTime() / 1000),
      event_id: 'messenger:L1:lead',
      action_source: 'business_messaging',
      messaging_channel: 'messenger',
      user_data: { page_id: '100200300', page_scoped_user_id: '7788' },
    });
  });

  it('Instagram: instagram_business_account_id + ig_sid', () => {
    const [lead] = buildCapiCandidates(
      [row({ ...base, messaging: { channel: 'instagram', pageId: '17841400000000000', userId: '5566' } })],
      now,
    );
    expect(buildCapiEvent(lead, { wabaId: null, currency: 'INR' })).toMatchObject({
      messaging_channel: 'instagram',
      user_data: { instagram_business_account_id: '17841400000000000', ig_sid: '5566' },
    });
  });

  it('website: fbc / fbp, hashed phone and email, user agent, page URL', () => {
    const web = { fbc: 'fb.1.1700000000000.AbC', fbp: 'fb.1.1700000000000.123456', userAgent: 'Mozilla/5.0', ip: '9.9.9.9', url: 'https://shop.test/p' };
    const [lead] = buildCapiCandidates(
      [row({ source: 'website', metaLeadId: 'web:L1', web, email: ' Buyer@Example.com ' })],
      now,
    );
    expect(buildCapiEvent(lead, { wabaId: null, currency: 'INR' })).toEqual({
      event_name: 'Lead',
      event_time: Math.floor(hoursAgo(72).getTime() / 1000),
      event_id: 'website:L1:lead',
      action_source: 'website',
      event_source_url: 'https://shop.test/p',
      user_data: {
        fbc: web.fbc,
        fbp: web.fbp,
        ph: [sha('919876543210')],
        em: [sha('buyer@example.com')],
        client_user_agent: 'Mozilla/5.0',
        client_ip_address: '9.9.9.9',
      },
      custom_data: { lead_event_source: 'Leadhood' },
    });
    expect(buildCapiEvent({ ...lead, web: { ...web, userAgent: null } }, { wabaId: null, currency: 'INR' })).toBeNull();
    expect(hashEmail('not-an-email')).toBeNull();
  });

  it('routes: Messenger / Instagram to the Page dataset when saved, website to the main one', () => {
    const s = { datasetId: '111', whatsappDatasetId: '222', messagingDatasetId: '444' };
    expect(capiRoute('messenger', s, 'MAIN', 'WA')).toMatchObject({ datasetId: '444', accessToken: 'MAIN' });
    expect(capiRoute('instagram', { ...s, messagingDatasetId: null }, 'MAIN', 'WA')).toMatchObject({ datasetId: '111' });
    expect(capiRoute('website', s, 'MAIN', 'WA')).toMatchObject({ datasetId: '111', accessToken: 'MAIN' });
  });
});

describe('website click capture', () => {
  it('builds fbc from fbclid when the cookie is missing and reads Meta ids from the URL tags', () => {
    const c = cleanMetaWebClick(
      { fbclid: 'IwAR123', utm_source: 'facebook', utm_campaign: '120210000000000001', utm_content: '120210000000000003', url: 'https://x.test/?fbclid=IwAR123' },
      new Date(1700000000000),
    )!;
    expect(c).toMatchObject({
      fbc: 'fb.1.1700000000000.IwAR123',
      fbp: null,
      utmSource: 'facebook',
      campaignId: '120210000000000001',
      adId: '120210000000000003',
      url: 'https://x.test/?fbclid=IwAR123',
    });
    expect(isMetaAdClick(c)).toBe(true);
  });

  it('keeps a valid _fbc / _fbp cookie, drops junk, and says when a visit is not from a Meta ad', () => {
    expect(cleanMetaWebClick({ fbc: 'fb.1.1699999999999.XYZ', fbp: 'fb.1.1699999999999.987654321' })).toMatchObject({
      fbc: 'fb.1.1699999999999.XYZ',
      fbp: 'fb.1.1699999999999.987654321',
    });
    expect(cleanMetaWebClick({ fbp: '<script>', url: 'javascript:alert(1)' })).toBeNull();
    expect(cleanMetaWebClick('fbclid=1')).toBeNull();
    const google = cleanMetaWebClick({ utm_source: 'google', utm_campaign: 'brand' })!;
    expect(isMetaAdClick(google)).toBe(false);
    expect(isMetaAdClick(cleanMetaWebClick({ utm_source: 'Instagram' }))).toBe(true);
  });
});

describe('ROAS', () => {
  it('revenue in the ad account currency, other currencies apart, days to order averaged', () => {
    const map = foldRevenue(
      [
        { objectId: 'c1', currency: 'INR', orders: 2, revenue: 90000, received: 30000, daysSum: 10, daysN: 2 },
        { objectId: 'c1', currency: null, orders: 1, revenue: 10000, received: 10000, daysSum: 5, daysN: 1 },
        { objectId: 'c1', currency: 'USD', orders: 1, revenue: 2000, received: 0, daysSum: 0, daysN: 0 },
      ],
      'INR',
    );
    const r = withRoas(map.get('c1')!, 25000);
    expect(r).toMatchObject({
      currency: 'INR',
      orders: 3,
      revenue: 100000,
      received: 40000,
      roas: 4,
      paidRoas: 1.6,
      avgDaysToOrder: 5,
      otherCurrencies: [{ currency: 'USD', orders: 1, revenue: 2000, received: 0 }],
    });
  });

  it('no spend or no revenue → no ROAS', () => {
    const r = foldRevenue([{ objectId: 'a', currency: 'INR', orders: 1, revenue: 500, received: 0, daysSum: 0, daysN: 0 }], 'INR').get('a')!;
    expect(withRoas(r, 0)).toMatchObject({ roas: null, paidRoas: null });
    expect(withRoas(r, 100)).toMatchObject({ roas: 5, paidRoas: null, avgDaysToOrder: null });
  });
});

describe('bad leads → Disqualified', () => {
  const lost = (r: CapiLeadRow, toggles = {}) =>
    buildCapiCandidates([r], now, { toggles }).filter((c) => c.milestone === 'lost');

  it('spam from the form intake is Disqualified at once, never for a won lead', () => {
    expect(lost(row({ quality: { spam: true } }))).toHaveLength(1);
    expect(lost(row({ quality: { spam: true }, wonAt: hoursAgo(5) }))).toHaveLength(0);
  });

  it('a number confirmed not on WhatsApp is Disqualified until the lead moves', () => {
    expect(lost(row({ notOnWhatsapp: true }))).toHaveLength(1);
    expect(lost(row({ notOnWhatsapp: true, hotAt: hoursAgo(10) }))).toHaveLength(0);
  });

  it('no reply after the set days: only when we messaged, the person never wrote and nothing moved', () => {
    // Lead 72 h ago, 3-day default: due exactly now.
    const quiet = row({ customerMessages: 0, ourMessages: 2 });
    const [ev] = lost(quiet);
    expect(ev.eventTime.getTime()).toBe(now.getTime());
    expect(lost(quiet, { noReplyDays: 4 })).toHaveLength(0); // not due yet
    expect(lost(quiet, { noReplyDays: null })).toHaveLength(0); // switched off
    expect(lost(row({ customerMessages: 1, ourMessages: 2 }))).toHaveLength(0); // wrote back
    expect(lost(row({ customerMessages: 0, ourMessages: 0 }))).toHaveLength(0); // nobody messaged them
    expect(lost(row({ customerMessages: null, ourMessages: null }))).toHaveLength(0); // no chat at all
    expect(lost(row({ customerMessages: 0, ourMessages: 2, qualifiedAt: hoursAgo(5) }))).toHaveLength(0); // moved ahead
    expect(lost(quiet, { sendDisqualified: false })).toHaveLength(0);
  });

  it('chat ads: the opening message from the ad does not count as a reply', () => {
    const ctwaQuiet = disqualifyAt(row({ source: 'website', customerMessages: 1, ourMessages: 1 }), 'ctwa', {}, false, 3, now);
    expect(ctwaQuiet).not.toBeNull();
    expect(disqualifyAt(row({ customerMessages: 2, ourMessages: 1 }), 'ctwa', {}, false, 3, now)).toBeNull();
  });

  it('noReplyDays: default 3, 2–5, 0 / null switches it off', () => {
    expect(readNoReplyDays(undefined)).toBe(3);
    expect(readNoReplyDays(0)).toBeNull();
    expect(readNoReplyDays(null)).toBeNull();
    expect(readNoReplyDays(9)).toBe(5);
    expect(readNoReplyDays(1)).toBe(2);
  });
});
