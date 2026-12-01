/**
 * Checks the blog SEO analysis (G10.2): run with `npx --yes tsx scripts/check-seo-analysis.ts`.
 * Exits non-zero on the first wrong answer.
 */
import assert from 'node:assert/strict';
import {
  analyzePost,
  containsKeyphrase,
  detectLanguage,
  keyphraseCount,
  resolveSeoTemplate,
  shortSlug,
  titleWidthPx,
} from '../src/lib/seo-analysis';

const para = (s: string) => `<p>${s}</p>`;
const filler = (n: number, word = 'stone') => Array.from({ length: n }, (_, i) => `${word}${i % 7}`).join(' ');

assert.equal(containsKeyphrase('Kota stones for verandas', 'kota stone veranda'), true);
assert.equal(containsKeyphrase('Kota floor', 'kota stone'), false);
assert.equal(keyphraseCount('Kota stone is hard. Buy kota stone today.', 'kota stone'), 2);
assert.equal(detectLanguage('यह पत्थर बहुत मजबूत है और रसोई के लिए अच्छा है'), 'hindi');
assert.equal(detectLanguage('Granite kitchen ke liye best hai aur marble bhi accha hai'), 'hinglish');
assert.equal(detectLanguage('Granite suits busy kitchens.'), 'english');
assert.ok(titleWidthPx('Granite or Marble for a Kitchen Top? | Stone Expert') < 600);
assert.ok(titleWidthPx('W'.repeat(50)) > 600);
assert.equal(resolveSeoTemplate('%title% %sep% %site%', { title: 'Kota care', site: 'Stone Expert', excerpt: '' }), 'Kota care | Stone Expert');
assert.equal(shortSlug('how-to-choose-the-best-granite-for-a-kitchen-top'), 'how-choose-best-granite-kitchen-top');

// A thin post with no keyphrase: low score, the right checks fail.
const thin = analyzePost({
  title: 'Kota',
  seoTitle: 'Kota',
  metaDescription: '',
  slug: 'kota',
  html: para('Short text.'),
  coverAlt: null,
  hasCover: false,
  focusKeyphrase: '',
  relatedKeyphrases: [],
  siteHost: 'stone.ventaiq.site',
  otherKeyphrases: [],
});
const thinIds = Object.fromEntries(thin.seo.checks.map((c) => [c.id, c.status]));
assert.equal(thinIds.keyphrase_set, 'bad');
assert.equal(thinIds.images, 'bad');
assert.equal(thinIds.internal_links, 'bad');
assert.ok(thin.seo.score < 40, `thin score ${thin.seo.score}`);

// A good post: keyphrase everywhere it should be, links, a photo, 650 words.
const body =
  para('Kota stone is a hard, slip-resistant floor for verandas and parking. ' + filler(40)) +
  '<h2>Why kota stone lasts outdoors</h2>' +
  para('However, it needs sealing once a year. ' + filler(150)) +
  '<figure><img src="https://cdn.test/k.jpg" alt="Polished kota stone veranda"></figure>' +
  '<h2>How to clean it</h2>' +
  para('First, sweep it. Then wash it with mild soap. ' + filler(150)) +
  '<h3>Prices</h3>' +
  para('See our <a href="/products">products</a> and the <a href="https://en.wikipedia.org/wiki/Kota_stone">Kota stone page</a>. Kota stone is our best seller. ' + filler(150)) +
  para('Also, kota stone suits stairs. ' + filler(140));
const good = analyzePost({
  title: 'Kota stone for verandas',
  seoTitle: 'Kota stone for verandas: care and prices | Stone Expert',
  metaDescription: 'Kota stone for verandas and parking: why it lasts outdoors, how to clean and seal it, and what it costs. Ask us on WhatsApp for today’s rate.',
  slug: 'kota-stone-verandas',
  html: body,
  coverAlt: 'Kota stone veranda',
  hasCover: true,
  focusKeyphrase: 'kota stone',
  relatedKeyphrases: ['sealing', 'veranda floor'],
  siteHost: 'stone.ventaiq.site',
  otherKeyphrases: ['granite kitchen top'],
});
const goodIds = Object.fromEntries(good.seo.checks.map((c) => [c.id, c.status]));
for (const id of ['keyphrase_title', 'keyphrase_meta', 'keyphrase_slug', 'keyphrase_intro', 'keyphrase_alt', 'internal_links', 'outbound_links', 'images', 'text_length', 'meta_length', 'keyphrase_used_before']) {
  assert.equal(goodIds[id], 'good', `${id} should be good, is ${goodIds[id]}`);
}
assert.ok(good.seo.score >= 70, `good score ${good.seo.score}`);
assert.equal(good.language, 'english');

// The same keyphrase as another post is flagged.
const dup = analyzePost({ ...{ title: 'x', seoTitle: 'x', metaDescription: '', slug: 'x', html: para('x'), coverAlt: null, hasCover: false, relatedKeyphrases: [], siteHost: null }, focusKeyphrase: 'Granite Kitchen Top', otherKeyphrases: ['granite kitchen top'] });
assert.equal(dup.seo.checks.find((c) => c.id === 'keyphrase_used_before')?.status, 'bad');

// Readability: long sentences and repeated starts are flagged; Hindi skips English-only checks.
const hard = analyzePost({
  ...{ title: 't', seoTitle: 't', metaDescription: '', slug: 't', coverAlt: null, hasCover: false, focusKeyphrase: '', relatedKeyphrases: [], siteHost: null, otherKeyphrases: [] },
  html: para(Array.from({ length: 5 }, () => `We ${filler(30, 'word')}.`).join(' ')),
});
const hardIds = Object.fromEntries(hard.readability.checks.map((c) => [c.id, c.status]));
assert.equal(hardIds.sentence_length, 'bad');
assert.equal(hardIds.consecutive_sentences, 'bad');
const hindi = analyzePost({
  ...{ title: 'रसोई के लिए पत्थर', seoTitle: 'रसोई के लिए पत्थर', metaDescription: '', slug: 'x', coverAlt: null, hasCover: false, focusKeyphrase: '', relatedKeyphrases: [], siteHost: null, otherKeyphrases: [] },
  html: para('यह पत्थर बहुत मजबूत है। यह रसोई के लिए अच्छा है। इसे साल में एक बार सील करें।'),
});
assert.equal(hindi.language, 'hindi');
assert.equal(hindi.readability.checks.some((c) => c.id === 'reading_ease' || c.id === 'passive_voice'), false);

// G12.2: AI answers. An answer-first post with question headings, an FAQ, facts, sources and a
// list scores high; a post that opens with "In this article…" and has none of it scores low.
const base = { seoTitle: 't', metaDescription: '', slug: 't', coverAlt: null, hasCover: false, focusKeyphrase: '', relatedKeyphrases: [], siteHost: 'stone.test', otherKeyphrases: [] };
const answerReady = analyzePost({
  ...base,
  title: 'Granite thickness for a kitchen top',
  html: [
    '<p>A kitchen granite top should be 18–20 mm thick on a full plywood base, or 30 mm when it has no support under it. Thicker slabs cost about 20% more but chip less at the edges and last for decades.</p>',
    '<h2>How thick should a kitchen granite top be?</h2>',
    '<p>For most Indian kitchens 18 mm is enough when the slab sits on a full base. Choose 30 mm for islands and overhangs above 250 mm.</p>',
    '<h2>Which granite lasts longest?</h2>',
    '<p>Dark granites like Absolute Black (density about 2,900 kg per cubic metre) absorb less water than light ones and stain less over 10 years.</p>',
    '<ul><li>Seal once a year</li><li>Wipe spills at once</li></ul>',
    '<p>Source: <a href="https://www.bis.gov.in/standards">BIS standards</a> and <a href="https://naturalstone.example/granite">a stone association</a>.</p>',
    '<h3 data-faq-question="">Does granite need sealing?</h3><div data-faq-answer=""><p>Yes, once a year.</p></div>',
    '<h3 data-faq-question="">Can I cut on granite?</h3><div data-faq-answer=""><p>Use a board; it dulls knives.</p></div>',
    '<h3 data-faq-question="">Is granite heat proof?</h3><div data-faq-answer=""><p>It takes hot pans, but use a stand.</p></div>',
  ].join(''),
  updatedAt: '2026-11-01T00:00:00Z',
  now: Date.parse('2026-11-12T00:00:00Z'),
  hasAuthor: true,
});
const aiIds = Object.fromEntries(answerReady.ai.checks.map((c) => [c.id, c.status]));
for (const id of ['ai_answer_first', 'ai_question_headings', 'ai_direct_answers', 'ai_faq', 'ai_facts', 'ai_sources', 'ai_structure', 'ai_fresh', 'ai_author']) {
  assert.equal(aiIds[id], 'good', `${id} should be good, is ${aiIds[id]}`);
}
assert.equal(answerReady.ai.score, 100);
const notReady = analyzePost({
  ...base,
  title: 'Granite',
  html: para('In this article we will talk about granite and why everyone loves it so much in their homes these days.'),
  updatedAt: '2024-01-01T00:00:00Z',
  now: Date.parse('2026-11-12T00:00:00Z'),
  hasAuthor: false,
});
const notIds = Object.fromEntries(notReady.ai.checks.map((c) => [c.id, c.status]));
for (const id of ['ai_answer_first', 'ai_question_headings', 'ai_faq', 'ai_facts', 'ai_sources', 'ai_structure', 'ai_fresh', 'ai_author']) {
  assert.equal(notIds[id], 'bad', `${id} should be bad, is ${notIds[id]}`);
}
assert.ok(notReady.ai.score <= 10, `not-ready AI score ${notReady.ai.score}`);
// Unknown date or author: those checks are left out, not failed; Hindi question words count.
assert.equal(analyzePost({ ...base, title: 'x', html: para('x') }).ai.checks.some((c) => c.id === 'ai_fresh' || c.id === 'ai_author'), false);
assert.equal(
  analyzePost({ ...base, title: 'x', html: '<h2>मार्बल कितने दिन चलता है</h2><p>x</p><h2>Kya granite garam bartan sehta hai</h2><p>x</p>' }).ai.checks.find((c) => c.id === 'ai_question_headings')?.status,
  'good',
);

console.log('seo-analysis: all checks passed', { thin: thin.seo.score, good: good.seo.score, readability: good.readability.score, ai: answerReady.ai.score });
