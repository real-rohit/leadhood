import { Injectable, Logger, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { DeviceScreenshotsService } from '../device/device-screenshots.service.js';
import { MemoryStoreService } from '../../memory/memory-store.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DPDP erasure (plan §4): when a lead is deleted (soft or hard), every AI-employee row about it
 * loses its text — memory and its versions, journal before/after/result/undo (rows and the chain
 * stay; `erased_at` is set under `app.journal_maint`), holds, step args and results, checkpoints,
 * replay samples, domain events, wake-up text — and its read-log rows go. Ids and hashes remain so
 * counts and the chain still add up. Memory v2 (WS8): the lead's own facts, versions, blocks and
 * cursors are hard-deleted, and every memory link pointing at the lead goes (whatever the flag says:
 * erasure always runs).
 */
@Injectable()
export class ErasureService {
  private readonly logger = new Logger(ErasureService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly screenshots?: DeviceScreenshotsService,
    // Memory v2 store, found lazily (this module imports no other module: see ai-employees-v2.module.ts).
    @Optional() private readonly moduleRef?: ModuleRef,
  ) {}

  private get memoryStore(): MemoryStoreService | null {
    try {
      return (this.moduleRef?.get(MemoryStoreService, { strict: false }) as MemoryStoreService) ?? null;
    } catch {
      return null;
    }
  }

  /** Memory v2 rows about a lead: its scope (facts cascade to versions + links) and links to it. */
  private async eraseLeadMemory(organizationId: string, leadId: string, counts: Record<string, number>) {
    const store = this.memoryStore;
    if (!store) return;
    counts.memory_links = await store.eraseEntityLinks(organizationId, 'lead', leadId);
    counts.memory_facts = (await store.eraseScope(organizationId, { kind: 'lead', id: leadId })).facts;
  }

  /** Memory v2 rows of a person who is no longer a member of the org (their scope + links to them). */
  async eraseMemberMemory(organizationId: string, userId: string): Promise<{ facts: number; links: number }> {
    const store = this.memoryStore;
    if (!store || !UUID.test(userId)) return { facts: 0, links: 0 };
    const links = await store.eraseEntityLinks(organizationId, 'member', userId);
    const { facts } = await store.eraseScope(organizationId, { kind: 'member', id: userId });
    return { facts, links };
  }

  async eraseLead(organizationId: string, leadId: string): Promise<Record<string, number>> {
    if (!UUID.test(leadId)) return {};
    const like = `%${leadId}%`;
    const counts: Record<string, number> = {};
    await this.database.db.transaction(async (tx) => {
      const run = async (name: string, q: ReturnType<typeof sql>) => {
        const res = (await tx.execute(q)) as unknown as { count?: number; length?: number };
        counts[name] = Number(res?.count ?? res?.length ?? 0);
      };
      await tx.execute(sql`SET LOCAL app.journal_maint = 'on'`);
      await run('journal', sql`
        UPDATE ai_employee_journal SET before = NULL, after = NULL, result = NULL, undo = NULL, erased_at = now()
        WHERE organization_id = ${organizationId} AND erased_at IS NULL
          AND (lead_id = ${leadId}::uuid OR before::text LIKE ${like} OR after::text LIKE ${like})`);
      await run('memory_versions', sql`
        UPDATE ai_employee_memory_versions v SET text = ''
        FROM ai_employee_memory m WHERE v.memory_id = m.id AND m.organization_id = ${organizationId}
          AND (m.subject_id = ${leadId}::uuid OR v.text LIKE ${like})`);
      await run('memory', sql`
        UPDATE ai_employee_memory SET text = '', deleted_at = COALESCE(deleted_at, now()), updated_at = now()
        WHERE organization_id = ${organizationId} AND (subject_id = ${leadId}::uuid OR text LIKE ${like})`);
      await run('holds', sql`
        UPDATE ai_employee_holds SET args = '{}'::jsonb, edited_args = NULL, decision_note = NULL,
               preview = jsonb_build_object('kind', preview ->> 'kind'), status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END, updated_at = now()
        WHERE organization_id = ${organizationId} AND (lead_id = ${leadId}::uuid OR args::text LIKE ${like})`);
      await run('steps', sql`
        UPDATE ai_employee_run_steps SET args = '{}'::jsonb, result = NULL, error = NULL
        WHERE organization_id = ${organizationId} AND (args::text LIKE ${like} OR result::text LIKE ${like})`);
      // A run still waiting on that lead cannot continue without its transcript: it stops.
      await run('runs', sql`
        UPDATE ai_employee_runs SET checkpoint = NULL, outcome = outcome - 'text',
               status = CASE WHEN status IN ('queued', 'running', 'waiting_approval', 'waiting_device') THEN 'stopped' ELSE status END
        WHERE organization_id = ${organizationId} AND (checkpoint::text LIKE ${like} OR outcome::text LIKE ${like})`);
      await run('domain_events', sql`UPDATE domain_events SET payload = '{}'::jsonb WHERE organization_id = ${organizationId} AND lead_id = ${leadId}::uuid`);
      await run('replays', sql`UPDATE ai_employee_subscriptions SET replay_report = NULL WHERE organization_id = ${organizationId} AND replay_report::text LIKE ${like}`);
      await run('wakeups', sql`
        UPDATE ai_employee_wakeups SET instruction = '', status = CASE WHEN status = 'open' THEN 'cancelled' ELSE status END
        WHERE organization_id = ${organizationId} AND (lead_id = ${leadId}::uuid OR instruction LIKE ${like})`);
      await run('read_log', sql`DELETE FROM ai_employee_read_log WHERE organization_id = ${organizationId} AND lead_id = ${leadId}::uuid`);
      // WS8 R9: browser commands that carried the lead (ids in args / results) lose their payloads.
      await run('browser_commands', sql`
        UPDATE browser_commands SET args = '{}'::jsonb, result = NULL, message = NULL
        WHERE organization_id = ${organizationId} AND (args::text LIKE ${like} OR result::text LIKE ${like})`);
      // WS8 R9: data-set rows captured from the web for that lead lose their values (row and key stay for counts).
      await run('capture_rows', sql`UPDATE capture_dataset_rows SET data = '{}'::jsonb, detail_url = NULL, detail_error = NULL, updated_at = now() WHERE organization_id = ${organizationId} AND lead_id = ${leadId}::uuid`);
    });
    await this.eraseLeadMemory(organizationId, leadId, counts);
    return counts;
  }

  /**
   * WS8 R9: a person's browser trail (screenshots in R2 and their command rows) goes when they are
   * no longer a member of the org. Nightly, for people who left; also callable on a DPDP request.
   */
  async eraseBrowserUser(organizationId: string, userId: string): Promise<{ screenshots: number; commands: number }> {
    if (!this.screenshots) return { screenshots: 0, commands: 0 };
    return this.screenshots.eraseFor({ organizationId, userId });
  }

  async sweepBrowserUsers(limit = 50): Promise<number> {
    const rows = (await this.database.db.execute(sql`
      SELECT DISTINCT s.organization_id, s.user_id FROM browser_screenshots s
      WHERE s.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = s.organization_id AND m.user_id = s.user_id)
      LIMIT ${limit}`).catch(() => [])) as unknown as Array<{ organization_id: string; user_id: string }>;
    for (const r of rows) {
      await this.eraseBrowserUser(r.organization_id, r.user_id).catch((err) => this.logger.warn(`browser erase ${r.user_id} failed: ${String(err)}`));
    }
    return rows.length;
  }

  /**
   * Nightly (WS8): memory v2 scopes of people who left the org. Org deletion needs nothing here:
   * every memory table cascades on organization_id.
   */
  async sweepMemoryMembers(limit = 50): Promise<number> {
    if (!this.memoryStore) return 0;
    const rows = (await this.database.db.execute(sql`
      SELECT DISTINCT f.organization_id, f.scope_id FROM memory_facts f
      WHERE f.scope_kind = 'member'
        AND NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = f.organization_id AND m.user_id = f.scope_id)
      LIMIT ${limit}`).catch(() => [])) as unknown as Array<{ organization_id: string; scope_id: string }>;
    for (const r of rows) {
      await this.eraseMemberMemory(r.organization_id, r.scope_id).catch((err) => this.logger.warn(`memory erase ${r.scope_id} failed: ${String(err)}`));
    }
    return rows.length;
  }

  /** Nightly: leads that are gone (deleted or soft-deleted) but still named in employee or memory v2 rows. */
  async sweep(limit = 100): Promise<number> {
    const rows = (await this.database.db.execute(sql`
      SELECT DISTINCT x.organization_id, x.lead_id FROM (
        SELECT organization_id, lead_id FROM ai_employee_journal WHERE lead_id IS NOT NULL AND erased_at IS NULL
        UNION SELECT organization_id, lead_id FROM ai_employee_holds WHERE lead_id IS NOT NULL AND args <> '{}'::jsonb
        UNION SELECT organization_id, subject_id FROM ai_employee_memory WHERE layer = 'lead' AND subject_id IS NOT NULL AND text <> ''
        UNION SELECT organization_id, lead_id FROM ai_employee_read_log WHERE lead_id IS NOT NULL
        UNION SELECT organization_id, scope_id FROM memory_facts WHERE scope_kind = 'lead'
        UNION SELECT organization_id, entity_id FROM memory_links WHERE entity_kind = 'lead' AND entity_id IS NOT NULL
      ) x
      WHERE NOT EXISTS (SELECT 1 FROM leads l WHERE l.id = x.lead_id AND l.deleted_at IS NULL)
      LIMIT ${limit}`)) as unknown as Array<{ organization_id: string; lead_id: string }>;
    for (const r of rows) {
      await this.eraseLead(r.organization_id, r.lead_id).catch((err) => this.logger.warn(`erase lead ${r.lead_id} failed: ${String(err)}`));
    }
    return rows.length;
  }
}
