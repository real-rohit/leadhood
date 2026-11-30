import { HINGLISH_MARKERS_ALTERNATION, HINGLISH_MARKERS_RE, inferLanguageFromText } from '../ai/utils/resolve-reply-language.util.js';
import {
  classifyReplyRegister,
  HINGLISH_MARKER_WORDS,
  HINGLISH_MARKERS_JS_RE,
  HINGLISH_MARKERS_PG_PATTERN,
  hasDevanagari,
} from './ai-tuneup.language.util.js';

/**
 * Parity: the Postgres `~*` pattern and the JS regex are built from one array. Without a live DB
 * here, emulate Postgres word boundaries (\m…\M ≈ \b for Latin letters) and check 20 fixtures
 * give the same hit set; the pg spec on the local DB can reuse the same fixtures.
 */
const pgEmulated = new RegExp(HINGLISH_MARKERS_PG_PATTERN.replace(/\\m/g, '\\b').replace(/\\M/g, '\\b'), 'i');

const FIXTURES: Array<[string, boolean]> = [
  ['Haan ji, Makrana white ka rate 180 per sqft hai.', true],
  ['Aap kab visit kar sakte hain?', true],
  ['Sure, the slab is available in 18 mm thickness.', false],
  ['Photos bhej do please', true],
  ['We can ship to Mumbai within 7 days.', false],
  ['Theek hai, kal baat karte hain.', true],
  ['Kitna sqft chahiye?', true],
  ['The price list is attached.', false],
  ['Yes', false],
  ['ok ji', false],
  ['Mujhe granite chahiye for kitchen', true],
  ['Italian marble starts at 250 per sqft.', false],
  ['Dikhao na sample', true],
  ['Matlab delivery 10 din me ho jayegi', true],
  ['This is final confirmation of your order.', false],
  ['Bahut accha choice hai', true],
  ['Hi there! How can I help you today?', false],
  ['aapko kaunsa colour pasand hai', true],
  ['Kam budget me bhi options hain', true],
  ['Our factory is in Kishangarh, Rajasthan.', false],
];

describe('ai-tuneup language util', () => {
  it('JS regex and Postgres pattern agree on 20 fixtures', () => {
    for (const [text, expected] of FIXTURES) {
      expect({ text, js: HINGLISH_MARKERS_JS_RE.test(text) }).toEqual({ text, js: expected });
      expect({ text, pg: pgEmulated.test(text) }).toEqual({ text, pg: expected });
    }
    expect(HINGLISH_MARKERS_PG_PATTERN).toBe(`\\m(${HINGLISH_MARKERS_ALTERNATION})\\M`);
  });

  it('is the resolver\'s own list: one regex, no duplicates, two-word markers match any whitespace', () => {
    expect(HINGLISH_MARKERS_JS_RE).toBe(HINGLISH_MARKERS_RE);
    expect(new Set(HINGLISH_MARKER_WORDS).size).toBe(HINGLISH_MARKER_WORDS.length);
    for (const [text, expected] of FIXTURES) {
      const resolved = inferLanguageFromText(text);
      if (resolved) expect({ text, hinglish: resolved === 'hinglish' }).toEqual({ text, hinglish: expected });
    }
    expect(HINGLISH_MARKERS_JS_RE.test('photos bhej  do')).toBe(true);
    expect(pgEmulated.test('kaam ho\tgaya')).toBe(true);
  });

  it('classifies script mismatch and register defection', () => {
    expect(hasDevanagari('नमस्ते')).toBe(true);
    expect(classifyReplyRegister('नमस्ते, रेट 180 है', 'hinglish')).toEqual({ scriptMismatch: true, registerDefection: false });
    expect(classifyReplyRegister('Rate 180 per sqft hai ji', 'hindi')).toEqual({ scriptMismatch: true, registerDefection: false });
    expect(classifyReplyRegister('The slab is available in two sizes and three finishes.', 'hinglish')).toEqual({ scriptMismatch: false, registerDefection: true });
    expect(classifyReplyRegister('Haan ji slab available hai do size me', 'hinglish')).toEqual({ scriptMismatch: false, registerDefection: false });
    expect(classifyReplyRegister('Yes', 'hinglish')).toEqual({ scriptMismatch: false, registerDefection: false });
    expect(classifyReplyRegister('The slab is available.', 'english')).toEqual({ scriptMismatch: false, registerDefection: false });
  });
});
