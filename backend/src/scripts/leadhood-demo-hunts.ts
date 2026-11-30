/**
 * Leadhood demo: runs the three demo hunts live once (Scrapingdog + Claude or Gemini), then pins every
 * cached answer so they never expire. Afterwards start the backend with LEADHOOD_DEMO_MODE=true:
 * "Run again" on these hunts replays offline from the cache (no network, no credits).
 *
 * Usage (from backend/, with SCRAPINGDOG_API_KEY and ANTHROPIC_API_KEY or GEMINI_API_KEY in .env, demo mode off;
 * with only a Gemini key the agent plans with Gemini, see hunt/ai-provider.ts):
 *   npx tsc -p tsconfig.json --outDir dist-tmp
 *   DISABLE_BACKGROUND_WORKERS=true node --env-file=.env dist-tmp/src/scripts/leadhood-demo-hunts.js [--org <id>] [--only 1]
 * Options:
 *   --org <id>   the organization to run them in (default: the oldest org with an owner)
 *   --only <n>   run only demo hunt n (1-3)
 *   --pin-only   do not run anything; pin what is cached now
 */
import dotenv from 'dotenv';
import { NestFactory } from '@nestjs/core';
import { and, asc, eq } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import { organizationMemberships } from '../core/database/schema/organization_memberships.js';
import { prospectLists } from '../core/database/schema/prospecting.js';
import { HuntService } from '../modules/prospecting/hunt/hunt.service.js';
import { ScrapingdogService } from '../modules/prospecting/scrapingdog.service.js';

dotenv.config({ quiet: true });

export const DEMO_HUNTS = [
  { query: 'D2C skincare brands in Jaipur hiring marketers', country: 'in', maxCompanies: 15, creditBudget: 400 },
  { query: 'Dental clinics in Pune with weak websites and low Google ratings', country: 'in', maxCompanies: 15, creditBudget: 350 },
  { query: 'Specialty coffee roasters in Bengaluru that recently raised funding or opened new cafes', country: 'in', maxCompanies: 15, creditBudget: 400 },
];

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (process.env.LEADHOOD_DEMO_MODE === 'true' && !process.argv.includes('--pin-only'))
    throw new Error('Turn LEADHOOD_DEMO_MODE off to record the demo hunts (they run live once).');
  process.env.DISABLE_BACKGROUND_WORKERS = 'true';
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const db = app.get(DatabaseService).db;
    const hunts = app.get(HuntService);
    const sd = app.get(ScrapingdogService);
    if (!process.argv.includes('--pin-only')) {
      const orgArg = arg('--org');
      const [owner] = await db
        .select({ organizationId: organizationMemberships.organizationId, userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(orgArg ? and(eq(organizationMemberships.organizationId, orgArg), eq(organizationMemberships.role, 'owner')) : eq(organizationMemberships.role, 'owner'))
        .orderBy(asc(organizationMemberships.createdAt))
        .limit(1);
      if (!owner) throw new Error('No organization with an owner. Sign up in the app first (or pass --org).');
      const actor = { organizationId: owner.organizationId, userId: owner.userId, role: 'owner' };
      const only = Number(arg('--only')) || 0;
      for (const [i, h] of DEMO_HUNTS.entries()) {
        if (only && only !== i + 1) continue;
        console.log(`\n▶ Demo hunt ${i + 1}: ${h.query}`);
        const created = await hunts.create(actor, { ...h, name: `Demo: ${h.query}` });
        let last = 0;
        for (;;) {
          await new Promise((r) => setTimeout(r, 2000));
          const ev = await hunts.events(actor.organizationId, created.id, last);
          for (const e of ev.events) {
            console.log(`  [${e.kind}] ${e.text}`);
            last = Math.max(last, e.seq);
          }
          if (ev.status !== 'building') break;
        }
        const done = await hunts.get(actor.organizationId, created.id);
        console.log(`  → ${done.status}: ${done.companies} companies, ${done.hotCompanies} hot, ${done.hunt?.lastCredits ?? 0} credits`);
        await db
          .update(prospectLists)
          .set({ hunt: { ...(done.hunt as any), demo: true } })
          .where(eq(prospectLists.id, created.id));
      }
    }
    const pinned = await sd.pinAll();
    console.log(`\nPinned ${pinned} cached answers (Scrapingdog and Claude). Start the backend with LEADHOOD_DEMO_MODE=true to replay offline.`);
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
