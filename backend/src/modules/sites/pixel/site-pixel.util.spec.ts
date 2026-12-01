import {
  PIXEL_DEFAULTS,
  buildServerPixelEvent,
  cleanPixelBeacon,
  nextPixelSettings,
  pixelHealthOf,
  pixelOffReason,
  publicPixelConfig,
  readPixelSettings,
  serverCopyStatus,
} from './site-pixel.util.js';
import {
  buildCapiCandidates,
  buildCapiEvent,
  capiEventId,
  channelOf,
  cleanMetaWebClick,
  type CapiLeadRow,
} from '../../meta-ads/meta-capi.util.js';

const DS = '123456789012345';
const ctx = { datasetOptions: [DS], actorId: 'u1', now: new Date('2026-11-24T10:00:00Z') };
const on = (over: Record<string, unknown> = {}) => readPixelSettings({ enabled: true, ...over });

describe('site pixel settings', () => {
  it('is off by default (no row, empty row, junk)', () => {
    expect(readPixelSettings(undefined).enabled).toBe(false);
    expect(readPixelSettings({}).enabled).toBe(false);
    expect(readPixelSettings({ enabled: 'yes' }).enabled).toBe(false);
    expect(readPixelSettings(null)).toEqual(PIXEL_DEFAULTS);
    expect(PIXEL_DEFAULTS.consentMode).toBe('ask');
    expect(PIXEL_DEFAULTS.pageKinds).toEqual({ site: true, catalog: true, pitch: false });
  });

  it('falls back to asking when "load without asking" has no saved confirmation', () => {
    expect(readPixelSettings({ consentMode: 'no_ask' }).consentMode).toBe('ask');
    expect(
      readPixelSettings({ consentMode: 'no_ask', noAskConfirmedBy: 'u1', noAskConfirmedAt: '2026-11-24' }).consentMode,
    ).toBe('no_ask');
  });

  it('changes only the fields given', () => {
    const saved = on({ datasetId: DS, bannerLanguage: 'hindi' });
    const next = nextPixelSettings(saved, { serverCopy: false }, ctx);
    expect(next).toEqual({ ...saved, serverCopy: false });
  });

  it('takes a dataset only from the Meta connection (free text only when it offers none)', () => {
    expect(() => nextPixelSettings(PIXEL_DEFAULTS, { datasetId: '999999999' }, ctx)).toThrow('Pick a dataset');
    expect(nextPixelSettings(PIXEL_DEFAULTS, { datasetId: DS }, ctx).datasetId).toBe(DS);
    expect(nextPixelSettings(PIXEL_DEFAULTS, { datasetId: '999999999' }, { ...ctx, datasetOptions: [] }).datasetId).toBe('999999999');
    expect(() => nextPixelSettings(PIXEL_DEFAULTS, { datasetId: 'abc' }, { ...ctx, datasetOptions: [] })).toThrow('digits');
    expect(nextPixelSettings(on({ datasetId: DS }), { datasetId: null }, ctx).datasetId).toBeNull();
  });

  it('needs an explicit confirmation for "load without asking" and records who and when', () => {
    expect(() => nextPixelSettings(PIXEL_DEFAULTS, { consentMode: 'no_ask' }, ctx)).toThrow('Confirm');
    const n = nextPixelSettings(PIXEL_DEFAULTS, { consentMode: 'no_ask', confirmNoAsk: true }, ctx);
    expect(n).toMatchObject({ consentMode: 'no_ask', noAskConfirmedBy: 'u1', noAskConfirmedAt: ctx.now.toISOString() });
    const back = nextPixelSettings(n, { consentMode: 'ask' }, ctx);
    expect(back).toMatchObject({ consentMode: 'ask', noAskConfirmedBy: null, noAskConfirmedAt: null });
  });

  it('refuses proforma and order pages', () => {
    expect(() => nextPixelSettings(PIXEL_DEFAULTS, { pageKinds: { proforma: true } }, ctx)).toThrow('never load');
    expect(() => nextPixelSettings(PIXEL_DEFAULTS, { pageKinds: { order: true } }, ctx)).toThrow('never load');
    expect(() => nextPixelSettings(PIXEL_DEFAULTS, { pageKinds: { blog: true } }, ctx)).toThrow('Unknown page kind');
    expect(nextPixelSettings(PIXEL_DEFAULTS, { pageKinds: { pitch: true } }, ctx).pageKinds).toEqual({
      site: true,
      catalog: true,
      pitch: true,
    });
  });
});

describe('what a public page loads', () => {
  it('off = nothing', () => {
    expect(publicPixelConfig(PIXEL_DEFAULTS, 'site', DS)).toEqual({ enabled: false });
    expect(pixelOffReason(PIXEL_DEFAULTS, 'site', DS)).toBe('switched_off');
  });

  it('excluded page kinds never load it, whatever is saved', () => {
    const s = on({ pageKinds: { site: true, catalog: true, pitch: true, proforma: true, order: true } });
    for (const k of ['proforma', 'order', 'invoice', '']) {
      expect(publicPixelConfig(s, k, DS)).toEqual({ enabled: false });
      expect(pixelOffReason(s, k, DS)).toBe('never_kind');
    }
    expect(publicPixelConfig(on(), 'pitch', DS)).toEqual({ enabled: false });
    expect(pixelOffReason(on(), 'pitch', DS)).toBe('kind_not_covered');
  });

  it('consent off or no dataset = nothing', () => {
    expect(publicPixelConfig(on({ consentMode: 'off' }), 'site', DS)).toEqual({ enabled: false });
    expect(publicPixelConfig(on(), 'site', null)).toEqual({ enabled: false });
    expect(pixelOffReason(on(), 'site', null)).toBe('no_dataset');
  });

  it('on = the pixel id and the consent mode, nothing else', () => {
    const c = publicPixelConfig(on(), 'catalog', DS);
    expect(c).toEqual({ enabled: true, pixelId: DS, consentMode: 'ask', bannerLanguage: 'auto', version: expect.any(String) });
    // A change of pixel or consent mode asks visitors again.
    const c2 = publicPixelConfig(on({ consentMode: 'no_ask', noAskConfirmedBy: 'u', noAskConfirmedAt: 'x' }), 'catalog', DS);
    expect(c2.enabled && c.enabled && c2.version !== c.version).toBe(true);
  });
});

describe('browser beacons', () => {
  const beacon = (over: Record<string, unknown> = {}) => ({
    kind: 'site',
    ref: 'Acme',
    consent: 'granted',
    path: '/products',
    url: 'https://acme.example.com/products#x',
    fbp: 'fb.1.1596403881668.1116446470',
    fbc: 'fb.1.1554763741205.AbCdEf',
    events: [{ name: 'PageView', eventId: 'px.0123456789abcdef0123' }],
    ...over,
  });

  it('drops a beacon without consent: no script before consent means no event either', () => {
    expect(cleanPixelBeacon(beacon({ consent: undefined }))).toBeNull();
    expect(cleanPixelBeacon(beacon({ consent: 'denied' }))).toBeNull();
    expect(cleanPixelBeacon(beacon())).not.toBeNull();
  });

  it('accepts only known events, our ids, product ids and Meta cookies; never personal fields', () => {
    const b = cleanPixelBeacon(
      beacon({
        name: 'Ravi',
        phone: '+919999999999',
        events: [
          { name: 'ViewContent', eventId: 'px.aaaaaaaaaaaaaaaaaaaa', contentIds: ['0b2f7c8e-1111-4222-8333-944455556666', 'Ravi Kumar'] },
          { name: 'Purchase', eventId: 'px.bbbbbbbbbbbbbbbbbbbb' },
          { name: 'Contact', eventId: 'not-our-id' },
          { name: 'Contact', eventId: 'px.aaaaaaaaaaaaaaaaaaaa' },
        ],
      }),
    )!;
    expect(b.events).toEqual([
      { name: 'ViewContent', eventId: 'px.aaaaaaaaaaaaaaaaaaaa', contentIds: ['0b2f7c8e-1111-4222-8333-944455556666'] },
    ]);
    expect(JSON.stringify(b)).not.toMatch(/Ravi|9999/);
    expect(b.ref).toBe('acme');
    expect(b.url).toBe('https://acme.example.com/products');
    expect(cleanPixelBeacon(beacon({ fbp: 'junk', fbc: 'junk' }))).toMatchObject({ fbp: null, fbc: null });
    expect(cleanPixelBeacon(beacon({ kind: 'proforma' }))).toBeNull();
  });

  it('server copy: Lead is the CRM event, others pending unless switched off or missing what Meta needs', () => {
    const s = { serverCopy: true };
    const okCtx = { userAgent: 'Mozilla/5.0', url: 'https://x.test/', capiEnabled: true };
    expect(serverCopyStatus(s, { name: 'Lead' }, okCtx)).toBe('crm');
    expect(serverCopyStatus(s, { name: 'PageView' }, okCtx)).toBe('pending');
    expect(serverCopyStatus({ serverCopy: false }, { name: 'PageView' }, okCtx)).toBe('skipped');
    expect(serverCopyStatus(s, { name: 'Contact' }, { ...okCtx, userAgent: null })).toBe('skipped');
    expect(serverCopyStatus(s, { name: 'Contact' }, { ...okCtx, capiEnabled: false })).toBe('skipped');
  });

  it('the server copy carries the browser event id, fbp / fbc, user agent and page URL', () => {
    const now = new Date('2026-11-24T10:00:00Z');
    const row = {
      eventName: 'ViewContent',
      eventId: 'px.aaaaaaaaaaaaaaaaaaaa',
      contentIds: ['0b2f7c8e-1111-4222-8333-944455556666'],
      fbp: 'fb.1.1.2',
      fbc: 'fb.1.1.abc',
      userAgent: 'Mozilla/5.0',
      ip: '203.0.113.9',
      url: 'https://acme.example.com/c',
      createdAt: new Date(now.getTime() - 60_000),
    };
    expect(buildServerPixelEvent(row, now)).toEqual({
      event_name: 'ViewContent',
      event_time: Math.floor(row.createdAt.getTime() / 1000),
      event_id: 'px.aaaaaaaaaaaaaaaaaaaa',
      action_source: 'website',
      event_source_url: 'https://acme.example.com/c',
      user_data: { fbp: 'fb.1.1.2', fbc: 'fb.1.1.abc', client_user_agent: 'Mozilla/5.0', client_ip_address: '203.0.113.9' },
      custom_data: { content_ids: row.contentIds, content_type: 'product' },
    });
    expect(buildServerPixelEvent({ ...row, eventName: 'Lead' }, now)).toBeNull();
    expect(buildServerPixelEvent({ ...row, userAgent: null }, now)).toBeNull();
    expect(buildServerPixelEvent({ ...row, createdAt: new Date(now.getTime() - 3 * 86400_000) }, now)).toBeNull();
  });
});

describe('health', () => {
  it('counts browser vs server and the share Meta counts once', () => {
    const h = pixelHealthOf(
      [
        { pageKind: 'site', pageRef: 'acme', path: '/', eventName: 'PageView', serverStatus: 'sent', crmSent: false, n: 8 },
        { pageKind: 'site', pageRef: 'acme', path: '/', eventName: 'PageView', serverStatus: 'skipped', crmSent: false, n: 2 },
        { pageKind: 'catalog', pageRef: 'tiles', path: '/catalog/tiles', eventName: 'Lead', serverStatus: 'crm', crmSent: true, n: 1 },
        { pageKind: 'catalog', pageRef: 'tiles', path: '/catalog/tiles', eventName: 'Lead', serverStatus: 'crm', crmSent: false, n: 1 },
        { pageKind: 'catalog', pageRef: 'tiles', path: '/catalog/tiles', eventName: 'Contact', serverStatus: 'pending', crmSent: false, n: 3 },
      ],
      24,
    );
    expect(h.browserEvents).toBe(15);
    expect(h.serverEvents).toBe(9);
    expect(h.dedupeRate).toBe(0.6);
    expect(h.byEvent.map((e) => e.eventName)).toEqual(['PageView', 'Contact', 'Lead']);
    expect(h.byEvent.find((e) => e.eventName === 'Lead')).toMatchObject({ browser: 2, server: 1, skipped: 1 });
    expect(h.pages[0]).toEqual({ kind: 'site', ref: 'acme', path: '/', events: 10 });
    expect(pixelHealthOf([], 24).dedupeRate).toBeNull();
  });
});

describe('website Conversions API events (M5 edits in meta-capi.util)', () => {
  const now = new Date('2026-11-24T10:00:00Z');
  const row = (web: Record<string, unknown>): CapiLeadRow =>
    ({
      leadId: 'lead-1',
      source: 'website',
      metaLeadId: 'web:lead-1',
      ctwaClid: null,
      phone: '+919876543210',
      createdTime: new Date(now.getTime() - 3600_000),
      qualifiedAt: null,
      firstVisitAt: null,
      wonAt: null,
      web: { fbc: 'fb.1.1.abc', fbp: null, userAgent: 'Mozilla/5.0', ip: null, url: 'https://x.test/', ...web },
    }) as unknown as CapiLeadRow;

  it('keeps the browser Lead id and the consent from the page', () => {
    const c = cleanMetaWebClick({ fbclid: 'abc', leadEventId: 'px.0123456789abcdef0123', consent: 'granted' }, now)!;
    expect(c).toMatchObject({ leadEventId: 'px.0123456789abcdef0123', consent: 'granted' });
    expect(cleanMetaWebClick({ fbclid: 'abc', leadEventId: 'evil id', consent: 'maybe' }, now)).toMatchObject({
      leadEventId: null,
      consent: null,
    });
  });

  it('the server Lead uses the browser event id, so Meta counts the form fill once', () => {
    const [lead] = buildCapiCandidates([row({ leadEventId: 'px.0123456789abcdef0123', consent: 'granted' })], now);
    expect(lead.milestone).toBe('lead');
    const event = buildCapiEvent(lead, { wabaId: null, currency: 'INR' })!;
    expect(event.event_id).toBe('px.0123456789abcdef0123');
    expect(event.event_name).toBe('Lead');
    expect(event.user_data.fbc).toBe('fb.1.1.abc');
    // Other stages keep their own ids.
    expect(capiEventId({ ...lead, milestone: 'qualified' })).toBe('website:lead-1:qualified');
  });

  it('without a pixel (no consent field) the website events are exactly as before', () => {
    const [lead] = buildCapiCandidates([row({})], now);
    expect(capiEventId(lead)).toBe('website:lead-1:lead');
    expect(channelOf(row({}))).toBe('website');
  });

  it('a visitor who refused or never allowed the pixel is not reported to Meta', () => {
    expect(channelOf(row({ consent: 'denied' }))).toBeNull();
    expect(buildCapiCandidates([row({ consent: 'denied', leadEventId: null })], now)).toEqual([]);
    expect(channelOf(row({ consent: 'granted' }))).toBe('website');
  });
});
