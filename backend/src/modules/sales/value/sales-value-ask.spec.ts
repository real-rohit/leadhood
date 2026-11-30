import {
  registerGroupPoster,
  resetGroupBotHooks,
  runGroupAnswerHooks,
} from '../../../shared/group-bot/group-bot-hooks.js';
import { SalesValueAskService } from './sales-value-ask.service.js';

/** The ask-once flow with in-memory stand-ins: no database, no WhatsApp. */
describe('S3 group question: ask once, read the answer, record who gave it', () => {
  const org = '11111111-1111-4111-8111-111111111111';
  const saleId = '22222222-2222-4222-8222-222222222222';
  const groupJid = '1203630@g.us';
  let store: Map<string, string>;
  let sale: any;
  let posts: Array<{ text: string; quoted?: string }>;
  let given: any[];
  let askOn: boolean;
  let runRow: any;
  let service: SalesValueAskService;

  beforeEach(() => {
    resetGroupBotHooks();
    store = new Map();
    posts = [];
    given = [];
    askOn = true;
    sale = {
      id: saleId,
      source: 'form_entry',
      sourceId: '33333333-3333-4333-8333-333333333333',
      status: 'dispatched',
      valueStanding: 'missing',
      value: null,
      currency: 'INR',
      leadId: null,
      customerName: null,
      items: [{ lotRef: '8/2320', quantity: 485.91, unit: 'sqft' }],
      metadata: {},
    };
    runRow = {
      group_id: 'g1',
      sender_phone: '919812345678',
      sender_name: 'Ravi',
      message_ids: ['MSG-POST'],
      sender_jid: '919812345678@s.whatsapp.net',
      first_text: 'Block 8/2320 dispatch 485.91 sqft',
      group_jid: groupJid,
      provider_instance_id: 'inst-1',
      form_name: 'Dispatch',
    };
    const redis = {
      set: async (k: string, v: string) => {
        store.set(k, v);
        return 'OK';
      },
      get: async (k: string) => store.get(k) ?? null,
      del: async (k: string) => (store.delete(k) ? 1 : 0),
    };
    const db = {
      db: {
        execute: async (q: any) => {
          const text = JSON.stringify(q?.queryChunks ?? q);
          if (text.includes('group_action_runs')) return runRow ? [runRow] : [];
          if (text.includes('organization_memberships'))
            return [{ id: 'user-ravi', name: 'Ravi Kumar' }];
          return [];
        },
      },
    };
    const sales = {
      getRaw: async () => sale,
      patchInternal: async (_o: string, _id: string, p: any) => {
        sale = {
          ...sale,
          metadata: { ...sale.metadata, ...(p.metadata ?? {}) },
        };
        return sale;
      },
    };
    const settings = {
      moduleOn: async () => true,
      valueSettings: async () => ({ askInGroup: askOn }),
    };
    const value = {
      recordGiven: async (_o: string, _id: string, parsed: any, by: any) => {
        given.push({ parsed, by });
        const q = sale.items[0].quantity;
        const v =
          parsed.kind === 'amount'
            ? parsed.value
            : Math.round(q * parsed.value * 100) / 100;
        sale = {
          ...sale,
          value: String(v),
          valueStanding: 'exact',
          metadata: {
            ...sale.metadata,
            lockedFields: ['value'],
            valueGivenBy: { via: 'whatsapp_group' },
          },
        };
        return {
          value: v,
          rate: parsed.kind === 'rate' ? parsed.value : null,
          quantity: q,
          unit: 'sqft',
          currency: 'INR',
        };
      },
    };
    registerGroupPoster(async (req) => {
      posts.push({ text: req.compose('english'), quoted: req.quoted?.id });
      return { messageId: `BOT-${posts.length}`, silent: false };
    });
    service = new SalesValueAskService(
      db as any,
      redis as any,
      sales as any,
      settings as any,
      value as any,
    );
    service.onModuleInit();
  });

  afterEach(() => {
    service.onModuleDestroy();
    resetGroupBotHooks();
  });

  const msg = (
    text: string,
    extra: Partial<{ quotedId: string | null; senderKey: string }> = {},
  ) => ({
    organizationId: org,
    providerInstanceId: 'inst-1',
    groupJid,
    messageId: `IN-${Math.random()}`,
    senderKey: extra.senderKey ?? '919812345678',
    senderName: 'Ravi',
    quotedId: extra.quotedId ?? null,
    text,
  });

  it('asks once, quoting the post, briefly', async () => {
    expect(await service.ask(org, saleId)).toBe('asked');
    expect(posts).toHaveLength(1);
    expect(posts[0].quoted).toBe('MSG-POST');
    expect(posts[0].text).toBe(
      '💰 Ravi, what was the rate or the total for 8/2320 · 485.91 sqft? Reply to this message, e.g. "210 rate" or "3.5 lakh".',
    );
    expect(sale.metadata.valueAsk).toMatchObject({
      state: 'sent',
      messageId: 'BOT-1',
      askedPhone: '919812345678',
    });
    // a second try never asks again
    expect(await service.ask(org, saleId)).toBe('skip');
    expect(posts).toHaveLength(1);
  });

  it('setting off: no question', async () => {
    askOn = false;
    expect(await service.ask(org, saleId)).toBe('skip');
    expect(posts).toHaveLength(0);
  });

  it('an entry not filed from a group: no question (retried once later)', async () => {
    runRow = null;
    expect(await service.ask(org, saleId)).toBe('no_group');
    expect(posts).toHaveLength(0);
  });

  it('a silent (shadow) group: nothing sent, never asked again', async () => {
    resetGroupBotHooks();
    registerGroupPoster(async () => ({ messageId: null, silent: true }));
    service.onModuleInit();
    expect(await service.ask(org, saleId)).toBe('silent');
    expect(sale.metadata.valueAsk.state).toBe('silent');
    expect(await service.ask(org, saleId)).toBe('skip');
  });

  it('a reply quoting the question saves the rate and says what was saved', async () => {
    await service.ask(org, saleId);
    const taken = await runGroupAnswerHooks(
      msg('210 rate', { quotedId: 'BOT-1', senderKey: '919999900000' }),
    );
    expect(taken).toBe(true);
    expect(given[0].parsed).toMatchObject({ kind: 'rate', value: 210 });
    expect(given[0].by).toMatchObject({
      userId: 'user-ravi',
      via: 'whatsapp_group',
      text: '210 rate',
    });
    expect(posts.at(-1)!.text).toBe(
      '✅ Sale value saved: ₹1,02,041.1 (485.91 sqft × ₹210)',
    );
  });

  it('the poster may answer without quoting, with a message that is only an amount', async () => {
    await service.ask(org, saleId);
    expect(await runGroupAnswerHooks(msg('kal 2 slab aur bhejo'))).toBe(false);
    expect(await runGroupAnswerHooks(msg('3.5 lakh'))).toBe(true);
    expect(given[0].parsed).toMatchObject({ kind: 'amount', value: 350000 });
    expect(posts.at(-1)!.text).toBe('✅ Sale value saved: ₹3,50,000');
    // only once without quoting: a later bare amount is ordinary chat
    expect(await runGroupAnswerHooks(msg('4 lakh'))).toBe(false);
  });

  it('someone else answering without quoting is not taken', async () => {
    await service.ask(org, saleId);
    expect(
      await runGroupAnswerHooks(msg('3.5 lakh', { senderKey: '917000000000' })),
    ).toBe(false);
    expect(given).toHaveLength(0);
  });

  it('a quoted reply with no amount gets one short hint', async () => {
    await service.ask(org, saleId);
    expect(
      await runGroupAnswerHooks(msg('pata nahi', { quotedId: 'BOT-1' })),
    ).toBe(true);
    expect(given).toHaveLength(0);
    expect(posts.at(-1)!.text).toBe(
      'I could not read an amount. Reply like "210 rate" or "3.5 lakh".',
    );
  });

  it('a value a person set in Leadhood is not overwritten from the group', async () => {
    await service.ask(org, saleId);
    sale = {
      ...sale,
      value: '200000.00',
      valueStanding: 'exact',
      metadata: {
        ...sale.metadata,
        lockedFields: ['value'],
        valueGivenBy: { via: 'web' },
      },
    };
    expect(
      await runGroupAnswerHooks(msg('210 rate', { quotedId: 'BOT-1' })),
    ).toBe(true);
    expect(given).toHaveLength(0);
    expect(posts.at(-1)!.text).toBe(
      'This sale already has its value (₹2,00,000); change it in Leadhood.',
    );
  });

  it('groups with no open question cost one key read and pass the message on', async () => {
    expect(await runGroupAnswerHooks(msg('210 rate'))).toBe(false);
  });

  it('tenant isolation: an answer in another org never reaches this sale', async () => {
    await service.ask(org, saleId);
    const other = {
      ...msg('210 rate', { quotedId: 'BOT-1' }),
      organizationId: '99999999-9999-4999-8999-999999999999',
    };
    expect(await runGroupAnswerHooks(other)).toBe(false);
    expect(given).toHaveLength(0);
  });
});
