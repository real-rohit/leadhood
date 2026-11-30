import {
  CALL_SUMMARY_TRANSCRIPT_CHARS,
  buildCallSummaryPrompt,
  callSummaryNoteText,
  clipTranscript,
  normalizeDue,
  parseCallSummary,
} from './assistant-call-summary.prompt.js';

const opts = { stages: ['New', 'Qualified', 'Visit', 'Won'], currentStage: 'Qualified', todayKey: '2026-11-03' };

describe('call summary prompt', () => {
  it('carries stages, now, the member note and the transcript; asks for the money row', () => {
    const { system, user } = buildCallSummaryPrompt({
      memberLanguage: 'hinglish',
      leadName: 'Sharma ji',
      stage: 'Qualified',
      stages: opts.stages,
      now: 'Tue, 3 Nov 2026, 3:40 pm',
      transcript: 'Customer: rate kya hoga? Agent: 220 per sqft',
      memberNote: 'visit Friday',
      outcome: 'interested',
      durationSec: 312,
    });
    expect(system).toMatch(/priceQuoted/);
    expect(system).toMatch(/discountAsked/);
    expect(system).toMatch(/ONLY when the call clearly moved/);
    expect(system).toContain('Hinglish');
    expect(user).toContain('Stages: New | Qualified | Visit | Won');
    expect(user).toContain('Outcome the salesperson tapped: interested');
    expect(user).toContain('<transcript>\nCustomer: rate kya hoga?');
    expect(user).toContain('Salesperson\'s note: "visit Friday"');
  });

  it('keeps the start and the end of a long transcript within the cap', () => {
    const long = `START ${'x'.repeat(10_000)} END`;
    const clip = clipTranscript(long);
    expect(clip.length).toBeLessThanOrEqual(CALL_SUMMARY_TRANSCRIPT_CHARS);
    expect(clip.startsWith('START')).toBe(true);
    expect(clip.endsWith('END')).toBe(true);
  });
});

describe('parseCallSummary', () => {
  const json = (o: Record<string, unknown>) => JSON.stringify(o);

  it('reads the money row, commitments and a stage from the list', () => {
    const out = parseCallSummary(
      json({
        summary: 'Discussed Makrana for 2000 sqft; visit Friday',
        outcome: 'interested',
        priceQuoted: '₹220/sqft',
        discountAsked: '5%',
        commitments: [{ by: 'us', text: 'Send sample photos', dueAt: '2026-11-04T11:00' }, { by: 'customer', text: 'Visit yard', dueAt: '2026-11-06' }],
        objections: ['Price high'],
        nextStep: 'Visit Friday',
        stageName: 'visit',
        followUp: { dueAt: '2026-11-06T10:00', subject: 'Yard visit' },
        coachLine: 'Good — you fixed a date',
      }),
      opts,
    )!;
    expect(out.priceQuoted).toBe('₹220/sqft');
    expect(out.discountAsked).toBe('5%');
    expect(out.stageName).toBe('Visit');
    expect(out.followUp).toEqual({ dueAt: '2026-11-06T10:00', subject: 'Yard visit' });
    expect(out.commitments).toEqual([
      { by: 'us', text: 'Send sample photos', dueAt: '2026-11-04T11:00' },
      { by: 'customer', text: 'Visit yard', dueAt: '2026-11-06T11:00' },
    ]);
  });

  it('nulls: unknown / same stage, past follow-up, "Not mentioned", bad outcome', () => {
    const out = parseCallSummary(
      json({ summary: 'Short chat', outcome: 'maybe', priceQuoted: 'Not mentioned', stageName: 'Qualified', followUp: { dueAt: '2026-10-01T10:00' }, commitments: 'none' }),
      opts,
    )!;
    expect(out.outcome).toBeNull();
    expect(out.priceQuoted).toBeNull();
    expect(out.stageName).toBeNull();
    expect(out.followUp).toBeNull();
    expect(out.commitments).toEqual([]);
    expect(parseCallSummary(json({ stageName: 'Hot' }), opts)).toBeNull();
    expect(parseCallSummary('not json', opts)).toBeNull();
  });

  it('the outcome the member tapped wins over the model', () => {
    expect(parseCallSummary(json({ summary: 'x', outcome: 'busy' }), { ...opts, tappedOutcome: 'interested' })!.outcome).toBe('interested');
  });

  it('normalizes due dates', () => {
    expect(normalizeDue('2026-11-06 10:30')).toBe('2026-11-06T10:30');
    expect(normalizeDue('2026-11-06')).toBe('2026-11-06T11:00');
    expect(normalizeDue('Friday')).toBeNull();
  });
});

describe('call summary note', () => {
  it('writes the money row with Not mentioned for gaps (English: CRM data)', () => {
    const text = callSummaryNoteText({
      summary: 'Wants Makrana',
      outcome: 'call_back',
      priceQuoted: null,
      discountAsked: '5%',
      commitments: [{ by: 'us', text: 'Send rate', dueAt: '2026-11-04T11:00' }],
      objections: [],
      nextStep: null,
      stageName: null,
      followUp: null,
      coachLine: 'private',
    });
    expect(text).toContain('Call summary: Wants Makrana');
    expect(text).toContain('Outcome: call back');
    expect(text).toContain('Price quoted: Not mentioned');
    expect(text).toContain('Discount asked: 5%');
    expect(text).toContain('Commitments: We: Send rate (by 2026-11-04 11:00)');
    expect(text).toContain('Next date: Not mentioned');
    expect(text).not.toContain('private');
  });
});
