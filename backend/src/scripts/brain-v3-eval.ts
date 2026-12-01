/**
 * Chat brain v3 (P4) on the P0 golden set: v3 drafts every scenario (Claude Sonnet 5.5, this org's
 * catalogue and handbook on the LOCAL database), P0's grader scores them, results go to a file in
 * the same shape as the baseline. SPENDS REAL MONEY (stops at --budget, default 10, max 25 USD).
 *
 *   cd backend && npx tsc -p tsconfig.json --outDir ./dist-tmp   (tsx cannot boot the whole app)
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-eval.js \
 *     --org <org id> [--seed-dir ../scripts/ai-eval/seed/stone-expert] [--repeats 3] [--budget 10]
 *     [--limit 60] [--patterns a,b] [--ids id1,id2] [--concurrency 4] [--dry-run]
 *     [--out <full file with replies and traces, keep outside the repo>]
 *     [--out-slim ../scripts/ai-eval/results/<file>.json  (scores + v3 numbers, no reply text)]
 *
 * --seed-dir: score the P2 briefing / handbook files instead of the org's saved v3 config.
 * Nothing is sent, no lead is written; the only rows written are ai_usage_logs (ai_eval_draft).
 */
import './lib/backfill-env.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { and, eq, gte, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import { aiUsageLogs } from '../core/database/schema/index.js';
import { claudeGraderClient } from '../modules/ai-eval/core/claude-grader.client.js';
import {
  CURRENT_GOLDEN_VERSION,
  loadGoldenSet,
  selectScenarios,
} from '../modules/ai-eval/core/golden-set.js';
import {
  GRADER_MODEL,
  GRADER_VERSION,
  summarize,
} from '../modules/ai-eval/core/grader.js';
import { estimateRunCost, runEval } from '../modules/ai-eval/core/runner.js';
import { BrainV3Service } from '../modules/ai/brain-v3/brain-v3.service.js';
import { BrainV3EvalReplyPath } from '../modules/ai/brain-v3/brain-v3.eval-path.js';
import { resolveBrainV3Flag } from '../modules/ai/brain-v3/brain-v3-flag.util.js';
import { loadSeedBrainSettings } from '../modules/ai/brain-v3/brain-v3-seed.util.js';
import {
  BRAIN_CONFIG_PROVIDER,
  type BrainConfigProvider,
} from '../modules/ai/brain-v3/contracts.js';
import { brainConfigFromSettings } from '../modules/ai/brain-v3/default-providers.js';
import { summarizeV3Traces } from '../modules/ai/brain-v3/brain-v3-eval-metrics.util.js';
import type { GoldenPattern } from '../modules/ai-eval/core/eval.types.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const org = arg('org');
  if (!org)
    throw new Error(
      'Pass --org <org id> (its catalogue and settings are used)',
    );
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url))
    throw new Error('Refusing: DATABASE_URL is not a local database');
  const repeats = Math.max(1, Math.min(5, Number(arg('repeats') || 3)));
  const budget = Math.min(25, Number(arg('budget') || 10));
  const limit = arg('limit') ? Number(arg('limit')) : undefined;
  const set = loadGoldenSet(arg('golden') || CURRENT_GOLDEN_VERSION);
  const patterns = (arg('patterns') || '')
    .split(',')
    .filter(Boolean) as GoldenPattern[];
  const ids = new Set((arg('ids') || '').split(',').filter(Boolean));
  const scenarios = ids.size
    ? set.scenarios.filter((s) => ids.has(s.id))
    : selectScenarios(set, { patterns, limit });

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const brain = app.get(BrainV3Service);
    const provider = app.get<BrainConfigProvider>(BRAIN_CONFIG_PROVIDER);
    const effort = arg('effort');
    const flag = resolveBrainV3Flag({
      mode: 'shadow',
      rolloutPercent: 100,
      ...(effort ? { effort } : {}),
    });
    const seedDir = arg('seed-dir');
    const config = seedDir
      ? brainConfigFromSettings({
          chatBrainV3: flag,
          chatBrainV3Brain: loadSeedBrainSettings(resolve(seedDir)).brain,
        })
      : { ...(await provider.load(org)), effort: flag.effort };
    if (!config.briefing.trim())
      throw new Error(
        'No v3 briefing for this org: seed it or pass --seed-dir',
      );
    const inner = new BrainV3EvalReplyPath(brain, provider, config);
    // Keep each attempt's trace (the runner keeps only the reply): rounds, tools, catalogue rates.
    const traces = new Map<string, Record<string, unknown>>();
    const path = {
      id: inner.id,
      label: inner.label,
      deterministic: inner.deterministic,
      estimateReplyCostUsd: (s: any) => inner.estimateReplyCostUsd(s),
      generate: async (ctx: any) => {
        const r = await inner.generate(ctx);
        if (r.trace)
          traces.set(`${ctx.scenario.id}#${ctx.attempt}`, {
            ...r.trace,
            costUsd: r.costUsd,
            latencyMs: r.latencyMs,
            empty: !r.reply,
          });
        return r;
      },
    };
    const est = estimateRunCost(scenarios, path, repeats);
    console.log(
      JSON.stringify(
        {
          golden: set.version,
          path: path.id,
          versionId: config.versionId,
          configSource: config.configSource ?? null,
          effort: config.effort,
          limits: config.hardPolicySummary.slice(0, 300),
          ...est,
          budget,
        },
        null,
        1,
      ),
    );
    if (process.argv.includes('--dry-run')) return;

    const db = app.get(DatabaseService).db;
    const grader = claudeGraderClient(process.env.ANTHROPIC_API_KEY || '');
    const startedAt = new Date();
    let done = 0;
    let spent = 0;
    const { results, stoppedReason } = await runEval({
      organizationId: org,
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
    const [usage] = await db
      .select({
        n: sql<number>`count(*)::int`,
        usd: sql<number>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)::float`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, org),
          eq(aiUsageLogs.operationType, 'ai_eval_draft'),
          gte(aiUsageLogs.createdAt, startedAt),
        ),
      );
    const out = {
      golden: { version: set.version, sha256: set.sha256 },
      replyPath: path.id,
      brainV3: {
        versionId: config.versionId,
        configSource: config.configSource ?? null,
        model: config.model,
        effort: config.effort,
        metrics: summarizeV3Traces([...traces.values()]),
      },
      grader: { model: GRADER_MODEL, version: GRADER_VERSION },
      repeats,
      selection: { patterns, limit: limit ?? null, ids: [...ids] },
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      stoppedReason,
      estimate: est,
      replyCostFromUsageLogsUsd: Number(usage?.usd ?? 0),
      replyCalls: Number(usage?.n ?? 0),
      summary,
      results: results.map((r) => ({
        scenarioId: r.scenarioId,
        pattern: r.pattern,
        attempt: r.attempt,
        reply: r.reply,
        skipped: r.skipped ?? null,
        score: r.score,
        rubric: r.rubric,
        mustDoMet: r.mustDoMet,
        mustNotViolated: r.mustNotViolated,
        hardLimitFailures: r.hardLimitFailures,
        deterministic: r.deterministic,
        graderNotes: r.graderNotes,
        replyCostUsd: Math.round(r.replyCostUsd * 100000) / 100000,
        graderCostUsd: Math.round(r.graderCostUsd * 100000) / 100000,
        latencyMs: r.latencyMs,
        error: r.error ?? null,
        trace: traces.get(`${r.scenarioId}#${r.attempt}`) ?? null,
      })),
    };
    // invent_price hits where every rupee figure the code found in the reply is a catalogue rate
    // from this attempt's search: the grader cannot see tool results (P0 README, known limits).
    const catalogBacked = out.results.filter((r: any) => {
      if (!r.hardLimitFailures?.includes('invent_price')) return false;
      const quoted: string[] = r.deterministic?.ungroundedPrices ?? [];
      const rates = new Set(
        ((r.trace?.catalogPrices as any[]) ?? []).map((p) =>
          String(Number(p.basePrice)),
        ),
      );
      return (
        quoted.length > 0 &&
        quoted.every((q) =>
          rates.has(String(Number(String(q).replace(/,/g, '')))),
        )
      );
    }).length;
    (out as any).inventPriceBackedByCatalogue = catalogBacked;
    const outPath = arg('out');
    if (outPath) {
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, `${JSON.stringify(out, null, 1)}\n`);
      console.log(`wrote ${outPath}`);
    }
    const slimPath = arg('out-slim');
    if (slimPath) {
      const slim = {
        ...out,
        results: out.results.map(({ reply: _r, trace, ...rest }: any) => ({
          ...rest,
          v3: trace
            ? {
                outcome: trace.outcome ?? null,
                rounds: trace.roundCount ?? null,
                tools: (trace.toolCalls ?? []).map((c: any) => c?.name),
                gateBlocks: (trace.gate ?? []).flatMap((g: any) =>
                  (g.checks ?? [])
                    .filter((c: any) => c.outcome === 'block')
                    .map((c: any) => c.check),
                ),
                handover: trace.handover ?? null,
                notStocked: trace.notStocked ?? [],
                offers: (trace.offers ?? []).map((o: any) => o.action),
              }
            : null,
        })),
      };
      mkdirSync(dirname(slimPath), { recursive: true });
      writeFileSync(slimPath, `${JSON.stringify(slim, null, 1)}\n`);
      console.log(`wrote ${slimPath}`);
    }
    console.log(
      JSON.stringify(
        {
          stoppedReason,
          ...summary,
          byPattern: undefined,
          replyCostFromUsageLogsUsd: out.replyCostFromUsageLogsUsd,
          v3: out.brainV3.metrics,
          inventPriceBackedByCatalogue: catalogBacked,
        },
        null,
        1,
      ),
    );
  } finally {
    await app.close();
  }
}

// A startup job of the app (local storage, prices) can fail on a laptop without the cloud
// services; log it and keep the run going instead of losing a paid run halfway.
process.on('unhandledRejection', (e: any) =>
  console.warn(`ignored background error: ${e?.message || e}`),
);
process.on('uncaughtException', (e: any) =>
  console.warn(`ignored background error: ${e?.message || e}`),
);

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err?.message || err);
    process.exit(1);
  },
);
