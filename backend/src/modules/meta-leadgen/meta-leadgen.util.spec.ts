import {
  autoReplySkipReason,
  decideLeadIngest,
  DEFAULT_LEAD_FORM_SETTINGS,
  extractLeadFormContact,
  fillLeadFormPlaceholders,
  isLowQualityFormLead,
  isOutOfServiceArea,
  looksLikeFakeName,
  isMetaTestLead,
  leadQualityFlags,
  mergeLeadFormSettings,
  normalizeLeadFormPhone,
  readLeadFormSettings,
} from './meta-leadgen.util.js';
import { metaFormAnswersToFacts } from '../leads/utils/lead-qualification.util.js';

const f = (name: string, value: string) => ({ name, values: [value] });

describe('Meta lead form → contact (field mapping)', () => {
  it('reads name, phone with country code, email, city and keeps the other answers', () => {
    const c = extractLeadFormContact(
      [
        f('full_name', 'Ravi  Kumar'),
        f('phone_number', '+919876512345'),
        f('email', 'Ravi@Example.com'),
        f('city', 'Jaipur'),
        f('how_many_square_feet_do_you_need?', '2000–3000_sq.ft'),
        f('inbox_url', 'https://business.facebook.com/x'),
      ],
      '91',
    );
    expect(c.name).toBe('Ravi Kumar');
    expect(c.phone).toBe('919876512345');
    expect(c.chatPhone).toBe('919876512345');
    expect(c.email).toBe('ravi@example.com');
    expect(c.city).toBe('Jaipur');
    expect(c.answers).toEqual({ 'how_many_square_feet_do_you_need?': '2000–3000 sq.ft' });
  });

  it('joins first and last name and finds a custom phone question', () => {
    const c = extractLeadFormContact([f('first_name', 'Asha'), f('last_name', 'Mehta'), f('whatsapp_number', '098370 20390')], '91');
    expect(c.name).toBe('Asha Mehta');
    expect(c.phone).toBe('919837020390');
    expect(c.chatPhone).toBe('919837020390');
  });

  it('adds the org default country code to a bare local number and keeps a foreign "+" number', () => {
    expect(normalizeLeadFormPhone('9876512345', '91')).toEqual({ phone: '919876512345', chatPhone: '919876512345' });
    expect(normalizeLeadFormPhone('501234567 0', '971').phone).toBe('9715012345670');
    expect(normalizeLeadFormPhone('+971501234567', '91')).toEqual({ phone: '971501234567', chatPhone: '971501234567' });
    // 10 digits with their own code (Singapore) keep the "+", exactly like leads typed by hand.
    expect(normalizeLeadFormPhone('+6596166111', '91')).toEqual({ phone: '+6596166111', chatPhone: '6596166111' });
  });

  it('rejects numbers that cannot be a real mobile', () => {
    for (const bad of ['', '12345', '9999999999', '1234567890', '+911234512345', 'abc', '<test lead: dummy data for phone_number>']) {
      expect(normalizeLeadFormPhone(bad, '91')).toEqual({ phone: null, chatPhone: null });
    }
  });

  it('drops an email that is not an email', () => {
    expect(extractLeadFormContact([f('email', 'not an email')]).email).toBeNull();
  });

  it('custom answers still reach the lead fields through the owner mapping', () => {
    const fields = [f('full_name', 'Ravi'), f('your_site?', 'villa'), f('city', 'Udaipur')];
    expect(metaFormAnswersToFacts(fields, { 'your_site?': { field: 'project_type', answers: { villa: 'Villa' } } })).toEqual({
      project_type: 'Villa',
      city: 'Udaipur',
    });
  });
});

describe('lead quality flags', () => {
  const testLead = [f('full_name', '<test lead: dummy data for full_name>'), f('phone_number', '<test lead: dummy data for phone_number>')];

  it("marks Meta's lead testing tool submissions", () => {
    expect(isMetaTestLead(testLead)).toBe(true);
    const contact = extractLeadFormContact(testLead, '91');
    expect(contact.name).toBeNull();
    const flags = leadQualityFlags({ fieldData: testLead, contact, isOrganic: true });
    expect(flags).toEqual({ test: true, organic: true, invalidPhone: true, noContact: true });
    expect(isLowQualityFormLead(flags)).toBe(true);
  });

  it('a real ad lead with a good phone has no flags; a repeat is a duplicate but still a real lead', () => {
    const fields = [f('full_name', 'Ravi'), f('phone_number', '+919876512345')];
    const contact = extractLeadFormContact(fields, '91');
    expect(leadQualityFlags({ fieldData: fields, contact, isOrganic: false })).toEqual({});
    const dup = leadQualityFlags({ fieldData: fields, contact, duplicate: true });
    expect(dup).toEqual({ duplicate: true });
    expect(isLowQualityFormLead(dup)).toBe(false);
  });

  it('wrong phone with an email: invalidPhone only', () => {
    const fields = [f('phone_number', '12345'), f('email', 'a@b.co')];
    const flags = leadQualityFlags({ fieldData: fields, contact: extractLeadFormContact(fields, '91') });
    expect(flags).toEqual({ invalidPhone: true });
  });
});

describe('create vs merge vs skip', () => {
  it('creates a lead when nothing matches', () => {
    expect(decideLeadIngest({ flags: {} })).toEqual({ action: 'create' });
  });
  it('merges into the open lead with the same phone', () => {
    expect(decideLeadIngest({ flags: { duplicate: true }, openLeadId: 'L1' })).toEqual({ action: 'merge', leadId: 'L1' });
  });
  it('keeps the lead an earlier poll already linked', () => {
    expect(decideLeadIngest({ flags: { duplicate: true }, linkedLeadId: 'L0', openLeadId: 'L1' })).toEqual({ action: 'merge', leadId: 'L0' });
  });
  it('creates a lead with only an email (wrong phone)', () => {
    expect(decideLeadIngest({ flags: { invalidPhone: true } })).toEqual({ action: 'create' });
  });
  it('never makes a lead from a test, an organization phone number or an empty form', () => {
    expect(decideLeadIngest({ flags: { test: true }, openLeadId: 'L1' })).toEqual({ action: 'skip', reason: 'test_lead' });
    expect(decideLeadIngest({ flags: { internalPhone: true } })).toEqual({ action: 'skip', reason: 'organization_phone' });
    expect(decideLeadIngest({ flags: { invalidPhone: true, noContact: true } })).toEqual({ action: 'skip', reason: 'no_contact' });
  });
});

describe('lead form settings', () => {
  it('is on by default, can be turned off, and survives junk input', () => {
    expect(readLeadFormSettings(null)).toEqual(DEFAULT_LEAD_FORM_SETTINGS);
    expect(DEFAULT_LEAD_FORM_SETTINGS.createLeads).toBe(true);
    expect(readLeadFormSettings({ createLeads: false, autoReply: { enabled: false } })).toMatchObject({ createLeads: false, autoReply: { enabled: false } });
    expect(readLeadFormSettings({ createLeads: 'yes', autoReply: { enabled: 1, whatsappInstanceId: 'x' } })).toEqual(DEFAULT_LEAD_FORM_SETTINGS);
  });

  it('a partial update changes only the keys that were sent', () => {
    const id = '0b6f3f0e-8f39-4d0a-9d6e-0c3a8e1f2a11';
    const saved = readLeadFormSettings({ createLeads: true, autoReply: { enabled: true, whatsappInstanceId: id, text: 'Hi {{name}}' } });
    const next = mergeLeadFormSettings(saved, { autoReply: { enabled: false, text: undefined } });
    expect(next.createLeads).toBe(true);
    expect(next.autoReply).toMatchObject({ enabled: false, whatsappInstanceId: id, text: 'Hi {{name}}' });
    expect(mergeLeadFormSettings(saved, {}).autoReply.enabled).toBe(true);
    expect(mergeLeadFormSettings(saved, { autoReply: { text: null } }).autoReply.text).toBeNull();
  });

  it('fills {{name}} with the first name and {{city}}', () => {
    expect(fillLeadFormPlaceholders('Hi {{ name }}, stone for {{city}}?', { name: 'Ravi Kumar', city: 'Jaipur' })).toBe('Hi Ravi, stone for Jaipur?');
    expect(fillLeadFormPlaceholders('Hi {{name}}', { name: null })).toBe('Hi there');
  });
});

describe("auto-reply and follow-up don't-disturb", () => {
  const now = new Date('2026-11-11T10:00:00Z');
  const on = { ...DEFAULT_LEAD_FORM_SETTINGS.autoReply, enabled: true };
  const base = {
    settings: on,
    source: 'webhook' as const,
    flags: {},
    hasPhone: true,
    leadCreatedTime: new Date('2026-11-11T09:59:30Z'),
    lastChatMessageAt: null,
    blocked: false,
    now,
  };

  it('sends to a fresh lead with a good phone and a quiet chat', () => {
    expect(autoReplySkipReason(base)).toBeNull();
    expect(autoReplySkipReason({ ...base, source: 'poll' })).toBeNull();
    expect(autoReplySkipReason({ ...base, flags: { duplicate: true }, lastChatMessageAt: new Date('2026-11-01T10:00:00Z') })).toBeNull();
  });

  it('does not send when off, imported, old, junk, blocked or the chat is active', () => {
    expect(autoReplySkipReason({ ...base, settings: { ...on, enabled: false } })).toBe('off');
    expect(autoReplySkipReason({ ...base, source: 'backfill' })).toBe('not_new_submission');
    expect(autoReplySkipReason({ ...base, hasPhone: false })).toBe('no_phone');
    expect(autoReplySkipReason({ ...base, flags: { test: true } })).toBe('low_quality');
    expect(autoReplySkipReason({ ...base, leadCreatedTime: new Date('2026-11-11T07:00:00Z') })).toBe('old_lead');
    expect(autoReplySkipReason({ ...base, blocked: true })).toBe('blocked');
    expect(autoReplySkipReason({ ...base, lastChatMessageAt: new Date('2026-11-11T08:00:00Z') })).toBe('chat_active');
  });
});


describe('junk form leads (spam)', () => {
  const contact = (name: string | null, city: string | null = null) => ({
    name, email: null, city, company: null, rawPhone: '9876543210', phone: '919876543210', chatPhone: '919876543210', answers: {},
  });

  it('spots names that are not names, and leaves real names in any script alone', () => {
    for (const n of ['test', 'ASDF', 'x', '12345 6789', 'aaaa', 'sdfghj', 'n/a', 'Fake']) expect(looksLikeFakeName(n)).toBe(true);
    for (const n of ['Rahul Sharma', 'Brijesh', 'राहुल', 'Om', 'Lynn', 'Md Shahid', null, '']) expect(looksLikeFakeName(n)).toBe(false);
  });

  it('service areas: a city outside them is out of area; no areas or no city means no judgement', () => {
    expect(isOutOfServiceArea('Mumbai', ['Jaipur', 'Rajasthan'])).toBe(true);
    expect(isOutOfServiceArea('Jaipur, Rajasthan', ['Jaipur'])).toBe(false);
    expect(isOutOfServiceArea('jaipur', ['Jaipur City'])).toBe(false);
    expect(isOutOfServiceArea('Mumbai', [])).toBe(false);
    expect(isOutOfServiceArea(null, ['Jaipur'])).toBe(false);
  });

  it('marks spam with its reason; test leads are never spam', () => {
    expect(leadQualityFlags({ fieldData: [], contact: contact('test') })).toEqual({ fakeName: true, spam: true });
    expect(leadQualityFlags({ fieldData: [], contact: contact('Rahul'), recentSubmits: 2 })).toEqual({ repeatSubmits: true, spam: true });
    expect(leadQualityFlags({ fieldData: [], contact: contact('Rahul'), recentSubmits: 1 })).toEqual({});
    expect(leadQualityFlags({ fieldData: [], contact: contact('Rahul', 'Mumbai'), serviceAreas: ['Jaipur'] })).toEqual({ outOfArea: true, spam: true });
    expect(leadQualityFlags({ fieldData: [], contact: contact('Rahul', 'Jaipur'), serviceAreas: ['Jaipur'] })).toEqual({});
  });

  it('service areas are saved cleaned and kept by a patch that does not send them', () => {
    const saved = readLeadFormSettings({ serviceAreas: [' Jaipur ', 'jaipur', 'Ajmer', '', 5] });
    expect(saved.serviceAreas).toEqual(['Jaipur', 'Ajmer', '5']);
    expect(readLeadFormSettings({}).serviceAreas).toEqual([]);
    expect(mergeLeadFormSettings(saved, { createLeads: false }).serviceAreas).toEqual(['Jaipur', 'Ajmer', '5']);
    expect(mergeLeadFormSettings(saved, { serviceAreas: [] }).serviceAreas).toEqual([]);
  });
});
