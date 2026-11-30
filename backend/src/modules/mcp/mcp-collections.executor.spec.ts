import { ForbiddenException } from '@nestjs/common';
import {
  McpCollectionsExecutor,
  pickUpiAccount,
} from './mcp-collections.executor.js';

const owner = {
  organizationId: 'org',
  userId: 'u1',
  role: 'owner',
  grantedPermissions: [],
} as never;
const agentNoLeads = {
  organizationId: 'org',
  userId: 'u2',
  role: 'viewer',
  grantedPermissions: [],
} as never;

function make(
  pi: Record<string, unknown> = {},
  list: Record<string, unknown>[] = [],
) {
  const proformas = {
    list: jest.fn((_o: string, _w: unknown, f: { offset: number }) =>
      f.offset === 0 ? list : [],
    ),
    get: jest.fn(() => ({
      id: 'p1',
      leadId: 'l1',
      number: 'PI-7',
      status: 'accepted',
      currency: 'INR',
      balance: 2500,
      acceptedAt: '2026-11-01T10:00:00Z',
      publicUrl: 'https://api.example/api/public/proformas/t',
      data: { buyer: { name: 'Mehta Builders', phone: '919800000000' } },
      snapshot: {
        seller: { companyName: 'Stone Co', bankAccounts: [] },
        bank: {
          id: 'b1',
          label: 'HDFC',
          accountName: 'Stone Co',
          bankName: 'HDFC',
          accountNumber: '123',
          ifsc: 'HDFC0001',
        },
      },
      ...pi,
    })),
  };
  const settings = {
    getSettings: jest.fn(() =>
      Promise.resolve({
        firms: [
          {
            bankAccounts: [
              {
                id: 'b2',
                label: 'UPI',
                accountName: 'Stone Co',
                bankName: 'HDFC',
                accountNumber: '9',
                upiId: 'stone@okhdfcbank',
              },
            ],
          },
        ],
      }),
    ),
  };
  return {
    ex: new McpCollectionsExecutor(proformas as never, settings as never),
    proformas,
    settings,
  };
}

describe('McpCollectionsExecutor', () => {
  it('handles only its three tools', () => {
    const { ex } = make();
    expect(
      ['get_payment_dues', 'draft_payment_reminder', 'check_gstin'].every((n) =>
        ex.handles(n),
      ),
    ).toBe(true);
    expect(ex.handles('list_proformas')).toBe(false);
  });

  it('needs the proforma permission like list_proformas', async () => {
    const { ex } = make();
    await expect(
      ex.dispatch(agentNoLeads, 'check_gstin', { gstin: '27AAPFU0939F1ZV' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('get_payment_dues scans proformas with the caller scope and splits owed / waiting', async () => {
    const { ex, proformas } = make({}, [
      {
        id: 'a',
        kind: 'proforma',
        status: 'accepted',
        grandTotal: 1000,
        receivedTotal: 0,
        acceptedAt: '2026-10-01',
      },
      {
        id: 'q',
        kind: 'proforma',
        status: 'sent',
        grandTotal: 500,
        receivedTotal: 0,
        sentAt: '2026-11-10',
      },
    ]);
    const r = (await ex.dispatch(owner, 'get_payment_dues', {})) as {
      owed: { proformaId: string }[];
      waiting: unknown[];
      counts: unknown;
    };
    expect(proformas.list).toHaveBeenCalledWith(
      'org',
      { userId: 'u1', role: 'owner' },
      expect.objectContaining({ kind: 'proforma', offset: 0 }),
    );
    expect(r.owed.map((d) => d.proformaId)).toEqual(['a']);
    expect(r.counts).toEqual({ owed: 1, waiting: 1 });
  });

  it('draft_payment_reminder uses the org UPI ID when the PI bank has none, and sends nothing', async () => {
    const { ex } = make();
    const r = (await ex.dispatch(owner, 'draft_payment_reminder', {
      proformaId: 'p1',
      tone: 'firm',
    })) as unknown as Record<string, string | null>;
    expect(r.upiLink).toBe(
      'upi://pay?pa=stone%40okhdfcbank&pn=Stone%20Co&am=2500.00&cu=INR&tn=PI-7',
    );
    expect(r.text).toContain('Hello Mehta Builders,');
    expect(r.text).toContain(
      'Bank transfer: Stone Co, HDFC, A/c 123, IFSC HDFC0001',
    );
    expect(r.upiMissing).toBeNull();
    expect(r.next).toContain('Show this to the user first');
  });

  it('caps an asked amount at the balance and refuses a fully paid PI', async () => {
    const { ex } = make();
    const r = (await ex.dispatch(owner, 'draft_payment_reminder', {
      proformaId: 'p1',
      amount: 999999,
    })) as { amount: number };
    expect(r.amount).toBe(2500);
    const paid = make({ balance: 0 });
    await expect(
      paid.ex.dispatch(owner, 'draft_payment_reminder', { proformaId: 'p1' }),
    ).rejects.toThrow('Nothing is pending on this proforma');
  });

  it('pickUpiAccount takes the first account with a valid UPI ID', () => {
    expect(
      pickUpiAccount(
        [null, { upiId: 'bad' } as never],
        [{ id: 'x', upiId: 'shop@okaxis' } as never],
      )?.id,
    ).toBe('x');
    expect(pickUpiAccount([], undefined)).toBeNull();
  });
});
