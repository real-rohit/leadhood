import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { HuntService } from './hunt.service.js';

type Row = Record<string, unknown>;
interface DemoHunts {
  lists: Row[];
  companies: Row[];
  signals: Row[];
  contacts: Row[];
  events: Row[];
  calls: Row[];
}

/** Tables in insert order, with whether each row carries organization_id. */
const TABLES: Array<{ key: keyof DemoHunts; table: string; org: boolean }> = [
  { key: 'lists', table: 'prospect_lists', org: true },
  { key: 'companies', table: 'prospect_companies', org: true },
  { key: 'signals', table: 'prospect_signals', org: true },
  { key: 'contacts', table: 'prospects', org: true },
  { key: 'events', table: 'hunt_events', org: false },
  { key: 'calls', table: 'scrapingdog_calls', org: true },
];

/**
 * Loads the three demo hunts (demo/demo-hunts.json: Leadhood's own live runs, with people's names
 * left out) into the demo org LEADHOOD_SAMPLE_ORG_ID on startup, once. Every account can then open
 * them read-only (HuntService.listWithSamples) before it connects its own Scrapingdog key.
 */
@Injectable()
export class DemoSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DemoSeedService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly hunts: HuntService,
  ) {}

  async onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    const orgId = this.hunts.sampleOrgId();
    if (orgId) {
      try {
        const seeded = await this.seed(orgId);
        if (seeded) this.logger.log(`Loaded ${seeded} demo hunts into the demo org`);
      } catch (err) {
        this.logger.warn(`Demo hunts were not loaded: ${(err as Error).message}`);
      }
    }
    // Showcase accounts (LEADHOOD_DEMO_OWNER_EMAILS, comma-separated) get their own, editable copies:
    // openers can be approved, hunts re-run, monitors set.
    for (const email of (process.env.LEADHOOD_DEMO_OWNER_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)) {
      try {
        const rows = await this.database.db.execute(
          sql`select m.organization_id as org from users u join organization_memberships m on m.user_id = u.id where lower(u.email) = ${email} and m.role = 'owner' limit 1`,
        );
        const org = ((rows as any).rows ?? rows)[0]?.org as string | undefined;
        if (!org) continue;
        const seeded = await this.seed(org);
        if (seeded) this.logger.log(`Loaded ${seeded} demo hunts into a showcase account`);
      } catch (err) {
        this.logger.warn(`Showcase demo hunts were not loaded: ${(err as Error).message}`);
      }
    }
  }

  /** Inserts the demo hunts unless the demo org already has hunts. Returns how many hunts it added. */
  async seed(orgId: string): Promise<number> {
    const db = this.database.db;
    const existing = await db.execute(sql`select 1 from prospect_lists where organization_id = ${orgId} and source = 'hunt' limit 1`);
    if ((existing as any).rows?.length ?? (existing as any).length) return 0;
    const file = demoFile();
    if (!file) return 0;
    const data = JSON.parse(readFileSync(file, 'utf8')) as DemoHunts;
    await db.transaction(async (tx) => {
      await tx.execute(sql`insert into organizations (id, slug) values (${orgId}, ${'leadhood-demo-' + orgId.slice(0, 8)}) on conflict do nothing`);
      for (const { key, table, org } of TABLES) {
        const rows = (data[key] || []).map((r) => {
          const row: Row = { ...r };
          // Fresh ids per demo org (stable, so a restart never duplicates), links kept.
          for (const f of ID_FIELDS) if (typeof row[f] === 'string') row[f] = demoId(orgId, row[f] as string);
          if (key === 'events') delete row.seq; // the table numbers its own events
          if (org) row.organization_id = orgId;
          return row;
        });
        if (!rows.length) continue;
        const cols = Object.keys(rows[0]).map((c) => `"${c.replace(/"/g, '')}"`).join(', ');
        await tx.execute(
          sql`insert into ${sql.raw(`"${table}"`)} (${sql.raw(cols)}) select ${sql.raw(cols)} from json_populate_recordset(null::${sql.raw(`"${table}"`)}, ${JSON.stringify(rows)}::json) on conflict do nothing`,
        );
      }
    });
    return data.lists.length;
  }
}

/** Columns that hold a row id or a link to one. */
const ID_FIELDS = ['id', 'list_id', 'company_id', 'opener_signal_id', 'run_id'];

/** A stable UUID for a demo row inside one demo org. */
function demoId(orgId: string, id: string): string {
  const h = createHash('sha256').update(`${orgId}:${id}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The JSON sits next to the source; the compiled build looks back into src. */
function demoFile(): string | null {
  const candidates = [
    join(__dirname, 'demo', 'demo-hunts.json'),
    join(process.cwd(), 'src', 'modules', 'prospecting', 'hunt', 'demo', 'demo-hunts.json'),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}
