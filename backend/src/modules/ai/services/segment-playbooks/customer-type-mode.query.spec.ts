import {
  customerTypeModeForLeadRow,
  customerTypeReplyTaskForLead,
  effectiveSegmentIdForMode,
} from './customer-type-mode.query';
import { leads } from '../../../../core/database/schema/leads';
import { segmentPlaybooks } from '../../../../core/database/schema/business_rules';

/** Rows per table; .where/.limit are no-ops. */
function fakeDb(rows: Map<unknown, any[]>) {
  const table = (t: unknown) => {
    const r = (rows.get(t) ?? []).slice();
    (r as any).where = () => r;
    (r as any).limit = () => r;
    return r;
  };
  return { select: () => ({ from: (t: unknown) => table(t) }) } as any;
}

describe('customer-type-mode.query — provisional keeps the mode of the previous type', () => {
  it('effectiveSegmentIdForMode: confirmed → segmentId; provisional → previousSegmentId; none → null', () => {
    expect(effectiveSegmentIdForMode({ segmentId: 'a', segmentClassificationStatus: null })).toBe('a');
    expect(
      effectiveSegmentIdForMode({
        segmentId: 'vendor',
        segmentClassificationStatus: 'provisional',
        nurtureMeta: { segment: { previousSegmentId: 'buyer' } },
      }),
    ).toBe('buyer');
    expect(effectiveSegmentIdForMode({ segmentId: 'vendor', segmentClassificationStatus: 'provisional', nurtureMeta: {} })).toBeNull();
    expect(effectiveSegmentIdForMode(null)).toBeNull();
  });

  it('a provisional collect type keeps sell mode when there is no previous type', async () => {
    const db = fakeDb(new Map([[segmentPlaybooks, [{ mode: 'collect' }]]]));
    await expect(
      customerTypeModeForLeadRow(db, 'org', { segmentId: 'vendor', segmentClassificationStatus: 'provisional', nurtureMeta: {} }),
    ).resolves.toBe('sell');
    await expect(
      customerTypeModeForLeadRow(db, 'org', { segmentId: 'vendor', segmentClassificationStatus: null }),
    ).resolves.toBe('collect');
  });

  it('reply task follows the effective type and is auto for an untyped / provisional-only lead', async () => {
    const typed = fakeDb(new Map<unknown, any[]>([
      [leads, [{ segmentId: 'a', segmentClassificationStatus: null, nurtureMeta: {} }]],
      [segmentPlaybooks, [{ replyTask: 'off' }]],
    ]));
    await expect(customerTypeReplyTaskForLead(typed, 'org', 'lead')).resolves.toBe('off');
    const provisional = fakeDb(new Map<unknown, any[]>([
      [leads, [{ segmentId: 'a', segmentClassificationStatus: 'provisional', nurtureMeta: {} }]],
      [segmentPlaybooks, [{ replyTask: 'off' }]],
    ]));
    await expect(customerTypeReplyTaskForLead(provisional, 'org', 'lead')).resolves.toBe('auto');
    await expect(customerTypeReplyTaskForLead(typed, 'org', null)).resolves.toBe('auto');
  });
});
