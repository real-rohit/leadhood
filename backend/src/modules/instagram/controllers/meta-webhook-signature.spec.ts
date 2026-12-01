import { createHmac } from 'node:crypto';
import { InstagramWebhooksController } from './instagram-webhooks.controller.js';
import { MessengerWebhooksController } from '../../messenger/controllers/messenger-webhooks.controller.js';

const sign = (body: string, secret: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

function fakeRes() {
  const res = { status: jest.fn(), send: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

describe.each([
  ['Instagram', InstagramWebhooksController, 'instagram'],
  ['Messenger', MessengerWebhooksController, 'page'],
])('%s webhook signature', (_name, Controller, object) => {
  const payload = { object, entry: [{ id: 'ACC1' }] };
  const body = JSON.stringify(payload);
  const req = { rawBody: Buffer.from(body) };

  let legacyRows: Array<{ appSecret: string | null }>;
  let stored: any[];
  let processWebhook: jest.Mock;

  const make = () => {
    const db = {
      db: {
        select: () => ({
          from: () => ({ where: () => Promise.resolve(legacyRows) }),
        }),
        insert: () => ({
          values: (v: any) => {
            stored.push(v);
            return Promise.resolve();
          },
        }),
      },
    };
    return new (Controller as any)(db, { processWebhook });
  };

  beforeEach(() => {
    legacyRows = [];
    stored = [];
    processWebhook = jest.fn().mockResolvedValue(undefined);
    process.env.META_APP_SECRET = 'app-secret';
    delete process.env.META_WEBHOOK_SIGNATURE_MODE;
  });
  afterAll(() => {
    delete process.env.META_APP_SECRET;
    delete process.env.META_WEBHOOK_SIGNATURE_MODE;
  });

  it('processes a webhook signed with the app secret and stores nothing extra', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    const res = fakeRes();
    await make().handleIncomingWebhook(payload, res, req, sign(body, 'app-secret'));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(processWebhook).toHaveBeenCalledWith(payload);
    expect(stored).toEqual([]);
  });

  it('processes a webhook signed with the account own app secret', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    legacyRows = [{ appSecret: null }, { appSecret: 'client-secret' }];
    const res = fakeRes();
    await make().handleIncomingWebhook(payload, res, req, sign(body, 'client-secret'));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(processWebhook).toHaveBeenCalledTimes(1);
    expect(stored).toEqual([]);
  });

  it('enforce: rejects a bad signature with 401, stores it and does not process', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    legacyRows = [{ appSecret: 'client-secret' }];
    const res = fakeRes();
    await make().handleIncomingWebhook(payload, res, req, sign(body, 'attacker'));
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.status).not.toHaveBeenCalledWith(200);
    expect(processWebhook).not.toHaveBeenCalled();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      pageId: 'ACC1',
      eventType: 'signature_rejected',
      processingStatus: 'rejected',
      payload: { reason: 'mismatch', mode: 'enforce', entryIds: ['ACC1'] },
    });
  });

  it('enforce: rejects a webhook with no signature', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    const res = fakeRes();
    await make().handleIncomingWebhook(payload, res, req, undefined);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(processWebhook).not.toHaveBeenCalled();
    expect(stored[0].payload.reason).toBe('missing_signature');
  });

  it('log mode (default): stores the mismatch and still processes', async () => {
    const res = fakeRes();
    await make().handleIncomingWebhook(payload, res, req, sign(body, 'attacker'));
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.status).not.toHaveBeenCalledWith(401);
    expect(processWebhook).toHaveBeenCalledWith(payload);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      eventType: 'signature_rejected',
      processingStatus: 'signature_mismatch',
      payload: { mode: 'log' },
    });
  });

  it('log mode: still processes when the log row cannot be saved', async () => {
    const controller = make();
    (controller as any).databaseService.db.insert = () => ({
      values: () => Promise.reject(new Error('db down')),
    });
    const res = fakeRes();
    await controller.handleIncomingWebhook(payload, res, req, undefined);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(processWebhook).toHaveBeenCalled();
  });
});
