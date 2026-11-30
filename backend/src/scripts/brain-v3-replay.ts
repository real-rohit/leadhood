/**
 * Chat brain v3 (P6): replay real chats (exported READ-ONLY from prod by
 * scripts/ai-eval/export-replay-chats.sh) through v3 on the LOCAL database and save each draft beside
 * the reply that was really sent, as a blind-review pair (brain_v3_pairs, source "replay") for
 * Dashboard → Compare replies. Nothing is sent, no lead is written, prod is never touched.
 * Refuses a DATABASE_URL that is not localhost / 127.0.0.1.
 *
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-replay.js \
 *     --file <export.json> [--org e062021f-…] [--limit 40] [--concurrency 4] [--budget 3] [--yes]
 *
 * Without --yes it only prints the cost estimate (spends nothing). With --yes it SPENDS REAL MONEY
 * (Claude Sonnet 5.5 through the org / platform key on the local DB, about 3 US cents a chat) and
 * stops starting new chats at --budget USD. A chat already replayed (same customer message) is skipped.
 */
import './lib/backfill-env.js';
import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { BrainV3Service } from '../modules/ai/brain-v3/brain-v3.service.js';
import {
  BrainV3ReviewService,
  v3SummaryFromTrace,
} from '../modules/ai/brain-v3/brain-v3-review.service.js';
import {
  BRAIN_CONFIG_PROVIDER,
  type BrainConfigProvider,
} from '../modules/ai/brain-v3/contracts.js';
import { customerFileText } from '../modules/ai/brain-v3/default-providers.js';
import { splitReplayChat } from '../modules/ai/brain-v3/brain-v3-replay.util.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

/** Measured on the golden set (2026-11-24): about 2.6 US cents per v3 turn on Sonnet 5.5. */
const EST_PER_CHAT_USD = 0.03;

async function main() {
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url))
    throw new Error('Refusing: DATABASE_URL is not a local database');
  const file = arg('file');
  if (!file) throw new Error('Pass --file <export.json>');
  const org = arg('org') || 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
  const limit = Math.max(1, Math.min(500, Number(arg('limit') || 40)));
  const budget = Math.min(10, Number(arg('budget') || 3));
  const concurrency = Math.max(1, Math.min(8, Number(arg('concurrency') || 4)));
  const chats = (JSON.parse(readFileSync(file, 'utf8')) as any[])
    .map(splitReplayChat)
    .filter((c): c is NonNullable<ReturnType<typeof splitReplayChat>> => !!c)
    .slice(0, limit);
  const estimate = Math.round(chats.length * EST_PER_CHAT_USD * 100) / 100;
  console.log(
    JSON.stringify(
      { org, chats: chats.length, estimateUsd: estimate, budget },
      null,
      1,
    ),
  );
  if (!process.argv.includes('--yes')) {
    console.log('Estimate only. Pass --yes to replay (spends real money).');
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const brain = app.get(BrainV3Service);
    const review = app.get(BrainV3ReviewService, { strict: false });
    const configs = app.get<BrainConfigProvider>(BRAIN_CONFIG_PROVIDER);
    const config = await configs.load(org);
    if (!config.briefing.trim())
      throw new Error('No v3 briefing for this org: run brain-v3-local-setup');
    let spent = 0;
    let saved = 0;
    let skipped = 0;
    let failed = 0;
    const queue = [...chats];
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        if (spent >= budget) return;
        try {
          const r = await brain.draftEval({
            organizationId: org,
            history: [],
            customerTurn: [],
            facts: [],
            mode: 'reply',
            config,
            operation: 'brain_v3_shadow',
            rows: c.rows,
            customerFileText: c.lead ? customerFileText(c.lead) : '',
          });
          spent += r.costUsd;
          const id = await review.savePair({
            organizationId: org,
            source: 'replay',
            conversationRef: c.conversationId,
            customerMessageRef: c.customerMessageId,
            customerText: c.customerText,
            context: c.context,
            oldReply: c.oldReply,
            oldBy: 'ai',
            v3Reply: r.messages.join('\n'),
            v3Status:
              r.outcome === 'blocked'
                ? 'blocked'
                : r.trace.handover
                  ? 'handover'
                  : 'drafted',
            v3Summary: v3SummaryFromTrace(r.trace, {
              handover: r.trace.handover,
              stage: r.trace.stage,
              move: r.trace.move,
            }),
            previousOutbound: c.previousOutbound,
            hadPhoto: c.hadPhoto,
            versionId: config.versionId,
            costUsd: r.costUsd,
            turnAt: c.turnAt,
          });
          if (id) saved++;
          else skipped++;
          console.log(
            `${saved + skipped + failed}/${chats.length} ${id ? 'saved' : 'already there'} ${r.outcome} $${r.costUsd.toFixed(4)} ${(r.latencyMs / 1000).toFixed(1)}s`,
          );
        } catch (err: any) {
          failed++;
          console.warn(`failed ${c.conversationId}: ${err?.message || err}`);
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    console.log(
      JSON.stringify(
        { saved, skipped, failed, spentUsd: Math.round(spent * 1000) / 1000 },
        null,
        1,
      ),
    );
  } finally {
    await app.close();
  }
}

process.on('unhandledRejection', (e: any) =>
  console.warn(`ignored background error: ${e?.message || e}`),
);
main().then(
  () => process.exit(0),
  (err) => {
    console.error(err?.message || err);
    process.exit(1);
  },
);
