/**
 * Chat brain v3, F5: draft a workspace's new-AI setup on THIS machine from a sources file exported
 * READ-ONLY from prod (scripts/ai-eval/export-setup-sources.sh), and write it as seed files
 * (scripts/ai-eval/seed/<workspace>/) for review. Same generator and checks as the app's
 * "Draft my setup" (setup-generator.util.ts); the model call goes straight to Claude with the local
 * ANTHROPIC_API_KEY. Nothing is written to any database.
 *
 *   cd backend && npx tsx src/scripts/brain-v3-setup-draft.ts --sources <raw.json> --out ../scripts/ai-eval/seed/<slug> \
 *     [--model claude-sonnet-5-5] [--budget 2] [--yes]
 *
 * Without --yes it prints the estimate only. With --yes it SPENDS REAL MONEY (about 25 US cents).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { textCallCostUsd } from '../modules/ai/utils/ai-call-cost.util.js';
import { claudeSectionCaller } from '../modules/ai/brain-v3/setup/brain-v3-setup.service.js';
import {
  estimateSetupCostUsd,
  generateSetupDraft,
  toSeedFiles,
} from '../modules/ai/brain-v3/setup/setup-generator.util.js';
import { buildSourcesBundle } from '../modules/ai/brain-v3/setup/setup-sources.util.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const file = arg('sources');
  const out = arg('out');
  if (!file || !out) throw new Error('Pass --sources <raw.json> --out <seed dir>');
  const model = arg('model') || 'claude-sonnet-5-5';
  const budget = Number(arg('budget') || 2);
  const bundle = buildSourcesBundle(JSON.parse(readFileSync(file, 'utf8')));
  const estimate = estimateSetupCostUsd(bundle);
  console.log(
    JSON.stringify(
      { org: bundle.organizationId, name: bundle.businessName, purpose: bundle.purpose, sources: bundle.stats, rules: bundle.ruleRefs.length, estimateUsd: estimate, budget },
      null,
      1,
    ),
  );
  if (!process.argv.includes('--yes')) {
    console.log('Estimate only. Pass --yes to draft (spends real money).');
    return;
  }
  if (estimate > budget) throw new Error(`Estimate ${estimate} is over the budget ${budget}`);
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set (use --env-file with the main backend/.env)');
  let spent = 0;
  const direct = {
    async callClaudeMessages(_org: string, _op: string, body: Record<string, any>) {
      if (spent > budget) throw new Error('budget reached');
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(240_000),
      });
      const data: any = await res.json();
      if (!res.ok) throw new Error(`Claude ${res.status}: ${data?.error?.message ?? 'error'}`);
      const usage = {
        promptTokens: (data.usage?.input_tokens ?? 0) + (data.usage?.cache_read_input_tokens ?? 0) + (data.usage?.cache_creation_input_tokens ?? 0),
        completionTokens: data.usage?.output_tokens ?? 0,
        cachedTokens: data.usage?.cache_read_input_tokens ?? 0,
      };
      spent += textCallCostUsd('claude', String(data.model || body.model), usage);
      return { data, usage, model: String(data.model || body.model), latencyMs: 0 };
    },
  };
  const draft = await generateSetupDraft(bundle, claudeSectionCaller(direct, bundle.organizationId, model), {
    onSection: (s) => console.log(`drafting ${s}…`),
  });
  const files = toSeedFiles(draft, { slug: bundle.slug });
  mkdirSync(out, { recursive: true });
  for (const [name, body] of Object.entries(files))
    writeFileSync(resolve(out, name), `${JSON.stringify(body, null, 2)}\n`);
  console.log(
    JSON.stringify(
      {
        wrote: Object.keys(files),
        briefingChars: draft.briefing.text.length,
        topics: draft.handbook.length,
        facts: draft.facts.length,
        factsToCheck: draft.facts.filter((f) => f.needsOwnerCheck).length,
        rejectedFacts: draft.rejectedFacts.length,
        limits: draft.limits.length,
        teamContacts: draft.teamContacts.length,
        warnings: draft.warnings,
        costUsd: Math.round(spent * 10000) / 10000,
      },
      null,
      1,
    ),
  );
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
