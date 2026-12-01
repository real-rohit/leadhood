jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn(), delete: jest.fn() },
}));
import axios from 'axios';
import { MetaCloudApiClient } from './meta-cloud-api.client.js';
import { MetaCloudTemplateSenderService } from '../services/meta-cloud-template-sender.service.js';

// eslint-disable-next-line @typescript-eslint/unbound-method -- jest mocks, never called with `this`
const post = axios.post as jest.Mock;
// eslint-disable-next-line @typescript-eslint/unbound-method -- jest mock
const get = axios.get as jest.Mock;
const creds = { phoneNumberId: '1055', accessToken: 'token' };

describe('MetaCloudApiClient (mocked Graph)', () => {
  let client: MetaCloudApiClient;
  const saved = { ...process.env };
  afterAll(() => {
    process.env = saved;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.WHATSAPP_SEND_DISABLED;
    delete process.env.DISABLE_META_CLOUD_API;
    process.env.META_APP_ID = '2186';
    process.env.META_APP_SECRET = 'secret';
    process.env.META_GRAPH_VERSION = 'v23.0';
    client = new MetaCloudApiClient();
  });

  it('sends a template with components to /{phone_number_id}/messages', async () => {
    post.mockResolvedValue({ data: { messages: [{ id: 'wamid.1' }] } });
    const components = [
      {
        type: 'body',
        parameters: [
          { type: 'text', parameter_name: 'customer_name', text: 'Rahul' },
        ],
      },
    ];
    const result = await client.sendTemplate(
      creds,
      '+91 98290-12345',
      'quote_followup',
      'hi',
      components,
    );
    expect(result.messages[0].id).toBe('wamid.1');
    const [url, body, config] = post.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v23.0/1055/messages');
    expect(body).toMatchObject({
      messaging_product: 'whatsapp',
      to: '919829012345',
      type: 'template',
      template: {
        name: 'quote_followup',
        language: { code: 'hi' },
        components,
      },
    });
    expect(config.headers.Authorization).toBe('Bearer token');
  });

  it('still takes a plain list of numbered body values', async () => {
    post.mockResolvedValue({ data: { messages: [{ id: 'wamid.2' }] } });
    await client.sendTemplate(creds, '919829012345', 'hello', 'en', ['A', 'B']);
    expect(post.mock.calls[0][1].template.components).toEqual([
      {
        type: 'body',
        parameters: [
          { type: 'text', text: 'A' },
          { type: 'text', text: 'B' },
        ],
      },
    ]);
  });

  it('uploads a header sample with the Resumable Upload API', async () => {
    post
      .mockResolvedValueOnce({ data: { id: 'upload:abc' } })
      .mockResolvedValueOnce({ data: { h: '4::handle' } });
    const handle = await client.uploadTemplateSample('token', {
      data: Buffer.from('img'),
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
    });
    expect(handle).toBe('4::handle');
    expect(post.mock.calls[0][0]).toBe(
      'https://graph.facebook.com/v23.0/2186/uploads',
    );
    expect(post.mock.calls[0][2].params).toEqual({
      file_name: 'a.jpg',
      file_length: 3,
      file_type: 'image/jpeg',
    });
    expect(post.mock.calls[1][0]).toBe(
      'https://graph.facebook.com/v23.0/upload:abc',
    );
    expect(post.mock.calls[1][2].headers).toMatchObject({
      Authorization: 'OAuth token',
      file_offset: '0',
    });
  });

  it('falls back to the basic health fields when Meta drops one', async () => {
    get
      .mockRejectedValueOnce({
        response: {
          data: { error: { code: 100, message: 'nonexisting field' } },
        },
      })
      .mockResolvedValueOnce({
        data: { quality_rating: 'GREEN', name_status: 'APPROVED' },
      });
    const health = await client.getPhoneNumberHealth('token', '1055');
    expect(health.quality_rating).toBe('GREEN');
    expect(get.mock.calls[0][1].params.fields).toContain(
      'messaging_limit_tier',
    );
    expect(get.mock.calls[1][1].params.fields).not.toContain(
      'messaging_limit_tier',
    );
  });

  it('reads and sets the app webhook fields with the app token', async () => {
    get.mockResolvedValue({
      data: {
        data: [
          { object: 'page', fields: [{ name: 'leadgen' }] },
          {
            object: 'whatsapp_business_account',
            callback_url: 'https://api.example.com/api/webhooks/meta-whatsapp',
            fields: [{ name: 'messages' }],
          },
        ],
      },
    });
    const sub = await client.getWhatsappWebhookSubscription();
    expect(sub).toEqual({
      callbackUrl: 'https://api.example.com/api/webhooks/meta-whatsapp',
      fields: ['messages'],
      active: true,
    });
    post.mockResolvedValue({ data: { success: true } });
    await client.setWhatsappWebhookFields(sub!.callbackUrl!, 'verify', [
      'messages',
      'account_update',
    ]);
    expect(post.mock.calls[0][2].params).toMatchObject({
      object: 'whatsapp_business_account',
      fields: 'messages,account_update',
      access_token: '2186|secret',
    });
  });

  it('finds the numbers an Embedded Signup token was granted for', async () => {
    get.mockImplementation(async (url: string) => {
      if (url.endsWith('/debug_token')) {
        return {
          data: {
            data: {
              granular_scopes: [
                { scope: 'business_management', target_ids: ['999'] },
                { scope: 'whatsapp_business_management', target_ids: ['501'] },
                { scope: 'whatsapp_business_messaging', target_ids: ['501'] },
              ],
            },
          },
        };
      }
      return {
        data: {
          data: [{ id: '7001', display_phone_number: '+91 98290 12345' }],
        },
      };
    });
    const numbers = await client.listSignupNumbers('biz-token');
    expect(numbers).toEqual([
      {
        wabaId: '501',
        phoneNumberId: '7001',
        displayPhoneNumber: '+91 98290 12345',
      },
    ]);
    expect(get.mock.calls[0][1].params).toMatchObject({
      input_token: 'biz-token',
      access_token: '2186|secret',
    });
    expect(get.mock.calls[1][0]).toBe(
      'https://graph.facebook.com/v23.0/501/phone_numbers',
    );
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('MetaCloudTemplateSenderService (mocked Graph)', () => {
  const row = {
    language: 'en',
    bodyVariables: ['customer_name', 'product'],
    parameterFormat: 'NAMED',
    headerFormat: 'IMAGE',
    headerMediaUrl: 'https://media.example.com/offer.jpg',
    buttons: [{ type: 'COPY_CODE', example: 'SAVE10' }],
  };
  const dbWith = (rows: unknown[]) => {
    const chain: any = {};
    for (const m of ['select', 'from', 'innerJoin'])
      chain[m] = jest.fn(() => chain);
    chain.where = jest.fn(async () => rows);
    return { db: chain };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.WHATSAPP_SEND_DISABLED;
    delete process.env.DISABLE_META_CLOUD_API;
  });

  it('uploads the header once to /{phone_number_id}/media and sends named values', async () => {
    const client = new MetaCloudApiClient();
    get.mockResolvedValue({
      data: Buffer.from('img'),
      headers: { 'content-type': 'image/jpeg' },
    });
    post.mockImplementation(async (url: string) =>
      url.endsWith('/media')
        ? { data: { id: 'media-1' } }
        : { data: { messages: [{ id: 'wamid.9' }] } },
    );
    const sender = new MetaCloudTemplateSenderService(
      dbWith([row]) as any,
      client,
    );
    const send = () =>
      sender.send({
        creds,
        to: '919829012345',
        templateName: 'offer',
        language: 'en',
        bodyValues: ['Rahul', 'Marble'],
      });
    const first = await send();
    await send();
    expect(first.messages[0].id).toBe('wamid.9');
    const uploads = post.mock.calls.filter(([url]) =>
      String(url).endsWith('/1055/media'),
    );
    expect(uploads).toHaveLength(1);
    const message = post.mock.calls.find(([url]) =>
      String(url).endsWith('/1055/messages'),
    )![1];
    expect(message.template.components).toEqual([
      {
        type: 'header',
        parameters: [{ type: 'image', image: { id: 'media-1' } }],
      },
      {
        type: 'body',
        parameters: [
          { type: 'text', parameter_name: 'customer_name', text: 'Rahul' },
          { type: 'text', parameter_name: 'product', text: 'Marble' },
        ],
      },
      {
        type: 'button',
        sub_type: 'copy_code',
        index: '0',
        parameters: [{ type: 'coupon_code', coupon_code: 'SAVE10' }],
      },
    ]);
  });

  it('refuses a media-header template without a media link', async () => {
    const sender = new MetaCloudTemplateSenderService(
      dbWith([{ ...row, headerMediaUrl: null }]) as any,
      new MetaCloudApiClient(),
    );
    await expect(
      sender.send({
        creds,
        to: '919829012345',
        templateName: 'offer',
        language: 'en',
        bodyValues: ['a', 'b'],
      }),
    ).rejects.toThrow(/set its media link first/);
    expect(post).not.toHaveBeenCalled();
  });

  it('uses the Connect Meta token before the number’s saved token', async () => {
    const tokens = {
      get: jest.fn(async () => ({ token: 'unified', source: 'unified' })),
    };
    const sender = new MetaCloudTemplateSenderService(
      dbWith([]) as any,
      new MetaCloudApiClient(),
      tokens as any,
    );
    const result = await sender.credentialsFor({
      organizationId: 'org',
      provider: 'meta_cloud',
      providerInstanceId: '1055',
      metadata: { wabaId: '77', accessToken: 'saved' },
    });
    expect(tokens.get).toHaveBeenCalledWith('org', { waba: '77' });
    expect(result).toEqual({ phoneNumberId: '1055', accessToken: 'unified' });
  });
});
