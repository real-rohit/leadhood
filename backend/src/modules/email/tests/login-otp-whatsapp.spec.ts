jest.mock('../services/email-sender.service', () => ({
  EmailSenderService: class {},
}));

import {
  LoginOtpService,
  loginOtpWhatsAppText,
} from '../services/login-otp.service';

/** Drizzle-like fake: every select() resolves to the next queued result. */
function fakeDb(selects: unknown[][]) {
  const queue = [...selects];
  const chain = (result: () => unknown) => {
    const c: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'then') {
            const value = result();
            return (ok: any, bad: any) => Promise.resolve(value).then(ok, bad);
          }
          return () => c;
        },
      },
    );
    return c;
  };
  return {
    select: () => chain(() => queue.shift() ?? []),
    update: () => chain(() => undefined),
    insert: () => chain(() => undefined),
  };
}

const user = {
  id: 'u1',
  email: 'palak@ventaiq.si',
  status: 'active',
  deletedAt: null,
  isSuperAdmin: false,
};

function service(
  selects: unknown[][],
  sendResults: Array<{ address: string; ok: boolean; via: string }>,
) {
  const sender = {
    isLocalRecipient: jest.fn(async (a: string) => a === 'harshit@ventaiq.si'),
    send: jest.fn(async () => ({
      messageId: 'm',
      ok: true,
      results: sendResults,
    })),
  };
  const queue = { add: jest.fn(async () => ({})) };
  const svc = new LoginOtpService(
    { db: fakeDb(selects) } as any,
    sender as any,
    undefined,
    queue as any,
  );
  return { svc, sender, queue };
}

describe('login code when no outside email can take it', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.EMAIL_OTP_LOGIN = 'on';
    process.env.EMAIL_SEND_MODE = 'relay';
    process.env.EMAIL_PLATFORM_DOMAIN = 'ventaiq.si';
  });
  afterAll(() => {
    process.env = env;
  });

  it('skips the dead @ventaiq.si address and sends the code on WhatsApp', async () => {
    const { svc, sender, queue } = service(
      [
        [{ id: 'domain' }], // isAvailable
        [user], // findUser
        [{ n: 0 }], // rate limit
        [], // no mailbox
        [{ profile: { whatsappNumber: '919800000000' } }],
        [{ organizationId: 'org1' }],
        [{ providerInstanceId: 'inst', provider: 'evolution', metadata: {} }],
      ],
      [],
    );
    await expect(svc.request('palak@ventaiq.si')).resolves.toEqual({
      sent: true,
    });
    expect(sender.send).not.toHaveBeenCalled();
    expect(queue.add).toHaveBeenCalledWith(
      'send-message',
      expect.objectContaining({
        to: '919800000000',
        organizationId: 'org1',
        providerInstanceId: 'inst',
        isAgentNotification: true,
        text: expect.stringMatching(
          /^\*Leadhood login code\*\n\d{6} is your login code/,
        ),
      }),
    );
  });

  it('no WhatsApp when the code went to an outside mail server', async () => {
    const { svc, sender, queue } = service(
      [
        [{ id: 'domain' }],
        [{ ...user, email: 'palak@gmail.com' }],
        [{ n: 0 }],
        [],
      ],
      [{ address: 'palak@gmail.com', ok: true, via: 'relay' }],
    );
    await svc.request('palak@gmail.com');
    expect(sender.send).toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('a mailbox-only delivery still sends WhatsApp (mailbox needs a login)', async () => {
    const { svc, queue } = service(
      [
        [{ id: 'domain' }],
        [{ ...user, email: 'harshit@ventaiq.si' }],
        [{ n: 0 }],
        [{ address: 'harshit@ventaiq.si' }],
        [{ profile: { whatsappNumber: '919800000001' } }],
        [{ organizationId: 'org1' }],
        [{ providerInstanceId: 'inst', provider: 'evolution', metadata: {} }],
      ],
      [{ address: 'harshit@ventaiq.si', ok: true, via: 'local' }],
    );
    await svc.request('harshit@ventaiq.si');
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('text is English and names the brand', () => {
    expect(loginOtpWhatsAppText('123456', 'Stone eXpert')).toBe(
      '*Stone eXpert login code*\n123456 is your login code. It works for 10 minutes. Do not share it with anyone.',
    );
  });
});
