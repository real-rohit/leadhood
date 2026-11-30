import {
  buildOpenCommitmentsBlock,
  EARLIER_NOTES_LABEL,
  MAX_COMMITMENT_LINE_CHARS,
  MAX_COMMITMENTS_BLOCK_CHARS,
  OPEN_COMMITMENTS_HEADER,
  type OpenCommitmentsInput,
} from './open-commitments.util';

const NOW = new Date('2026-11-03T06:00:00Z');
const TZ = 'Asia/Kolkata';
const empty = (): OpenCommitmentsInput => ({ openTasks: [], followups: [], memory: {} });
const RATE_NOTE = '; rates still via search_products (9b)';

describe('buildOpenCommitmentsBlock', () => {
  it('is empty when nothing is open', () => {
    expect(buildOpenCommitmentsBlock(empty(), { now: NOW, timeZone: TZ })).toBe('');
  });

  it('proforma wording follows its status; it is named a document and (in the reply) never blocks a rate ask', () => {
    const base = { number: 'PI-0042', grandTotal: '340000', currency: 'INR', validUntil: '2026-11-10', updatedAt: '2026-11-02T08:00:00Z' };
    const line = (status: string, withHeader = true) =>
      buildOpenCommitmentsBlock({ ...empty(), latestProforma: { ...base, status } }, { now: NOW, timeZone: TZ, withHeader });
    expect(line('sent')).toBe(
      `${OPEN_COMMITMENTS_HEADER}\n- Proforma PI-0042 (₹3,40,000, a quotation document) was sent on 2 Nov, valid till 10 Nov — answer questions on it; changes via the team; never create another${RATE_NOTE}.`,
    );
    expect(line('draft')).toContain(`is being prepared by the team — say so; never create another${RATE_NOTE}.`);
    expect(line('pending_approval')).toContain(`is with the team for approval — never create another${RATE_NOTE}.`);
    expect(line('approved')).toContain('is with the team for approval');
    expect(line('accepted')).toContain(`was accepted on 2 Nov — order in progress; refer to it; never create another${RATE_NOTE}.`);
    // Terminal statuses are history: no "do not quote" wording anywhere in the line.
    const expired = line('expired');
    expect(expired).toContain(`- Earlier proforma PI-0042 (₹3,40,000, a quotation document) expired on 10 Nov — not open; mention only if asked${RATE_NOTE}.`);
    expect(expired).not.toMatch(/do not (quote|generate)/i);
    expect(line('revised')).toContain('revised on 2 Nov — not open; mention only if asked');
    expect(line('rejected')).toContain('rejected on 2 Nov — not open');
    // The longest document line keeps its rate note inside the line cap (never clipped away).
    expect(line('sent').split('\n')[1].length).toBeLessThanOrEqual(MAX_COMMITMENT_LINE_CHARS + 2);
    // Brief / assistant / follow-up background (no header): no rule-9b note.
    expect(line('sent', false)).toBe(
      '- Proforma PI-0042 (₹3,40,000, a quotation document) was sent on 2 Nov, valid till 10 Nov — answer questions on it; changes via the team; never create another.',
    );
  });

  it('task lines carry due / overdue, assignee and the dated remark; follow-ups say not to promise another', () => {
    const out = buildOpenCommitmentsBlock(
      {
        openTasks: [
          {
            title: 'Share Alaska White rate',
            dueAt: '2026-11-03T10:00:00Z',
            status: 'todo',
            remarks: 'wants 2000 sqft rate after site measurement',
            remarksAt: '2026-11-02T09:00:00Z',
            assigneeName: 'Ravi',
          },
          { title: 'Call back', dueAt: '2026-11-01T10:00:00Z', status: 'in_progress', remarks: 'prefers evening' },
        ],
        followups: [{ subject: 'Send factory visit confirmation', dueAt: '2026-11-04T05:00:00Z', status: 'scheduled' }],
        memory: {},
      },
      { now: NOW, timeZone: TZ, withHeader: false },
    );
    expect(out.split('\n')).toEqual([
      '- Our team\'s open task (due 3 Nov, Ravi): "Share Alaska White rate" — remark (2 Nov): "wants 2000 sqft rate after site measurement"',
      '- Our team\'s open task (overdue since 1 Nov): "Call back" — remark: "prefers evening"',
      '- Follow-up already planned (4 Nov): "Send factory visit confirmation" — do not promise another call or follow-up.',
    ]);
  });

  it("an AI-initiated follow-up's internal subject is never shown, only that a check-in is already due", () => {
    const out = buildOpenCommitmentsBlock(
      {
        ...empty(),
        followups: [
          { subject: 'Share contact number. Reason: customer asked for a call', dueAt: '2026-11-04T05:00:00Z', status: 'snoozed', type: 'ai_initiated' },
        ],
      },
      { now: NOW, timeZone: TZ, withHeader: false },
    );
    expect(out).toBe('- An automated check-in message is already scheduled (snoozed till 4 Nov) — do not promise another follow-up.');
    expect(out).not.toContain('Reason:');
  });

  it('memory commitments render as dated-less background ("Earlier notes"); one covered by a task or a known text is skipped', () => {
    const out = buildOpenCommitmentsBlock(
      {
        openTasks: [{ title: 'Free sample dispatch by Friday', status: 'todo' }],
        followups: [],
        memory: {
          commitments: ['free sample dispatch by Friday', '2% off above 1500 sqft', 'send visit confirmation', 42],
          objections: { price: 'competitor quoted 95', timing: 'after Diwali', trust: null },
          decision_makers: ['wife', 'contractor Ramesh'],
          competitors: ['XYZ Marbles'],
        },
      },
      { now: NOW, timeZone: TZ, knownTexts: ['Send visit confirmation'] },
    );
    const lines = out.split('\n');
    expect(lines[0]).toBe(OPEN_COMMITMENTS_HEADER);
    expect(OPEN_COMMITMENTS_HEADER).toContain('A team task to send photos, rates or the catalog never stops you');
    expect(lines[1]).toBe('- Our team\'s open task: "Free sample dispatch by Friday"');
    expect(lines[2]).toBe(`- ${EARLIER_NOTES_LABEL}: 2% off above 1500 sqft`);
    expect(lines[3]).toBe(
      '- Objections: price — "competitor quoted 95"; timing — "after Diwali" | Decision makers: wife, contractor Ramesh | Competitors: XYZ Marbles',
    );
  });

  it(`clips each line to ${MAX_COMMITMENT_LINE_CHARS} chars and drops lines from the end past ${MAX_COMMITMENTS_BLOCK_CHARS} chars`, () => {
    const long = 'x'.repeat(300);
    const out = buildOpenCommitmentsBlock(
      {
        openTasks: Array.from({ length: 8 }, (_, i) => ({ title: `${i} ${long}`, status: 'todo' })),
        followups: [],
        memory: {},
      },
      { now: NOW, withHeader: false },
    );
    const lines = out.split('\n');
    expect(lines.every((l) => l.length <= MAX_COMMITMENT_LINE_CHARS + 2)).toBe(true);
    expect(out.length).toBeLessThanOrEqual(MAX_COMMITMENTS_BLOCK_CHARS);
    expect(lines[0].startsWith('- Our team\'s open task: "0 ')).toBe(true);
    expect(lines.length).toBeLessThan(8);
  });
});
