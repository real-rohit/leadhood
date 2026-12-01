import { HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import { WhatsAppOtpService } from './whatsapp-otp.service';
import {
  WA_OTP_MAX_ATTEMPTS,
  WA_OTP_MAX_PER_IP,
  WA_OTP_MAX_PER_PHONE,
  hashOtpCode,
  otpKeys,
  sameHash,
} from './whatsapp-otp.util';

/** In-memory Redis with the few commands the service uses (and a clock for expiry). */
class FakeRedis {
  store = new Map<string, { v: string; exp: number | null }>();
  now = Date.now();
  private live(key: string) {
    const e = this.store.get(key);
    if (e && e.exp !== null && e.exp <= this.now) this.store.delete(key);
    return this.store.get(key);
  }
  async get(key: string) {
    return this.live(key)?.v ?? null;
  }
  async set(key: string, v: string, ...args: Array<string | number>) {
    const nx = args.includes('NX');
    if (nx && this.live(key)) return null;
    let exp: number | null = null;
    const ex = args.indexOf('EX');
    const px = args.indexOf('PX');
    if (ex >= 0) exp = this.now + Number(args[ex + 1]) * 1000;
    if (px >= 0) exp = this.now + Number(args[px + 1]);
    this.store.set(key, { v, exp });
    return 'OK';
  }
  async incr(key: string) {
    const e = this.live(key);
    const n = (e ? Number(e.v) : 0) + 1;
    this.store.set(key, { v: String(n), exp: e?.exp ?? null });
    return n;
  }
  async expire(key: string, s: number) {
    const e = this.live(key);
    if (e) e.exp = this.now + s * 1000;
    return 1;
  }
  async del(key: string) {
    return this.live(key) ? (this.store.delete(key), 1) : 0;
  }
}

const SENDER = {
  id: 'wa-1',
  organizationId: 'ventaiq-org',
  provider: 'evolution',
  providerInstanceId: 'inst-1',
  metadata: {},
};
const PHONE = '919876543210';

function setup(
  opts: { sender?: typeof SENDER | null; queueFails?: boolean } = {},
) {
  const redis = new FakeRedis();
  const queue = {
    add: jest.fn(async () => {
      if (opts.queueFails) throw new Error('redis queue down');
      return { id: 'job' };
    }),
  };
  const svc = new WhatsAppOtpService(
    { db: {} } as any,
    { getClient: () => redis } as any,
    queue as any,
  );
  jest
    .spyOn(svc, 'findSender')
    .mockResolvedValue(opts.sender === undefined ? SENDER : opts.sender);
  /** The code that went out (read from the queued job, as the phone would see it). */
  const sentCode = () => {
    const calls = queue.add.mock.calls as unknown as Array<
      [string, { text: string }]
    >;
    const job = calls[calls.length - 1][1];
    return /(\d{6})/.exec(job.text)![1];
  };
  return { svc, redis, queue, sentCode };
}

describe('WhatsAppOtpService', () => {
  const logs: string[] = [];
  beforeEach(() => {
    logs.length = 0;
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...a: unknown[]) => {
          logs.push(a.map(String).join(' '));
        });
    }
    jest
      .spyOn(console, 'log')
      .mockImplementation(
        (...a: unknown[]) => void logs.push(a.map(String).join(' ')),
      );
  });
  afterEach(() => jest.restoreAllMocks());

  it('sends a 6-digit code on WhatsApp from the platform notifier and stores only a hash', async () => {
    const { svc, redis, queue, sentCode } = setup();
    const res = await svc.request('98765 43210', '1.1.1.1');
    expect(res).toMatchObject({ sent: true, resendAfterSeconds: 30 });
    expect(res.to).not.toContain('98765432');
    expect(queue.add).toHaveBeenCalledWith(
      'send-message',
      expect.objectContaining({
        isSecurityCode: true,
        isAgentNotification: true,
        to: PHONE,
        providerInstanceId: 'inst-1',
        type: 'text',
      }),
      expect.anything(),
    );
    const code = sentCode();
    const stored = JSON.parse((await redis.get(otpKeys.code(PHONE)))!);
    expect(JSON.stringify(stored)).not.toContain(code);
    expect(sameHash(stored.h, hashOtpCode(PHONE, code))).toBe(true);
    // Expires in 10 minutes.
    expect(redis.store.get(otpKeys.code(PHONE))!.exp! - redis.now).toBe(
      10 * 60 * 1000,
    );
  });

  it('uses the authentication template on a Cloud API number', async () => {
    const { svc, queue } = setup({
      sender: { ...SENDER, provider: 'meta_cloud' },
    });
    jest.spyOn(svc, 'loadTemplate').mockResolvedValue(undefined);
    await svc.request(PHONE, '1.1.1.1');
    expect(
      (queue.add.mock.calls as unknown as Array<[string, unknown]>)[0][1],
    ).toMatchObject({
      type: 'template',
      templateName: 'ventaiq_security_code',
    });
  });

  it('right code: logs in once (single use)', async () => {
    const { svc, sentCode } = setup();
    await svc.request(PHONE, '1.1.1.1');
    const code = sentCode();
    await expect(svc.verify('+91 98765 43210', code, '1.1.1.1')).resolves.toBe(
      PHONE,
    );
    await expect(svc.verify(PHONE, code, '1.1.1.1')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('wrong code is refused, and after 5 wrong tries even the right code stops working', async () => {
    const { svc, sentCode } = setup();
    await svc.request(PHONE, '1.1.1.1');
    const code = sentCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < WA_OTP_MAX_ATTEMPTS; i++) {
      await expect(svc.verify(PHONE, wrong, '1.1.1.1')).rejects.toThrow(
        'Wrong or expired code',
      );
    }
    await expect(svc.verify(PHONE, code, '1.1.1.1')).rejects.toThrow(
      'Wrong or expired code',
    );
  });

  it('expires after 10 minutes', async () => {
    const { svc, redis, sentCode } = setup();
    await svc.request(PHONE, '1.1.1.1');
    const code = sentCode();
    redis.now += 10 * 60 * 1000 + 1;
    await expect(svc.verify(PHONE, code, '1.1.1.1')).rejects.toThrow(
      'Wrong or expired code',
    );
  });

  it('only the newest code works', async () => {
    const { svc, redis, sentCode } = setup();
    await svc.request(PHONE, '1.1.1.1');
    const first = sentCode();
    redis.now += 31_000;
    await svc.request(PHONE, '1.1.1.1');
    const second = sentCode();
    if (first !== second)
      await expect(svc.verify(PHONE, first, '1.1.1.1')).rejects.toThrow();
    await expect(svc.verify(PHONE, second, '1.1.1.1')).resolves.toBe(PHONE);
  });

  it('rate limit per number: 30 s between codes and 5 codes per 15 minutes', async () => {
    const { svc, redis } = setup();
    await svc.request(PHONE, '1.1.1.1');
    await expect(svc.request(PHONE, '1.1.1.1')).rejects.toThrow(
      'Wait 30 seconds before asking for a new code.',
    );
    for (let i = 1; i < WA_OTP_MAX_PER_PHONE; i++) {
      redis.now += 31_000;
      await svc.request(PHONE, `2.2.2.${i}`);
    }
    redis.now += 31_000;
    await expect(svc.request(PHONE, '3.3.3.3')).rejects.toThrow(
      'Too many codes asked. Wait 15 minutes and try again.',
    );
    redis.now += 15 * 60 * 1000;
    await expect(svc.request(PHONE, '3.3.3.3')).resolves.toMatchObject({
      sent: true,
    });
  });

  it('rate limit per IP across many numbers', async () => {
    const { svc } = setup();
    for (let i = 0; i < WA_OTP_MAX_PER_IP; i++) {
      await svc.request(`9198765${String(10000 + i)}`, '9.9.9.9');
    }
    const err = await svc.request('919000000001', '9.9.9.9').catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(429);
  });

  it('falls back (503 otp_unavailable) when there is no notifier number or the send fails', async () => {
    const none = setup({ sender: null });
    const e1 = (await none.svc
      .request(PHONE, '1.1.1.1')
      .catch((e) => e)) as HttpException;
    expect(e1.getStatus()).toBe(503);
    expect(e1.getResponse()).toMatchObject({ code: 'otp_unavailable' });
    expect(none.queue.add).not.toHaveBeenCalled();

    const failing = setup({ queueFails: true });
    const e2 = (await failing.svc
      .request(PHONE, '1.1.1.1')
      .catch((e) => e)) as HttpException;
    expect(e2.getStatus()).toBe(503);
    // Nothing left behind: no live code and the person may retry at once.
    expect(await failing.redis.get(otpKeys.code(PHONE))).toBeNull();
    expect(await failing.redis.get(otpKeys.gap(PHONE))).toBeNull();
  });

  it('is off without Redis or with WHATSAPP_OTP_LOGIN=off', async () => {
    const noRedis = new WhatsAppOtpService({ db: {} } as any, undefined, {
      add: jest.fn(),
    } as any);
    await expect(noRedis.isAvailable()).resolves.toBe(false);
    const { svc } = setup();
    process.env.WHATSAPP_OTP_LOGIN = 'off';
    try {
      await expect(svc.isAvailable()).resolves.toBe(false);
    } finally {
      delete process.env.WHATSAPP_OTP_LOGIN;
    }
    await expect(svc.isAvailable()).resolves.toBe(true);
  });

  it('never writes the code to a log, even when sending fails', async () => {
    const ok = setup();
    await ok.svc.request(PHONE, '1.1.1.1');
    const code = ok.sentCode();
    await ok.svc
      .verify(PHONE, code === '123456' ? '654321' : '123456', '1.1.1.1')
      .catch(() => undefined);
    await ok.svc.verify(PHONE, code, '1.1.1.1');
    const failing = setup({ queueFails: true });
    await failing.svc.request(PHONE, '1.1.1.1').catch(() => undefined);
    expect(logs.length).toBeGreaterThan(0); // the failed send was logged…
    for (const line of logs) {
      expect(line).not.toContain(code); // …without any code
      expect(line).not.toContain(PHONE); // …and without the full number
    }
  });

  it('sign-up pass is one-time and can be put back after a fixable error', async () => {
    const { svc } = setup();
    const pass = await svc.issueSignupPass(PHONE);
    await expect(svc.consumeSignupPass(pass)).resolves.toBe(PHONE);
    await expect(svc.consumeSignupPass(pass)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await svc.restoreSignupPass(pass, PHONE);
    await expect(svc.consumeSignupPass(pass)).resolves.toBe(PHONE);
  });
});
