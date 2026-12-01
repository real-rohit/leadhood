import {
  decideVendorGuard,
  firstVendorLabel,
  isStopLabelPauseReason,
  isVendorCustomerType,
  isVendorLabel,
  isVendorOrStopLabelled,
} from './vendor-guard.js';

const STOP = ['Auto-Reply', 'Type: Vendor', 'Supplier', 'Not Interested'];

describe('vendor guard', () => {
  it.each([
    'Type: Vendor',
    'type:vendor',
    'Vendor',
    'Supplier',
    'Type: Supplier',
    'Vendor / Supplier',
    'Suplier',
    'Vendors',
  ])('vendor label: %p', (l) => expect(isVendorLabel(l)).toBe(true));

  it.each([
    'Hot Lead',
    'Auto-Reply',
    'Not Interested',
    'Type: Junk',
    'Supply chain buyer',
    '',
    null,
  ])('not a vendor label: %p', (l) => expect(isVendorLabel(l)).toBe(false));

  it('first vendor label of a list', () => {
    expect(firstVendorLabel(['inbox-lead', 'Type: Vendor'])).toBe(
      'Type: Vendor',
    );
    expect(firstVendorLabel(['inbox-lead'])).toBeNull();
    expect(firstVendorLabel(undefined)).toBeNull();
  });

  it('vendor customer type: collect mode, or a vendor / supplier label or slug', () => {
    expect(isVendorCustomerType({ mode: 'collect' })).toBe(true);
    expect(isVendorCustomerType({ label: 'Vendor / Supplier' })).toBe(true);
    expect(isVendorCustomerType({ slug: 'suplier' })).toBe(true);
    expect(
      isVendorCustomerType({
        mode: 'sell',
        label: 'Home Buyer',
        slug: 'home_buyer',
      }),
    ).toBe(false);
  });

  it('stop-label pause reason', () => {
    expect(
      isStopLabelPauseReason('Label "Type: Vendor" — AI off for this chat'),
    ).toBe(true);
    expect(isStopLabelPauseReason('Customer asked for a human')).toBe(false);
    expect(isStopLabelPauseReason(null)).toBe(false);
  });

  it('prod case: "Type: Vendor" chat, Vendor / Supplier type → blocked as vendor', () => {
    expect(
      decideVendorGuard({
        chatLabels: ['Type: Vendor'],
        leadTags: ['inbox-lead', 'Type: Vendor'],
        stopLabels: STOP,
        pauseReason: 'Label "Type: Vendor" — AI off for this chat',
        segmentMode: 'collect',
        segmentLabel: 'Vendor / Supplier',
        segmentSlug: 'suplier',
      }),
    ).toEqual({
      vendor: true,
      stopLabel: 'Type: Vendor',
      blocked: true,
      reason: 'vendor_label:Type: Vendor',
    });
  });

  it('vendor customer type without a label → blocked', () => {
    const g = decideVendorGuard({
      chatLabels: [],
      stopLabels: STOP,
      segmentLabel: 'Vendor / Supplier',
    });
    expect(g).toMatchObject({
      vendor: true,
      blocked: true,
      reason: 'vendor_type',
    });
  });

  it('non-vendor stop label → blocked, not a vendor', () => {
    const g = decideVendorGuard({
      chatLabels: ['Not Interested'],
      stopLabels: STOP,
    });
    expect(g).toEqual({
      vendor: false,
      stopLabel: 'Not Interested',
      blocked: true,
      reason: 'stop_label:Not Interested',
    });
  });

  it('stop-label pause whose label was since removed from the org list still blocks', () => {
    const g = decideVendorGuard({
      chatLabels: [],
      stopLabels: [],
      pauseReason: 'Label "Auto-Reply" — AI off for this chat',
    });
    expect(g).toMatchObject({
      vendor: false,
      blocked: true,
      stopLabel: 'Auto-Reply',
    });
  });

  it('a buyer chat is not blocked', () => {
    expect(
      decideVendorGuard({
        chatLabels: ['Hot Lead'],
        stopLabels: STOP,
        segmentMode: 'sell',
        segmentLabel: 'Home Buyer',
      }),
    ).toEqual({ vendor: false, stopLabel: null, blocked: false, reason: null });
  });

  it('fails open when the DB throws', async () => {
    const db = {
      select: () => {
        throw new Error('db down');
      },
    };
    await expect(
      isVendorOrStopLabelled(db as any, 'org-1', { leadId: 'lead-1' }),
    ).resolves.toMatchObject({
      blocked: false,
    });
  });

  it('loads chat + lead + org settings', async () => {
    const results: unknown[][] = [
      [
        {
          labels: ['Type: Vendor'],
          aiPauseReason: 'Label "Type: Vendor" — AI off for this chat',
          activeLeadId: 'lead-1',
        },
      ],
      [
        {
          tags: [],
          conversationId: 'conv-1',
          segmentLabel: null,
          segmentSlug: null,
          segmentMode: null,
        },
      ],
      [{ settings: { aiStopLabels: STOP } }],
    ];
    const chain: any = {
      from: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      limit: () => Promise.resolve(results.shift()),
    };
    const db = { select: () => chain };
    await expect(
      isVendorOrStopLabelled(db as any, 'org-1', { conversationId: 'conv-1' }),
    ).resolves.toMatchObject({
      vendor: true,
      blocked: true,
      reason: 'vendor_label:Type: Vendor',
    });
  });
});
