import {
  buildInternalContextBlock,
  buildKnownContextBlock,
  collectInternalItems,
  findInternalLeak,
} from './lead-context-blocks.util';
import { buildLeadProfile } from '../../../leads/utils/lead-profile.util';

describe('lead context blocks (§10ba)', () => {
  it('known block: summary, profile (human-confirmed marked), still needed', () => {
    const profile = buildLeadProfile({
      extractedData: {
        location: 'Jaipur',
        human_confirmed_facts: ['location'],
      },
      facts: { requiredSqft: '2000', colour: '__NOT_RELEVANT__' },
    });
    const block = buildKnownContextBlock({
      summary:
        'Home buyer, villa flooring; on call agreed ₹230/sqft (on call).',
      profile,
      stillNeeded: [{ label: 'Budget' }, { label: 'Timeline' }],
    });
    expect(block).toContain('never ask for these again');
    expect(block).toContain(
      'Summary so far (chat, phone calls and team notes): Home buyer',
    );
    expect(block).toContain(
      'City: Jaipur (confirmed by our team); Quantity (sqft): 2000',
    );
    expect(block).not.toContain('Not relevant');
    expect(block).toContain(
      'Still needed (ask naturally, one per message, only when it fits): Budget, Timeline',
    );
  });

  it('known block is empty when there is nothing to say', () => {
    expect(
      buildKnownContextBlock({ profile: new Map(), stillNeeded: [] }),
    ).toBe('');
  });

  it('collects only notes / calls newer than the summary, recording beats its call log, newest last', () => {
    const items = collectInternalItems({
      summarizedUntil: '2026-09-27T10:00:00Z',
      internalMessages: [
        {
          senderType: 'user',
          isInternal: true,
          content: 'old note',
          createdAt: '2026-09-27T09:00:00Z',
        },
        {
          senderType: 'user',
          isInternal: true,
          content: 'Customer is price sensitive, margin floor ₹200',
          createdAt: '2026-09-27T11:00:00Z',
        },
        {
          senderType: 'user',
          isInternal: true,
          // The generic upload label, not a typed note (callText drops it).
          content: '📞 Call recording',
          createdAt: '2026-09-27T12:00:00Z',
          metadata: {
            isCallRecording: true,
            fileName: 'r.m4a',
            transcript: 'Visit fixed for Monday',
          },
        },
      ],
      callLogs: [
        {
          description: 'Phone call recording: r.m4a',
          metadata: { fileName: 'r.m4a' },
          createdAt: '2026-09-27T12:00:01Z',
        },
        {
          description: 'Phone call',
          metadata: { summary: 'Asked for samples', callDirection: 'outbound' },
          createdAt: '2026-09-27T11:30:00Z',
        },
      ],
    });
    expect(items.map((i) => i.text)).toEqual([
      'Customer is price sensitive, margin floor ₹200',
      'Phone call (outbound): Asked for samples',
      'Call recording: Visit fixed for Monday',
    ]);
    const block = buildInternalContextBlock(items, { timeZone: 'Asia/Kolkata' });
    expect(block).toContain('NEVER quote, reveal or mention');
    // Dated in org time (IST = UTC+5:30) so "the newest wins" can be applied.
    expect(block).toContain('- Team note (27 Sept 16:30): Customer is price sensitive');
    expect(block).toContain('- Call (27 Sept 17:30): Call recording: Visit fixed for Monday');
  });

  it('keepRecentMs keeps a call the summary already covers when it is younger than the window', () => {
    const now = new Date('2026-09-27T13:00:00Z');
    const input = {
      summarizedUntil: '2026-09-27T12:30:00Z',
      internalMessages: [],
      callLogs: [
        { description: 'Phone call', metadata: { summary: 'agreed ₹85, 18 mm' }, createdAt: '2026-09-27T12:00:00Z' },
        { description: 'Phone call', metadata: { summary: 'three days ago' }, createdAt: '2026-09-24T12:00:00Z' },
      ],
      now,
    };
    expect(collectInternalItems(input).map((i) => i.text)).toEqual([]);
    expect(collectInternalItems({ ...input, keepRecentMs: 48 * 3600_000 }).map((i) => i.text)).toEqual([
      'Phone call: agreed ₹85, 18 mm',
    ]);
  });

  it('flags a reply that copies 8+ consecutive words of a team note, not a paraphrase', () => {
    const note =
      'Customer is price sensitive and our margin floor is 200 rupees per sqft only';
    expect(
      findInternalLeak(
        'Sir, customer is price sensitive and our margin floor is 200 rupees',
        [note],
      ),
    ).toBeTruthy();
    expect(
      findInternalLeak('Hum aapko best rate denge, 200 rupees per sqft', [
        note,
      ]),
    ).toBeNull();
  });

  it('known block: name / phone / email are left to [CUSTOMER METADATA]; products on the lead are listed', () => {
    const profile = buildLeadProfile({
      facts: { contact_name: 'Ravi', phone: '9999999999', email: 'r@x.in', company: 'Ravi Stones' },
    });
    const index = {
      field: (key: string) =>
        key === 'contact_name' || key === 'name'
          ? { storage: 'name' }
          : key === 'phone' || key === 'mobile'
            ? { storage: 'phone' }
            : key === 'email'
              ? { storage: 'email' }
              : undefined,
    };
    const block = buildKnownContextBlock({
      profile,
      stillNeeded: [],
      index,
      leadProducts: [{ name: 'Alaska White', quantity: 2 }, { name: 'Galala', quantity: 1 }],
    });
    expect(block).not.toContain('Name: Ravi');
    expect(block).not.toContain('9999999999');
    expect(block).not.toContain('r@x.in');
    expect(block).toContain('Ravi Stones');
    expect(block).toContain('Products on this lead: Alaska White ×2, Galala');
  });

  it('internal items: a recording shows note + transcript once, a call log summary then transcript, a task remark', () => {
    const items = collectInternalItems({
      summarizedUntil: '2026-09-27T10:00:00Z',
      internalMessages: [
        {
          senderType: 'user',
          isInternal: true,
          content: '📞 Call recording\n\nNotes: wants samples\n\nTranscript:\nVisit fixed for Monday',
          createdAt: '2026-09-27T12:00:00Z',
          metadata: { isCallRecording: true, fileName: 'r.m4a', transcript: 'Visit fixed for Monday' },
        },
      ],
      callLogs: [
        {
          description: 'Phone call',
          metadata: { summary: 'Asked for samples', transcript: 'can you send two samples', callDirection: 'outbound' },
          createdAt: '2026-09-27T11:30:00Z',
        },
      ],
      taskRemarks: [
        { title: 'Call back', remark: 'prefers evening', kind: 'remark', at: '2026-09-27T11:00:00Z' },
        { title: 'Old', remark: 'before summary', kind: 'remark', at: '2026-09-27T09:00:00Z' },
      ],
    });
    expect(items.map((i) => i.text)).toEqual([
      'Task "Call back" remark: prefers evening',
      'Phone call (outbound): Asked for samples | Transcript: can you send two samples',
      'Call recording — agent note: wants samples: Visit fixed for Monday',
    ]);
    expect(items.map((i) => i.text).join(' ').match(/Visit fixed for Monday/g)).toHaveLength(1);
  });

  it('internal block: the newest call keeps 1600 chars, others 800, and the oldest items drop past 3500 chars', () => {
    const big = 'w'.repeat(2000);
    const block = buildInternalContextBlock([
      { kind: 'call', text: `old call ${big}`, at: '2026-09-27T08:00:00Z' },
      { kind: 'note', text: `note ${big}`, at: '2026-09-27T09:00:00Z' },
      { kind: 'note', text: `note ${big}`, at: '2026-09-27T09:30:00Z' },
      { kind: 'note', text: `note ${big}`, at: '2026-09-27T10:00:00Z' },
      { kind: 'call', text: `new call ${big}`, at: '2026-09-27T11:00:00Z' },
    ]);
    const lines = block.trim().split('\n').slice(1);
    expect(lines.at(-1)!.length).toBeGreaterThan(1500);
    expect(lines.at(-1)!.length).toBeLessThanOrEqual(1630);
    expect(block.length).toBeLessThanOrEqual(3500);
    expect(block).not.toContain('old call');
    expect(block).toMatch(/- Call \(27 Sept \d\d:\d\d\): new call/);
  });
});
