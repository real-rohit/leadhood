import { createSign, generateKeyPairSync } from 'crypto';
import { generateDkimKeyPair } from '../services/email-admin.service';
import { EmailDeliverabilityService } from '../services/email-deliverability.service';
import { SesService } from '../services/ses.service';
import {
  checkSendDomainDns,
  sendAsRecords,
} from '../services/email-forwarding.service';
import {
  isSnsHostUrl,
  parseSesEvent,
  ratePct,
  sesDkimPrivateKey,
  sesErrorIsPermanent,
  sesStatusFromIdentity,
  snsStringToSign,
  suppressionReasonFor,
  type SnsEnvelope,
} from '../utils/ses.util';
import { mailServerConfig, sesConfig } from '../utils/mail-server-config.util';

const ORG = '11111111-2222-4333-8444-555555555555';

describe('SES config (env only)', () => {
  const keep = { ...process.env };
  afterEach(() => {
    process.env = { ...keep };
  });

  it('is off without a region and reads keys, topics and caps from env', () => {
    delete process.env.AWS_SES_REGION;
    expect(sesConfig().enabled).toBe(false);
    process.env.AWS_SES_REGION = 'ap-south-1';
    process.env.EMAIL_SES_SNS_TOPIC_ARNS =
      'arn:aws:sns:ap-south-1:1:ses-events, arn:aws:sns:ap-south-1:1:other';
    process.env.EMAIL_SEND_MODE = 'ses';
    process.env.EMAIL_DAILY_CAP_PER_ORG = '50';
    const c = mailServerConfig();
    expect(c.sendMode).toBe('ses');
    expect(c.dailyCapPerOrg).toBe(50);
    expect(c.ses).toEqual(
      expect.objectContaining({
        enabled: true,
        region: 'ap-south-1',
        mailFromSubdomain: 'bounce',
      }),
    );
    expect(c.ses.snsTopicArns).toHaveLength(2);
  });
});

describe('SES identity helpers', () => {
  it('turns our PKCS#8 DKIM key into base64 PKCS#1 without PEM lines', () => {
    const { privateKey } = generateDkimKeyPair();
    const out = sesDkimPrivateKey(privateKey);
    expect(out).not.toContain('BEGIN');
    expect(out).toMatch(/^[A-Za-z0-9+/=]+$/);
    // PKCS#1 RSAPrivateKey DER starts with SEQUENCE + version 0.
    expect(Buffer.from(out, 'base64').subarray(0, 1)[0]).toBe(0x30);
  });

  it('maps GetEmailIdentity to our state', () => {
    expect(sesStatusFromIdentity(null).state).toBe('not_created');
    expect(
      sesStatusFromIdentity({
        VerifiedForSendingStatus: true,
        DkimAttributes: { Status: 'SUCCESS' },
        MailFromAttributes: {
          MailFromDomain: 'bounce.stone.in',
          MailFromDomainStatus: 'PENDING',
        },
      }),
    ).toEqual(
      expect.objectContaining({
        state: 'verified',
        dkim: 'SUCCESS',
        mailFrom: 'PENDING',
        verifiedForSending: true,
      }),
    );
    expect(
      sesStatusFromIdentity({ DkimAttributes: { Status: 'FAILED' } }).state,
    ).toBe('failed');
    expect(
      sesStatusFromIdentity({ DkimAttributes: { Status: 'PENDING' } }).state,
    ).toBe('pending');
  });

  it('tells permanent SES errors from retryable ones', () => {
    expect(sesErrorIsPermanent({ name: 'MessageRejected' })).toBe(true);
    expect(
      sesErrorIsPermanent({
        name: 'TooManyRequestsException',
        $metadata: { httpStatusCode: 429 },
      }),
    ).toBe(false);
    expect(
      sesErrorIsPermanent({
        name: 'InternalFailure',
        $metadata: { httpStatusCode: 500 },
      }),
    ).toBe(false);
  });

  it('ensureIdentity: creates with BYODKIM, falls back to updating the key, sets MAIL FROM', async () => {
    process.env.AWS_SES_REGION = 'ap-south-1';
    const sent: any[] = [];
    const ses = new SesService({ db: {} } as any);
    ses.setClient({
      send: async (cmd: any) => {
        sent.push(cmd);
        const name = cmd.constructor.name;
        if (name === 'CreateEmailIdentityCommand')
          throw Object.assign(new Error('exists'), {
            name: 'AlreadyExistsException',
          });
        if (name === 'GetEmailIdentityCommand')
          return {
            VerifiedForSendingStatus: false,
            DkimAttributes: { Status: 'PENDING' },
          };
        return {};
      },
    });
    const { privateKey } = generateDkimKeyPair();
    const st = await ses.ensureIdentity({
      domain: 'stone.in',
      selector: 'ventaiq',
      privateKeyPem: privateKey,
    });
    expect(sent.map((c) => c.constructor.name)).toEqual([
      'CreateEmailIdentityCommand',
      'PutEmailIdentityDkimSigningAttributesCommand',
      'PutEmailIdentityMailFromAttributesCommand',
      'GetEmailIdentityCommand',
    ]);
    expect(sent[0].input.DkimSigningAttributes.DomainSigningSelector).toBe(
      'ventaiq',
    );
    expect(sent[1].input.SigningAttributesOrigin).toBe('EXTERNAL');
    expect(sent[2].input.MailFromDomain).toBe('bounce.stone.in');
    expect(st.state).toBe('pending');
    delete process.env.AWS_SES_REGION;
  });
});

describe('send domain DNS with SES', () => {
  const key = 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtest';
  const txt = (map: Record<string, string[]>) => async (name: string) => {
    if (!(name in map))
      throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
    return map[name].map((v) => [v]);
  };
  const ses = { region: 'ap-south-1', mailFromSubdomain: 'bounce' };

  it('records: no root SPF include when all mail goes through SES; MAIL FROM pair + DMARC', () => {
    const recs = sendAsRecords('stone.in', 'ventaiq', key, {
      requireSpfInclude: false,
      ses,
    });
    expect(recs.map((r) => r.purpose)).toEqual([
      'dkim',
      'mail_from_mx',
      'mail_from_spf',
      'dmarc',
    ]);
    expect(recs[1]).toEqual(
      expect.objectContaining({
        type: 'MX',
        name: 'bounce',
        value: 'feedback-smtp.ap-south-1.amazonses.com',
      }),
    );
    expect(recs.filter((r) => r.required).map((r) => r.purpose)).toEqual([
      'dkim',
    ]);
  });

  it('check: DKIM is enough in SES mode; MAIL FROM and DMARC are reported', async () => {
    const check = await checkSendDomainDns(
      'stone.in',
      'ventaiq',
      key,
      txt({
        'ventaiq._domainkey.stone.in': [`v=DKIM1; k=rsa; p=${key}`],
        'bounce.stone.in': ['v=spf1 include:amazonses.com ~all'],
        '_dmarc.stone.in': ['v=DMARC1; p=none'],
      }),
      {
        requireSpfInclude: false,
        ses,
        resolveMx: async () => [
          { exchange: 'feedback-smtp.ap-south-1.amazonses.com' },
        ],
      },
    );
    expect(check).toEqual(
      expect.objectContaining({
        ok: true,
        dkim: true,
        dmarc: true,
        mailFrom: true,
      }),
    );
    expect(check.detail).toBe('all good');

    const partial = await checkSendDomainDns(
      'stone.in',
      'ventaiq',
      key,
      txt({ 'ventaiq._domainkey.stone.in': [`v=DKIM1; k=rsa; p=${key}`] }),
      { requireSpfInclude: false, ses, resolveMx: async () => [] },
    );
    expect(partial).toEqual(
      expect.objectContaining({ ok: true, mailFrom: false, dmarc: false }),
    );
    expect(partial.detail).toContain('bounce records');
    expect(partial.detail).toContain('no DMARC');
  });
});

describe('SES events', () => {
  const mail = {
    messageId: 'ses-1',
    source: 'Stone Expert <sales@stone.in>',
    tags: { org: [ORG] },
    headers: [{ name: 'Message-ID', value: '<abc@mail.ventaiq.si>' }],
  };

  it('hard bounce → bounce per recipient, suppressed; soft bounce is not', () => {
    const ev = parseSesEvent({
      eventType: 'Bounce',
      mail,
      bounce: {
        bounceType: 'Permanent',
        bounceSubType: 'General',
        timestamp: '2026-11-12T10:00:00.000Z',
        bouncedRecipients: [
          {
            emailAddress: 'Ravi@Customer.test',
            diagnosticCode: '550 5.1.1 no such user',
          },
        ],
      },
    });
    expect(ev).toEqual([
      expect.objectContaining({
        type: 'bounce',
        recipient: 'ravi@customer.test',
        providerMessageId: 'ses-1',
        messageId: 'abc@mail.ventaiq.si',
        fromDomain: 'stone.in',
        organizationId: ORG,
        detail: '550 5.1.1 no such user',
      }),
    ]);
    expect(suppressionReasonFor('bounce')).toBe('bounce');
    const soft = parseSesEvent({
      notificationType: 'Bounce',
      mail,
      bounce: {
        bounceType: 'Transient',
        bouncedRecipients: [{ emailAddress: 'a@b.test' }],
      },
    });
    expect(soft[0].type).toBe('soft_bounce');
    expect(suppressionReasonFor('soft_bounce')).toBeNull();
  });

  it('complaint, delivery, unknown; a bad org tag is ignored', () => {
    expect(
      parseSesEvent({
        eventType: 'Complaint',
        mail: { ...mail, tags: { org: ['not-a-uuid'] } },
        complaint: { complainedRecipients: [{ emailAddress: 'x@y.test' }] },
      })[0],
    ).toEqual(
      expect.objectContaining({ type: 'complaint', organizationId: null }),
    );
    expect(
      parseSesEvent({
        eventType: 'Delivery',
        mail,
        delivery: { recipients: ['x@y.test', 'z@y.test'] },
      }).map((e) => e.type),
    ).toEqual(['delivery', 'delivery']);
    expect(parseSesEvent({ eventType: 'Open', mail })).toEqual([]);
    expect(parseSesEvent(null)).toEqual([]);
  });

  it('rates in %', () => {
    expect(ratePct(0, 0)).toBeNull();
    expect(ratePct(1, 300)).toBe(0.33);
  });
});

describe('SNS signature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const certUrl =
    'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-abc.pem';
  const topic = 'arn:aws:sns:ap-south-1:123:ses-events';
  const sign = (m: Omit<SnsEnvelope, 'Signature'>, version = '2') => {
    const msg = {
      ...m,
      SignatureVersion: version,
      Signature: '',
    };
    msg.Signature = createSign(version === '1' ? 'RSA-SHA1' : 'RSA-SHA256')
      .update(snsStringToSign(msg))
      .sign(privateKey, 'base64');
    return msg;
  };
  const svc = () => {
    const s = new EmailDeliverabilityService({ db: {} } as any);
    (s as any).certCache.set(
      certUrl,
      publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    );
    return s;
  };
  const base = {
    Type: 'Notification' as const,
    MessageId: 'm1',
    TopicArn: topic,
    Message: JSON.stringify({
      eventType: 'Delivery',
      mail: { messageId: 's' },
      delivery: { recipients: [] },
    }),
    Timestamp: '2026-11-12T10:00:00.000Z',
    SigningCertURL: certUrl,
    SignatureVersion: '2',
  };
  const keep = { ...process.env };
  afterEach(() => {
    process.env = { ...keep };
  });

  it('only SNS hosts serve certificates and subscribe links', () => {
    expect(isSnsHostUrl(certUrl, true)).toBe(true);
    expect(isSnsHostUrl('https://evil.test/sns.pem', true)).toBe(false);
    expect(
      isSnsHostUrl('http://sns.ap-south-1.amazonaws.com/x.pem', true),
    ).toBe(false);
    expect(
      isSnsHostUrl(
        'https://sns.ap-south-1.amazonaws.com.evil.test/x.pem',
        true,
      ),
    ).toBe(false);
  });

  it('accepts a good signature (v1 and v2), rejects a changed message', async () => {
    const s = svc();
    expect(await s.verifySnsSignature(sign(base))).toBe(true);
    expect(await s.verifySnsSignature(sign(base, '1'))).toBe(true);
    const bad = { ...sign(base), Message: '{"eventType":"Bounce"}' };
    expect(await s.verifySnsSignature(bad)).toBe(false);
    expect(
      await s.verifySnsSignature({
        ...sign(base),
        SigningCertURL: 'https://evil.test/a.pem',
      }),
    ).toBe(false);
  });

  it('webhook: topic must be allowed, signature must match, subscription is confirmed', async () => {
    const s = svc();
    const stored: any[] = [];
    s.storeEvents = async (e) => {
      stored.push(...e);
    };
    const fetched: string[] = [];
    s.fetchText = async (url) => {
      fetched.push(url);
      return 'ok';
    };
    delete process.env.EMAIL_SES_SNS_TOPIC_ARNS;
    await expect(s.handleSns(JSON.stringify(sign(base)))).rejects.toThrow(
      'Topic not accepted',
    );
    process.env.EMAIL_SES_SNS_TOPIC_ARNS = topic;
    await expect(
      s.handleSns(JSON.stringify({ ...sign(base), Message: '{}' })),
    ).rejects.toThrow('Bad SNS signature');
    await expect(s.handleSns('not json')).rejects.toThrow('Not an SNS message');

    const sub = sign({
      ...base,
      Type: 'SubscriptionConfirmation',
      Message: 'confirm',
      SubscribeURL:
        'https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=t',
      Token: 't',
    });
    expect(await s.handleSns(JSON.stringify(sub))).toEqual({
      ok: true,
      confirmed: true,
    });
    expect(fetched).toEqual([sub.SubscribeURL]);

    const bounce = sign({
      ...base,
      Message: JSON.stringify({
        eventType: 'Bounce',
        mail: { messageId: 'ses-9', source: 'a@stone.in' },
        bounce: {
          bounceType: 'Permanent',
          bouncedRecipients: [{ emailAddress: 'x@y.test' }],
        },
      }),
    });
    expect(await s.handleSns(JSON.stringify(bounce))).toEqual({
      ok: true,
      events: 1,
    });
    expect(stored[0]).toEqual(
      expect.objectContaining({ type: 'bounce', recipient: 'x@y.test' }),
    );
  });
});
