import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  opsForms,
  opsFormSubmissions,
  type OpsFieldDefinition,
} from '../../../core/database/schema/operations.js';
import {
  autoNumberStart,
  computeRollup,
  formatAutoNumber,
  recomputeDependentFormulas,
  topFieldsOfType,
} from './computed-fields.util.js';

type Exec = Pick<
  DatabaseService['db'],
  'select' | 'insert' | 'update' | 'execute'
>;

/** A record's rollup totals changed because a linked entry changed. */
export const OPS_RECORD_TOTALS_CHANGED_EVENT =
  'operations.record.totals_changed';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Submission id a lookup answer points at (plain id or `{submissionId}` object). */
export function linkedId(raw: unknown): string | null {
  if (typeof raw === 'string' && UUID.test(raw.trim()))
    return raw.trim().toLowerCase();
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const id = (raw as { submissionId?: unknown }).submissionId;
    if (typeof id === 'string' && UUID.test(id)) return id.toLowerCase();
  }
  return null;
}

/**
 * Server-filled answers: running numbers on submit, and rollup totals kept current
 * on the linked entry whenever one of its child entries is added, edited or removed.
 */
@Injectable()
export class RecordRollupService {
  private readonly logger = new Logger(RecordRollupService.name);

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  /** Next running number for each autonumber question (inside the submit transaction). */
  async nextAutoNumbers(
    tx: Exec,
    orgId: string,
    formId: string,
    fields: OpsFieldDefinition[],
  ): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const f of topFieldsOfType(fields, 'autonumber')) {
      const start = autoNumberStart(f.autoNumber);
      const res = await tx.execute(sql`
        insert into ops_form_counters (organization_id, form_id, field_key, last_value)
        values (${orgId}, ${formId}, ${f.key}, ${start})
        on conflict (form_id, field_key) do update
          set last_value = greatest(ops_form_counters.last_value + 1, ${start}),
              updated_at = now()
        returning last_value`);
      const rows =
        (res as unknown as { rows?: { last_value: number }[] }).rows ??
        (res as unknown as { last_value: number }[]);
      const n = Number(rows[0]?.last_value ?? start);
      out[f.key] = formatAutoNumber(f.autoNumber, n);
    }
    return out;
  }

  /** Rollup answers for an entry with no linked entries yet (sum/count = 0). */
  emptyRollups(fields: OpsFieldDefinition[]): Record<string, number> {
    const out: Record<string, number> = {};
    for (const f of topFieldsOfType(fields, 'rollup')) {
      if (f.rollup?.op === 'sum' || f.rollup?.op === 'count') out[f.key] = 0;
    }
    return out;
  }

  /**
   * A child entry changed: refresh every entry it links to (now or before the edit).
   * Never throws: a failed refresh must not undo the worker's submit.
   */
  async refreshFromChild(
    orgId: string,
    childFormId: string,
    payloads: (Record<string, unknown> | null | undefined)[],
    depth = 0,
  ): Promise<string[]> {
    try {
      const targets = await this.parentIdsFor(orgId, childFormId, payloads);
      for (const id of targets) {
        const before = await this.payloadOf(id);
        const after = await this.refreshRecord(orgId, id);
        if (!after || JSON.stringify(after) === JSON.stringify(before))
          continue;
        // Totals of totals (finished pieces → production order → order), a few levels deep.
        const [row] = await this.db.db
          .select({ formId: opsFormSubmissions.formId })
          .from(opsFormSubmissions)
          .where(eq(opsFormSubmissions.id, id));
        if (row && depth < 4)
          await this.refreshFromChild(orgId, row.formId, [after], depth + 1);
        // The chain engine re-checks a waiting step's "done when" on this record.
        try {
          this.events?.emit(OPS_RECORD_TOTALS_CHANGED_EVENT, {
            organizationId: orgId,
            submissionId: id,
          });
        } catch {
          // listeners run async
        }
      }
      return targets;
    } catch (err: any) {
      this.logger.warn(
        `Rollup refresh failed for form ${childFormId}: ${err?.message || err}`,
      );
      return [];
    }
  }

  private async payloadOf(id: string) {
    const [row] = await this.db.db
      .select({ payload: opsFormSubmissions.payload })
      .from(opsFormSubmissions)
      .where(eq(opsFormSubmissions.id, id));
    return row?.payload ?? null;
  }

  /** Recompute one entry's rollups (and formulas that use them); saves only on change. */
  async refreshRecord(
    orgId: string,
    submissionId: string,
  ): Promise<Record<string, unknown> | null> {
    const [row] = await this.db.db
      .select({
        id: opsFormSubmissions.id,
        formId: opsFormSubmissions.formId,
        payload: opsFormSubmissions.payload,
        fields: opsForms.fields,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.id, submissionId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    if (!row) return null;
    const fields = row.fields ?? [];
    const rollups = topFieldsOfType(fields, 'rollup').filter(
      (f) => f.rollup?.formId && f.rollup.linkKey,
    );
    if (!rollups.length) return row.payload;
    const prev = row.payload ?? {};
    let next: Record<string, unknown> = { ...prev };
    const changed = new Set<string>();
    for (const f of rollups) {
      const children = await this.childrenOf(
        orgId,
        f.rollup!.formId,
        f.rollup!.linkKey,
        row.id,
      );
      const value = computeRollup(f.rollup!, children);
      if (value == null) {
        if (f.key in next) {
          delete next[f.key];
          changed.add(f.key);
        }
      } else if (next[f.key] !== value) {
        next[f.key] = value;
        changed.add(f.key);
      }
    }
    // Formulas over a rollup follow it even when this refresh changed nothing (first fill).
    next = recomputeDependentFormulas(
      fields,
      next,
      new Set(rollups.map((f) => f.key)),
    );
    if (JSON.stringify(next) === JSON.stringify(prev)) return prev;
    await this.db.db
      .update(opsFormSubmissions)
      .set({ payload: next })
      .where(eq(opsFormSubmissions.id, row.id));
    return next;
  }

  /** Live entries of `formId` whose `linkKey` answer points at `parentId`. */
  async childrenOf(
    orgId: string,
    formId: string,
    linkKey: string,
    parentId: string,
  ) {
    const key = linkKey.replace(/[^A-Za-z0-9_]/g, '');
    return this.db.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        createdAt: opsFormSubmissions.createdAt,
        submittedBy: opsFormSubmissions.submittedBy,
      })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          eq(opsFormSubmissions.formId, formId),
          isNull(opsFormSubmissions.deletedAt),
          or(
            sql`lower(${opsFormSubmissions.payload}->>${key}) = ${parentId.toLowerCase()}`,
            sql`lower(${opsFormSubmissions.payload}->${key}->>'submissionId') = ${parentId.toLowerCase()}`,
          ),
        ),
      ) as Promise<
      {
        id: string;
        payload: Record<string, unknown>;
        createdAt: Date;
        submittedBy: string | null;
      }[]
    >;
  }

  /** Entries that have a rollup over `childFormId` and that the child payloads link to. */
  private async parentIdsFor(
    orgId: string,
    childFormId: string,
    payloads: (Record<string, unknown> | null | undefined)[],
  ): Promise<string[]> {
    const forms = await this.db.db
      .select({ id: opsForms.id, fields: opsForms.fields })
      .from(opsForms)
      .where(
        and(
          eq(opsForms.organizationId, orgId),
          isNull(opsForms.deletedAt),
          sql`${opsForms.fields}::text like ${'%' + childFormId + '%'}`,
        ),
      );
    const linkKeys = new Map<string, Set<string>>(); // parent form → link keys on the child
    for (const form of forms) {
      for (const f of topFieldsOfType(form.fields, 'rollup')) {
        if (f.rollup?.formId !== childFormId || !f.rollup.linkKey) continue;
        const set = linkKeys.get(form.id) ?? new Set<string>();
        set.add(f.rollup.linkKey);
        linkKeys.set(form.id, set);
      }
    }
    if (!linkKeys.size) return [];
    const keys = new Set([...linkKeys.values()].flatMap((s) => [...s]));
    const ids = new Set<string>();
    for (const p of payloads) {
      if (!p) continue;
      for (const k of keys) {
        const id = linkedId(p[k]);
        if (id) ids.add(id);
      }
    }
    if (!ids.size) return [];
    const rows = await this.db.db
      .select({ id: opsFormSubmissions.id })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, orgId),
          inArray(opsFormSubmissions.id, [...ids]),
          inArray(opsFormSubmissions.formId, [...linkKeys.keys()]),
        ),
      );
    return rows.map((r) => r.id);
  }
}
