/**
 * Apply Marble CRM lead pipeline to Stone Expert / Shree Ram Stone.
 *
 * Renames existing stages, adds missing mid-funnel stages, reorders,
 * disables conflicting auto-move rules, and seeds Marble rules.
 *
 * Usage (from backend/):
 *   npx tsx src/scripts/apply-marble-crm-pipeline.ts
 *   npx tsx src/scripts/apply-marble-crm-pipeline.ts --org <uuid>
 *   npx tsx src/scripts/apply-marble-crm-pipeline.ts --execute
 *
 * Default org: e062021f-560c-4bf0-84c8-b45d1fb07cba (Stone Expert / Shree Ram Stone)
 */
import 'dotenv/config';
import { randomUUID } from 'crypto';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { and, eq, sql } from 'drizzle-orm';
import {
  leadStages,
  stageProgressionRules,
} from '../core/database/schema/leads.js';
import { nurtureIntents } from '../core/database/schema/nurture.js';
import { MARBLE_CRM_PROGRESSION_RULES } from '../modules/leads/utils/stage-progression-seed.util.js';

const DEFAULT_ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';

/** Final pipeline order. Existing stages keep stable slugs so lead FKs stay valid. */
const PIPELINE: Array<{
  name: string;
  slug: string;
  color: string;
  kind: 'open' | 'won' | 'lost' | 'future';
  /** Match existing row by this slug (rename/reorder). Omit for brand-new stages. */
  existingSlug?: string;
}> = [
  {
    name: 'New Lead',
    slug: 'new',
    color: '#94a3b8',
    kind: 'open',
    existingSlug: 'new',
  },
  {
    name: 'Contacted',
    slug: 'contacted',
    color: '#06b6d4',
    kind: 'open',
    existingSlug: 'contacted',
  },
  {
    name: 'Requirement Collected',
    slug: 'requirement_collected',
    color: '#0ea5e9',
    kind: 'open',
  },
  {
    name: 'Qualified Lead',
    slug: 'qualified',
    color: '#8b5cf6',
    kind: 'open',
    existingSlug: 'qualified',
  },
  {
    name: 'Photos & Price Shared',
    slug: 'photos_price_shared',
    color: '#a855f7',
    kind: 'open',
  },
  {
    name: 'Interested / Follow-up',
    slug: 'interested_follow_up',
    color: '#d946ef',
    kind: 'open',
  },
  {
    name: 'Visit / Video Call Planned',
    slug: 'ready_to_visit_factory',
    color: '#3b82f6',
    kind: 'open',
    existingSlug: 'ready_to_visit_factory',
  },
  {
    name: 'Visit / Video Call Scheduled',
    slug: 'visit_video_call_scheduled',
    color: '#2563eb',
    kind: 'open',
  },
  {
    name: 'Material Selection',
    slug: 'ready_to_buy_on_call',
    color: '#6366f1',
    kind: 'open',
    existingSlug: 'ready_to_buy_on_call',
  },
  {
    name: 'Order Confirmation Pending',
    slug: 'proposal',
    color: '#ec4899',
    kind: 'open',
    existingSlug: 'proposal',
  },
  {
    name: 'Negotiation',
    slug: 'negotiation',
    color: '#f59e0b',
    kind: 'open',
    existingSlug: 'negotiation',
  },
  {
    name: 'Won – Client',
    slug: 'won',
    color: '#10b981',
    kind: 'won',
    existingSlug: 'won',
  },
  {
    name: 'Future / Nurture Later',
    slug: 'future',
    color: '#64748b',
    kind: 'future',
    existingSlug: 'future',
  },
  {
    name: 'Lost',
    slug: 'lost',
    color: '#ef4444',
    kind: 'lost',
    existingSlug: 'lost',
  },
];

const FUTURE_REQUIREMENT_INTENT = {
  slug: 'future_requirement',
  label: 'Future Requirement',
  description: `Move the lead to Future / Nurture Later when the customer has genuine future
buying potential but is not ready to purchase now.

This includes:
- Project has not started
- Requirement is after 3 months
- Budget or management approval is pending
- Visit has been postponed
- Customer wants future stock updates
- B2B customer did not purchase now but can buy later
- Customer may have repeat requirements`,
};

/** Auto-move rules that conflict with Marble (Won/Lost/Negotiation/old Proposal/old Ready-to-Buy). */
function shouldDisableRule(rule: {
  trigger: string;
  toStageSlug: string;
  config: Record<string, unknown> | null;
}): boolean {
  const cfg = rule.config || {};
  // Won stays manual (advance / PO confirmed) — disable AI auto-won
  if (
    rule.toStageSlug === 'won' &&
    (rule.trigger === 'sales_intent' || rule.trigger === 'artifact_accepted')
  ) {
    return true;
  }
  // Lost stays manual — disable CANCEL_REQUEST auto-lost (keep outcome→lost)
  if (
    rule.toStageSlug === 'lost' &&
    rule.trigger === 'sales_intent' &&
    cfg.intent === 'CANCEL_REQUEST'
  ) {
    return true;
  }
  // Negotiation is manual-recommended
  if (rule.toStageSlug === 'negotiation') return true;
  // Old Proposal auto-moves (now Order Confirmation Pending via keywords only)
  if (
    rule.toStageSlug === 'proposal' &&
    (rule.trigger === 'sales_intent' || rule.trigger === 'artifact_sent')
  ) {
    return true;
  }
  // Old Ready to Buy On Call auto-moves (stage is now Material Selection — manual)
  if (rule.toStageSlug === 'ready_to_buy_on_call') return true;
  // Old factory keywords — replaced by Marble keyword list
  if (
    rule.toStageSlug === 'ready_to_visit_factory' &&
    rule.trigger === 'keyword_any'
  ) {
    return true;
  }
  return false;
}

function ruleKey(
  trigger: string,
  toStageSlug: string,
  config: Record<string, unknown> | null | undefined,
): string {
  return `${trigger}|${toStageSlug}|${JSON.stringify(config || {})}`;
}

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');
  const orgIdx = args.indexOf('--org');
  const organizationId = orgIdx !== -1 ? args[orgIdx + 1] : DEFAULT_ORG_ID;

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('DATABASE_URL is not defined.');
    process.exit(1);
  }

  console.log('====================================================');
  console.log('  apply-marble-crm-pipeline');
  console.log(
    `  Mode: ${dryRun ? 'DRY-RUN (pass --execute to apply)' : 'EXECUTE'}`,
  );
  console.log(`  Org:  ${organizationId}`);
  console.log('====================================================');

  const client = postgres(dbUrl, { max: 1 });
  const db = drizzle(client);

  try {
    const [org] = await db.execute(sql`
      SELECT id, name, slug FROM organizations WHERE id = ${organizationId} LIMIT 1
    `);
    if (!org) {
      console.error(`Organization ${organizationId} not found.`);
      process.exit(1);
    }
    console.log(`Org: ${(org as any).name} (${(org as any).slug})`);

    const existingStages = await db
      .select()
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId));

    const bySlug = new Map(
      existingStages.filter((s) => s.slug).map((s) => [s.slug as string, s]),
    );

    console.log('\n--- Stages ---');
    for (let order = 0; order < PIPELINE.length; order++) {
      const def = PIPELINE[order];
      const matchSlug = def.existingSlug || def.slug;
      const row = bySlug.get(matchSlug);

      if (row) {
        const needsUpdate =
          row.name !== def.name ||
          row.order !== order ||
          row.color !== def.color ||
          row.kind !== def.kind ||
          row.slug !== def.slug;
        console.log(
          needsUpdate
            ? `  UPDATE [${order}] "${row.name}" → "${def.name}" (slug=${def.slug})`
            : `  OK     [${order}] "${def.name}"`,
        );
        if (!dryRun && needsUpdate) {
          await db
            .update(leadStages)
            .set({
              name: def.name,
              slug: def.slug,
              color: def.color,
              order,
              kind: def.kind,
              updatedAt: new Date(),
            })
            .where(eq(leadStages.id, row.id));
        }
      } else {
        console.log(`  CREATE [${order}] "${def.name}" (slug=${def.slug})`);
        if (!dryRun) {
          await db.insert(leadStages).values({
            id: randomUUID(),
            organizationId,
            name: def.name,
            slug: def.slug,
            color: def.color,
            order,
            kind: def.kind,
          });
        }
      }
    }

    // Nurture intent for Rule 8
    console.log('\n--- Nurture intent ---');
    const [existingIntent] = await db
      .select()
      .from(nurtureIntents)
      .where(
        and(
          eq(nurtureIntents.organizationId, organizationId),
          eq(nurtureIntents.slug, FUTURE_REQUIREMENT_INTENT.slug),
        ),
      )
      .limit(1);

    if (existingIntent) {
      console.log(`  OK     nurture intent "${FUTURE_REQUIREMENT_INTENT.slug}"`);
      if (!dryRun) {
        await db
          .update(nurtureIntents)
          .set({
            label: FUTURE_REQUIREMENT_INTENT.label,
            description: FUTURE_REQUIREMENT_INTENT.description,
            isActive: true,
            updatedAt: new Date(),
          })
          .where(eq(nurtureIntents.id, existingIntent.id));
      }
    } else {
      console.log(
        `  CREATE nurture intent "${FUTURE_REQUIREMENT_INTENT.slug}"`,
      );
      if (!dryRun) {
        await db.insert(nurtureIntents).values({
          id: randomUUID(),
          organizationId,
          slug: FUTURE_REQUIREMENT_INTENT.slug,
          label: FUTURE_REQUIREMENT_INTENT.label,
          description: FUTURE_REQUIREMENT_INTENT.description,
          isActive: true,
        });
      }
    }

    // Progression rules
    console.log('\n--- Progression rules ---');
    const existingRules = await db
      .select()
      .from(stageProgressionRules)
      .where(eq(stageProgressionRules.organizationId, organizationId));

    let disabled = 0;
    for (const rule of existingRules) {
      if (!rule.enabled) continue;
      if (
        shouldDisableRule({
          trigger: rule.trigger,
          toStageSlug: rule.toStageSlug,
          config: (rule.config || {}) as Record<string, unknown>,
        })
      ) {
        console.log(
          `  DISABLE ${rule.trigger} → ${rule.toStageSlug} (priority ${rule.priority})`,
        );
        if (!dryRun) {
          await db
            .update(stageProgressionRules)
            .set({ enabled: false, updatedAt: new Date() })
            .where(eq(stageProgressionRules.id, rule.id));
        }
        disabled += 1;
      }
    }

    // Tighten existing first_customer_reply / memory_qualified if present
    for (const rule of existingRules) {
      if (
        rule.trigger === 'first_customer_reply' &&
        rule.toStageSlug === 'contacted' &&
        rule.fromStageSlug !== 'new'
      ) {
        console.log(
          `  UPDATE first_customer_reply → contacted (fromStageSlug=new, conf=0.75)`,
        );
        if (!dryRun) {
          await db
            .update(stageProgressionRules)
            .set({
              fromStageSlug: 'new',
              minConfidence: '0.75',
              priority: 10,
              forwardOnly: true,
              enabled: true,
              updatedAt: new Date(),
            })
            .where(eq(stageProgressionRules.id, rule.id));
        }
      }
      if (
        rule.trigger === 'memory_qualified' &&
        rule.toStageSlug === 'qualified'
      ) {
        console.log(
          `  UPDATE memory_qualified → qualified (priority=30, conf=0.80)`,
        );
        if (!dryRun) {
          await db
            .update(stageProgressionRules)
            .set({
              fromStageSlug: null,
              minConfidence: '0.80',
              priority: 30,
              forwardOnly: true,
              enabled: true,
              updatedAt: new Date(),
            })
            .where(eq(stageProgressionRules.id, rule.id));
        }
      }
    }

    const existingKeys = new Set(
      existingRules.map((r) =>
        ruleKey(
          r.trigger,
          r.toStageSlug,
          (r.config || {}) as Record<string, unknown>,
        ),
      ),
    );

    // Re-read after updates for accurate keys when executing
    const rulesAfter = dryRun
      ? existingRules
      : await db
          .select()
          .from(stageProgressionRules)
          .where(eq(stageProgressionRules.organizationId, organizationId));
    const keysAfter = new Set(
      rulesAfter.map((r) =>
        ruleKey(
          r.trigger,
          r.toStageSlug,
          (r.config || {}) as Record<string, unknown>,
        ),
      ),
    );

    let created = 0;
    for (const seed of MARBLE_CRM_PROGRESSION_RULES) {
      const key = ruleKey(seed.trigger, seed.toStageSlug, seed.config || {});
      // Skip contacted / qualified — already updated in place above
      if (
        (seed.trigger === 'first_customer_reply' &&
          seed.toStageSlug === 'contacted') ||
        (seed.trigger === 'memory_qualified' && seed.toStageSlug === 'qualified')
      ) {
        if (existingKeys.has(key) || keysAfter.has(key)) {
          // May differ on fromStageSlug only — already handled via UPDATE
          const hasSimilar = rulesAfter.some(
            (r) =>
              r.trigger === seed.trigger && r.toStageSlug === seed.toStageSlug,
          );
          if (hasSimilar) {
            console.log(
              `  SKIP   ${seed.trigger} → ${seed.toStageSlug} (already present)`,
            );
            continue;
          }
        }
      }

      if (keysAfter.has(key)) {
        // Re-enable if previously disabled and matches marble seed
        const match = rulesAfter.find(
          (r) =>
            ruleKey(
              r.trigger,
              r.toStageSlug,
              (r.config || {}) as Record<string, unknown>,
            ) === key,
        );
        if (match && !match.enabled) {
          console.log(
            `  ENABLE ${seed.trigger} → ${seed.toStageSlug} (priority ${seed.priority})`,
          );
          if (!dryRun) {
            await db
              .update(stageProgressionRules)
              .set({
                enabled: true,
                fromStageSlug: seed.fromStageSlug ?? null,
                minConfidence: seed.minConfidence ?? '0.75',
                priority: seed.priority,
                forwardOnly: seed.forwardOnly ?? true,
                updatedAt: new Date(),
              })
              .where(eq(stageProgressionRules.id, match.id));
          }
        } else {
          console.log(
            `  SKIP   ${seed.trigger} → ${seed.toStageSlug} (already present)`,
          );
        }
        continue;
      }

      console.log(
        `  CREATE ${seed.trigger} → ${seed.toStageSlug} (priority ${seed.priority}` +
          `${seed.fromStageSlug ? `, from=${seed.fromStageSlug}` : ''})`,
      );
      if (!dryRun) {
        await db.insert(stageProgressionRules).values({
          organizationId,
          toStageSlug: seed.toStageSlug,
          fromStageSlug: seed.fromStageSlug ?? null,
          trigger: seed.trigger,
          config: seed.config || {},
          minConfidence: seed.minConfidence ?? '0.75',
          priority: seed.priority,
          enabled: seed.enabled ?? true,
          forwardOnly: seed.forwardOnly ?? true,
        });
      }
      created += 1;
      keysAfter.add(key);
    }

    console.log('\n====================================================');
    console.log(
      dryRun
        ? 'Dry-run complete. Re-run with --execute to apply.'
        : `Done. Disabled ~${disabled} rules, created ${created} rules.`,
    );
    console.log('====================================================');
    console.log(`
Notes:
- Requirement Collected: no memory-field trigger — update manually when Product+City+Qty+Timeline known.
- Visit / Video Call Scheduled, Material Selection, Negotiation, Won, Lost: manual.
- Won only when advance/PO confirmed — auto-won disabled.
- Lost reasons stay manual — auto-lost disabled.
`);
  } finally {
    await client.end({ timeout: 5 });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
