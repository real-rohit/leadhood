jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn(), get: jest.fn() },
}));
import axios from 'axios';
import { DoubletickApiClient } from './doubletick-api.client.js';

describe('DoubleTick broadcast template payload', () => {
  let client: DoubletickApiClient;
  // CI loads .env.example (WHATSAPP_SEND_DISABLED=true), which blocks every send.
  const saved = process.env.WHATSAPP_SEND_DISABLED;
  afterAll(() => {
    if (saved === undefined) delete process.env.WHATSAPP_SEND_DISABLED;
    else process.env.WHATSAPP_SEND_DISABLED = saved;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.WHATSAPP_SEND_DISABLED;
    client = new DoubletickApiClient();
    jest.spyOn(client as any, 'isDisabled').mockReturnValue(false);
    (axios.post as jest.Mock).mockResolvedValue({
      data: { messageId: 'message' },
    });
  });
  it('sends replacement header media alongside body variables', async () => {
    await client.sendTemplate(
      'key',
      '919999999999',
      'offer',
      'en',
      ['Customer'],
      '918888888888',
      { type: 'IMAGE', mediaUrl: 'https://example.com/replacement.jpg' },
    );
    const payload = (axios.post as jest.Mock).mock.calls[0][1];
    expect(payload.messages[0].content.templateData).toEqual({
      body: { placeholders: ['Customer'] },
      header: {
        type: 'IMAGE',
        mediaUrl: 'https://example.com/replacement.jpg',
      },
    });
  });
  it('preserves legacy text-only template sends', async () => {
    await client.sendTemplate('key', '919999999999', 'offer', 'en');
    expect(
      (axios.post as jest.Mock).mock.calls[0][1].messages[0].content,
    ).toEqual({ templateName: 'offer', language: 'en' });
  });
  it('returns media metadata from the template catalog', async () => {
    (axios.get as jest.Mock).mockResolvedValue({
      data: {
        templates: [
          {
            name: 'offer',
            language: 'en',
            components: {
              header: {
                format: 'IMAGE',
                example: { url: 'https://example.com/photo.jpg' },
              },
              body: { text: 'Hello {{1}}' },
            },
          },
        ],
      },
    });
    expect((await client.getTemplates('key')).templates[0]).toMatchObject({
      headerType: 'IMAGE',
      headerMediaUrl: 'https://example.com/photo.jpg',
      bodyText: 'Hello {{1}}',
    });
  });
});
