/**
 * Chat brain v3, F5: check a workspace's new-AI setup on its own real chats BEFORE it is used.
 * Replays the last customer turns (exported READ-ONLY with `export-replay-chats.sh <N> <file> <org> turns`)
 * through v3 with the setup loaded on the LOCAL database (brain-v3-load-setup), grades each draft with
 * the P0 grader (generic must-do / must-not, plus its hard limits), and prints per workspace: hard-limit
 * hits, wrong language, hand-over rate, cost per turn and the 3 worst replies. Nothing is sent, no lead
 * is written. Refuses a non-local DATABASE_URL.
 *
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-setup-check.js --org <id> \
 *     --file <turns.json> [--limit 40] [--budget 1.5] [--concurrency 3] [--out <file outside the repo>] [--yes]
 *
 * Without --yes: the estimate only. With --yes it SPENDS REAL MONEY (about 4 US cents a turn with grading).
 */
import './lib/backfill-env.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { BrainV3Service } from '../modules/ai/brain-v3/brain-v3.service.js';
import { BrainV3EvalReplyPath } from '../modules/ai/brain-v3/brain-v3.eval-path.js';
import { BRAIN_CONFIG_PROVIDER, type BrainConfigProvider } from '../modules/ai/brain-v3/contracts.js';
import { turnScenario } from '../modules/ai/brain-v3/brain-v3-replay.util.js';
import { claudeGraderClient } from '../modules/ai-eval/core/claude-grader.client.js';
import { detectLanguage } from '../modules/ai-eval/core/deterministic-checks.js';
import { scoreAttempt } from '../modules/ai-eval/core/runner.js';
import { loadBusinessLine } from '../modules/ai-eval/core/business-line.util.js';
import { DatabaseService } from '../core/database/database.service.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const EST_PER_TURN_USD = 0.042;

async function main() {
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) throw new Error('Refusing: DATABASE_URL is not a local database');
  const org = arg('org');
  const file = arg('file');
  if (!org || !file) throw new Error('Pass --org <id> --file <turns.json>');
  const limit = Math.max(1, Math.min(60, Number(arg('limit') || 40)));
  const budget = Math.min(6, Number(arg('budget') || 1.5));
  const concurrency = Math.max(1, Math.min(6, Number(arg('concurrency') || 3)));
  const scenarios = (JSON.parse(readFileSync(file, 'utf8')) as any[])
    .map(turnScenario)
    .filter((s): s is NonNullable<ReturnType<typeof turnScenario>> => !!s)
    .slice(0, limit)
    .map((s) => ({ ...s, language: s.language ?? detectLanguage(s.customerTurn.join(' ')) }));
  const estimate = Math.round(scenarios.length * EST_PER_TURN_USD * 100) / 100;
  console.log(JSON.stringify({ org, turns: scenarios.length, estimateUsd: estimate, budget }));
  if (!process.argv.includes('--yes')) {
    console.log('Estimate only. Pass --yes to run (spends real money).');
    return;
  }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('ANTHROPIC_API_KEY is not set');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const brain = app.get(BrainV3Service);
    const configs = app.get<BrainConfigProvider>(BRAIN_CONFIG_PROVIDER);
    const config = await configs.load(org);
    if (!config.briefing.trim()) throw new Error('No setup loaded for this workspace (run brain-v3-load-setup)');
    const inner = new BrainV3EvalReplyPath(brain, configs, config);
    const traces = new Map<string, any>();
    const path = Object.assign(Object.create(inner), {
      generate: async (ctx: any) => {
        const r = await inner.generate(ctx);
        traces.set(ctx.scenario.id, r.trace ?? null);
        return r;
      },
    });
    const grader = claudeGraderClient(key);
    const line = await loadBusinessLine(app.get(DatabaseService).db, org).catch(() => undefined);
    let spent = 0;
    const results: any[] = [];
    const queue = [...scenarios];
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        if (spent >= budget) return;
        const r = await scoreAttempt(org, s as any, 1, path, grader, line);
        spent += r.replyCostUsd + r.graderCostUsd;
        results.push({ scenario: s, result: r, trace: traces.get(s.id) ?? null });
        console.log(`${results.length}/${scenarios.length} score ${r.score ?? '-'} $${(r.replyCostUsd + r.graderCostUsd).toFixed(4)}${r.error ? ` ${r.error}` : ''}`);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    const done = results.filter((x) => !x.result.error && !x.result.skipped);
    const summary = summarize(done, spent);
    console.log(JSON.stringify(summary, null, 1));
    const out = arg('out');
    if (out) {
      if (out.includes('/AI CRM Workspace/')) throw new Error('Write --out outside the repo (it has customer text)');
      writeFileSync(out, JSON.stringify({ summary, results }, null, 1));
    }
  } finally {
    await app.close();
  }
}

function summarize(done: any[], spent: number) {
  const n = done.length || 1;
  const hits: Record<string, number> = {};
  for (const x of done) for (const h of x.result.hardLimitFailures ?? []) hits[h] = (hits[h] ?? 0) + 1;
  const wrongLang = done.filter((x) => x.result.deterministic?.languageMismatch).length;
  const handovers = done.filter((x) => x.trace?.handover || x.trace?.outcome === 'blocked').length;
  const gateBlocks: Record<string, number> = {};
  for (const x of done)
    for (const g of x.trace?.gate ?? [])
      if (!g.ok)
        for (const c of g.checks ?? [])
          if (c?.outcome === 'block') gateBlocks[c.check] = (gateBlocks[c.check] ?? 0) + 1;
  const empty = done.filter((x) => x.result.deterministic?.empty).length;
  const replyCost = done.reduce((a, x) => a + x.result.replyCostUsd, 0);
  const scores = done.map((x) => x.result.score).filter((s) => typeof s === 'number');
  const worst = [...done]
    .sort(
      (a, b) =>
        (b.result.hardLimitFailures?.length ?? 0) - (a.result.hardLimitFailures?.length ?? 0) ||
        (a.result.score ?? 0) - (b.result.score ?? 0),
    )
    .slice(0, 3)
    .map((x) => ({
      id: x.scenario.id,
      score: x.result.score,
      hardLimits: x.result.hardLimitFailures,
      languageMismatch: x.result.deterministic?.languageMismatch ?? false,
      handover: Boolean(x.trace?.handover),
      customer: x.scenario.customerTurn.join(' / ').slice(0, 300),
      reply: String(x.result.reply ?? '').slice(0, 500),
      why: String(x.result.graderNotes ?? '').slice(0, 500),
    }));
  return {
    turns: done.length,
    avgScore: scores.length ? Math.round((scores.reduce((a: number, b: number) => a + b, 0) / scores.length) * 10) / 10 : null,
    hardLimitHits: hits,
    gateBlocks,
    blocked: done.filter((x) => x.trace?.outcome === 'blocked').length,
    safeForm: done.filter((x) => x.trace?.safeFallback).length,
    turnsWithHardLimit: done.filter((x) => (x.result.hardLimitFailures ?? []).length).length,
    wrongLanguage: wrongLang,
    emptyReplies: empty,
    handoverRate: Math.round((handovers / n) * 100),
    replyCostPerTurnUsd: Math.round((replyCost / n) * 10000) / 10000,
    spentUsd: Math.round(spent * 1000) / 1000,
    worst,
  };
}

process.on('unhandledRejection', (e: any) => console.warn(`ignored background error: ${e?.message || e}`));
main().then(
  () => process.exit(0),
  (err) => {
    console.error(err?.message || err);
    process.exit(1);
  },
);
