import {
  buildOtherEnquiriesBlock,
  MAX_OTHER_ENQUIRIES_BLOCK_CHARS,
  OTHER_ENQUIRIES_HEADER,
} from './other-enquiries.util';

const TZ = 'Asia/Kolkata';

describe('buildOtherEnquiriesBlock', () => {
  it('is empty when there is nothing', () => {
    expect(buildOtherEnquiriesBlock({ siblingLeads: [], enquiries: [], indiamart: [] })).toBe('');
  });

  it('orders the three sources newest first, with the documented wording', () => {
    const out = buildOtherEnquiriesBlock(
      {
        siblingLeads: [
          {
            name: 'Ravi',
            stageName: 'Won',
            isOpen: false,
            originChannel: 'instagram',
            productInterest: 'Black Galaxy 800 sqft',
            updatedAt: '2026-08-12T08:00:00Z',
          },
        ],
        enquiries: [{ requestedName: 'Alaska White', quantity: '2000.00', unit: 'sqft', status: 'needs_review', createdAt: '2026-10-20T08:00:00Z' }],
        indiamart: [{ subject: 'Italian marble for villa flooring', message: 'Jaipur', createdAt: '2026-10-12T08:00:00Z' }],
      },
      { timeZone: TZ },
    );
    expect(out.split('\n')).toEqual([
      OTHER_ENQUIRIES_HEADER,
      '- Enquiry (needs review): Alaska White 2000 sqft',
      '- 12 Oct IndiaMART: "Italian marble for villa flooring" — Jaipur',
      '- Earlier lead on instagram (Won, 12 Aug): Black Galaxy 800 sqft',
    ]);
  });

  it('an open sibling lead uses its summary (clipped) and the IndiaMART product when there is no subject', () => {
    const out = buildOtherEnquiriesBlock({
      siblingLeads: [{ isOpen: true, source: 'facebook', summary: 'x'.repeat(150), updatedAt: '2026-11-01T08:00:00Z' }],
      enquiries: [],
      indiamart: [{ product: 'Granite slabs', createdAt: '2026-10-30T08:00:00Z' }],
    });
    const lines = out.split('\n');
    expect(lines[1].startsWith('- Open lead from facebook (open, 1 Nov): xxxx')).toBe(true);
    expect(lines[1].length).toBeLessThanOrEqual(122);
    expect(lines[2]).toBe('- 30 Oct IndiaMART: "Granite slabs"');
  });

  it('keeps at most 4 lines and 400 chars', () => {
    const out = buildOtherEnquiriesBlock({
      siblingLeads: [],
      enquiries: Array.from({ length: 8 }, (_, i) => ({
        requestedName: `${i} ${'y'.repeat(130)}`,
        status: 'mapped',
        createdAt: `2026-10-${10 + i}T08:00:00Z`,
      })),
      indiamart: [],
    });
    const lines = out.split('\n');
    expect(lines.length).toBeLessThanOrEqual(5);
    expect(out.length).toBeLessThanOrEqual(MAX_OTHER_ENQUIRIES_BLOCK_CHARS);
    expect(lines[1].startsWith('- Enquiry (mapped): 7 ')).toBe(true);
  });
});
