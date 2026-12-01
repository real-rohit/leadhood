import {
  checkAnswers,
  cleanUtm,
  conversionRate,
  fillReply,
  formFieldsError,
  formIdsInBlocks,
  leadInputFromAnswers,
  normalizeFormFields,
  normalizeFormRouting,
  normalizeFormSettings,
  publicForm,
  starterFormFields,
} from './site-forms.util.js';

const AGENT = '11111111-1111-4111-8111-111111111111';

describe('website forms (workstream D)', () => {
  it('cleans builder fields: types, unique keys, one field per lead column', () => {
    const fields = normalizeFormFields([
      { label: 'Your name', type: 'text', mapTo: 'name', required: true },
      { label: 'Phone', type: 'phone' },
      { label: 'Second phone', type: 'phone' },
      { label: 'City', type: 'select', options: ['Jaipur', 'Jaipur', 'Delhi'] },
      { label: 'Empty select', type: 'select', options: [] },
      { label: 'Budget', type: 'weird', mapTo: 'field:budget_range' },
      { label: '' },
      'junk',
    ]);
    expect(fields.map((f) => [f.key, f.type, f.mapTo])).toEqual([
      ['your_name', 'text', 'name'],
      ['phone', 'phone', 'phone'],
      ['second_phone', 'phone', 'none'],
      ['city', 'select', 'none'],
      ['budget', 'text', 'field:budget_range'],
    ]);
    expect(fields[3].options).toEqual(['Jaipur', 'Delhi']);
    expect(normalizeFormFields(Array.from({ length: 40 }, (_, i) => ({ label: `F${i}` })))).toHaveLength(20);
  });

  it('needs a phone or email field to save', () => {
    expect(formFieldsError([])).toBe('Add at least one field');
    expect(formFieldsError(normalizeFormFields([{ label: 'Name', mapTo: 'name' }]))).toMatch(/phone or email/);
    expect(formFieldsError(starterFormFields())).toBeNull();
  });

  it('keeps only safe settings and known routing', () => {
    expect(normalizeFormSettings({ redirectUrl: 'javascript:alert(1)', thankYouMessage: ' Thanks! ' })).toEqual({ thankYouMessage: 'Thanks!' });
    expect(normalizeFormSettings({ redirectUrl: '/thank-you' })).toEqual({ redirectUrl: '/thank-you' });
    expect(
      normalizeFormRouting({
        source: 'meta_form',
        tags: ['diwali', 'diwali', ''],
        stageId: 'nope',
        assign: 'agent',
        agentId: AGENT,
        autoWhatsapp: { enabled: true, text: 'Hi {name}' },
        autoEmail: { enabled: true, subject: 'Thanks' },
      }),
    ).toEqual({
      tags: ['diwali'],
      assign: 'agent',
      agentId: AGENT,
      autoWhatsapp: { enabled: true, text: 'Hi {name}' },
      // No text: the email stays off.
      autoEmail: { enabled: false, subject: 'Thanks', text: '' },
    });
    expect(normalizeFormRouting({ assign: 'agent' }).assign).toBe('rules');
  });

  it('checks answers: required, formats, options; drops unknown keys', () => {
    const fields = normalizeFormFields([
      { label: 'Name', mapTo: 'name', required: true },
      { label: 'Phone', type: 'phone', required: true },
      { label: 'Email', type: 'email' },
      { label: 'City', type: 'select', options: ['Jaipur'] },
      { label: 'Agree', type: 'checkbox' },
    ]);
    const bad = checkAnswers(fields, { name: '', phone: '12', email: 'x@', city: 'Pune' });
    expect(bad).toEqual({
      ok: false,
      errors: {
        name: 'Name is required',
        phone: 'Please enter a valid phone number',
        email: 'Please enter a valid email',
        city: 'Please pick an option',
      },
    });
    expect(
      checkAnswers(fields, { name: ' Asha ', phone: '+91 98290-12345', email: 'A@B.in', city: 'Jaipur', agree: true, hack: 'x' }),
    ).toEqual({ ok: true, answers: { name: 'Asha', phone: '919829012345', email: 'a@b.in', city: 'Jaipur', agree: 'yes' } });
  });

  it('takes UTM tags from the link, then the landing page defaults', () => {
    expect(cleanUtm({ utm_source: 'facebook', utm_campaign: 'diwali' }, { utmSource: 'qr', utmMedium: 'print' })).toEqual({
      source: 'facebook',
      campaign: 'diwali',
      medium: 'print',
    });
    expect(cleanUtm(undefined, { utmSource: 'qr' })).toEqual({ source: 'qr' });
  });

  it('maps answers onto the lead with the form routing', () => {
    const fields = normalizeFormFields([
      { label: 'Name', mapTo: 'name' },
      { label: 'Phone', type: 'phone' },
      { label: 'Need', type: 'textarea', mapTo: 'message' },
      { label: 'Budget', mapTo: 'field:budget' },
      { label: 'City' },
    ]);
    const input = leadInputFromAnswers(
      { id: 'f1', name: 'Diwali', fields, routing: { tags: ['diwali'], assign: 'agent', agentId: AGENT, source: 'website', sourceLabel: 'Hoarding' } },
      { name: 'Asha', phone: '9829012345', need: 'Kitchen top', budget: '50k', city: 'Jaipur' },
      { path: '/diwali', utm: { source: 'qr' }, landingPage: '/diwali' },
    );
    expect(input).toMatchObject({
      name: 'Asha',
      phone: '9829012345',
      source: 'website',
      tags: ['diwali'],
      assignedUserId: AGENT,
      fields: { budget: '50k' },
      customerData: {
        websiteMessage: 'Kitchen top',
        websitePage: '/diwali',
        websiteForm: { id: 'f1', name: 'Diwali' },
        websiteSourceLabel: 'Hoarding',
        websiteAnswers: { City: 'Jaipur' },
        utm: { source: 'qr' },
        landingPage: '/diwali',
      },
    });
    // No name field: the phone names the lead.
    expect(leadInputFromAnswers({ id: 'f', name: 'x', fields: fields.slice(1, 2), routing: {} }, { phone: '9829012345' }, { path: '/', utm: {} }).name).toBe('9829012345');
  });

  it('fills reply placeholders, finds placed forms and computes conversion', () => {
    expect(fillReply('Hi {name}, thanks from {business}!', { name: 'Asha', business: 'Stone Co' })).toBe('Hi Asha, thanks from Stone Co!');
    expect(fillReply('Hi {name}', {})).toBe('Hi there');
    expect(formIdsInBlocks([{ id: 'a', type: 'form', formId: 'x' }, { id: 'b', type: 'hero' }, { id: 'c', type: 'form', formId: 'x' }])).toEqual(['x']);
    expect(conversionRate(3, 40)).toBe(7.5);
    expect(conversionRate(3, 0)).toBe(0);
  });

  it('public form hides routing', () => {
    const view = publicForm({ id: 'f', name: 'F', fields: starterFormFields(), settings: {} }) as Record<string, unknown>;
    expect(view.routing).toBeUndefined();
    expect(view.submitLabel).toBe('Send');
    expect((view.fields as unknown[]).length).toBe(3);
  });
});
