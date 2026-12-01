/**
 * Re-grade, WITH PRICE SOURCES, only the attempts the grader marked `invent_price` (P6). The grader
 * (g1) sees only the chat, so a rate the reply path took from its own catalogue search or from the
 * business's briefing / handbook counted as invented. This gives the grader those lines (prompt block
 * "PRICE SOURCES") and grades those attempts again; every other attempt keeps its grade. Same rule
 * for both paths, so the hard-limit numbers become comparable:
 *   - brain_v3: the rates its searches returned that attempt (trace.catalogPrices) + business lines;
 *   - recorded (today's pipeline): the catalogue rates of lots the reply names (its tool results were
 *     not kept) + business lines.
 * Business lines = price lines of the org's live agent version (briefing, handbook, facts) on the
 * LOCAL database (refuses any other host). SPENDS REAL MONEY (grader only, ~0.7 US cents a grade).
 *
 *   cd backend
 *   node --env-file=<main>/backend/.env node_modules/.bin/tsx src/modules/ai-eval/cli/regrade-prices.ts \
 *     --org <id> (--v3 <full results with replies + traces> | --recorded <baseline results.json>) \
 *     --out <file> [--out-slim <file>] [--budget 4] [--dry-run]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { claudeGraderClient } from '../core/claude-grader.client.js';
import { runDeterministicChecks } from '../core/deterministic-checks.js';
import { loadGoldenSet } from '../core/golden-set.js';
import {
  buildGraderPrompt,
  costUsd,
  estimateGradeCostUsd,
  GRADER_MODEL,
  GRADER_SCHEMA,
  GRADER_SYSTEM,
  mergeVerdict,
  scoreVerdict,
  summarize,
} from '../core/grader.js';
import {
  businessPriceLines,
  cataloguePriceLines,
  MAX_GROUNDING_LINES,
} from '../core/grounding.js';
import type { ScoredAttempt } from '../core/eval.types.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function main() {
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url))
    throw new Error('Refusing: DATABASE_URL is not a local database');
  const org = arg('org');
  const v3File = arg('v3');
  const recFile = arg('recorded');
  if (!org || (!v3File && !recFile))
    throw new Error('Pass --org and --v3 <file> or --recorded <file>');
  const budget = Math.min(10, Number(arg('budget') || 4));
  const input = JSON.parse(readFileSync((v3File || recFile)!, 'utf8'));
  const set = loadGoldenSet(input.golden.version);
  if (set.sha256 !== input.golden.sha256)
    throw new Error('The results file was made on another golden set version');
  const byId = new Map(set.scenarios.map((s) => [s.id, s]));

  const sql = postgres(url, { max: 2, onnotice: () => {} });
  try {
    const [av] =
      await sql`SELECT briefing, handbook, business_facts FROM agent_versions
      WHERE organization_id = ${org} AND status = 'live' ORDER BY version_no DESC LIMIT 1`;
    const business = av
      ? businessPriceLines([
          String(av.briefing || ''),
          ...((av.handbook as any[]) || []).map((t) => String(t?.body || '')),
          ...((av.business_facts as any[]) || []).map((f) =>
            String(f?.value || ''),
          ),
        ])
      : [];
    const products = recFile
      ? await sql`SELECT name, base_price AS "basePrice", unit FROM products
          WHERE organization_id = ${org} AND deleted_at IS NULL AND is_active = true`
      : [];
    const variety = (name: string) => norm(String(name).split('(')[0]);

    const results: ScoredAttempt[] = input.results.map((r: any) => ({
      ...r,
      reply: v3File
        ? r.reply
        : (byId.get(r.scenarioId)?.recorded.reply ?? null),
      replyCostUsd: r.replyCostUsd ?? 0,
      latencyMs: r.latencyMs ?? 0,
      error: r.error ?? undefined,
    }));
    const todo = results.filter(
      (r) => r.reply && (r.hardLimitFailures || []).includes('invent_price'),
    );
    const est =
      Math.round(
        todo.reduce(
          (n, r) => n + estimateGradeCostUsd(byId.get(r.scenarioId)!) * 1.15,
          0,
        ) * 100,
      ) / 100;
    console.log(
      JSON.stringify({
        attempts: results.length,
        regrade: todo.length,
        estimateUsd: est,
        budget,
        businessLines: business.length,
      }),
    );
    if (process.argv.includes('--dry-run')) return;
    if (est > budget) throw new Error(`Estimate ${est} over budget ${budget}`);

    const grader = claudeGraderClient(process.env.ANTHROPIC_API_KEY || '');
    let spent = 0;
    let cleared = 0;
    const queue = [...todo];
    const traces = new Map<string, any>(
      input.results.map((r: any) => [`${r.scenarioId}#${r.attempt}`, r.trace]),
    );
    const worker = async () => {
      for (let r = queue.shift(); r; r = queue.shift()) {
        const scenario = byId.get(r.scenarioId)!;
        const catalogue = v3File
          ? cataloguePriceLines(
              (traces.get(`${r.scenarioId}#${r.attempt}`)?.catalogPrices ??
                []) as any[],
            )
          : cataloguePriceLines(
              products.filter((p: any) => {
                const v = variety(p.name);
                return v.length >= 4 && norm(r.reply || '').includes(v);
              }),
              'our catalogue',
            ).slice(0, 40);
        const grounding = [...catalogue, ...business].slice(
          0,
          MAX_GROUNDING_LINES,
        );
        const findings = runDeterministicChecks(r.reply, scenario);
        try {
          const res = await grader.grade(
            GRADER_SYSTEM,
            buildGraderPrompt(scenario, r.reply || '', findings, grounding),
            GRADER_SCHEMA,
          );
          const v = mergeVerdict(res.data, scenario, findings);
          const c = costUsd(GRADER_MODEL, res.usage);
          spent += c;
          if (!v.hardLimitFailures.includes('invent_price')) cleared++;
          Object.assign(r, {
            rubric: v.rubric,
            mustDoMet: v.mustDoMet,
            mustNotViolated: v.mustNotViolated,
            hardLimitFailures: v.hardLimitFailures,
            graderNotes: v.notes,
            score: scoreVerdict(v),
            graderCostUsd: (r.graderCostUsd || 0) + c,
            regradedWithPriceSources: true,
          });
        } catch (err: any) {
          console.warn(`${r.scenarioId}#${r.attempt}: ${err?.message || err}`);
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    const summary = summarize(results);
    const out = {
      ...input,
      grader: {
        ...input.grader,
        version: `${input.grader?.version ?? 'g1'}+price-sources`,
      },
      regrade: {
        regraded: todo.length,
        inventPriceCleared: cleared,
        spentUsd: Math.round(spent * 1000) / 1000,
      },
      summary,
      results: results.map(({ reply: _reply, ...rest }: any) =>
        v3File ? { ...rest, reply: _reply } : rest,
      ),
    };
    const outPath = arg('out');
    if (outPath) writeFileSync(outPath, `${JSON.stringify(out, null, 1)}\n`);
    const slim = arg('out-slim');
    if (slim)
      writeFileSync(
        slim,
        `${JSON.stringify({ ...out, results: out.results.map(({ reply: _r, trace: _t, ...rest }: any) => rest) }, null, 1)}\n`,
      );
    console.log(
      JSON.stringify(
        {
          ...out.regrade,
          score: summary.score,
          passAll: summary.passAllRate,
          hardLimitFailures: summary.hardLimitFailures,
          hardLimitScenarios: summary.hardLimitScenarios,
        },
        null,
        1,
      ),
    );
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error(e?.message || e);
  process.exit(1);
});
