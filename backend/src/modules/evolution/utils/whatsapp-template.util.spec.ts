import {
  buildDoubletickCreatePayload,
  defaultVariableMap,
  doubletickItemToLocal,
  extractTemplateVariables,
  fillTemplateBody,
  normalizeTemplateName,
  purposesForFollowup,
  renderTemplateValues,
  sameWabaNumber,
  usableCustomerName,
} from './whatsapp-template.util.js';

describe('whatsapp-template.util', () => {
  it('normalizes names to a-z0-9_', () => {
    expect(normalizeTemplateName(' Quote Reminder – v2! ')).toBe('quote_reminder_v2');
  });

  it('extracts named variables once, in order', () => {
    expect(extractTemplateVariables('Hi {{customer_name}}, {{ product }} for {{customer_name}}')).toEqual([
      'customer_name',
      'product',
    ]);
  });

  it('maps variables named like a source by default', () => {
    expect(defaultVariableMap(['customer_name', 'name', 'quote_no'])).toEqual({
      customer_name: 'customer_name',
      name: 'customer_name',
    });
  });

  it('ignores phone numbers and placeholders as customer names', () => {
    expect(usableCustomerName('+91 98765 43210')).toBeNull();
    expect(usableCustomerName('Unknown')).toBeNull();
    expect(usableCustomerName('Rahul Mehta')).toBe('Rahul Mehta');
  });

  it('renders values from lead data, static text and fallbacks', () => {
    const out = renderTemplateValues(
      ['customer_name', 'product', 'site', 'agent'],
      { site: 'static:Kishangarh showroom', agent: 'agent_name' },
      { customer_name: 'Rahul', product: null, agent_name: 'Priya' },
      null,
      'Marble / Granite',
    );
    expect(out.values).toEqual(['Rahul', 'Marble / Granite', 'Kishangarh showroom', 'Priya']);
    expect(out.fallbacks).toEqual(['product']);
    expect(fillTemplateBody('Hi {{customer_name}}, about {{product}}', ['customer_name', 'product'], out.values)).toBe(
      'Hi Rahul, about Marble / Granite',
    );
  });

  it('maps a numbered variable after a greeting to the name and never fills "you"', () => {
    const body = 'Hi {{1}}, a reminder of your visit at Stone Expert on {{2}}.';
    expect(defaultVariableMap(['1', '2'], body)).toEqual({ '1': 'customer_name' });
    const out = renderTemplateValues(['1', '2'], {}, { customer_name: 'Rahul' }, body);
    expect(out.values).toEqual(['Rahul', '']);
    expect(out.fallbacks).toEqual(['2']);
    expect(out.values).not.toContain('you');
  });

  describe('purposesForFollowup', () => {
    it('puts the stage/subject match first and generic ones last', () => {
      expect(purposesForFollowup({ stageName: 'Quotation Sent' })).toEqual([
        'quote_reminder',
        'enquiry_followup',
        'general_checkin',
      ]);
      expect(purposesForFollowup({ subject: 'Confirm showroom visit', playbookStrategy: 'send_related_catalog' })).toEqual([
        'catalogue_followup',
        'visit_reminder',
        'enquiry_followup',
        'general_checkin',
      ]);
    });
  });

  describe('buildDoubletickCreatePayload', () => {
    const base = {
      name: 'Quote Reminder',
      language: 'en',
      category: 'UTILITY' as const,
      bodyText: 'Hi {{customer_name}}, your quotation for {{product}} is ready. Reply to confirm.',
      bodyExamples: { customer_name: 'Rahul', product: 'Statuario marble' },
    };

    it('builds DoubleTick components with named examples and the WABA number', () => {
      const payload = buildDoubletickCreatePayload(
        { ...base, footerText: 'Shree Ram Expo', buttons: [{ type: 'QUICK_REPLY', text: 'Call me' }] },
        '919876543210',
      );
      expect(payload).toEqual({
        name: 'quote_reminder',
        language: 'en',
        category: 'UTILITY',
        allowCategoryUpdate: true,
        wabaNumbers: ['+919876543210'],
        components: {
          body: { text: base.bodyText, example: { customer_name: 'Rahul', product: 'Statuario marble' } },
          footer: { text: 'Shree Ram Expo' },
          buttons: [{ type: 'QUICK_REPLY', text: 'Call me' }],
        },
      });
    });

    it('requires an example for every variable', () => {
      expect(() => buildDoubletickCreatePayload({ ...base, bodyExamples: { customer_name: 'Rahul' } })).toThrow(
        '{{product}}',
      );
    });

    it('rejects a body that starts or ends with a variable', () => {
      expect(() =>
        buildDoubletickCreatePayload({ ...base, bodyText: '{{customer_name}} hello', bodyExamples: { customer_name: 'A' } }),
      ).toThrow('starts or ends');
    });

    it('needs a public link for a media header', () => {
      expect(() => buildDoubletickCreatePayload({ ...base, headerFormat: 'IMAGE' })).toThrow('media header');
      expect(
        buildDoubletickCreatePayload({ ...base, headerFormat: 'IMAGE', headerMediaUrl: 'https://x.test/a.jpg' }).components
          .header,
      ).toEqual({ format: 'IMAGE', example: { link: 'https://x.test/a.jpg' } });
    });

    it('rejects mixed quick-reply / link buttons', () => {
      expect(() =>
        buildDoubletickCreatePayload({
          ...base,
          buttons: [
            { type: 'QUICK_REPLY', text: 'Yes' },
            { type: 'URL', text: 'Site', url: 'https://x.test' },
            { type: 'QUICK_REPLY', text: 'No' },
          ],
        }),
      ).toThrow('together');
    });
  });

  it('reads a GET /v2/templates item', () => {
    expect(
      doubletickItemToLocal({
        id: 42,
        name: 'order_update',
        language: 'en',
        category: 'UTILITY',
        status: 'REJECTED',
        rejectedReason: 'promotional',
        components: [
          { type: 'HEADER', format: 'IMAGE', variables: [{ mediaUrl: 'https://x.test/h.jpg' }] },
          { type: 'BODY', text: 'Hi {{name}}, order {{order_no}} shipped', variables: [{ name: 'name' }, { name: 'order_no' }] },
          { type: 'BUTTON', buttons: [{ type: 'QUICK_REPLY', text: 'Thanks' }] },
        ],
      }),
    ).toMatchObject({
      providerTemplateId: '42',
      status: 'REJECTED',
      rejectedReason: 'promotional',
      headerFormat: 'IMAGE',
      headerMediaUrl: 'https://x.test/h.jpg',
      bodyVariables: ['name', 'order_no'],
      buttons: [{ type: 'QUICK_REPLY', text: 'Thanks' }],
    });
  });

  it('matches WABA numbers with or without country code formatting', () => {
    expect(sameWabaNumber('+91 98765 43210', '919876543210')).toBe(true);
    expect(sameWabaNumber('919876543210', '918888888888')).toBe(false);
  });
});
