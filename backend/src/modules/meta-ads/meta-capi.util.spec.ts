import { createHash } from 'node:crypto';
import {
  buildCapiCandidates,
  buildCapiEvent,
  capiRequestBody,
  dropUndoneStageLeads,
  hashPhone,
  readCapiSettings,
  capiRoute,
  capiSetupErrorText,
  classifyCapiError,
  datasetIdFromResponse,
  nextSecret,
  readCapiWhatsappToken,
  secretHint,
  setupIssueOfStoredError,
  type CapiLeadRow,
} from './meta-capi.util.js';

const now = new Date('2026-10-31T12:00:00Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function row(over: Partial<CapiLeadRow> = {}): CapiLeadRow {
  return {
    leadId: 'L1',
    source: 'lead_ads',
    metaLeadId: '1234567890123456',
    ctwaClid: null,
    phone: '919876543210',
    createdTime: hoursAgo(48),
    qualifiedAt: null,
    firstVisitAt: null,
    wonAt: null,
    saleValue: null,
    ...over,
  };
}

describe('buildCapiCandidates', () => {
  it('sends the raw lead and each later stage for form leads', () => {
    const out = buildCapiCandidates(
      [row({ qualifiedAt: hoursAgo(24), wonAt: hoursAgo(2), saleValue: 85000 })],
      now,
    );
    expect(out.map((c) => [c.eventName, c.value])).toEqual([
      ['Lead', null],
      ['Qualified', null],
      ['Purchase', 85000],
    ]);
  });

  it('skips anything older than 7 days', () => {
    const out = buildCapiCandidates(
      [row({ createdTime: hoursAgo(24 * 10), qualifiedAt: hoursAgo(5) })],
      now,
    );
    expect(out.map((c) => c.eventName)).toEqual(['Qualified']);
  });

  it('never dates a stage before the lead itself', () => {
    const out = buildCapiCandidates([row({ qualifiedAt: hoursAgo(24 * 30) })], now);
    const q = out.find((c) => c.milestone === 'qualified')!;
    expect(q.eventTime.getTime()).toBeGreaterThan(hoursAgo(48).getTime());
  });

  it('uses standard names for click-to-WhatsApp and has no visit event', () => {
    const out = buildCapiCandidates(
      [row({ source: 'referral', metaLeadId: 'referral:x', ctwaClid: 'CLID', firstVisitAt: hoursAgo(3) })],
      now,
    );
    expect(out.map((c) => c.eventName)).toEqual(['LeadSubmitted']);
  });

  it('ignores leads with neither a leadgen id nor a click id', () => {
    expect(buildCapiCandidates([row({ metaLeadId: 'abc' })], now)).toEqual([]);
  });
});

describe('buildCapiEvent', () => {
  const settings = { wabaId: '555000111222', currency: 'INR' };

  it('builds a CRM conversion-leads event with lead_id and hashed phone', () => {
    const [c] = buildCapiCandidates([row()], now);
    const e = buildCapiEvent(c, settings)!;
    expect(e).toMatchObject({
      event_name: 'Lead',
      action_source: 'system_generated',
      user_data: { lead_id: '1234567890123456', ph: [sha('919876543210')] },
      custom_data: { event_source: 'crm', lead_event_source: 'Leadhood' },
    });
  });

  it('builds a business messaging event, or nothing without a WABA id', () => {
    const [c] = buildCapiCandidates([row({ source: 'referral', metaLeadId: null, ctwaClid: 'CLID' })], now);
    expect(buildCapiEvent(c, settings)).toMatchObject({
      action_source: 'business_messaging',
      messaging_channel: 'whatsapp',
      user_data: { whatsapp_business_account_id: '555000111222', ctwa_clid: 'CLID' },
    });
    expect(buildCapiEvent(c, { wabaId: null, currency: 'INR' })).toBeNull();
  });
});

describe('capiRequestBody', () => {
  it('writes a 17-digit lead_id as an exact bare number', () => {
    const body = capiRequestBody([{ user_data: { lead_id: '12345678901234567' } }], 'TEST1');
    expect(body).toContain('"lead_id":12345678901234567');
    expect(JSON.parse(body.replace(/"lead_id":(\d+)/, '"lead_id":"$1"')).test_event_code).toBe('TEST1');
  });
});

describe('hashPhone', () => {
  it('adds 91 to bare 10-digit numbers only', () => {
    expect(hashPhone('9876543210')).toBe(sha('919876543210'));
    expect(hashPhone('+4155550123')).toBe(sha('4155550123'));
    expect(hashPhone('')).toBeNull();
  });
});

describe('readCapiSettings', () => {
  it('defaults to on and INR', () => {
    expect(readCapiSettings({})).toEqual({
      enabled: true,
      datasetId: null,
      testEventCode: null,
      wabaId: null,
      currency: 'INR',
      whatsappDatasetId: null,
      messagingDatasetId: null,
      realtime: true,
      sendCheckout: true,
      paymentEvent: 'add_payment_info',
      sendDisqualified: true,
      skipLowQuality: true,
      // M0: off by default (code and docs agree); an org that saved it on keeps it on.
      sendHighIntent: false,
      noReplyDays: 3,
      salesLedgerPurchases: false,
      saleValueMode: 'exact_and_estimated',
      personAttribution: false,
      personAttributionDays: 90,
      extraIdentifiers: false,
      ctwaHashedFallback: false,
      ctwaPageId: null,
    });
  });

  it('currency: saved, else the ad account currency, else INR', () => {
    expect(readCapiSettings({ capi: { currency: 'USD' } }, 'AED').currency).toBe('USD');
    expect(readCapiSettings({ capi: {} }, 'aed').currency).toBe('AED');
    expect(readCapiSettings({ capi: { currency: null } }, null).currency).toBe('INR');
  });

  it('reads the toggles and refuses an unknown payment event', () => {
    const s = readCapiSettings({
      capi: { realtime: false, sendCheckout: false, paymentEvent: 'whatever', sendDisqualified: false, skipLowQuality: false },
    });
    expect(s).toMatchObject({
      realtime: false,
      sendCheckout: false,
      paymentEvent: 'add_payment_info',
      sendDisqualified: false,
      skipLowQuality: false,
    });
    expect(readCapiSettings({ capi: { paymentEvent: 'purchase' } }).paymentEvent).toBe('purchase');
  });
});

describe('dropUndoneStageLeads', () => {
  const cands = [
    { leadId: 'L1', milestone: 'lead' },
    { leadId: 'L1', milestone: 'qualified' },
    { leadId: 'L2', milestone: 'qualified' },
    { leadId: 'L3', milestone: 'purchase' },
  ];

  it('drops every milestone of a lead whose latest stage write is an undo', () => {
    const latest = new Map([
      ['L1', 'undo'],
      ['L2', 'stage_change'],
    ]);
    expect(dropUndoneStageLeads(cands, latest).map((c) => `${c.leadId}:${c.milestone}`)).toEqual([
      'L2:qualified',
      'L3:purchase',
    ]);
  });

  it('keeps leads with no stage write on record and a lead moved again after the undo', () => {
    expect(dropUndoneStageLeads(cands, new Map())).toHaveLength(4);
    expect(dropUndoneStageLeads(cands, new Map([['L1', 'stage_change']]))).toHaveLength(4);
  });
});

describe('WhatsApp dataset routing', () => {
  const s = { datasetId: '111111111', whatsappDatasetId: null as string | null };

  it('sends lead form events to the main dataset with the main token, always', () => {
    expect(capiRoute('lead_ads', { ...s, whatsappDatasetId: '222222222' }, 'MAIN', 'WA')).toEqual({
      datasetId: '111111111',
      accessToken: 'MAIN',
      datasetSource: 'main',
      tokenSource: 'main',
    });
  });

  it('falls back to the main dataset and token for click-to-WhatsApp (single-dataset orgs)', () => {
    expect(capiRoute('ctwa', s, 'MAIN', null)).toEqual({
      datasetId: '111111111',
      accessToken: 'MAIN',
      datasetSource: 'main',
      tokenSource: 'main',
    });
  });

  it('uses the WhatsApp dataset and token when saved, each on its own', () => {
    expect(capiRoute('ctwa', { ...s, whatsappDatasetId: '222222222' }, 'MAIN', 'WA')).toMatchObject({
      datasetId: '222222222',
      accessToken: 'WA',
      datasetSource: 'whatsapp',
      tokenSource: 'whatsapp',
    });
    expect(capiRoute('ctwa', { ...s, whatsappDatasetId: '222222222' }, 'MAIN', null)).toMatchObject({
      datasetId: '222222222',
      accessToken: 'MAIN',
    });
  });
});

describe('WhatsApp token is write-only', () => {
  it('readCapiSettings never returns the token', () => {
    const out = readCapiSettings({ capi: { datasetId: '111111111', whatsappAccessToken: 'EAAsecret12345678' } });
    expect(JSON.stringify(out)).not.toContain('EAAsecret');
    expect(readCapiWhatsappToken({ capi: { whatsappAccessToken: ' EAAsecret12345678 ' } })).toBe('EAAsecret12345678');
    expect(secretHint('EAAsecret12345678')).toBe('••••5678');
    expect(secretHint(null)).toBeNull();
  });

  it('nextSecret: undefined or a hint keeps, null / empty clears, text replaces', () => {
    expect(nextSecret('OLD', undefined)).toBe('OLD');
    expect(nextSecret('OLD', '••••5678')).toBe('OLD');
    expect(nextSecret('OLD', null)).toBeNull();
    expect(nextSecret('OLD', '  ')).toBeNull();
    expect(nextSecret('OLD', ' NEW ')).toBe('NEW');
  });
});

describe('classifyCapiError', () => {
  it('flags Meta subcode 2804132 on click-to-WhatsApp as dataset not set up', () => {
    expect(classifyCapiError('ctwa', { code: 100, subcode: 2804132, message: 'Invalid parameter' })).toBe('wa_dataset_missing');
    expect(classifyCapiError('ctwa', { message: 'No WhatsApp Business account linked to this dataset' })).toBe('wa_dataset_missing');
  });

  it('flags permission errors on click-to-WhatsApp', () => {
    expect(classifyCapiError('ctwa', { code: 200, message: 'Permissions error' })).toBe('wa_permission');
  });

  it('leaves lead form errors and other errors alone', () => {
    expect(classifyCapiError('lead_ads', { subcode: 2804132 })).toBeNull();
    expect(classifyCapiError('ctwa', { code: 100, message: 'Invalid ctwa_clid' })).toBeNull();
  });

  it('reads the issue back from stored errors, old rows included', () => {
    expect(setupIssueOfStoredError(capiSetupErrorText('wa_permission', 'x'))).toBe('wa_permission');
    expect(setupIssueOfStoredError('Invalid parameter: No WhatsApp Business account linked to this dataset')).toBe('wa_dataset_missing');
    expect(setupIssueOfStoredError('Some other error')).toBeNull();
  });

  it('datasetIdFromResponse reads both Meta shapes', () => {
    expect(datasetIdFromResponse({ data: [{ id: '123456789', dataset_name: 'x' }] })).toBe('123456789');
    expect(datasetIdFromResponse({ id: '987654321' })).toBe('987654321');
    expect(datasetIdFromResponse({ data: [] })).toBeNull();
  });
});
