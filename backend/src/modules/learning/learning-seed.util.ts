import { DEFAULT_BRAIN_EFFORT, DEFAULT_BRAIN_MODEL } from './contracts.js';

/** The P2 rule-split seed files (scripts/ai-eval/seed/<org>/*.json), as read from disk. */
export interface RuleSplitSeed {
  briefing: { text?: string; version?: number; status?: string };
  handbook: {
    topics?: Array<{ topic?: string; title?: string; body?: string }>;
  };
  businessFacts: {
    facts?: Array<{
      key?: string;
      value?: string;
      needs_owner_check?: boolean;
    }>;
  };
  hardLimits?: { limits?: unknown[] };
}

/**
 * Version 1 of an org's agent from the rule-split seed: briefing, handbook topics and the business facts
 * that need no owner check. Hard limits are not part of the snapshot: they belong to the policy store
 * (P3), which hands its policy version ids over later. Pure (unit-tested); the importer script writes it.
 */
export function buildSeedVersion(seed: RuleSplitSeed) {
  const briefing = String(seed.briefing?.text ?? '').trim();
  if (!briefing) throw new Error('briefing.json has no text');
  const handbook = (seed.handbook?.topics ?? [])
    .filter((t) => t?.topic && t?.body)
    .map((t) => ({
      topic: String(t.topic),
      title: String(t.title ?? t.topic),
      body: String(t.body),
    }));
  const all = seed.businessFacts?.facts ?? [];
  const facts = all
    .filter((f) => f?.key && f?.value && f.needs_owner_check !== true)
    .map((f) => ({ key: String(f.key), value: String(f.value) }));
  return {
    versionNo: 1,
    briefing,
    handbook,
    businessFacts: facts,
    exampleItemIds: [] as string[],
    activeItemIds: [] as string[],
    policyVersionIds: [] as string[],
    model: DEFAULT_BRAIN_MODEL,
    effort: DEFAULT_BRAIN_EFFORT,
    rolloutPercent: 100,
    authorKind: 'system' as const,
    changeSummary: `Version 1 from the rule split seed (briefing v${seed.briefing?.version ?? 1}, ${handbook.length} handbook topics, ${facts.length} facts; ${all.length - facts.length} facts wait for an owner check; ${seed.hardLimits?.limits?.length ?? 0} hard limits go to the policy store)`,
    skippedFacts: all.length - facts.length,
  };
}
