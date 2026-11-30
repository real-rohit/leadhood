import { createHmac } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { DatabaseService } from '../core/database/database.service.js';
import { InstagramWebhooksController } from '../modules/instagram/controllers/instagram-webhooks.controller.js';
import { InstagramWebhookService } from '../modules/instagram/services/instagram-webhook.service.js';
import { MessengerWebhooksController } from '../modules/messenger/controllers/messenger-webhooks.controller.js';
import { MessengerWebhookService } from '../modules/messenger/services/messenger-webhook.service.js';

/**
 * Messenger / Instagram webhook signature over real HTTP (Meta 360 WS5): the same Fastify server
 * settings as main.ts (`rawBody: true`), so the check runs on the exact bytes Meta signed. No
 * database and no network: the services behind the controllers are stand-ins.
 */
const sign = (body: string, secret: string) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

describe.each([
  ['Messenger', '/webhooks/messenger', 'page'],
  ['Instagram', '/webhooks/instagram', 'instagram'],
])('%s webhook signature over HTTP', (_name, path, object) => {
  let app: NestFastifyApplication;
  let legacyRows: Array<{ appSecret: string | null }>;
  let stored: any[];
  const processMessenger = jest.fn(async () => undefined);
  const processInstagram = jest.fn(async () => undefined);
  const processed = object === 'page' ? processMessenger : processInstagram;
  const savedEnv = {
    META_APP_SECRET: process.env.META_APP_SECRET,
    META_WEBHOOK_SIGNATURE_MODE: process.env.META_WEBHOOK_SIGNATURE_MODE,
    META_WEBHOOK_VERIFY_TOKEN: process.env.META_WEBHOOK_VERIFY_TOKEN,
  };

  // Spacing and non-ASCII text that JSON.stringify would write differently: only the raw bytes match.
  const body = `{"object":"${object}", "entry":[{"id":"1234567890","time":1,"messaging":[{"message":{"text":"नमस्ते \\u2764 marble?"}}]}]}`;
  const post = (payload: string, signature?: string) =>
    app.inject({
      method: 'POST',
      url: path,
      payload,
      headers: { 'content-type': 'application/json', ...(signature ? { 'x-hub-signature-256': signature } : {}) },
    });

  beforeAll(async () => {
    const database = {
      db: {
        select: () => ({ from: () => ({ where: () => Promise.resolve(legacyRows) }) }),
        insert: () => ({
          values: (v: any) => {
            stored.push(v);
            return Promise.resolve();
          },
        }),
        query: {
          messengerInstances: { findFirst: async () => undefined },
          instagramInstances: { findFirst: async () => undefined },
        },
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [MessengerWebhooksController, InstagramWebhooksController],
      providers: [
        { provide: DatabaseService, useValue: database },
        { provide: MessengerWebhookService, useValue: { processWebhook: processMessenger } },
        { provide: InstagramWebhookService, useValue: { processWebhook: processInstagram } },
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { rawBody: true, logger: false });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  beforeEach(() => {
    legacyRows = [];
    stored = [];
    jest.clearAllMocks();
    process.env.META_APP_SECRET = 'app-secret';
    delete process.env.META_WEBHOOK_SIGNATURE_MODE;
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
  });

  it('enforce: a webhook signed with the app secret is processed', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    const res = await post(body, sign(body, 'app-secret'));
    expect(res.statusCode).toBe(200);
    expect(processed).toHaveBeenCalledTimes(1);
    expect(processed).toHaveBeenCalledWith(JSON.parse(body));
    expect(stored).toEqual([]);
  });

  it("enforce: the account's own app secret is accepted too", async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    legacyRows = [{ appSecret: 'client-secret' }];
    const res = await post(body, sign(body, 'client-secret'));
    expect(res.statusCode).toBe(200);
    expect(processed).toHaveBeenCalledTimes(1);
  });

  it('enforce: a changed body, a wrong secret or no signature is refused with 401 and never processed', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    const tampered = body.replace('marble', 'granite');
    expect((await post(tampered, sign(body, 'app-secret'))).statusCode).toBe(401);
    expect((await post(body, sign(body, 'attacker'))).statusCode).toBe(401);
    expect((await post(body)).statusCode).toBe(401);
    expect(processed).not.toHaveBeenCalled();
    expect(stored).toHaveLength(3);
    expect(stored.map((s) => [s.eventType, s.processingStatus, s.payload.reason])).toEqual([
      ['signature_rejected', 'rejected', 'mismatch'],
      ['signature_rejected', 'rejected', 'mismatch'],
      ['signature_rejected', 'rejected', 'missing_signature'],
    ]);
    // Only a summary is kept: the untrusted body is not stored.
    expect(JSON.stringify(stored)).not.toContain('granite');
    expect(stored[0].payload).toMatchObject({ mode: 'enforce', entryIds: ['1234567890'], hasSignature: true });
  });

  it('log mode (default): a bad signature is recorded and the event is still processed', async () => {
    const res = await post(body, sign(body, 'attacker'));
    expect(res.statusCode).toBe(200);
    expect(processed).toHaveBeenCalledTimes(1);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ eventType: 'signature_rejected', processingStatus: 'signature_mismatch', payload: { mode: 'log', reason: 'mismatch' } });
  });

  it('log mode: a good signature records nothing', async () => {
    const res = await post(body, sign(body, 'app-secret'));
    expect(res.statusCode).toBe(200);
    expect(processed).toHaveBeenCalledTimes(1);
    expect(stored).toEqual([]);
  });

  it('enforce without an app secret on the server refuses everything', async () => {
    process.env.META_WEBHOOK_SIGNATURE_MODE = 'enforce';
    delete process.env.META_APP_SECRET;
    const res = await post(body, sign(body, 'app-secret'));
    expect(res.statusCode).toBe(401);
    expect(stored[0].payload.reason).toBe('no_secret');
    expect(processed).not.toHaveBeenCalled();
  });

  it("Meta's subscription check answers the challenge only for the right verify token", async () => {
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'verify-me';
    const ok = await app.inject({ method: 'GET', url: `${path}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=4242` });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('4242');
    const bad = await app.inject({ method: 'GET', url: `${path}?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=4242` });
    expect(bad.statusCode).toBe(403);
  });
});
