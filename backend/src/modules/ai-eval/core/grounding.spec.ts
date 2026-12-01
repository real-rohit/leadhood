import { buildGraderPrompt, graderSystem, GRADER_VERSION } from './grader.js';
import {
  businessPriceLines,
  businessTimingLines,
  cataloguePriceLines,
} from './grounding.js';

describe('price sources for the grader', () => {
  const scenario: any = {
    mode: 'reply',
    language: 'hinglish',
    facts: [],
    history: [],
    customerTurn: ['Alaska rate?'],
    mustDo: ['Give the rate'],
    mustNot: [],
  };
  const findings: any = {
    repeatedSentences: [],
    reAskedKinds: [],
    replyLanguage: 'hinglish',
    ungroundedPrices: ['172', '999'],
    endsWithFormQuestion: false,
  };

  it('keeps only price lines and formats catalogue rows', () => {
    expect(
      businessPriceLines([
        'Alaska starts at ₹125 per sq ft.\nWe are in Kishangarh.',
      ]),
    ).toEqual(['Alaska starts at ₹125 per sq ft.']);
    expect(
      cataloguePriceLines([
        { name: 'Alaska Gold', basePrice: '172.00', unit: 'sqft' },
        { name: 'X' },
      ]),
    ).toEqual(['Alaska Gold: ₹172.00 per sqft (catalogue search this turn)']);
  });

  it('spells out short amounts so a full figure matches', () => {
    expect(
      businessPriceLines(['Kolkata ₹20k / 36k / 1.3L per truck'])[0],
    ).toContain('36k = 36,000');
  });

  it('without sources the g1 prompt is unchanged', () => {
    expect(buildGraderPrompt(scenario, 'Alaska ₹172', findings, [])).toBe(
      buildGraderPrompt(scenario, 'Alaska ₹172', findings),
    );
    expect(buildGraderPrompt(scenario, 'x', findings)).not.toContain(
      'PRICE SOURCES',
    );
  });

  it('with sources: lists them and drops sourced figures from the code check', () => {
    const p = buildGraderPrompt(scenario, 'Alaska ₹172', findings, [
      'Alaska Gold: ₹172.00 per sqft (catalogue search this turn)',
    ]);
    expect(p).toContain('PRICE SOURCES');
    expect(p).toContain(
      'rupee amounts not seen in the chat or the price sources: 999',
    );
  });

  it('g2: a long freight line is cut into rows, so the last city is not lost', () => {
    const long =
      '- Vehicle freight by city (Canter / mini truck / truck / trailer): Jaipur ₹4k / 7k / 12k / 22k; Delhi ₹10k / 18k / 30k / 55k; Ahmedabad ₹8k / 14k / 24k / 45k; Mumbai ₹18k / 32k / 55k / 1L; Kolkata ₹20k / 36k / 62k / 1.28L. Always say the final freight is confirmed at dispatch.';
    const rows = businessPriceLines([long]);
    expect(rows.some((r) => r.includes('Kolkata ₹20k / 36k') && r.includes('36,000'))).toBe(true);
    expect(rows.every((r) => !r.endsWith('…'))).toBe(true);
  });

  it('g2: team contacts and timing data are listed for the grader', () => {
    expect(GRADER_VERSION).toBe('g2');
    const timing = businessTimingLines([
      'Rates per sq ft.\n- Timing, as an estimate only: dispatch usually 2-4 days after payment.',
    ]);
    expect(timing).toEqual([
      'Timing, as an estimate only: dispatch usually 2-4 days after payment.',
    ]);
    const p = buildGraderPrompt(scenario, 'Export team: wa.me/919257046201', findings, [], {
      teamContacts: ['Export team: +91 92570 46201'],
      timingFacts: timing,
    });
    expect(p).toContain('OUR OWN TEAM CONTACTS');
    expect(p).toContain('+91 92570 46201');
    expect(p).toContain('TIMING DATA');
    expect(graderSystem()).toContain('under OUR OWN TEAM CONTACTS belongs to the business');
    expect(graderSystem()).toContain('clearly marked as an estimate');
  });

  it('g2: without team contacts or timing the prompt has neither block', () => {
    const p = buildGraderPrompt(scenario, 'x', findings, [], {});
    expect(p).not.toContain('OUR OWN TEAM CONTACTS');
    expect(p).not.toContain('TIMING DATA');
  });
});
