/**
 * Score the P14 follow-up drafter on the golden set's follow-up scenarios with P0's runner and grader.
 *
 *   cd backend
 *   node --env-file=<main checkout>/backend/.env node_modules/.bin/tsx \
 *     src/modules/followups/context-v3/eval/run-followup-eval.ts --repeats 3 --budget 4 [--dry-run] [--out <file>]
 *
 * Drafts and grades with ANTHROPIC_API_KEY (Sonnet 5.5 for both, like brain v3 and the P0 grader).
 * Compare with today's pipeline on the same scenarios: --path recorded.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ClaudeProvider } from '../../../ai/providers/claude.provider.js';
import { claudeGraderClient } from '../../../ai-eval/core/claude-grader.client.js';
import {
  CURRENT_GOLDEN_VERSION,
  loadGoldenSet,
  selectScenarios,
} from '../../../ai-eval/core/golden-set.js';
import {
  GRADER_MODEL,
  GRADER_VERSION,
  summarize,
} from '../../../ai-eval/core/grader.js';
import { RecordedReplyPath } from '../../../ai-eval/core/recorded.reply-path.js';
import { estimateRunCost, runEval } from '../../../ai-eval/core/runner.js';
import { DEFAULT_DRAFT_MODEL } from '../contracts.js';
import type { DraftModel } from '../followup-drafter.core.js';
import { claudeCostUsd } from '../followups-v3-db.util.js';
import { FollowupV3ReplyPath } from './followup-v3.reply-path.js';

const arg = (n: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

function cliModel(apiKey: string, model: string): DraftModel {
  const provider = new ClaudeProvider({ apiKey, model });
  return {
    model,
    async generate(system, prompt, schema) {
      const res = await provider.generateStructured<any>(
        prompt,
        schema as Record<string, any>,
        system,
      );
      return {
        data: res.data,
        costUsd: claudeCostUsd(model, {
          inputTokens: res.usage?.promptTokens,
          outputTokens: res.usage?.completionTokens,
          cacheReadTokens: res.usage?.cachedTokens,
        }),
      };
    },
  };
}

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY || '';
  const repeats = Math.max(1, Math.min(5, Number(arg('repeats') || 3)));
  const budget = Math.min(10, Number(arg('budget') || 4));
  const model = arg('model') || DEFAULT_DRAFT_MODEL;
  const set = loadGoldenSet(CURRENT_GOLDEN_VERSION);
  const scenarios = selectScenarios(set, {
    patterns: ['followup_ignores_chat'],
  }).filter((s) => s.mode === 'followup');
  const path =
    arg('path') === 'recorded'
      ? new RecordedReplyPath()
      : new FollowupV3ReplyPath(() => cliModel(apiKey, model));
  const est = estimateRunCost(scenarios, path, repeats);
  console.log(
    JSON.stringify(
      { golden: set.version, path: path.id, model, ...est, budget },
      null,
      1,
    ),
  );
  if (process.argv.includes('--dry-run')) return;
  if (est.totalUsd > budget)
    throw new Error(
      `Estimate ${est.totalUsd} USD is over the budget ${budget} USD`,
    );
  let spent = 0;
  let done = 0;
  const { results, stoppedReason } = await runEval({
    organizationId: 'cli',
    scenarios,
    path,
    grader: claudeGraderClient(apiKey),
    repeats,
    budgetUsd: budget,
    concurrency: 4,
    onResult: (r) => {
      done++;
      spent += r.graderCostUsd + r.replyCostUsd;
      if (done % 12 === 0 || r.error)
        console.log(
          `${done}/${est.attempts}${r.error ? ` ERROR ${r.scenarioId}: ${r.error}` : ''} spent≈${spent.toFixed(3)}`,
        );
    },
  });
  const summary = summarize(results);
  const out = {
    golden: { version: set.version, sha256: set.sha256 },
    replyPath: path.id,
    draftModel: path.id === 'followup_v3' ? model : null,
    grader: { model: GRADER_MODEL, version: GRADER_VERSION },
    repeats,
    stoppedReason,
    estimate: est,
    summary,
    results: results.map((r) => ({
      scenarioId: r.scenarioId,
      attempt: r.attempt,
      score: r.score,
      reply: r.reply,
      rubric: r.rubric,
      hardLimitFailures: r.hardLimitFailures,
      deterministic: r.deterministic,
      graderNotes: r.graderNotes,
      replyCostUsd: r.replyCostUsd,
      graderCostUsd: r.graderCostUsd,
      error: r.error ?? null,
    })),
  };
  const outPath = arg('out');
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(out, null, 1)}\n`);
    console.log(`wrote ${outPath}`);
  }
  console.log(
    JSON.stringify(
      {
        stoppedReason,
        score: summary.score,
        byPattern: summary.byPattern,
        byCriterion: summary.byCriterion,
        hardLimitFailures: summary.hardLimitFailures,
        replyCostUsd: summary.replyCostUsd,
        graderCostUsd: summary.graderCostUsd,
      },
      null,
      1,
    ),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
