/**
 * Chat brain v3 (P4): run v3 once, in SHADOW, on one stored conversation of the LOCAL database and
 * print the draft, the decision trace and the cost. It SPENDS REAL MONEY (one turn on Claude Sonnet
 * 5.5, usually a few US cents) with the org's Claude key or ANTHROPIC_API_KEY. Nothing is sent to
 * the customer and no write tool runs (shadow); one brain_v3_turns row is saved.
 *
 * Usage (from backend/):
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-run-once.js --conversation <id> [--seed-dir ../scripts/ai-eval/seed/stone-expert] [--effort low|medium|high]
 * or from the repo root: node --env-file=backend/.env scripts/ai-eval/run-brain-v3-once.mjs --conversation <id>
 *
 * --seed-dir: use the P2 briefing / handbook files instead of the org's saved config.
 * Refuses a DATABASE_URL that is not localhost / 127.0.0.1.
 */
import './lib/backfill-env.js';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import {
  aiUsageLogs,
  brainV3Turns,
  conversations,
  leads,
  leadStates,
} from '../core/database/schema/index.js';
import { aiCallContext } from '../modules/ai/services/ai-call-context.js';
import { BrainV3Service } from '../modules/ai/brain-v3/brain-v3.service.js';
import { resolveBrainV3Flag } from '../modules/ai/brain-v3/brain-v3-flag.util.js';
import { loadSeedBrainSettings } from '../modules/ai/brain-v3/brain-v3-seed.util.js';
import {
  BRAIN_CONFIG_PROVIDER,
  type BrainConfigProvider,
} from '../modules/ai/brain-v3/contracts.js';
import { brainConfigFromSettings } from '../modules/ai/brain-v3/default-providers.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const conversationId = arg('conversation');
  if (!conversationId)
    throw new Error('Pass --conversation <id> (one conversation only)');
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url))
    throw new Error('Refusing: DATABASE_URL is not a local database');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const db = app.get(DatabaseService).db;
    const svc = app.get(BrainV3Service);
    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!conv) throw new Error(`No conversation ${conversationId}`);
    const orgId = conv.organizationId;
    const [lead] = await db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, orgId),
          eq(leads.conversationId, conversationId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.updatedAt))
      .limit(1);
    if (!lead) throw new Error('The conversation has no lead');
    const [state] = await db
      .select()
      .from(leadStates)
      .where(eq(leadStates.leadId, lead.id))
      .limit(1);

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
      : {
          ...(await app
            .get<BrainConfigProvider>(BRAIN_CONFIG_PROVIDER)
            .load(orgId)),
          effort: flag.effort,
        };
    if (!config.briefing.trim()) {
      throw new Error(
        'No briefing: seed the org (scripts/ai-eval/seed-brain-v3-config.mjs) or pass --seed-dir',
      );
    }

    const ctx = {
      event: {
        organizationId: orgId,
        conversationId,
        content: '',
        channel: 'whatsapp',
      },
      lead: lead as any,
      leadState: { extractedData: (state as any)?.extractedData ?? {} },
      conversation: { customerPhone: conv.customerPhone },
      isPlayground: false,
      suppressOutboundToCustomer: true,
      handoffUnconfirmed: false,
      inboundCustomerImages: [],
    };
    const skip = await svc.ineligible(ctx, 'shadow');
    if (skip)
      console.warn(
        `Note: the live hook would skip this chat (${skip}); running anyway.`,
      );

    const turnId = randomUUID();
    console.log(
      `Running v3 (shadow) on ${conversationId}, model ${config.model}, effort ${config.effort}, version ${config.versionId} ...`,
    );
    const out = await aiCallContext.run(
      { organizationId: orgId, conversationId, turnId },
      () => svc.runTurn('shadow', ctx, config, flag),
    );
    const [row] = out.rowId
      ? await db
          .select()
          .from(brainV3Turns)
          .where(eq(brainV3Turns.id, out.rowId))
          .limit(1)
      : [];
    const [usage] = await db
      .select({
        n: sql<number>`count(*)::int`,
        usd: sql<number>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)::float`,
      })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, orgId),
          eq(aiUsageLogs.turnId, turnId),
        ),
      );

    console.log(
      `\nStatus: ${row?.status ?? out.status}${row?.error ? ` (${row.error})` : ''}`,
    );
    const draft = row?.draft ?? {};
    console.log(`Stage / move: ${draft.stage ?? '-'} / ${draft.move ?? '-'}`);
    for (const m of draft.messages ?? []) console.log(`  > ${m}`);
    if (draft.handover) console.log(`Hand-over: ${draft.handoverReason}`);
    const trace = row?.trace ?? {};
    console.log(
      `Rounds: ${trace.roundCount ?? '-'}, tools: ${(trace.toolCalls ?? []).map((t: any) => t.name).join(', ') || 'none'}`,
    );
    console.log(
      `Tokens: ${JSON.stringify(trace.tokens ?? {})}, cache-hit rounds: ${trace.cacheHitRounds ?? 0}`,
    );
    console.log(
      `Gate: ${JSON.stringify((trace.gate ?? []).map((g: any) => ({ ok: g.ok, checks: g.checks.map((c: any) => `${c.check}:${c.outcome}`) })))}`,
    );
    console.log(
      `Cost: $${Number(row?.costUsd ?? 0).toFixed(4)} (trace), $${Number(usage?.usd ?? 0).toFixed(4)} in ai_usage_logs over ${usage?.n ?? 0} call(s), ${row?.latencyMs ?? '-'} ms`,
    );
  } finally {
    await app.close();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err?.message || err);
    process.exit(1);
  },
);
