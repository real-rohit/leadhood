/**
 * Chat brain v3 (P6): get one org of the LOCAL database ready for golden-set runs and shadow replays.
 * Refuses any DATABASE_URL that is not localhost / 127.0.0.1. Spends no AI money.
 *
 *   node --env-file=<main>/backend/.env dist-tmp/src/scripts/brain-v3-local-setup.js \
 *     [--org e062021f-…] [--seed-dir ../scripts/ai-eval/seed/stone-expert] [--approve-catalog-knowledge] [--dry-run]
 *
 * 1. settings.chatBrainV3Brain ← P2 briefing / limits text / handbook (the fallback when the org
 *    has no P9 agent version). Mode and share of chats are NOT changed: v3 stays off.
 * 2. P3 policy store ← today's negotiation / pricing rules (PolicyService.importLegacy, safe twice).
 *    The prose lists in hard-limits.json (promises, data not shared) are not phrase lists and wait
 *    for owner gate G1, so they are not loaded.
 * 3. --approve-catalog-knowledge: approve the D2 seed drafts on this local copy only, so the lookup
 *    (approved rows only) can be measured. Prints the ids so they can be put back to draft.
 */
import './lib/backfill-env.js';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import {
  organizationMemberships,
  organizations,
} from '../core/database/schema/index.js';
import { loadSeedBrainSettings } from '../modules/ai/brain-v3/brain-v3-seed.util.js';
import { PolicyService } from '../modules/policy/policy.service.js';
import { CatalogKnowledgeService } from '../modules/products/catalog-knowledge/catalog-knowledge.service.js';
import { clearOrgModulesCache } from '../shared/utils/org-modules-gate.util.js';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const url = process.env.DATABASE_URL || '';
  if (!/@(localhost|127\.0\.0\.1)(:\d+)?\//.test(url))
    throw new Error('Refusing: DATABASE_URL is not a local database');
  const seedDir = resolve(
    arg('seed-dir') || '../scripts/ai-eval/seed/stone-expert',
  );
  const seed = loadSeedBrainSettings(seedDir);
  const org = arg('org') || seed.organizationId;
  const dry = flag('dry-run');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const db = app.get(DatabaseService).db;
    const [owner] = await db
      .select({ userId: organizationMemberships.userId })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, org),
          eq(organizationMemberships.role, 'owner'),
        ),
      )
      .limit(1);
    if (!owner) throw new Error(`No owner for org ${org} on this database`);

    const brain: Record<string, unknown> = {
      ...seed.brain,
      seededAt: new Date().toISOString().slice(0, 10),
    };
    console.log('1. brain config', {
      briefingChars: String(brain.briefing).length,
      handbookTopics: (brain.handbook as unknown[]).length,
      versionId: brain.versionId,
    });
    if (!dry) {
      await db
        .update(organizations)
        .set({
          settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{chatBrainV3Brain}', ${JSON.stringify(brain)}::jsonb, true)`,
        })
        .where(eq(organizations.id, org));
      clearOrgModulesCache();
    }

    const policies = app.get(PolicyService, { strict: false });
    const actor = {
      organizationId: org,
      userId: owner.userId,
      role: 'owner',
      via: 'import' as const,
    };
    console.log(
      '2. policy store',
      dry ? '(dry run)' : await policies.importLegacy(actor),
    );

    if (flag('approve-catalog-knowledge')) {
      const ck = app.get(CatalogKnowledgeService, { strict: false });
      const rows = await db.execute(sql`
        SELECT 'entry' AS kind, id FROM catalog_knowledge_entries WHERE organization_id = ${org} AND status = 'draft'
        UNION ALL SELECT 'fit_rule', id FROM catalog_fit_rules WHERE organization_id = ${org} AND status = 'draft'
        UNION ALL SELECT 'alias', id FROM catalog_knowledge_aliases WHERE organization_id = ${org} AND status = 'draft'`);
      const list = ((rows as any).rows ?? rows) as Array<{
        kind: string;
        id: string;
      }>;
      const approved: string[] = [];
      for (const r of list) {
        if (dry) continue;
        try {
          await ck.review(
            org,
            { userId: owner.userId, role: 'owner', via: 'seed' },
            r.kind,
            r.id,
            'approve',
          );
          approved.push(`${r.kind}:${r.id}`);
        } catch (err: any) {
          console.warn(`skip ${r.kind} ${r.id}: ${err?.message || err}`);
        }
      }
      console.log(
        `3. catalog knowledge: ${list.length} drafts, ${approved.length} approved on the LOCAL copy`,
      );
      if (approved.length)
        console.log(`   undo: set status 'draft' for ${approved.join(' ')}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
