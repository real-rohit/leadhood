/* G11.2: npm run test:links — ranking own pages for selected words, phrases, weak link words. */
import assert from 'node:assert/strict';
import { isGenericAnchor, phrasePattern, rankTargets, targetPhrases } from '../src/lib/blog-links';

const targets = [
  { kind: 'post' as const, title: 'Granite or marble for a kitchen top?', path: '/blog/granite-or-marble', keyphrase: 'granite kitchen top' },
  { kind: 'post' as const, title: 'Kota stone care', path: '/blog/kota', keyphrase: 'kota stone' },
  { kind: 'product' as const, title: 'Black Galaxy Granite', path: '/products' },
  { kind: 'page' as const, title: 'Contact', path: '/contact' },
];
const ranked = rankTargets(targets, 'a granite kitchen top');
assert.deepEqual(ranked.map((t) => t.path), ['/blog/granite-or-marble', '/products']);
assert.equal(rankTargets(targets, 'the and for').length, 0);
// Common words don't pick a page ("about" is not the About page).
assert.equal(rankTargets([...targets, { kind: 'page' as const, title: 'About', path: '/about' }], 'many people ask about').length, 0);

assert.deepEqual(targetPhrases(targets[0]), ['granite kitchen top']);
assert.deepEqual(targetPhrases(targets[1]), ['kota stone', 'Kota stone care']);
assert.deepEqual(targetPhrases(targets[3]), []);

assert.ok(phrasePattern('granite kitchen top').test('A Granite  Kitchen top lasts'));
assert.ok(!phrasePattern('granite kitchen top').test('granite kitchen tops'));
assert.ok(phrasePattern('मार्बल फ़र्श').test('यह मार्बल फ़र्श है'));

assert.ok(isGenericAnchor('Click here'));
assert.ok(isGenericAnchor('read more.'));
assert.ok(!isGenericAnchor('granite price list'));
console.log('blog links: all checks passed');
