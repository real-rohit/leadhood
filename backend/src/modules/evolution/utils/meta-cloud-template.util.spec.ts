import {
  buildMetaTemplatePayload,
  buildMetaTemplateSendComponents,
  classifyMetaCloudError,
  metaCloudErrorFromException,
  metaCloudErrorFromStatus,
  metaTemplateItemToLocal,
} from './meta-cloud-template.util';

describe('buildMetaTemplatePayload', () => {
  const base = {
    name: 'Quote Follow Up',
    language: 'en',
    category: 'UTILITY' as const,
    bodyText: 'Hello {{customer_name}}, your quote for {{product}} is ready.',
    bodyExamples: { customer_name: 'Rahul', product: 'Italian marble' },
  };

  it('builds a named-variable template with examples', () => {
    const payload = buildMetaTemplatePayload(base);
    expect(payload.name).toBe('quote_follow_up');
    expect(payload.parameter_format).toBe('NAMED');
    expect(payload.components).toEqual([
      {
        type: 'BODY',
        text: base.bodyText,
        example: {
          body_text_named_params: [
            { param_name: 'customer_name', example: 'Rahul' },
            { param_name: 'product', example: 'Italian marble' },
          ],
        },
      },
    ]);
  });

  it('builds numbered variables as positional', () => {
    const payload = buildMetaTemplatePayload({
      ...base,
      bodyText: 'Hello {{1}}, your order {{2}} is on the way.',
      bodyExamples: { '1': 'Rahul', '2': 'A-12' },
    });
    expect(payload.parameter_format).toBe('POSITIONAL');
    expect((payload.components[0] as any).example).toEqual({ body_text: [['Rahul', 'A-12']] });
  });

  it('rejects numbered and named variables in one body', () => {
    expect(() =>
      buildMetaTemplatePayload({
        ...base,
        bodyText: 'Hello {{1}}, your {{product}} is ready.',
        bodyExamples: { '1': 'Rahul', product: 'Marble' },
      }),
    ).toThrow(/not both/);
  });

  it('puts the upload handle on a media header and needs one', () => {
    const input = { ...base, headerFormat: 'IMAGE' as const, headerMediaUrl: 'https://media.example.com/a.jpg' };
    expect(() => buildMetaTemplatePayload(input)).toThrow(/could not be uploaded/);
    const payload = buildMetaTemplatePayload(input, '4::aW1hZ2U=');
    expect(payload.components[0]).toEqual({
      type: 'HEADER',
      format: 'IMAGE',
      example: { header_handle: ['4::aW1hZ2U='] },
    });
  });

  it('builds quick reply, link, call and copy-code buttons', () => {
    const payload = buildMetaTemplatePayload({
      ...base,
      category: 'MARKETING',
      footerText: 'Reply STOP to opt out',
      buttons: [
        { type: 'QUICK_REPLY', text: 'Interested' },
        { type: 'URL', text: 'View', url: 'https://x.example.com/c/{{1}}', example: 'abc' },
        { type: 'PHONE_NUMBER', text: 'Call us', phoneNumber: '+919829012345' },
        { type: 'COPY_CODE', example: 'SAVE10' },
      ],
    });
    const buttons = payload.components.find((c) => c.type === 'BUTTONS') as any;
    expect(buttons.buttons).toEqual([
      { type: 'QUICK_REPLY', text: 'Interested' },
      { type: 'URL', text: 'View', url: 'https://x.example.com/c/{{1}}', example: ['https://x.example.com/c/abc'] },
      { type: 'PHONE_NUMBER', text: 'Call us', phone_number: '+919829012345' },
      { type: 'COPY_CODE', example: 'SAVE10' },
    ]);
    expect(payload.components.find((c) => c.type === 'FOOTER')).toEqual({
      type: 'FOOTER',
      text: 'Reply STOP to opt out',
    });
  });

  it('asks for a sample on a dynamic link and a code on copy-code', () => {
    expect(() =>
      buildMetaTemplatePayload({ ...base, buttons: [{ type: 'URL', text: 'View', url: 'https://x.example.com/{{1}}' }] }),
    ).toThrow(/sample ending/);
    expect(() => buildMetaTemplatePayload({ ...base, buttons: [{ type: 'COPY_CODE' }] })).toThrow(/sample code/);
  });
});

describe('metaTemplateItemToLocal', () => {
  it('maps a Graph template item to local columns', () => {
    const local = metaTemplateItemToLocal({
      id: '998',
      name: 'offer_diwali',
      language: 'hi',
      status: 'PAUSED',
      category: 'MARKETING',
      rejected_reason: 'NONE',
      quality_score: { score: 'RED' },
      parameter_format: 'NAMED',
      components: [
        { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://scontent.example/x.jpg'] } },
        { type: 'BODY', text: 'Namaste {{customer_name}}, offer on {{product}}.' },
        { type: 'FOOTER', text: 'Team' },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'COPY_CODE', text: 'Copy offer code', example: 'DIWALI' },
            { type: 'URL', text: 'Open', url: 'https://x.example.com/c/{{1}}', example: ['https://x.example.com/c/abc'] },
          ],
        },
      ],
    });
    expect(local).toMatchObject({
      providerTemplateId: '998',
      name: 'offer_diwali',
      language: 'hi',
      status: 'PAUSED',
      category: 'MARKETING',
      rejectedReason: null,
      headerFormat: 'IMAGE',
      headerMediaUrl: null,
      bodyVariables: ['customer_name', 'product'],
      footerText: 'Team',
      qualityScore: 'RED',
      parameterFormat: 'NAMED',
    });
    expect(local.buttons).toEqual([
      { type: 'COPY_CODE', text: 'Copy offer code', example: 'DIWALI' },
      { type: 'URL', text: 'Open', url: 'https://x.example.com/c/{{1}}', example: 'abc' },
    ]);
  });
});

describe('buildMetaTemplateSendComponents', () => {
  it('sends named body values with parameter_name', () => {
    expect(
      buildMetaTemplateSendComponents({
        bodyValues: ['Rahul', 'Marble'],
        bodyVariables: ['customer_name', 'product'],
        parameterFormat: 'NAMED',
      }),
    ).toEqual([
      {
        type: 'body',
        parameters: [
          { type: 'text', parameter_name: 'customer_name', text: 'Rahul' },
          { type: 'text', parameter_name: 'product', text: 'Marble' },
        ],
      },
    ]);
  });

  it('sends numbered values in order when the template is unknown', () => {
    expect(buildMetaTemplateSendComponents({ bodyValues: ['A', 'B'] })).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }] },
    ]);
  });

  it('adds a media header by media id, a document file name and button values', () => {
    const components = buildMetaTemplateSendComponents({
      bodyValues: [],
      header: { type: 'DOCUMENT', mediaId: '555', filename: 'quote.pdf' },
      buttons: [
        { type: 'QUICK_REPLY', text: 'Yes' },
        { type: 'URL', text: 'Open', url: 'https://x.example.com/{{1}}', example: 'abc' },
        { type: 'COPY_CODE', example: 'SAVE10' },
      ],
      buttonValues: { 1: 'lead-42' },
    });
    expect(components).toEqual([
      { type: 'header', parameters: [{ type: 'document', document: { id: '555', filename: 'quote.pdf' } }] },
      { type: 'button', sub_type: 'url', index: '1', parameters: [{ type: 'text', text: 'lead-42' }] },
      { type: 'button', sub_type: 'copy_code', index: '2', parameters: [{ type: 'coupon_code', coupon_code: 'SAVE10' }] },
    ]);
  });
});

describe('Meta Cloud error mapping', () => {
  it.each([
    [131047, 'window_closed', false],
    [131026, 'undeliverable', false],
    [130472, 'experiment', false],
    [131049, 'marketing_limit', false],
    [132001, 'template', false],
    [132015, 'template', false],
    [130429, 'rate_limit', true],
    [131042, 'payment', true],
  ])('code %s → %s', (code, kind, retryable) => {
    const info = classifyMetaCloudError(code);
    expect(info.kind).toBe(kind);
    expect(info.retryable).toBe(retryable);
    expect(info.message.length).toBeGreaterThan(10);
  });

  it('treats any other 132xxx code as a template error with Meta detail', () => {
    expect(classifyMetaCloudError(132999, 'Something about the template')).toMatchObject({
      kind: 'template',
      message: 'Something about the template',
    });
  });

  it('reads the code from an axios error and from a webhook status', () => {
    expect(
      metaCloudErrorFromException({
        response: { status: 400, data: { error: { code: 131047, message: 'Re-engagement message' } } },
      }).kind,
    ).toBe('window_closed');
    expect(metaCloudErrorFromException({ response: { status: 429, data: {} } }).kind).toBe('rate_limit');
    expect(
      metaCloudErrorFromStatus({
        status: 'failed',
        errors: [{ code: 131026, title: 'Message undeliverable' }],
      }),
    ).toMatchObject({ code: 131026, kind: 'undeliverable' });
  });
});

describe('Authentication template (security code)', () => {
  it('puts the code in the body and on the one-time-code button', () => {
    expect(
      buildMetaTemplateSendComponents({
        bodyValues: ['482713'],
        buttons: [{ type: 'OTP', text: 'Copy code' }],
        buttonValues: { 0: '482713' },
      }),
    ).toEqual([
      { type: 'body', parameters: [{ type: 'text', text: '482713' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482713' }] },
    ]);
  });
});
