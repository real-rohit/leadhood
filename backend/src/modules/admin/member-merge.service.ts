import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';

const ROLE_RANK: Record<string, number> = {
  agent: 0,
  manager: 1,
  admin: 2,
  owner: 3,
};

/**
 * Unique keys that include a user column: rows the old account has which the
 * new account already has too are dropped (the new account's row wins).
 */
const UNIQUE_PER_USER: Array<{
  table: string;
  userCol: string;
  keys: string[];
}> = [
  {
    table: 'agent_work_targets',
    userCol: 'user_id',
    keys: ['metric', 'period_type', 'period_start'],
  },
  {
    table: 'whatsapp_instance_allowed_users',
    userCol: 'user_id',
    keys: ['whatsapp_instance_id'],
  },
  {
    table: 'agent_phone_call_events',
    userCol: 'user_id',
    keys: ['source_fingerprint'],
  },
  { table: 'personal_task_reminders', userCol: 'user_id', keys: ['client_id'] },
  { table: 'task_engine_wa_state', userCol: 'user_id', keys: ['kind', 'key'] },
  {
    table: 'work_week_scores',
    userCol: 'user_id',
    keys: ['week_start', 'work_kind'],
  },
  { table: 'work_commitments', userCol: 'user_id', keys: ['week_start'] },
];

/** User columns without a foreign key to users (found by schema review). */
const EXTRA_USER_COLUMNS: Array<{ table: string; col: string }> = [
  { table: 'approval_requests', col: 'decision_maker_id' },
  { table: 'lead_routing_rules', col: 'last_assigned_user_id' },
  { table: 'product_change_log', col: 'user_id' },
  { table: 'product_media_generation_runs', col: 'created_by_user_id' },
];

/** Child tables without organization_id, scoped through their parent. */
const CHILD_USER_COLUMNS: Array<{
  table: string;
  col: string;
  parentTable: string;
  parentKey: string;
}> = [
  {
    table: 'custom_dashboard_versions',
    col: 'created_by_user_id',
    parentTable: 'custom_dashboards',
    parentKey: 'dashboard_id',
  },
  {
    table: 'custom_dashboard_data',
    col: 'updated_by_user_id',
    parentTable: 'custom_dashboards',
    parentKey: 'dashboard_id',
  },
];

/** Handled separately or not org data. */
const SKIP_TABLES = new Set([
  'organization_memberships',
  'refresh_tokens',
  'users',
]);

class DryRunRollback extends Error {}

export interface MergeMembersInput {
  organizationId: string;
  fromEmail: string;
  intoEmail: string;
  dryRun?: boolean;
}

/**
 * Merge two logins of the same person inside one org: everything the old
 * account owns or did in that org (leads, chats, tasks, calls, targets,
 * WhatsApp numbers, MCP keys, history, user ids inside JSON settings) moves to
 * the account they keep. Other orgs are untouched. The old account is
 * deactivated once it belongs to no org.
 */
@Injectable()
export class MemberMergeService {
  private readonly logger = new Logger(MemberMergeService.name);

  constructor(private readonly dbService: DatabaseService) {}

  /** Merge dialog: the org's members (the old login is picked from these). */
  async listMembers(organizationId: string) {
    return this.rows<{
      id: string;
      name: string;
      email: string;
      role: string;
    }>(sql`
      SELECT u.id, u.name, u.email, m.role
      FROM organization_memberships m
      JOIN users u ON u.id = m.user_id
      WHERE m.organization_id = ${organizationId} AND u.deleted_at IS NULL
      ORDER BY u.name`);
  }

  /** Merge dialog: any live login by name or email, with the orgs it is in. */
  async searchUsers(query: string) {
    const q = query.trim();
    if (q.length < 2) return [];
    const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    return this.rows<{
      id: string;
      name: string;
      email: string;
      organizations: string[] | null;
    }>(sql`
      SELECT u.id, u.name, u.email,
        array_remove(array_agg(coalesce(nullif(trim(bp.company_name), ''), o.slug) ORDER BY o.slug), NULL) AS organizations
      FROM users u
      LEFT JOIN organization_memberships m ON m.user_id = u.id
      LEFT JOIN organizations o ON o.id = m.organization_id AND o.deleted_at IS NULL
      LEFT JOIN business_profiles bp ON bp.organization_id = o.id
      WHERE u.deleted_at IS NULL AND (u.email ILIKE ${like} OR u.name ILIKE ${like})
      GROUP BY u.id
      ORDER BY u.name
      LIMIT 20`);
  }

  async merge(input: MergeMembersInput, actorUserId: string) {
    const db = this.dbService.db;
    const orgId = input.organizationId;
    const fromEmail = input.fromEmail.trim().toLowerCase();
    const intoEmail = input.intoEmail.trim().toLowerCase();
    if (fromEmail === intoEmail) {
      throw new BadRequestException('Pick two different accounts');
    }

    const [org] = await this.rows<{ id: string }>(
      sql`SELECT id FROM organizations WHERE id = ${orgId} AND deleted_at IS NULL`,
    );
    if (!org) throw new NotFoundException('Organization not found');

    const [from] = await this.rows<{ id: string; email: string; name: string }>(
      sql`SELECT id, email, name FROM users WHERE lower(email) = ${fromEmail} AND deleted_at IS NULL`,
    );
    const [into] = await this.rows<{
      id: string;
      email: string;
      name: string;
      status: string;
    }>(
      sql`SELECT id, email, name, status FROM users WHERE lower(email) = ${intoEmail} AND deleted_at IS NULL`,
    );
    if (!from)
      throw new NotFoundException(`No account with email ${fromEmail}`);
    if (!into)
      throw new NotFoundException(`No account with email ${intoEmail}`);
    if (into.status === 'suspended') {
      throw new BadRequestException('The account to keep is suspended');
    }
    const [fromMembership] = await this.rows<{ id: string; role: string }>(
      sql`SELECT id, role FROM organization_memberships WHERE user_id = ${from.id} AND organization_id = ${orgId}`,
    );
    if (!fromMembership) {
      throw new BadRequestException(
        `${from.email} is not in this organization`,
      );
    }

    const moved: Record<string, number> = {};
    const count = (key: string, n: number) => {
      if (n > 0) moved[key] = (moved[key] || 0) + n;
    };

    try {
      await db.transaction(async (tx) => {
        const exec = async (q: SQL) => {
          const res = (await tx.execute(q)) as unknown as { count?: number };
          return Number(res?.count) || 0;
        };

        // 1. Membership: hand the old one over, or fold it into the kept one.
        const [intoMembership] = (await tx.execute(
          sql`SELECT id, role FROM organization_memberships WHERE user_id = ${into.id} AND organization_id = ${orgId}`,
        )) as unknown as Array<{ id: string; role: string }>;
        if (!intoMembership) {
          count(
            'organization_memberships',
            await exec(
              sql`UPDATE organization_memberships SET user_id = ${into.id}, updated_at = now() WHERE id = ${fromMembership.id}`,
            ),
          );
        } else {
          const role =
            (ROLE_RANK[fromMembership.role] ?? 0) >
            (ROLE_RANK[intoMembership.role] ?? 0)
              ? fromMembership.role
              : intoMembership.role;
          await exec(sql`
            UPDATE organization_memberships k SET
              role = ${role}::membership_role,
              is_default_escalation_agent = k.is_default_escalation_agent OR f.is_default_escalation_agent,
              is_sourcing_agent = k.is_sourcing_agent OR f.is_sourcing_agent,
              can_see_unassigned = k.can_see_unassigned OR f.can_see_unassigned,
              updated_at = now()
            FROM organization_memberships f
            WHERE k.id = ${intoMembership.id} AND f.id = ${fromMembership.id}`);
          count(
            'organization_memberships',
            await exec(
              sql`DELETE FROM organization_memberships WHERE id = ${fromMembership.id}`,
            ),
          );
        }
        count(
          'organization_memberships.reports_to_user_id',
          await exec(sql`UPDATE organization_memberships SET reports_to_user_id = ${into.id}
            WHERE organization_id = ${orgId} AND reports_to_user_id = ${from.id}`),
        );
        // Nobody reports to themselves after the merge.
        await exec(sql`UPDATE organization_memberships SET reports_to_user_id = NULL
          WHERE organization_id = ${orgId} AND user_id = ${into.id} AND reports_to_user_id = ${into.id}`);

        // 2. Rows the kept account already has under the same unique key.
        for (const u of UNIQUE_PER_USER) {
          const same = u.keys
            .map(
              (k) =>
                `i.${quoteIdent(k)} IS NOT DISTINCT FROM f.${quoteIdent(k)}`,
            )
            .join(' AND ');
          count(
            `${u.table} (duplicates dropped)`,
            await exec(sql`DELETE FROM ${sql.identifier(u.table)} f
              WHERE f.organization_id = ${orgId} AND f.${sql.identifier(u.userCol)} = ${from.id}
                AND EXISTS (SELECT 1 FROM ${sql.identifier(u.table)} i
                  WHERE i.organization_id = ${orgId} AND i.${sql.identifier(u.userCol)} = ${into.id}
                    AND ${sql.raw(same)})`),
          );
        }

        // 3. Every user column of org-scoped tables (read from the catalog, so
        //    tables added later are covered too).
        const fkColumns = (await tx.execute(sql`
          SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
          WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass
            AND EXISTS (SELECT 1 FROM information_schema.columns ic
              WHERE ic.table_schema = current_schema() AND ic.table_name = c.conrelid::regclass::text
                AND ic.column_name = 'organization_id')
        `)) as unknown as Array<{ tbl: string; col: string }>;
        const columns = [
          ...fkColumns.map((r) => ({ table: r.tbl, col: r.col })),
          ...EXTRA_USER_COLUMNS,
        ].filter((c) => !SKIP_TABLES.has(c.table));
        for (const c of columns) {
          count(
            `${c.table}.${c.col}`,
            await exec(sql`UPDATE ${sql.identifier(c.table)} SET ${sql.identifier(c.col)} = ${into.id}
              WHERE organization_id = ${orgId} AND ${sql.identifier(c.col)} = ${from.id}`),
          );
        }
        for (const c of CHILD_USER_COLUMNS) {
          count(
            `${c.table}.${c.col}`,
            await exec(sql`UPDATE ${sql.identifier(c.table)} t SET ${sql.identifier(c.col)} = ${into.id}
              FROM ${sql.identifier(c.parentTable)} p
              WHERE t.${sql.identifier(c.parentKey)} = p.id AND p.organization_id = ${orgId}
                AND t.${sql.identifier(c.col)} = ${from.id}`),
          );
        }
        count(
          'approval_requests.requested_by',
          await exec(sql`UPDATE approval_requests SET requested_by = ${into.id}
            WHERE organization_id = ${orgId} AND requested_by = ${from.id}`),
        );

        // 4. User ids inside JSON (assignee lists, routing targets, settings,
        //    message metadata). A uuid string never collides with other text.
        const jsonColumns = (await tx.execute(sql`
          SELECT ic.table_name AS tbl, ic.column_name AS col
          FROM information_schema.columns ic
          WHERE ic.table_schema = current_schema() AND ic.data_type = 'jsonb'
            AND ic.table_name <> 'organization_memberships'
            AND EXISTS (SELECT 1 FROM information_schema.columns o
              WHERE o.table_schema = ic.table_schema AND o.table_name = ic.table_name
                AND o.column_name = 'organization_id')
        `)) as unknown as Array<{ tbl: string; col: string }>;
        const needle = `%${from.id}%`;
        for (const c of jsonColumns) {
          count(
            `${c.tbl}.${c.col} (json)`,
            await exec(sql`UPDATE ${sql.identifier(c.tbl)}
              SET ${sql.identifier(c.col)} = replace(${sql.identifier(c.col)}::text, ${from.id}, ${into.id})::jsonb
              WHERE organization_id = ${orgId} AND ${sql.identifier(c.col)}::text LIKE ${needle}`),
          );
        }
        count(
          'organizations.settings (json)',
          await exec(sql`UPDATE organizations
            SET settings = replace(settings::text, ${from.id}, ${into.id})::jsonb
            WHERE id = ${orgId} AND settings::text LIKE ${needle}`),
        );

        // 5. The old login: deactivated once it is in no org (same as removing
        //    a member), so the email can be reused.
        const [left] = (await tx.execute(
          sql`SELECT count(*)::int AS n FROM organization_memberships WHERE user_id = ${from.id}`,
        )) as unknown as Array<{ n: number }>;
        if (Number(left?.n) === 0) {
          await exec(sql`UPDATE users SET status = 'suspended', deleted_at = now(), updated_at = now(),
            email = ${`deleted+${from.id}+${from.email}`} WHERE id = ${from.id}`);
          await exec(sql`UPDATE refresh_tokens SET revoked_at = now()
            WHERE user_id = ${from.id} AND revoked_at IS NULL`);
          moved['old account deactivated'] = 1;
        }

        await exec(sql`INSERT INTO audit_logs (organization_id, user_id, action, resource, metadata)
          VALUES (${orgId}, ${actorUserId}, 'merge_members', ${into.id},
            ${JSON.stringify({ from: from.email, into: into.email, moved })}::jsonb)`);

        if (input.dryRun) throw new DryRunRollback();
      });
    } catch (err) {
      if (!(err instanceof DryRunRollback)) throw err;
    }

    if (!input.dryRun) {
      this.logger.log(
        `Merged ${from.email} into ${into.email} in org ${orgId}: ${JSON.stringify(moved)}`,
      );
    }
    return {
      dryRun: Boolean(input.dryRun),
      from: { id: from.id, email: from.email, name: from.name },
      into: { id: into.id, email: into.email, name: into.name },
      moved,
    };
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    return (await this.dbService.db.execute(query)) as unknown as T[];
  }
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
