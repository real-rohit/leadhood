import { PROMPT_CACHE_BREAK } from '../../ai/utils/prompt-cache-split.util.js';
import {
  buildClassifierContextBlock,
  buildClassifierSystemPrompt,
  buildClassifierUserPrompt,
  isSystemLeadTag,
} from './nurture-classifier-prompt.util.js';

describe('nurture-classifier-prompt.util', () => {
  const base = {
    segmentsPrompt: '- dealer (Dealer): resells',
    intentsPrompt: '- price_enquiry (Price): asks price',
    statusesPrompt: '',
    corrections: [],
  };
  const emptyContext: Parameters<typeof buildClassifierContextBlock>[0] = {
    chatLabels: [],
    leadTags: [],
    staffFacts: [],
    aiFacts: [],
    source: null,
    enquiry: null,
    summary: null,
    currentType: null,
    currentTypeBy: null,
  };

  it('has the vocabulary blocks, no corrections block when empty, and ends with the cache break', () => {
    const s = buildClassifierSystemPrompt(base);
    expect(s).toContain('[CUSTOMER TYPES]\n- dealer');
    expect(s).toContain('[INTENTS]\n- price_enquiry');
    expect(s).toContain('[ENGAGEMENT STATUSES]\n(none)');
    expect(s).not.toContain('STAFF CORRECTIONS');
    expect(s).not.toContain('fixed by staff');
    expect(s).toContain('segmentEvidence is ONE short quote');
    expect(s.endsWith(PROMPT_CACHE_BREAK)).toBe(true);
    // Generic for every tenant: no product category baked in.
    expect(s).not.toMatch(/marble|granite/i);
    expect(s).toContain('product category alone');
  });

  it('is identical for two leads of the same org (prefix cache)', () => {
    expect(buildClassifierSystemPrompt(base)).toBe(buildClassifierSystemPrompt({ ...base }));
  });

  it('the locked line and the excluded types go to the user prompt', () => {
    const u = buildClassifierUserPrompt({
      knownContext: '',
      messages: 'CUSTOMER: hi',
      hasOlderSummary: false,
      lockedLabel: 'Dealer',
      excludedSlugs: ['suplier', 'home_buyer'],
    });
    expect(u).toContain('The customer type is fixed by staff: "Dealer". Do not choose a type');
    expect(u).toContain('excluded for this lead (staff said not this type): suplier, home_buyer');
    expect(u.indexOf('fixed by staff')).toBeLessThan(u.indexOf('[NEW MESSAGES]'));
  });

  it('caps corrections at 8 and excerpts at 160 chars', () => {
    const corrections = Array.from({ length: 12 }, (_, i) => ({
      excerpt: `${'x'.repeat(300)} ${i}`,
      humanSlug: 'dealer',
      aiSlug: i % 2 ? 'home_buyer' : null,
    }));
    const s = buildClassifierSystemPrompt({ ...base, corrections });
    const lines = s.split('\n').filter((l) => l.startsWith('- Customer said:'));
    expect(lines).toHaveLength(8);
    const quoted = lines[0].match(/"([^"]*)"/)![1];
    expect(quoted.length).toBeLessThanOrEqual(160);
    expect(lines[0]).toContain('(the AI had guessed none)');
    expect(lines[1]).toContain('(the AI had guessed home_buyer)');
  });

  it('keeps lead text out of the system prompt and in the user prompt', () => {
    const s = buildClassifierSystemPrompt(base);
    expect(s).not.toContain('[NEW MESSAGES]\n');
    expect(s).not.toContain('[KNOWN CONTEXT]\n');
    expect(s).not.toContain('CUSTOMER: hi');
    const u = buildClassifierUserPrompt({ knownContext: '[KNOWN CONTEXT]\nFacts confirmed by staff: city=Jaipur', messages: 'CUSTOMER: hi', hasOlderSummary: true });
    expect(u).toContain('[KNOWN CONTEXT]\nFacts confirmed by staff: city=Jaipur');
    expect(u).toContain('[NEW MESSAGES] (older messages are summarised above)\nCUSTOMER: hi');
    expect(u.endsWith('Classify and return JSON.')).toBe(true);
    expect(buildClassifierUserPrompt({ knownContext: '', messages: 'CUSTOMER: hi', hasOlderSummary: false })).toMatch(/^\[NEW MESSAGES\]\n/);
  });

  it('context block: present / absent lines, caps, fact sources and type source text', () => {
    const c = buildClassifierContextBlock({
      ...emptyContext,
      chatLabels: ['Type: Vendor', ...Array.from({ length: 15 }, (_, i) => `L${i}`)],
      leadTags: ['imported', 'indiamart', 'customer', 'Builder'],
      staffFacts: [['city', 'Jaipur'], ['role', '']],
      aiFacts: [['product', 'granite']],
      source: 'indiamart',
      enquiry: '"Black galaxy" 500 sqft',
      summary: 'y'.repeat(1000),
      currentType: 'Dealer',
      currentTypeBy: 'staff',
    });
    expect(c.startsWith('[KNOWN CONTEXT]\n')).toBe(true);
    expect(c).toContain('Chat labels set by staff: Type: Vendor, L0');
    expect(c).not.toContain('L10');
    // System tags are dropped; the rest are plain "Lead tags" (not claimed to be staff decisions).
    expect(c).toContain('Lead tags: Builder');
    expect(c).not.toContain('imported');
    expect(c).not.toContain('Lead tags set by staff');
    expect(c).toContain('Current customer type: Dealer (set by staff)');
    expect(c).toContain('Facts confirmed by staff: city=Jaipur');
    expect(c).toContain('Facts the AI extracted (may be wrong, not evidence): product=granite');
    expect(c).toContain('Lead source: indiamart; latest enquiry: "Black galaxy" 500 sqft');
    const summaryLine = c.split('\n').find((l) => l.startsWith('Summary so far:'))!;
    expect(summaryLine.length).toBeLessThanOrEqual('Summary so far: '.length + 800);
    expect(buildClassifierContextBlock(emptyContext)).toBe('');
    expect(buildClassifierContextBlock({ ...emptyContext, leadTags: ['imported', 'Not on WhatsApp'] })).toBe('');
  });

  it('isSystemLeadTag ignores case and spacing', () => {
    expect(isSystemLeadTag(' Imported ')).toBe(true);
    expect(isSystemLeadTag('Not on WhatsApp')).toBe(true);
    expect(isSystemLeadTag('Builder')).toBe(false);
  });
});
