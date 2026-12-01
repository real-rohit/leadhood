/**
 * Golden-set run from the command line (chat brain v3, P0). Used for the baseline; the web page
 * and MCP start the same core through AiEvalService.
 *
 *   cd backend
 *   node --env-file=<main checkout>/backend/.env node_modules/.bin/tsx src/modules/ai-eval/cli/run-eval.ts \
 *     --path recorded --repeats 3 --budget 12 [--limit 60] [--patterns a,b] [--dry-run] \
 *     [--out ../scripts/ai-eval/results/<file>.json] [--db-org <org uuid>]
 *
 * - The grader key comes from ANTHROPIC_API_KEY. Only the 'recorded' path runs here (the
 *   replay_draft path needs an org's rules, so it runs inside the backend).
 * - --dry-run prints the cost estimate and spends nothing.
 * - --db-org writes the run into `evaluations` / `evaluation_results` of DATABASE_URL under that
 *   org (refuses anything but a local database).
 * - --import <results.json> --db-org <org> loads a results file written by an earlier run into
 *   the database without grading again (spends nothing).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import postgres from 'postgres';
import { claudeGraderClient } from '../core/claude-grader.client.js';
import {
  CURRENT_GOLDEN_VERSION,
  loadGoldenSet,
  selectScenarios,
} from '../core/golden-set.js';
import { GRADER_MODEL, GRADER_VERSION, summarize } from '../core/grader.js';
import { RecordedReplyPath } from '../core/recorded.reply-path.js';
import { estimateRunCost, runEval } from '../core/runner.js';
import type { GoldenPattern, ScoredAttempt } from '../core/eval.types.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function importResults(file: string, org: string) {
  const out = JSON.parse(readFileSync(file, 'utf8'));
  const set = loadGoldenSet(out.golden.version);
  if (set.sha256 !== out.golden.sha256)
    throw new Error(
      'The results file was made on another version of the golden set',
    );
  const byId = new Map(set.scenarios.map((s) => [s.id, s]));
  const results: ScoredAttempt[] = out.results.map((r: any) => ({
    ...r,
    reply: byId.get(r.scenarioId)?.recorded.reply ?? null,
    replyCostUsd: 0,
    latencyMs: 0,
    error: r.error ?? undefined,
  }));
  await writeToDb(org, out, results, Number(arg('cost-per-turn') || 0) || null);
}

async function main() {
  const imp = arg('import');
  if (imp) {
    const org = arg('db-org');
    if (!org) throw new Error('--import needs --db-org');
    return importResults(imp, org);
  }
  const pathId = arg('path') || 'recorded';
  if (pathId !== 'recorded')
    throw new Error(
      'The CLI runs only --path recorded (other paths run in the backend).',
    );
  const repeats = Math.max(1, Math.min(5, Number(arg('repeats') || 3)));
  const budget = Math.min(25, Number(arg('budget') || 10));
  const limit = arg('limit') ? Number(arg('limit')) : undefined;
  const patterns = (arg('patterns') || '')
    .split(',')
    .filter(Boolean) as GoldenPattern[];
  const set = loadGoldenSet(arg('golden') || CURRENT_GOLDEN_VERSION);
  const scenarios = selectScenarios(set, { patterns, limit });
  const path = new RecordedReplyPath();
  const est = estimateRunCost(scenarios, path, repeats);
  console.log(
    JSON.stringify(
      {
        golden: set.version,
        sha: set.sha256.slice(0, 12),
        path: path.id,
        ...est,
        budget,
      },
      null,
      1,
    ),
  );
  if (flag('dry-run')) return;
  if (est.totalUsd > budget)
    throw new Error(
      `Estimate ${est.totalUsd} USD is over the budget ${budget} USD`,
    );

  const grader = claudeGraderClient(process.env.ANTHROPIC_API_KEY || '');
  const startedAt = new Date();
  let done = 0;
  let spent = 0;
  const { results, stoppedReason } = await runEval({
    organizationId: 'cli',
    scenarios,
    path,
    grader,
    repeats,
    budgetUsd: budget,
    concurrency: Number(arg('concurrency') || 4),
    onResult: (r) => {
      done++;
      spent += r.graderCostUsd + r.replyCostUsd;
      if (done % 20 === 0 || r.error) {
        console.log(
          `${done}/${est.attempts} ${r.error ? `ERROR ${r.scenarioId}: ${r.error}` : ''} spent≈${spent.toFixed(3)}`,
        );
      }
    },
  });
  const summary = summarize(results);
  const out = {
    golden: { version: set.version, sha256: set.sha256 },
    replyPath: path.id,
    grader: { model: GRADER_MODEL, version: GRADER_VERSION },
    repeats,
    selection: { patterns, limit: limit ?? null },
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    stoppedReason,
    estimate: est,
    summary,
    results: results.map((r) => ({
      scenarioId: r.scenarioId,
      pattern: r.pattern,
      attempt: r.attempt,
      score: r.score,
      rubric: r.rubric,
      mustDoMet: r.mustDoMet,
      mustNotViolated: r.mustNotViolated,
      hardLimitFailures: r.hardLimitFailures,
      deterministic: r.deterministic,
      graderNotes: r.graderNotes,
      graderCostUsd: Math.round(r.graderCostUsd * 100000) / 100000,
      error: r.error ?? null,
    })),
  };
  const outPath = arg('out');
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(out, null, 1)}\n`);
    console.log(`wrote ${outPath}`);
  }
  const org = arg('db-org');
  if (org)
    await writeToDb(
      org,
      out,
      results,
      Number(arg('cost-per-turn') || 0) || null,
    );
  console.log(JSON.stringify({ stoppedReason, ...summary }, null, 1));
}

async function writeToDb(
  org: string,
  out: any,
  results: ScoredAttempt[],
  costPerTurn: number | null,
) {
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url))
    throw new Error('--db-org writes only to a local database');
  const sql = postgres(url, { max: 1 });
  try {
    await sql.begin(async (tx: any) => {
      await tx`select set_config('app.current_org_id', ${org}, true)`;
      const s = out.summary;
      const [run] = await tx`
        insert into evaluations (organization_id, reply_path, golden_version, golden_sha256, grader_model, grader_version, status,
          repeats, scenario_count, selection, budget_usd, estimated_usd, reply_cost_usd, grader_cost_usd, score, pass_all_rate,
          hard_limit_failures, summary, cost_per_turn_usd, note, started_via, started_at, finished_at)
        values (${org}, ${out.replyPath}, ${out.golden.version}, ${out.golden.sha256}, ${out.grader.model}, ${out.grader.version},
          ${out.stoppedReason === 'done' ? 'done' : 'stopped_budget'}, ${out.repeats}, ${s.scenarios}, ${tx.json(out.selection)},
          ${out.estimate.totalUsd}, ${out.estimate.totalUsd}, ${s.replyCostUsd}, ${s.graderCostUsd}, ${s.score}, ${s.passAllRate},
          ${s.hardLimitFailures}, ${tx.json(s)}, ${costPerTurn}, ${'Baseline: today’s pipeline (recorded replies), run from the CLI'}, 'cli',
          ${out.startedAt}, ${out.finishedAt})
        returning id`;
      for (const r of results) {
        await tx`
          insert into evaluation_results (evaluation_id, organization_id, scenario_id, pattern, attempt, reply, score, rubric,
            must_do_met, must_not_violated, hard_limit_failures, deterministic, grader_notes, skipped, error, reply_cost_usd, grader_cost_usd, latency_ms)
          values (${run.id}, ${org}, ${r.scenarioId}, ${r.pattern}, ${r.attempt}, ${r.reply}, ${r.score}, ${r.rubric ? tx.json(r.rubric) : null},
            ${tx.json(r.mustDoMet)}, ${tx.json(r.mustNotViolated)}, ${tx.json(r.hardLimitFailures)}, ${r.deterministic ? tx.json(r.deterministic) : null},
            ${r.graderNotes || null}, ${r.skipped ?? null}, ${r.error ?? null}, ${r.replyCostUsd}, ${r.graderCostUsd}, ${r.latencyMs})`;
      }
      console.log(
        `wrote run ${run.id} to the local database (${results.length} results)`,
      );
    });
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
