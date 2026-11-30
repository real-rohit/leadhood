import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { agentRefusalGroups, agentRefusals } from '../../core/database/schema/agent_refusals.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { users } from '../../core/database/schema/users.js';
import { REFUSAL_CATEGORIES, REFUSAL_STATUSES, type RefusalCategory, type RefusalStatus } from './agent-refusals.util.js';

export type RecordRefusalInput = {
  organizationId: string;
  userId?: string | null;
  ask: string;
  reply: string;
  category: RefusalCategory;
  reason?: string | null;
  missingTool?: string | null;
  toolsUsed?: string[];
  fingerprint: string;
};

export type RefusalFilters = {
  organizationId?: string | null;
  category?: string | null;
  status?: string | null;
  /** YYYY-MM-DD (UTC day start) or ISO time. */
  from?: string | null;
  to?: string | null;
  fingerprint?: string | null;
  limit?: number | null;
};

const clip = (t: string | null | undefined, max: number) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const asDate = (raw: string | null | undefined, endOfDay = false): Date | null => {
  if (!raw) return null;
  const s = raw.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(s)) d.setUTCDate(d.getUTCDate() + 1);
  return d;
};

/**
 * Agent refusals log (super admin "Agent refusals" page, MCP list_agent_refusals /
 * update_agent_refusal_status). Rows are written by the AI Agent loop; similar asks share a
 * fingerprint and one team status (New / Planned / Fixed / Won't do) with a note.
 */
@Injectable()
export class AgentRefusalsService {
  private readonly logger = new Logger(AgentRefusalsService.name);

  constructor(private readonly database: DatabaseService) {}

  async record(input: RecordRefusalInput): Promise<void> {
    const ask = clip(input.ask, 2000);
    if (!ask) return;
    await this.database.db.insert(agentRefusals).values({
      organizationId: input.organizationId,
      userId: input.userId ?? null,
      ask,
      reply: clip(input.reply, 2000),
      category: input.category,
      reason: input.reason ? clip(input.reason, 500) : null,
      missingTool: input.missingTool ? clip(input.missingTool, 120) : null,
      toolsUsed: (input.toolsUsed ?? []).slice(0, 30),
      fingerprint: clip(input.fingerprint, 200) || 'empty',
    });
    // A group marked Fixed that comes back is New again: the fix did not hold.
    await this.database.db
      .update(agentRefusalGroups)
      .set({ status: 'new', updatedAt: new Date() })
      .where(and(eq(agentRefusalGroups.fingerprint, input.fingerprint), eq(agentRefusalGroups.status, 'fixed')))
      .catch((err) => this.logger.warn(`refusal group reopen failed: ${String(err)}`));
  }

  private where(f: RefusalFilters): SQL | undefined {
    const conds: SQL[] = [];
    if (f.organizationId) conds.push(eq(agentRefusals.organizationId, f.organizationId));
    if (f.category && (REFUSAL_CATEGORIES as readonly string[]).includes(f.category)) conds.push(eq(agentRefusals.category, f.category));
    if (f.fingerprint) conds.push(eq(agentRefusals.fingerprint, f.fingerprint));
    const from = asDate(f.from);
    const to = asDate(f.to, true);
    if (from) conds.push(gte(agentRefusals.createdAt, from));
    if (to) conds.push(lt(agentRefusals.createdAt, to));
    if (f.status && (REFUSAL_STATUSES as readonly string[]).includes(f.status)) {
      conds.push(sql`COALESCE(${agentRefusalGroups.status}, 'new') = ${f.status}`);
    }
    return conds.length ? and(...conds) : undefined;
  }

  /** Newest first, with the organization, the member and the group's status. */
  async list(f: RefusalFilters = {}) {
    const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 500);
    const rows = await this.database.db
      .select({
        id: agentRefusals.id,
        createdAt: agentRefusals.createdAt,
        organizationId: agentRefusals.organizationId,
        // Same name rule as the System Console organizations list.
        organizationName: sql<string>`coalesce(nullif(trim((SELECT bp.company_name FROM business_profiles bp WHERE bp.organization_id = ${agentRefusals.organizationId} LIMIT 1)), ''), ${organizations.slug})`,
        userId: agentRefusals.userId,
        userName: users.name,
        ask: agentRefusals.ask,
        reply: agentRefusals.reply,
        category: agentRefusals.category,
        reason: agentRefusals.reason,
        missingTool: agentRefusals.missingTool,
        toolsUsed: agentRefusals.toolsUsed,
        fingerprint: agentRefusals.fingerprint,
        status: sql<string>`COALESCE(${agentRefusalGroups.status}, 'new')`,
        note: agentRefusalGroups.note,
      })
      .from(agentRefusals)
      .leftJoin(organizations, eq(organizations.id, agentRefusals.organizationId))
      .leftJoin(users, eq(users.id, agentRefusals.userId))
      .leftJoin(agentRefusalGroups, eq(agentRefusalGroups.fingerprint, agentRefusals.fingerprint))
      .where(this.where(f))
      .orderBy(desc(agentRefusals.createdAt))
      .limit(limit);
    return rows;
  }

  /** Similar asks grouped (same fingerprint): count, orgs, last seen, a sample, status + note. */
  async groups(f: RefusalFilters = {}) {
    const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 300);
    const rows = await this.database.db
      .select({
        fingerprint: agentRefusals.fingerprint,
        count: sql<number>`count(*)::int`,
        orgCount: sql<number>`count(DISTINCT ${agentRefusals.organizationId})::int`,
        lastAt: sql<string>`max(${agentRefusals.createdAt})`,
        sampleAsk: sql<string>`(array_agg(${agentRefusals.ask} ORDER BY ${agentRefusals.createdAt} DESC))[1]`,
        sampleReply: sql<string>`(array_agg(${agentRefusals.reply} ORDER BY ${agentRefusals.createdAt} DESC))[1]`,
        categories: sql<string[]>`array_agg(DISTINCT ${agentRefusals.category})`,
        missingTools: sql<string[]>`array_remove(array_agg(DISTINCT ${agentRefusals.missingTool}), NULL)`,
        status: sql<string>`COALESCE(max(${agentRefusalGroups.status}), 'new')`,
        note: sql<string | null>`max(${agentRefusalGroups.note})`,
      })
      .from(agentRefusals)
      .leftJoin(agentRefusalGroups, eq(agentRefusalGroups.fingerprint, agentRefusals.fingerprint))
      .where(this.where(f))
      .groupBy(agentRefusals.fingerprint)
      .orderBy(sql`count(*) DESC`, sql`max(${agentRefusals.createdAt}) DESC`)
      .limit(limit);
    const byCategory = await this.database.db
      .select({ category: agentRefusals.category, count: sql<number>`count(*)::int` })
      .from(agentRefusals)
      .leftJoin(agentRefusalGroups, eq(agentRefusalGroups.fingerprint, agentRefusals.fingerprint))
      .where(this.where({ ...f, category: null }))
      .groupBy(agentRefusals.category);
    return { groups: rows, byCategory };
  }

  /** Set the team's status (+ note) for one or more groups. */
  async setStatus(fingerprints: string[], status: string, note: string | null | undefined, userId: string | null) {
    if (!(REFUSAL_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException('status must be new, planned, fixed or wont_do');
    }
    const keys = [...new Set(fingerprints.map((k) => clip(k, 200)).filter(Boolean))].slice(0, 100);
    if (!keys.length) throw new BadRequestException('fingerprint is required');
    const now = new Date();
    for (const fingerprint of keys) {
      await this.database.db
        .insert(agentRefusalGroups)
        .values({ fingerprint, status: status as RefusalStatus, note: note === undefined ? null : clip(note, 1000) || null, updatedById: userId, updatedAt: now })
        .onConflictDoUpdate({
          target: agentRefusalGroups.fingerprint,
          set: {
            status,
            ...(note === undefined ? {} : { note: clip(note, 1000) || null }),
            updatedById: userId,
            updatedAt: now,
          },
        });
    }
    const rows = await this.database.db.select().from(agentRefusalGroups).where(inArray(agentRefusalGroups.fingerprint, keys));
    return { updated: rows.length, groups: rows };
  }
}
