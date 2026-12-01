import { BadRequestException, Injectable } from '@nestjs/common';
import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  type SQL,
} from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsStockItems,
  type OpsFieldDefinition,
} from '../../../core/database/schema/operations.js';
import { asText } from './computed-fields.util.js';
import { vendorProfiles } from '../../../core/database/schema/vendors.js';
import { leads } from '../../../core/database/schema/leads.js';

export const RECORD_LOOKUP_KINDS = ['vendor', 'lead', 'stock_item'] as const;
export type RecordLookupKind = (typeof RECORD_LOOKUP_KINDS)[number];

export function isRecordLookupKind(kind: unknown): kind is RecordLookupKind {
  return (
    typeof kind === 'string' &&
    (RECORD_LOOKUP_KINDS as readonly string[]).includes(kind)
  );
}

/** A lookup question that picks a built-in record (vendor, lead, stock item), not a form entry. */
export function recordLookupKind(
  f: OpsFieldDefinition,
): RecordLookupKind | null {
  if (f.type !== 'lookup') return null;
  const kind = f.referenceKind;
  return isRecordLookupKind(kind) ? kind : null;
}

export interface RecordOption {
  id: string;
  label: string;
  kind: RecordLookupKind;
  /** Web page that opens the record. */
  href: string;
}

const MANAGERS = new Set(['owner', 'admin', 'manager']);

const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Lookups whose choices are Leadhood's own records instead of another form's entries. */
@Injectable()
export class RecordLookupService {
  constructor(private readonly db: DatabaseService) {}

  async options(
    orgId: string,
    viewer: { userId: string; role: string | null },
    kind: string,
    q?: string,
    limit = 30,
  ): Promise<{ data: RecordOption[]; total: number }> {
    if (!isRecordLookupKind(kind))
      throw new BadRequestException(`Unknown record list "${kind}"`);
    const take = Math.min(Math.max(Math.trunc(limit) || 30, 1), 100);
    const needle = (q ?? '').trim();
    const data = await this.find(orgId, viewer, kind, needle, take, null);
    return { data, total: data.length };
  }

  /** Labels for chosen ids (only records the org has). */
  async labels(
    orgId: string,
    kind: RecordLookupKind,
    ids: string[],
  ): Promise<Map<string, RecordOption>> {
    if (!ids.length) return new Map();
    const rows = await this.find(
      orgId,
      { userId: '', role: 'owner' },
      kind,
      '',
      ids.length,
      ids,
    );
    return new Map(rows.map((r) => [r.id, r]));
  }

  /**
   * Store each built-in lookup answer as `{submissionId, value, recordKind}` so lists,
   * search and rollups show the name. Unknown ids are refused.
   */
  async withRecordLabels(
    orgId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const jobs: {
      key: string;
      kind: RecordLookupKind;
      id: string;
      label: string;
    }[] = [];
    const walk = (list: OpsFieldDefinition[] | undefined) => {
      for (const f of list ?? []) {
        const kind = recordLookupKind(f);
        if (kind && f.key) {
          const raw = payload[f.key];
          const id =
            typeof raw === 'string'
              ? raw.trim()
              : raw && typeof raw === 'object'
                ? asText((raw as { submissionId?: unknown }).submissionId)
                : '';
          if (id) jobs.push({ key: f.key, kind, id, label: f.label || f.key });
        }
        if (
          f.type === 'group' &&
          !f.repeatFromField &&
          f.repeatMode !== 'manual'
        )
          walk(f.fields);
      }
    };
    walk(fields);
    if (!jobs.length) return payload;
    const out = { ...payload };
    for (const kind of RECORD_LOOKUP_KINDS) {
      const mine = jobs.filter((j) => j.kind === kind);
      if (!mine.length) continue;
      const found = await this.labels(orgId, kind, [
        ...new Set(mine.map((j) => j.id)),
      ]);
      for (const job of mine) {
        const hit = found.get(job.id);
        if (!hit)
          throw new BadRequestException(
            `"${job.label}" must be one of your ${kindNoun(kind)}`,
          );
        out[job.key] = {
          submissionId: hit.id,
          value: hit.label,
          recordKind: kind,
        };
      }
    }
    return out;
  }

  /**
   * A built-in lookup answered with a name (WhatsApp group, AI fill, MCP) instead
   * of an id: pick the one record whose name matches, or say which ones did.
   */
  async resolveNames(
    orgId: string,
    fields: OpsFieldDefinition[],
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const UUID =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let out = payload;
    for (const f of fields ?? []) {
      const kind = recordLookupKind(f);
      const raw = payload[f.key];
      if (
        !kind ||
        typeof raw !== 'string' ||
        !raw.trim() ||
        UUID.test(raw.trim())
      )
        continue;
      const name = raw.trim();
      const hits = await this.find(
        orgId,
        { userId: '', role: 'owner' },
        kind,
        name,
        10,
        null,
      );
      const exact = hits.filter(
        (h) => h.label.toLowerCase().split(' · ')[0] === name.toLowerCase(),
      );
      const pick =
        exact.length === 1 ? exact[0] : hits.length === 1 ? hits[0] : null;
      if (!pick) {
        throw new BadRequestException(
          hits.length
            ? `"${f.label || f.key}": "${name}" matches ${hits.length} ${kindNoun(kind)} (${hits
                .slice(0, 5)
                .map((h) => h.label)
                .join('; ')}). Pick one.`
            : `"${f.label || f.key}": no ${kindNoun(kind)} named "${name}"`,
        );
      }
      out = { ...out, [f.key]: pick.id };
    }
    return out;
  }

  private async find(
    orgId: string,
    viewer: { userId: string; role: string | null },
    kind: RecordLookupKind,
    needle: string,
    take: number,
    ids: string[] | null,
  ): Promise<RecordOption[]> {
    const base = (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
    if (kind === 'stock_item') {
      const rows = await this.db.db
        .select({
          id: opsStockItems.id,
          name: opsStockItems.name,
          unit: opsStockItems.unit,
          onHand: opsStockItems.onHand,
        })
        .from(opsStockItems)
        .where(
          and(
            eq(opsStockItems.organizationId, orgId),
            ids ? inArray(opsStockItems.id, ids) : undefined,
            needle ? ilike(opsStockItems.name, like(needle)) : undefined,
          ),
        )
        .orderBy(opsStockItems.name)
        .limit(take);
      return rows.map((r) => ({
        id: r.id,
        label: r.name,
        kind,
        href: `${base}/dashboard/operations/stock?item=${r.id}`,
      }));
    }
    if (kind === 'vendor') {
      const conds: (SQL | undefined)[] = [
        eq(vendorProfiles.organizationId, orgId),
      ];
      if (ids) conds.push(inArray(vendorProfiles.id, ids));
      if (needle) {
        conds.push(
          or(
            ilike(vendorProfiles.company, like(needle)),
            ilike(vendorProfiles.contactName, like(needle)),
            ilike(vendorProfiles.city, like(needle)),
          ),
        );
      }
      const rows = await this.db.db
        .select({
          id: vendorProfiles.id,
          company: vendorProfiles.company,
          contactName: vendorProfiles.contactName,
          city: vendorProfiles.city,
        })
        .from(vendorProfiles)
        .where(and(...conds))
        .orderBy(desc(vendorProfiles.updatedAt))
        .limit(take);
      return rows.map((r) => ({
        id: r.id,
        label: [r.company || r.contactName || 'Vendor', r.city]
          .filter(Boolean)
          .join(' · '),
        kind,
        href: `${base}/dashboard/vendors?vendor=${r.id}`,
      }));
    }
    // Leads / customers: agents pick only their own leads, as on the Leads page.
    const conds: (SQL | undefined)[] = [
      eq(leads.organizationId, orgId),
      isNull(leads.deletedAt),
    ];
    if (ids) conds.push(inArray(leads.id, ids));
    else if (!viewer.role || !MANAGERS.has(viewer.role))
      conds.push(eq(leads.assignedUserId, viewer.userId));
    if (needle)
      conds.push(
        or(ilike(leads.name, like(needle)), ilike(leads.phone, like(needle))),
      );
    const rows = await this.db.db
      .select({ id: leads.id, name: leads.name, phone: leads.phone })
      .from(leads)
      .where(and(...conds))
      .orderBy(desc(leads.updatedAt))
      .limit(take);
    return rows.map((r) => ({
      id: r.id,
      label: [r.name, r.phone].filter(Boolean).join(' · '),
      kind,
      href: `${base}/dashboard/leads/${r.id}`,
    }));
  }
}

function kindNoun(kind: RecordLookupKind): string {
  return kind === 'vendor'
    ? 'vendors'
    : kind === 'lead'
      ? 'customers'
      : 'stock items';
}
