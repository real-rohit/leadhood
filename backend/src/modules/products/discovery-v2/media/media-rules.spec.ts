import type { MediaAttr, MediaCandidate } from './contracts.js';
import { isDiscoveryV2On, toPhotoDiscoveryInput } from './contracts.js';
import {
  DEFAULT_DISCOVERY_MEDIA,
  kindDescriptionsFor,
  mergeDiscoveryMediaSettings,
  resolveDiscoveryMediaSettings,
} from './media-settings.util.js';
import {
  buildWording,
  compareAttributes,
  decideVerdict,
  GENERIC_DIFFERENCE,
  sortCandidates,
  type LotFact,
} from './media-verdict.util.js';
import {
  mergeMediaFragment,
  statedViolation,
} from './requirement-merge.util.js';
import { blocksSearch, pickKind } from './photo-kind.classifiers.js';

const attr = (
  key: string,
  value: MediaAttr['value'],
  confidence = 0.9,
): MediaAttr => ({
  key,
  label: key.replace('_', ' '),
  value,
  confidence,
  source: 'photo',
});
const fact = (
  key: string,
  value: LotFact['value'],
  isFilter = true,
  confidence = 1,
): LotFact => ({
  key,
  label: key.replace('_', ' '),
  value,
  confidence,
  isFilter,
});
const cand = (
  name: string,
  verdict: MediaCandidate['verdict'],
  differences: MediaCandidate['differences'] = [],
): MediaCandidate => ({
  productId: name,
  name,
  verdict,
  confidence: 0.8,
  differences,
  evidence: {
    vectorDistance: 0.2,
    closestKind: 'image',
    photosCompared: 3,
    attributeAgreement: 1,
    modelVerdict: verdict,
    verdictBy: 'decision',
  },
});

describe('verdict rules', () => {
  it('compares read attributes with the lot card: agreement, differences and hard conflicts', () => {
    const r = compareAttributes(
      [
        attr('base_colour', 'white'),
        attr('vein_style', 'linear'),
        attr('tone', 'warm', 0.5),
      ],
      [
        fact('base_colour', 'beige'),
        fact('vein_style', 'linear'),
        fact('tone', 'cool', false),
      ],
    );
    expect(r.agreement).toBeCloseTo(1 / 3, 2);
    expect(r.differences.map((d) => d.key)).toEqual(['base_colour', 'tone']);
    expect(r.conflicts.map((d) => d.key)).toEqual(['base_colour']); // tone is not a filter and was a guess
  });

  it('a confident colour conflict caps "same" at similar, with the difference named', () => {
    const v = decideVerdict({
      model: { verdict: 'same', probabilities: { same: 0.9 }, by: 'decision' },
      attributes: compareAttributes(
        [attr('base_colour', 'white')],
        [fact('base_colour', 'beige')],
      ),
      vectorDistance: 0.1,
    });
    expect(v.verdict).toBe('similar');
    expect(v.differences[0]).toMatchObject({
      key: 'base_colour',
      lot: 'beige',
      photo: 'white',
    });
  });

  it('a weak model answer steps down one level; different stays different', () => {
    const none = compareAttributes([], []);
    expect(
      decideVerdict({
        model: {
          verdict: 'same',
          probabilities: { same: 0.4 },
          by: 'decision',
        },
        attributes: none,
        vectorDistance: 0.1,
      }).verdict,
    ).toBe('very_similar');
    expect(
      decideVerdict({
        model: {
          verdict: 'different',
          probabilities: { different: 0.3 },
          by: 'decision',
        },
        attributes: none,
        vectorDistance: 0.1,
      }).verdict,
    ).toBe('different');
  });

  it('without a model answer the vector alone never allows a claim', () => {
    const none = compareAttributes([], []);
    expect(
      decideVerdict({ model: null, attributes: none, vectorDistance: 0.05 })
        .verdict,
    ).toBe('similar');
    expect(
      decideVerdict({ model: null, attributes: none, vectorDistance: 0.6 })
        .verdict,
    ).toBe('different');
  });

  it('similar always carries at least one difference', () => {
    const v = decideVerdict({
      model: {
        verdict: 'similar',
        probabilities: { similar: 0.8 },
        by: 'decision',
      },
      attributes: compareAttributes([], []),
      vectorDistance: 0.2,
    });
    expect(v.differences).toEqual([GENERIC_DIFFERENCE]);
  });
});

describe('wording rules', () => {
  it('"we have this" only for same (agreed with D3); very similar is offered with its difference', () => {
    const close = buildWording([
      cand('A', 'very_similar', [
        { key: 'look', label: 'Look', photo: null, lot: 'darker base' },
      ]),
    ]);
    expect(close.mayClaimHave).toBe(false);
    expect(close.hint).toMatch(/very close: A \(darker base\)/);
    expect(buildWording([cand('A', 'same')]).mayClaimHave).toBe(true);
    const sim = buildWording([
      cand('B', 'similar', [
        {
          key: 'base_colour',
          label: 'Base colour',
          photo: 'white',
          lot: 'beige',
        },
      ]),
    ]);
    expect(sim.mayClaimHave).toBe(false);
    expect(sim.hint).toMatch(/do not have the exact/i);
    expect(sim.hint).toMatch(/base colour is beige/i);
    expect(sim.hint).toMatch(/never call them the same/i);
    const none = buildWording([cand('C', 'different')]);
    expect(none.mayClaimHave).toBe(false);
    expect(none.hint).toMatch(/nothing in stock/i);
  });

  it('a claim names the others as only similar, with their difference', () => {
    const w = buildWording([
      cand('A', 'same'),
      cand('B', 'similar', [GENERIC_DIFFERENCE]),
    ]);
    expect(w.hint).toMatch(/matches A/);
    expect(w.hint).toMatch(/not the same.*similar look: B \(differs in detail/);
  });

  it('sorts claimable first, then similar, then different', () => {
    const s = sortCandidates([
      cand('D', 'different'),
      cand('S', 'similar'),
      cand('V', 'very_similar'),
      cand('X', 'same'),
    ]);
    expect(s.map((c) => c.name)).toEqual(['X', 'V', 'S', 'D']);
  });
});

describe('photo never overrides what the customer said', () => {
  const stated = {
    values: [
      { key: 'base_colour', value: 'white', standing: 'said' as const },
      { key: 'vein_style', value: 'cloudy', standing: 'inferred' as const },
    ],
    priceMax: 200,
  };

  it('keeps stated values and the budget; fills only new keys; refines a guess when sure', () => {
    const m = mergeMediaFragment(stated, {
      attrs: [
        attr('base_colour', 'beige', 0.99),
        attr('vein_style', 'linear', 0.9),
        attr('lightness', 'light', 0.8),
      ],
    });
    expect(m.priceMax).toBe(200);
    expect(m.values.find((v) => v.key === 'base_colour')).toMatchObject({
      value: 'white',
      standing: 'said',
    });
    expect(m.values.find((v) => v.key === 'vein_style')).toMatchObject({
      value: 'linear',
      standing: 'inferred',
    });
    expect(m.values.find((v) => v.key === 'lightness')).toMatchObject({
      value: 'light',
      standing: 'inferred',
    });
    expect(stated.values[1].value).toBe('cloudy'); // input not mutated
  });

  it('a doubtful photo value does not replace a guess', () => {
    const m = mergeMediaFragment(stated, {
      attrs: [attr('vein_style', 'linear', 0.6)],
    });
    expect(m.values.find((v) => v.key === 'vein_style')!.value).toBe('cloudy');
  });

  it('a lot that breaks a stated colour or budget is a violation; unknown facts are not', () => {
    expect(
      statedViolation(stated, {
        facts: [fact('base_colour', 'beige')],
        price: 150,
      }),
    ).toMatch(/customer asked for white/);
    expect(
      statedViolation(stated, {
        facts: [fact('base_colour', 'white')],
        price: 250,
      }),
    ).toMatch(/above the stated budget 200/);
    expect(
      statedViolation(stated, {
        facts: [fact('base_colour', ['white', 'grey'])],
        price: 150,
      }),
    ).toBeNull();
    expect(statedViolation(stated, { facts: [], price: null })).toBeNull();
    // an inferred value never excludes
    expect(
      statedViolation(stated, {
        facts: [fact('vein_style', 'linear')],
        price: 100,
      }),
    ).toBeNull();
  });
});

describe('photo kind gating', () => {
  it('only a confident not_product stops the search', () => {
    expect(
      blocksSearch(
        { kind: 'not_product', confidence: 0.8, by: 'decision', ms: 1 },
        0.55,
      ),
    ).toBe(true);
    expect(
      blocksSearch(
        { kind: 'not_product', confidence: 0.4, by: 'decision', ms: 1 },
        0.55,
      ),
    ).toBe(false);
    expect(
      blocksSearch(
        { kind: 'screenshot', confidence: 0.99, by: 'decision', ms: 1 },
        0.55,
      ),
    ).toBe(false);
  });

  it('picks the highest probability', () => {
    expect(pickKind({ close_up: 0.2, not_product: 0.7, in_use: 0.1 })).toEqual({
      kind: 'not_product',
      confidence: 0.7,
    });
    expect(pickKind({}, 'in_use')).toEqual({ kind: 'in_use', confidence: 0.5 });
  });
});

describe('settings', () => {
  it('defaults are off; values are clamped; a patch changes only given keys', () => {
    expect(resolveDiscoveryMediaSettings(undefined)).toEqual(
      DEFAULT_DISCOVERY_MEDIA,
    );
    expect(DEFAULT_DISCOVERY_MEDIA.enabled).toBe(false);
    const s = resolveDiscoveryMediaSettings({
      candidates: 99,
      photosPerCandidate: 0,
      verdictBy: 'x',
      visionModel: 'gpt-5',
      kindPreset: 'natural_stone',
    });
    expect(s).toMatchObject({
      candidates: 20,
      photosPerCandidate: 1,
      verdictBy: 'decision',
      visionModel: '',
      kindPreset: 'natural_stone',
    });
    const m = mergeDiscoveryMediaSettings(
      { enabled: true, candidates: 7 },
      { photosPerCandidate: 4, candidates: undefined },
    );
    expect(m).toMatchObject({
      enabled: true,
      candidates: 7,
      photosPerCandidate: 4,
    });
  });

  it('own kind words replace the preset words; an empty one goes back to the preset', () => {
    const own = mergeDiscoveryMediaSettings(
      {},
      { kindDescriptions: { close_up: 'A close view of one shoe' } },
    );
    expect(kindDescriptionsFor(own).close_up).toBe('A close view of one shoe');
    const back = mergeDiscoveryMediaSettings(own, {
      kindDescriptions: { close_up: '' },
    });
    expect(kindDescriptionsFor(back).close_up).toMatch(
      /close view of one product/,
    );
  });

  it('engine v2 counts as on only with discoveryV2.enabled === true', () => {
    expect(isDiscoveryV2On({ discoveryV2: { enabled: true } })).toBe(true);
    expect(isDiscoveryV2On({ discoveryV2: { enabled: 'yes' } })).toBe(false);
    expect(isDiscoveryV2On(null)).toBe(false);
  });
});

describe('D3 photo input mapping', () => {
  it('maps kind, scores, attributes and verdicts; an unsearched photo gives no scores', async () => {
    const base = {
      kind: {
        kind: 'close_up' as const,
        confidence: 0.9,
        by: 'decision' as const,
        ms: 1,
      },
      searched: true,
      cropped: false,
      fragment: { attrs: [attr('base_colour', 'white')] },
      candidates: [cand('L1', 'same')],
      excludedByStated: [],
      wording: { mayClaimHave: true, hint: '' },
      timings: {
        loadMs: 0,
        kindMs: 0,
        readMs: 0,
        embedMs: 0,
        searchMs: 0,
        verdictMs: 0,
        totalMs: 0,
      },
      costUsd: 0,
    };
    expect(toPhotoDiscoveryInput(base)).toEqual({
      kind: 'product_closeup',
      productScores: [{ productId: 'L1', similarity: 0.8 }],
      attributes: { base_colour: 'white' },
      evidence: { L1: 'same' },
    });
    const np = toPhotoDiscoveryInput({
      ...base,
      searched: false,
      kind: { ...base.kind, kind: 'not_product' },
    });
    expect(np).toMatchObject({
      kind: 'not_product',
      productScores: [],
      evidence: {},
    });
  });
});

describe('attributes read as decision questions', () => {
  it('asks select / multi attributes with an unknown option and keeps only sure answers', async () => {
    const { attributeQuestions, parseAttributeAnswers } = jest.requireActual(
      './media-attr-questions.util.js',
    );
    const defs = [
      {
        key: 'base_colour',
        label: 'Base colour',
        type: 'select',
        allowedValues: ['white', 'beige'],
        visionHint: null,
      },
      {
        key: 'vein_colour',
        label: 'Vein colour',
        type: 'multi',
        allowedValues: ['gold', 'grey'],
        visionHint: null,
      },
      { key: 'notes', label: 'Notes', type: 'text', allowedValues: [] },
    ] as any;
    const q = attributeQuestions(defs);
    expect(Object.keys(q)).toEqual(['attr_base_colour', 'attr_vein_colour']);
    expect(Object.keys(q.attr_base_colour.criteria)).toEqual([
      'white',
      'beige',
      'unknown',
    ]);
    const attrs = parseAttributeAnswers(defs, {
      attr_base_colour: {
        type: 'choice',
        choice: 'white',
        probabilities: { white: 0.8 },
      },
      attr_vein_colour: {
        type: 'choice',
        choice: 'gold',
        probabilities: { gold: 0.3 },
      },
    });
    expect(attrs).toEqual([
      {
        key: 'base_colour',
        label: 'Base colour',
        value: 'white',
        confidence: 0.8,
        source: 'photo',
      },
    ]);
    expect(
      parseAttributeAnswers(defs, {
        attr_base_colour: {
          type: 'choice',
          choice: 'unknown',
          probabilities: { unknown: 0.9 },
        },
      }),
    ).toEqual([]);
  });
});

describe('ranking inside a verdict level', () => {
  it('a similar lot that agrees with the photo attributes comes before one that conflicts', () => {
    const a = {
      ...cand('Conflict', 'similar'),
      confidence: 0.9,
      evidence: { ...cand('x', 'similar').evidence, attributeAgreement: 0 },
    };
    const b = {
      ...cand('Agrees', 'similar'),
      confidence: 0.6,
      evidence: { ...cand('y', 'similar').evidence, attributeAgreement: 1 },
    };
    expect(sortCandidates([a, b]).map((c) => c.name)).toEqual([
      'Agrees',
      'Conflict',
    ]);
  });
});

describe('very similar is never presented as the same', () => {
  it('very similar always carries a difference', () => {
    const v = decideVerdict({
      model: {
        verdict: 'very_similar',
        probabilities: { very_similar: 0.8 },
        by: 'decision',
      },
      attributes: compareAttributes([], []),
      vectorDistance: 0.1,
    });
    expect(v.verdict).toBe('very_similar');
    expect(v.differences).toEqual([GENERIC_DIFFERENCE]);
  });
});
