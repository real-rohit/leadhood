import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LEARNING_DEFAULTS, resolveLearningSettings } from './contracts.js';
import { normalizeUnderstood } from './learning-classifier.service.js';
import { mapLegacyReview } from './learning-legacy.service.js';
import {
  AUTHORITY,
  approvedItemAuthority,
  authorityFor,
  canDecide,
  capCheck,
  learningSignature,
  matchesSituation,
  pickServedVersion,
  rankItems,
  resolveConflict,
  riskTierFor,
  rolloutBucket,
  triggersOverlap,
} from './learning-rules.util.js';
import { buildSeedVersion } from './learning-seed.util.js';
import { evaluationPassed } from './learning-candidates.service.js';

const OWNER = { kind: 'owner' as const, userId: 'u-owner', role: 'owner' };
const ADMIN = { kind: 'staff' as const, userId: 'u-admin', role: 'admin' };
const AGENT = { kind: 'staff' as const, userId: 'u-agent', role: 'agent' };
const AI = { kind: 'ai' as const, userId: 'u-owner', role: 'owner' };

describe('conflict order (§4)', () => {
  const at = (d: string) => new Date(d);
  it('higher authority wins in both directions', () => {
    expect(
      resolveConflict(
        { id: 'n', authority: AUTHORITY.policy, createdAt: at('2026-01-01') },
        {
          id: 'e',
          authority: AUTHORITY.ownerInstruction,
          createdAt: at('2026-02-01'),
        },
      ),
    ).toBe('new_wins');
    expect(
      resolveConflict(
        {
          id: 'n',
          authority: AUTHORITY.aiInferred,
          createdAt: at('2026-03-01'),
        },
        { id: 'e', authority: AUTHORITY.playbook, createdAt: at('2026-01-01') },
      ),
    ).toBe('existing_wins');
  });

  it('inside a level, a narrower scope coexists with a wider one', () => {
    expect(
      resolveConflict(
        {
          id: 'n',
          authority: 4,
          when: { customerType: 'builder' },
          createdAt: at('2026-01-01'),
        },
        { id: 'e', authority: 4, when: {}, createdAt: at('2026-02-01') },
      ),
    ).toBe('coexist_narrower');
  });

  it('explicit supersedes beats age', () => {
    expect(
      resolveConflict(
        {
          id: 'n',
          authority: 4,
          supersedesId: 'e',
          createdAt: at('2026-01-01'),
        },
        { id: 'e', authority: 4, createdAt: at('2026-02-01') },
      ),
    ).toBe('new_wins');
  });

  it('same level from authorized people opens a question (older stays)', () => {
    expect(
      resolveConflict(
        {
          id: 'n',
          authority: AUTHORITY.ownerInstruction,
          createdAt: at('2026-03-01'),
        },
        {
          id: 'e',
          authority: AUTHORITY.ownerInstruction,
          createdAt: at('2026-01-01'),
        },
      ),
    ).toBe('open_question');
    // ...but the owner explicitly replacing their own item is decided.
    expect(
      resolveConflict(
        {
          id: 'n',
          authority: AUTHORITY.ownerInstruction,
          supersedesId: 'e',
          createdAt: at('2026-03-01'),
        },
        {
          id: 'e',
          authority: AUTHORITY.ownerInstruction,
          createdAt: at('2026-01-01'),
        },
      ),
    ).toBe('new_wins');
  });

  it('otherwise newer wins', () => {
    expect(
      resolveConflict(
        { id: 'n', authority: 4, createdAt: at('2026-03-01') },
        { id: 'e', authority: 4, createdAt: at('2026-01-01') },
      ),
    ).toBe('new_wins');
    expect(
      resolveConflict(
        { id: 'n', authority: 4, createdAt: at('2026-01-01') },
        { id: 'e', authority: 4, createdAt: at('2026-03-01') },
      ),
    ).toBe('existing_wins');
  });

  it("the brief's example: a rep's 5% vs the owner's no-discount policy", () => {
    // The rep's instruction has playbook level; the owner's limit is policy level.
    const rep = authorityFor({
      learningClass: 'approach',
      source: 'owner_instruction',
      proposerKind: 'staff',
      proposerRole: 'agent',
    });
    expect(rep).toBe(AUTHORITY.playbook);
    expect(
      resolveConflict(
        { id: 'n', authority: rep, createdAt: new Date() },
        { id: 'e', authority: AUTHORITY.policy, createdAt: at('2026-01-01') },
      ),
    ).toBe('existing_wins');
  });
});

describe('authority and tiers', () => {
  it('authority by who gave it', () => {
    expect(
      authorityFor({
        learningClass: 'policy',
        source: 'owner_instruction',
        proposerKind: 'owner',
        proposerRole: 'owner',
      }),
    ).toBe(2);
    expect(
      authorityFor({
        learningClass: 'style',
        source: 'owner_instruction',
        proposerKind: 'staff',
        proposerRole: 'admin',
      }),
    ).toBe(3);
    expect(
      authorityFor({
        learningClass: 'style',
        source: 'ai_inferred',
        proposerKind: 'ai',
      }),
    ).toBe(5);
    expect(
      authorityFor({
        learningClass: 'style',
        source: 'coaching',
        proposerKind: 'ai',
      }),
    ).toBe(5);
    expect(
      authorityFor({
        learningClass: 'style',
        source: 'owner_instruction',
        proposerKind: 'customer',
      }),
    ).toBe(6);
  });

  it('an approved AI finding becomes playbook level; owner supersede speaks as owner', () => {
    expect(approvedItemAuthority(5, { deciderRole: 'owner' })).toBe(4);
    expect(
      approvedItemAuthority(5, {
        deciderRole: 'owner',
        explicitSupersede: true,
      }),
    ).toBe(3);
    expect(
      approvedItemAuthority(5, {
        deciderRole: 'agent',
        explicitSupersede: true,
      }),
    ).toBe(4);
  });

  it('risk tier from class and kind; a hint can only raise it', () => {
    expect(riskTierFor({ learningClass: 'style', kind: 'style' })).toBe(1);
    expect(
      riskTierFor({ learningClass: 'approach', kind: 'objection_move' }),
    ).toBe(2);
    expect(
      riskTierFor({ learningClass: 'approach', kind: 'example_chat' }),
    ).toBe(2);
    expect(riskTierFor({ learningClass: 'policy' })).toBe(3);
    expect(riskTierFor({ learningClass: 'style', claim: true })).toBe(3);
    expect(
      riskTierFor({ learningClass: 'style', kind: 'style', tierHint: 3 }),
    ).toBe(3);
    expect(riskTierFor({ learningClass: 'policy', tierHint: 1 })).toBe(3);
  });
});

describe('who may decide (tier gating, proposer cannot approve)', () => {
  const S = LEARNING_DEFAULTS;
  const cand = (over: Partial<Parameters<typeof canDecide>[1]> = {}) => ({
    riskTier: 1,
    learningClass: 'style' as const,
    proposerKind: 'ai' as const,
    proposerId: null,
    ...over,
  });
  it('an AI never decides, even with an owner key', () => {
    expect(canDecide(S, cand(), AI).ok).toBe(false);
  });
  it('a person cannot approve their own proposal (owner exempt; facts by owner/admin exempt)', () => {
    expect(
      canDecide(
        S,
        cand({ proposerKind: 'staff', proposerId: 'u-admin' }),
        ADMIN,
      ).ok,
    ).toBe(false);
    expect(
      canDecide(
        S,
        cand({ proposerKind: 'owner', proposerId: 'u-owner' }),
        OWNER,
      ).ok,
    ).toBe(true);
    expect(
      canDecide(
        S,
        cand({
          learningClass: 'fact',
          riskTier: 2,
          proposerKind: 'staff',
          proposerId: 'u-admin',
        }),
        ADMIN,
      ).ok,
    ).toBe(true);
  });
  it('tier 1: owner or admin, not an agent', () => {
    expect(canDecide(S, cand(), ADMIN).ok).toBe(true);
    expect(canDecide(S, cand(), AGENT).ok).toBe(false);
  });
  it('tier 2: owner only by default; owner_admin lets admins', () => {
    const c = cand({ riskTier: 2, learningClass: 'approach' });
    expect(canDecide(S, c, ADMIN).ok).toBe(false);
    expect(canDecide(S, c, OWNER).ok).toBe(true);
    expect(
      canDecide({ ...S, tier2Approvers: 'owner_admin' }, c, ADMIN).ok,
    ).toBe(true);
  });
  it('tier 3 and policy: owner only; a claim needs evidence', () => {
    expect(
      canDecide(
        { ...S, tier2Approvers: 'owner_admin' },
        cand({ riskTier: 3, learningClass: 'policy' }),
        ADMIN,
      ).ok,
    ).toBe(false);
    expect(
      canDecide(S, cand({ riskTier: 3, learningClass: 'policy' }), OWNER).ok,
    ).toBe(true);
    expect(
      canDecide(S, cand({ riskTier: 3, claim: true, evidenceCount: 0 }), OWNER)
        .ok,
    ).toBe(false);
    expect(
      canDecide(S, cand({ riskTier: 3, claim: true, evidenceCount: 1 }), OWNER)
        .ok,
    ).toBe(true);
  });
});

describe('signature, triggers, cap, rollout', () => {
  it('signature ignores case, punctuation and spacing but not the trigger', () => {
    const a = learningSignature({
      learningClass: 'style',
      kind: 'style',
      doText: 'Do NOT say "sir"; use the name.',
    });
    const b = learningSignature({
      learningClass: 'style',
      kind: 'style',
      doText: 'do not say sir use the name',
    });
    const c = learningSignature({
      learningClass: 'style',
      kind: 'style',
      when: { channel: 'instagram' },
      doText: 'do not say sir use the name',
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('trigger overlap and situation match (empty = any)', () => {
    expect(
      triggersOverlap(
        { customerType: 'Builder' },
        { customerType: 'builder', stage: 'new' },
      ),
    ).toBe(true);
    expect(
      triggersOverlap(
        { customerType: 'builder' },
        { customerType: 'home_buyer' },
      ),
    ).toBe(false);
    expect(
      matchesSituation(
        { objection: 'price' },
        { objection: 'PRICE', stage: 'x' },
      ),
    ).toBe(true);
    expect(matchesSituation({ objection: 'price' }, { stage: 'x' })).toBe(
      false,
    );
    expect(matchesSituation({}, {})).toBe(true);
  });

  it('ranking: authority, then narrower, then helped minus hurt', () => {
    const r = rankItems([
      { id: 'wide', authority: 4, when: {} },
      { id: 'narrow', authority: 4, when: { stage: 'a' } },
      { id: 'owner', authority: 3, when: {} },
    ]);
    expect(r.map((x) => x.id)).toEqual(['owner', 'narrow', 'wide']);
  });

  it('cap: retire one to add one', () => {
    expect(capCheck({ activeCount: 40, cap: 40, adds: 1, removes: 0 }).ok).toBe(
      false,
    );
    expect(capCheck({ activeCount: 40, cap: 40, adds: 1, removes: 1 }).ok).toBe(
      true,
    );
    expect(capCheck({ activeCount: 39, cap: 40, adds: 1, removes: 0 }).ok).toBe(
      true,
    );
  });

  it('rollout bucket is stable and the share is about right', () => {
    expect(rolloutBucket('abc')).toBe(rolloutBucket('abc'));
    let live = 0;
    for (let i = 0; i < 2000; i++)
      if (
        pickServedVersion(
          { rolloutPercent: 10, fallbackVersionId: 'f' },
          `c-${i}`,
        ) === 'live'
      )
        live++;
    expect(live).toBeGreaterThan(120);
    expect(live).toBeLessThan(290);
    expect(
      pickServedVersion({ rolloutPercent: 100, fallbackVersionId: 'f' }, 'c'),
    ).toBe('live');
    expect(
      pickServedVersion({ rolloutPercent: 10, fallbackVersionId: 'f' }, null),
    ).toBe('fallback');
  });
});

describe('settings, classifier output, legacy mapping, seed', () => {
  it('settings defaults are the safe answers', () => {
    expect(resolveLearningSettings(undefined)).toEqual({
      tier2Approvers: 'owner',
      tier1AutoApply: false,
      playbookCap: 40,
      crossBusinessLearning: false,
    });
    expect(
      resolveLearningSettings({
        playbookCap: 9999,
        crossBusinessLearning: true,
      }).playbookCap,
    ).toBe(200);
    expect(
      resolveLearningSettings({ crossBusinessLearning: true })
        .crossBusinessLearning,
    ).toBe(false);
  });

  it('classifier output is cleaned: unknown class, foreign ids dropped', () => {
    const u = normalizeUnderstood(
      {
        learningClass: 'magic' as any,
        doText: '',
        conflictsWith: ['x', 'y'],
        summary: '',
      },
      { inputKind: 'instruction', text: 'Use the name' },
      new Set(['y']),
    );
    expect(u.learningClass).toBe('approach');
    expect(u.doText).toBe('Use the name');
    expect(u.conflictsWith).toEqual(['y']);
    expect(
      normalizeUnderstood(
        { learningClass: 'style' },
        { inputKind: 'example_chat', text: 't' },
      ).kind,
    ).toBe('example_chat');
  });

  it('maps old reviews by status and type', () => {
    const tone = mapLegacyReview({
      id: 'r1',
      status: 'rejected',
      proposedRule: JSON.stringify({
        ruleType: 'behavior_rule',
        category: 'Tone',
        ruleName: 'No sir',
        proposedRule: 'Never say sir',
      }),
    });
    expect(tone.historicalStatus).toBe('rejected');
    expect(tone.understood.learningClass).toBe('style');
    const price = mapLegacyReview({
      id: 'r2',
      status: 'pending',
      proposedRule: JSON.stringify({
        ruleType: 'negotiation_rule',
        proposedRule: 'Max 5%',
      }),
    });
    expect(price.historicalStatus).toBeNull();
    expect(price.understood.learningClass).toBe('policy');
    const plain = mapLegacyReview({
      id: 'r3',
      status: 'approved',
      proposedRule: 'Ask the city first',
    });
    expect(plain.understood.doText).toBe('Ask the city first');
  });

  it('seed: version 1 from the rule split files', () => {
    const v = buildSeedVersion({
      briefing: { text: 'You are Palak.', version: 1 },
      handbook: {
        topics: [
          { topic: 'freight', title: 'Freight', body: 'Ex-factory.' },
          { topic: 'x' },
        ],
      },
      businessFacts: {
        facts: [
          { key: 'a', value: '1' },
          { key: 'b', value: '2', needs_owner_check: true },
        ],
      },
      hardLimits: { limits: [{}, {}] },
    });
    expect(v.versionNo).toBe(1);
    expect(v.handbook).toHaveLength(1);
    expect(v.businessFacts).toEqual([{ key: 'a', value: '1' }]);
    expect(v.skippedFacts).toBe(1);
    expect(v.model).toBe('claude-sonnet-5-5');
    expect(() =>
      buildSeedVersion({ briefing: {}, handbook: {}, businessFacts: {} }),
    ).toThrow();
  });
});

describe('refusal texts', () => {
  it('every canDecide reason has a literal throw (translatable)', () => {
    const svc = readFileSync(
      join(__dirname, 'learning-candidates.service.ts'),
      'utf8',
    );
    const rules = readFileSync(
      join(__dirname, 'learning-rules.util.ts'),
      'utf8',
    );
    const reasons = [...rules.matchAll(/reason:\s*(?:\n\s*)?'([^']+)'/g)].map(
      (m) => m[1],
    );
    const tern = [
      ...rules.matchAll(/\? '([^']+)'\s*\n\s*: '([^']+)'/g),
    ].flatMap((m) => [m[1], m[2]]);
    for (const r of [...reasons, ...tern].filter(
      (r) =>
        r.startsWith('Only') ||
        r.startsWith('You') ||
        r.startsWith('A product'),
    ))
      expect(svc).toContain(`'${r}'`);
  });
});

describe('evaluation gate', () => {
  it('needs a finished run, zero hard-limit failures, a score not below the live one', () => {
    expect(
      evaluationPassed({ status: 'done', score: 80, hardLimitFailures: 0 }),
    ).toBe(true);
    expect(
      evaluationPassed({ status: 'running', score: 80, hardLimitFailures: 0 }),
    ).toBe(false);
    expect(
      evaluationPassed({ status: 'done', score: 99, hardLimitFailures: 1 }),
    ).toBe(false);
    expect(
      evaluationPassed({ status: 'done', score: null, hardLimitFailures: 0 }),
    ).toBe(false);
    expect(
      evaluationPassed({
        status: 'done',
        score: 70,
        hardLimitFailures: 0,
        liveScore: 75,
      }),
    ).toBe(false);
    expect(
      evaluationPassed({
        status: 'done',
        score: 75,
        hardLimitFailures: 0,
        liveScore: 75,
      }),
    ).toBe(true);
  });
});
