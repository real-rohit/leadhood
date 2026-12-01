import { InstagramWebhooksController } from './instagram-webhooks.controller.js';
import { MessengerWebhooksController } from '../../messenger/controllers/messenger-webhooks.controller.js';

function fakeRes() {
  const res = { status: jest.fn(), send: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe.each([
  ['Instagram', InstagramWebhooksController],
  ['Messenger', MessengerWebhooksController],
])('%s webhook verification', (_name, Controller) => {
  const findFirst = jest.fn();
  const db = {
    db: {
      query: {
        instagramInstances: { findFirst },
        messengerInstances: { findFirst },
      },
    },
  };
  const make = () => new (Controller as any)(db, {});

  beforeEach(() => {
    findFirst.mockReset().mockResolvedValue(undefined);
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'shared-token';
  });
  afterAll(() => {
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
  });

  it('accepts the app-wide token without any connected account', async () => {
    const res = fakeRes();
    await make().verifyWebhook('subscribe', 'shared-token', 'CHALLENGE', res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.send).toHaveBeenCalledWith('CHALLENGE');
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('still accepts a connected account token', async () => {
    findFirst.mockResolvedValue({ name: 'x' });
    const res = fakeRes();
    await make().verifyWebhook('subscribe', 'instance-token', 'C2', res);
    expect(res.send).toHaveBeenCalledWith('C2');
  });

  it('rejects an unknown token', async () => {
    const res = fakeRes();
    await make().verifyWebhook('subscribe', 'wrong', 'C3', res);
    expect(res.status).toHaveBeenCalledWith(403);
  });
});
