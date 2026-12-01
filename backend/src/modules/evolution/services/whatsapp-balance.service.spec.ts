import { metaRechargeUrl, WhatsappBalanceService } from './whatsapp-balance.service';

/** Minimal drizzle stand-in: every query resolves to the given rows. */
function fakeDb(rows: unknown[]) {
  const chain: any = {};
  for (const m of ['select', 'from', 'where', 'limit', 'orderBy']) chain[m] = jest.fn(() => chain);
  chain.then = (resolve: (v: unknown) => unknown) => resolve(rows);
  return { db: { select: () => chain } };
}

const dt = (id: string, apiKey = 'key-1') => ({
  id,
  organizationId: 'org-1',
  name: `DT ${id}`,
  phoneNumber: '919800000000',
  provider: 'doubletick',
  metadata: { apiKey },
});
const metaRow = {
  id: 'm1',
  organizationId: 'org-1',
  name: 'Cloud',
  phoneNumber: '919811111111',
  provider: 'meta_cloud',
  metadata: { wabaId: '77', accessToken: 'tok' },
};
const evo = { id: 'e1', organizationId: 'org-1', name: 'Web', phoneNumber: null, provider: 'evolution', metadata: {} };

describe('WhatsappBalanceService', () => {
  it('reads one DoubleTick wallet for numbers that share a key, and caches it', async () => {
    const doubletick = { getWalletBalance: jest.fn(async () => ({ balance: 2450.5, currencyCode: 'INR' })) };
    const service = new WhatsappBalanceService(fakeDb([dt('a'), dt('b')]) as any, doubletick as any, {} as any);
    const first = await service.list('org-1');
    expect(first.numbers.map((n) => [n.kind, n.balance, n.currency])).toEqual([
      ['wallet', 2450.5, 'INR'],
      ['wallet', 2450.5, 'INR'],
    ]);
    expect(first.numbers[0].rechargeUrl).toContain('doubletick.io');
    await service.list('org-1');
    expect(doubletick.getWalletBalance).toHaveBeenCalledTimes(1);
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000);
    await service.list('org-1', true);
    expect(doubletick.getWalletBalance).toHaveBeenCalledTimes(2);
    jest.restoreAllMocks();
  });

  it('says plainly when DoubleTick rejects the key', async () => {
    const doubletick = {
      getWalletBalance: jest.fn(async () => {
        throw Object.assign(new Error('401'), { response: { status: 401 } });
      }),
    };
    const service = new WhatsappBalanceService(fakeDb([dt('a')]) as any, doubletick as any, {} as any);
    const [view] = (await service.list('org-1')).numbers;
    expect(view.error).toMatch(/did not accept/);
    expect(view.rechargeUrl).toBeTruthy();
  });

  it('shows a Meta credit line when the funding is readable, else this month spend', async () => {
    const meta = {
      getWabaBilling: jest
        .fn()
        .mockResolvedValueOnce({
          currency: 'INR',
          fundingId: '555',
          cost: 120,
          volume: 40,
          credit: { available: 880, spent: 120, limit: 1000, currency: 'INR' },
        })
        .mockResolvedValueOnce({ currency: 'INR', fundingId: '556', cost: 75.25, volume: 30, credit: null })
        .mockResolvedValueOnce({ currency: 'USD', fundingId: null, cost: 0, volume: 0, credit: null }),
    };
    const service = new WhatsappBalanceService(fakeDb([metaRow]) as any, {} as any, meta as any);
    const credit = await service.get('org-1', 'm1');
    expect([credit.kind, credit.balance, credit.creditLimit]).toEqual(['credit_line', 880, 1000]);
    expect(credit.rechargeUrl).toBe(metaRechargeUrl('77'));
    const postpaid = await service.get('org-1', 'm1', true);
    expect([postpaid.kind, postpaid.balance, postpaid.spentThisMonth, postpaid.hasPaymentMethod]).toEqual([
      'postpaid',
      null,
      75.25,
      true,
    ]);
    const noCard = await service.get('org-1', 'm1', true);
    expect(noCard.hasPaymentMethod).toBe(false);
    expect(noCard.note).toMatch(/No payment method/);
  });

  it('has nothing to recharge for WhatsApp Web numbers', async () => {
    const service = new WhatsappBalanceService(fakeDb([evo]) as any, {} as any, {} as any);
    const out = await service.list('org-1');
    expect(out.numbers[0]).toMatchObject({ kind: 'none', rechargeUrl: null });
    expect(out.anyCredits).toBe(false);
  });
});
