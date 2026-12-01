import {
  detectScriptMismatch,
  mistakeClusterKey,
  noToolUseMistakeInput,
  scriptMismatchMistakeInput,
  takeoverMistakeInput,
  validateMistakeInput,
} from './ai-mistakes.util.js';

describe('mistakeClusterKey', () => {
  it('slugs a rule name under a prefix', () => {
    expect(mistakeClusterKey('rule', 'Price Floor — USD only!')).toBe('rule:price-floor-usd-only');
    expect(mistakeClusterKey('rule', '  ')).toBeNull();
  });
});

describe('validateMistakeInput', () => {
  const base = {
    organizationId: 'o',
    conversationId: 'c',
    turnStartedAt: new Date(1_700_000_000_000),
    draft: 'Rate is $12',
    customerMessage: 'rate?',
  };
  it('logs corrected / blocked / flagged drafts, grouped by the rule they broke', () => {
    const m = validateMistakeInput({ ...base, outcome: 'corrected', violatedRule: 'Price Floor', reason: 'below floor' });
    expect(m).toMatchObject({ kind: 'rule', clusterKey: 'rule:price-floor', source: 'validate_block', status: 'open' });
    expect(m!.dedupeKey).toBe('validate:c:1700000000000');
    expect(m!.evidence).toContain('Rate is $12');
  });
  it('skips passed / skipped turns and verdicts with no reason', () => {
    expect(validateMistakeInput({ ...base, outcome: 'passed', violatedRule: 'x', reason: 'y' })).toBeNull();
    expect(validateMistakeInput({ ...base, outcome: 'blocked', violatedRule: null, reason: null })).toBeNull();
  });
  it('a code-guard block without a rule name has no kind', () => {
    const m = validateMistakeInput({ ...base, outcome: 'blocked', violatedRule: null, reason: 'vendor phone leak' });
    expect(m).toMatchObject({ kind: null, clusterKey: 'validate:unnamed' });
  });
});

describe('takeoverMistakeInput', () => {
  const ai = { id: 'm1', content: 'Hello', createdAt: new Date('2026-10-30T10:00:00Z') };
  it('agent within 10 min of the AI → needs_review, one per AI message', () => {
    const m = takeoverMistakeInput({
      organizationId: 'o',
      conversationId: 'c',
      aiMessage: ai,
      agentMessage: { content: 'Sorry, rate is 120', createdAt: new Date('2026-10-30T10:04:00Z') },
    });
    expect(m).toMatchObject({ status: 'needs_review', source: 'agent_takeover', dedupeKey: 'takeover:m1', messageId: 'm1' });
  });
  it('later than 10 min → nothing', () => {
    expect(
      takeoverMistakeInput({
        organizationId: 'o',
        conversationId: 'c',
        aiMessage: ai,
        agentMessage: { content: 'x', createdAt: new Date('2026-10-30T10:11:00Z') },
      }),
    ).toBeNull();
  });
});

describe('noToolUseMistakeInput (post-send, R2)', () => {
  const base = {
    organizationId: 'o',
    conversationId: 'c',
    turnStartedAt: new Date(1_700_000_000_000),
    customerMessage: 'galala rate?',
    reply: 'Galala is Rs 45/sqft',
  };
  it('flags a price ask answered without search_products', () => {
    const m = noToolUseMistakeInput({ ...base, priceAsk: true, toolsCalled: ['get_lead_facts'] });
    expect(m).toMatchObject({
      kind: 'tool',
      clusterKey: 'tool:no_tool_use:search_products',
      source: 'post_send_check',
      status: 'needs_review',
      // One signal per conversation per day, not per turn.
      dedupeKey: 'nocall:c:2023-11-14',
    });
    expect(m!.evidence).toContain('Tools called: get_lead_facts');
    const later = noToolUseMistakeInput({ ...base, turnStartedAt: new Date(1_700_000_000_000 + 3_600_000), priceAsk: true, toolsCalled: [] });
    expect(later!.dedupeKey).toBe('nocall:c:2023-11-14');
  });
  it('stays quiet when the catalogue was searched (either tool, this turn or recently) or there was no price ask', () => {
    expect(noToolUseMistakeInput({ ...base, priceAsk: true, toolsCalled: ['search_products'] })).toBeNull();
    expect(noToolUseMistakeInput({ ...base, priceAsk: true, toolsCalled: ['search_products_photo_prematch'] })).toBeNull();
    expect(noToolUseMistakeInput({ ...base, priceAsk: true, toolsCalled: ['get_lead_facts'], searchedRecently: true })).toBeNull();
    expect(noToolUseMistakeInput({ ...base, priceAsk: false, toolsCalled: [] })).toBeNull();
  });
});

describe('detectScriptMismatch / scriptMismatchMistakeInput (post-send, R2)', () => {
  it('catches Devanagari in a hinglish or english reply', () => {
    expect(detectScriptMismatch('Haan ji, rate ₹45 hai। धन्यवाद', 'hinglish')).toBe('devanagari_in_latin_reply');
    expect(detectScriptMismatch('Sure, the rate is 45', 'english')).toBeNull();
    expect(detectScriptMismatch('Haan ji 👍 rate 45 hai', 'hinglish')).toBeNull();
  });
  it('catches a hindi reply written entirely in Latin script, but not a brand name', () => {
    expect(detectScriptMismatch('Haan ji rate 45 rupaye hai', 'hindi')).toBe('latin_in_hindi_reply');
    expect(detectScriptMismatch('जी हाँ, Galala का रेट 45 है', 'hindi')).toBeNull();
    expect(detectScriptMismatch('👍 ok', 'hindi')).toBeNull();
  });
  it('ignores empty replies and unknown languages', () => {
    expect(detectScriptMismatch('', 'hindi')).toBeNull();
    expect(detectScriptMismatch('नमस्ते', null)).toBeNull();
  });
  it('builds a needs_review language mistake keyed by turn', () => {
    const m = scriptMismatchMistakeInput({
      organizationId: 'o',
      conversationId: 'c',
      turnStartedAt: new Date(5),
      language: 'hinglish',
      reply: 'Rate 45 hai। धन्यवाद',
      customerMessage: 'rate?',
    });
    expect(m).toMatchObject({
      kind: 'language',
      clusterKey: 'language:script-mismatch',
      source: 'post_send_check',
      status: 'needs_review',
      dedupeKey: 'script:c:5',
      metadata: { language: 'hinglish', mismatch: 'devanagari_in_latin_reply' },
    });
    expect(scriptMismatchMistakeInput({ organizationId: 'o', conversationId: 'c', turnStartedAt: new Date(5), language: 'english', reply: 'ok', customerMessage: 'x' })).toBeNull();
  });
});
