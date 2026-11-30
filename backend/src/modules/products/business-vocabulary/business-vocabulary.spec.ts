/**
 * Fix package F1: no business-specific words in shared code. The shared logic reads each business's own
 * words; Stone eXpert gets the same results with its seed data loaded, a furniture seller gets results
 * from its own data, and no stone word reaches any output or prompt for it.
 */
import {
  EMPTY_BUSINESS_VOCABULARY,
  buildBusinessVocabulary,
  guessFamilyFromText,
  mentionsUnit,
  namesUnit,
  productTermsInText,
} from './business-vocabulary.util.js';
import { FURNITURE_VOCAB_INPUT, seedSettings, seedVocabulary } from './testing/seed-vocab.js';
import {
  BEHAVIOURS,
  conversationBehaviours,
  customerProductTerms,
  guessFamily,
} from '../../learning/reflector/reflector-features.util.js';
import { requestReport } from '../../learning/reflector/reflector-core.util.js';
import { buildConversations } from '../../learning/reflector/reflector-data.source.js';
import type { ConversationRecord } from '../../learning/reflector/reflector.types.js';
import { slotOfFact, slotsAsked } from '../../followups/context-v3/followup-context.util.js';
import { wantedTerms } from '../../followups/context-v3/winback.util.js';
import { situationFromLead } from '../../episodes/episode-boundaries.util.js';
import { graderSystem } from '../../ai-eval/core/grader.js';
import { describeBusiness, NEUTRAL_BUSINESS_LINE } from '../../ai-eval/core/business-line.util.js';
import { simGraderSystem } from '../../ai-eval/sim/sim-runner.js';
import { BRAIN_V3_WRAPPER } from '../../ai/brain-v3/brain-v3-prompt.util.js';
import { episodeSystemPrompt } from '../../episodes/episode-prompt.util.js';

const STONE = seedVocabulary('stone-expert');
const STONE_SEED = seedSettings('stone-expert');
const SOFA = buildBusinessVocabulary(FURNITURE_VOCAB_INPUT);
const STONE_WORDS =
  /\b(marbles?|granites?|stones?|slabs?|tiles?|sq\.? ?ft|sqft|kota|makrana|quarry|kadappa|vitrified|onyx|statuario|pathar|patthar|quartzite)\b/i;

/** The family regex map that was hard-coded before F1, to prove Stone eXpert's result is unchanged. */
const OLD_FAMILY: Record<string, RegExp> = {
  'Italian / imported marble': /\b(italian|imported|statuario|carrara|botticino|armani)\b|इटैलियन|इम्पोर्टेड/gi,
  Granite: /\b(granite|granites)\b|ग्रेनाइट/gi,
  'Indian marble': /\b(makrana|ambaji|katni|banswara|albeta|morwad|indian marble|marble)\b|मार्बल|मकराना/gi,
};
function oldGuess(text: string): string | null {
  const counts: Record<string, number> = {};
  for (const [f, re] of Object.entries(OLD_FAMILY)) counts[f] = (text.match(re) || []).length;
  if (counts['Italian / imported marble'] > 0)
    counts['Indian marble'] = Math.max(0, counts['Indian marble'] - counts['Italian / imported marble']);
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best && best[1] > 0 ? best[0] : null;
}
/** Old labels → the org's own category with the same meaning. */
const OLD_TO_CATEGORY: Record<string, string> = {
  'Italian / imported marble': 'Italian Marble',
  Granite: 'Normal Granite',
  'Indian marble': 'Indian Marble',
};

const conv = (texts: Array<[role: 'customer' | 'seller', text: string]>): ConversationRecord => ({
  id: 'c1',
  leadId: 'l1',
  outcome: 'won',
  outcomeAt: null,
  customerType: 'Home Buyer',
  productFamily: 'x',
  familySource: 'unknown',
  sourceGroup: 'WhatsApp direct',
  month: '2026-11',
  messages: texts.map(([role, text], i) => ({ role, ai: role === 'seller', text, media: null, at: i * 60_000 })),
});

describe('business vocabulary (F1)', () => {
  it('is built only from the org data; no data → empty and neutral', () => {
    const empty = buildBusinessVocabulary({});
    expect(empty.empty).toBe(true);
    expect(guessFamilyFromText('granite chahiye', empty)).toBeNull();
    expect(productTermsInText('marble rate?', empty)).toEqual([]);
    expect(namesUnit('kitne sqft?', empty)).toBe(false);
    expect(guessFamily('granite chahiye')).toBeNull();
  });

  it('Stone eXpert: same product family as the old hard-coded keywords, as its own categories', () => {
    const samples = [
      'italian statuario rate',
      'granite chahiye',
      'marble chahiye kitchen ke liye',
      'makrana white milega?',
      'ग्रेनाइट का रेट',
      'statuario marble',
      'carrara or botticino price',
      'black granite 18mm',
      'katni ka rate batao',
      'मार्बल चाहिए',
      'imported marble for hall',
      'hello',
    ];
    for (const t of samples) {
      const old = oldGuess(t);
      expect([t, guessFamilyFromText(t, STONE)]).toEqual([t, old ? OLD_TO_CATEGORY[old] : null]);
    }
    expect(STONE.kindWords).toEqual(expect.arrayContaining(['granite', 'marble']));
    expect(STONE.units).toEqual(['sqft']);
  });

  it('a furniture seller: families, kind words, units and uses from its own data', () => {
    expect(SOFA.families.map((f) => f.name)).toEqual(['Sofas', 'Beds', 'Dining Tables', 'Coffee Tables']);
    expect(SOFA.kindWords).toEqual(expect.arrayContaining(['table', 'sofa', 'bed']));
    expect(guessFamilyFromText('ek achha couch chahiye', SOFA)).toBe('Sofas');
    expect(guessFamilyFromText('palang ka rate?', SOFA)).toBe('Beds');
    expect(guessFamilyFromText('dining table 6 seater', SOFA)).toBe('Dining Tables');
    expect(guessFamilyFromText('granite chahiye', SOFA)).toBeNull();
    expect(productTermsInText('recliner aur sofa set', SOFA)).toEqual(['recliner', 'sofa set']);
    expect(mentionsUnit('Rs 12000 per pcs', SOFA)).toBe(true);
    expect(mentionsUnit('Rs 120 per sq ft', SOFA)).toBe(false);
    expect(mentionsUnit('Rs 120 per sq ft', STONE)).toBe(true);
  });
});

describe('shared logic reads each business its own words (F1)', () => {
  it('reflector: behaviours and the request report', () => {
    const stoneChat = conv([
      ['customer', 'granite chahiye'],
      ['seller', 'Kitchen ke liye ya floor? Kitne sqft?'],
      ['seller', 'Rate 120 per sq ft'],
    ]);
    expect(conversationBehaviours(stoneChat, STONE).has('need_question_before_price')).toBe(true);
    expect([...customerProductTerms(stoneChat, STONE)]).toEqual(['granite']);

    const sofaChat = conv([
      ['customer', 'ek recliner chahiye'],
      ['seller', 'Living room ke liye? Kitne pcs?'],
      ['seller', '18000 per pcs'],
    ]);
    const b = conversationBehaviours(sofaChat, SOFA);
    expect(b.has('need_question_before_price')).toBe(true);
    expect(b.has('price_in_first_two_replies')).toBe(true);
    expect([...customerProductTerms(sofaChat, SOFA)]).toEqual(['recliner']);
    const report = requestReport([sofaChat], [], 90, SOFA);
    expect(JSON.stringify(report)).not.toMatch(STONE_WORDS);
    // Owner-facing suggestion texts are trade-neutral.
    for (const x of BEHAVIOURS) expect(`${x.label} ${x.action ?? ''} ${x.inverseAction ?? ''}`).not.toMatch(STONE_WORDS);
  });

  it('reflector data source: Stone eXpert stages count only with its settings', () => {
    const lead = {
      id: 'l1',
      c: 'c1',
      source: 'whatsapp',
      updated: '2026-10-05T00:00:00Z',
      stage: 'Factory Visit Done',
      stage_kind: 'open',
      segment: 'Home Buyer',
      family: null,
      history: [{ to: 'Factory Visit Done', kind: 'open', at: '2026-10-02T00:00:00Z' }],
    };
    const msgs = [
      { c: 'c1', s: 'customer', ai: false, media: null, text: 'couch chahiye', at: '2026-10-01T10:00:00Z' },
      { c: 'c1', s: 'user', ai: true, media: null, text: 'ok', at: '2026-10-01T10:01:00Z' },
    ];
    const since = Date.UTC(2026, 8, 1);
    expect(
      buildConversations([lead], msgs, since, {
        vocab: STONE,
        progressStages: STONE_SEED.reflectorSettings.progressStages,
      })[0].outcome,
    ).toBe('won');
    const sofa = buildConversations([{ ...lead, stage: 'Lost', stage_kind: 'lost', history: [] }], msgs, since, {
      vocab: SOFA,
    })[0] as ConversationRecord;
    expect(sofa.productFamily).toBe('Sofas');
  });

  it('follow-ups: slots and win-back words', () => {
    expect(slotsAsked('Marble ya granite, kaunsa chahiye?', STONE)).toContain('product');
    expect(slotsAsked('Kitne sqft chahiye?', STONE)).toContain('quantity');
    expect(slotsAsked('Sofa ya bed, kaunsa chahiye?', SOFA)).toContain('product');
    expect(slotsAsked('Kitne pcs chahiye?', SOFA)).toContain('quantity');
    expect(slotsAsked('Kitne sqft chahiye?', SOFA)).not.toContain('quantity');
    expect(slotOfFact('lead.room', 'Bedroom', SOFA)).toBe('use');
    expect(slotOfFact(null, 'wants a recliner', SOFA)).toBe('product');
    // Old stop list kept marble / granite out of the match words: the org's kind words do that now.
    expect(wantedTerms('white marble chahiye', STONE.kindWords)).toEqual(['white']);
    expect(wantedTerms('grey sofa chahiye', SOFA.kindWords)).toEqual(['grey']);
    expect(wantedTerms('white marble chahiye')).toEqual(['white', 'marble']);
  });

  it('episodes: product family and job size from the org lead fields and words', () => {
    const stone = situationFromLead(
      { GRANITE_TYPE: 'Black Galaxy', sqftRequired: '1,800 sqft', city: 'Jaipur' },
      'meta_form',
      { vocab: STONE },
    );
    expect(stone).toMatchObject({ productFamily: 'Black Galaxy', jobSizeSqft: 1800, city: 'Jaipur' });
    expect(situationFromLead({ MARBLE_TYPE: 'Makrana', QUANTITY_SQFT: '900' }, null, { vocab: STONE })).toMatchObject({
      productFamily: 'Makrana',
      jobSizeSqft: 900,
    });
    const sofa = situationFromLead({ SOFA_TYPE: 'L-shape', QUANTITY_PCS: '2' }, null, { vocab: SOFA });
    expect(sofa).toMatchObject({ productFamily: 'L-shape', jobSizeSqft: 2 });
    // A stone key means nothing to the furniture seller.
    expect(situationFromLead({ GRANITE_TYPE: 'Black' }, null, { vocab: SOFA }).productFamily).toBeNull();
  });

  it('prompts name the business from its own profile, never stone', () => {
    const line = describeBusiness({ companyName: 'Acme Sofas', industry: 'home furniture', description: 'Sofas and beds' });
    expect(line).toBe('Acme Sofas, a business in home furniture (Sofas and beds)');
    expect(describeBusiness(null)).toBe(NEUTRAL_BUSINESS_LINE);
    for (const p of [graderSystem(line), simGraderSystem(line), BRAIN_V3_WRAPPER, episodeSystemPrompt()])
      expect(p).not.toMatch(STONE_WORDS);
    expect(EMPTY_BUSINESS_VOCABULARY.empty).toBe(true);
  });
});
