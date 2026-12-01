import { Injectable, Logger, Optional } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  opsFormSubmissions,
  opsForms,
  type OpsFieldDefinition,
  type OpsFormLeadLink,
} from '../../core/database/schema/operations.js';
import { leadActivities, leadStages, leads } from '../../core/database/schema/leads.js';
import {
  OPS_SUBMISSION_CREATED_EVENT,
  OPS_SUBMISSION_UPDATED_EVENT,
  type OpsSubmissionEvent,
} from '../operations/forms/forms.service.js';
import {
  OPS_FORM_LEAD_LINK_CHANGED_EVENT,
  isVisitFormSql,
  leadLinkFieldKey,
  phoneLast10,
  type OpsFormLeadLinkChangedEvent,
} from '../operations/forms/form-lead-link.util.js';
import { LeadsService } from './leads.service.js';
import { phoneMatchKeySql } from '../../shared/utils/phone.util.js';
import { META_CAPI_SIGNAL_EVENT, type MetaCapiSignalEvent } from '../../shared/events/meta-capi.event.js';
import { OPS_SUBMISSION_LEAD_LINKED_EVENT, type OpsSubmissionLeadLinkedEvent } from '../sales/contracts.js';

/** SQL: last 10 digits of a phone column. */
const last10Sql = (col: unknown) => phoneMatchKeySql(col);

/**
 * Operations Forms ↔ leads. A form's phone question flagged `linkToLead` matches every slip to
 * the lead with that number; `settings.leadLink` says whether a missing lead is created and which
 * lead actions (stage, tags, lead fields, owner, note) run when a slip first links to a lead.
 */
@Injectable()
export class FormLeadLinkService {
  private readonly logger = new Logger(FormLeadLinkService.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly leadsService: LeadsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private get db() {
    return this.databaseService.db;
  }

  @OnEvent(OPS_SUBMISSION_CREATED_EVENT, { async: true })
  async onSubmitted(e: OpsSubmissionEvent) {
    await this.safeLink(e, true);
  }

  /** An edit can change the phone: re-match; actions run only when the slip lands on a new lead. */
  @OnEvent(OPS_SUBMISSION_UPDATED_EVENT, { async: true })
  async onEdited(e: OpsSubmissionEvent) {
    await this.safeLink(e, true);
  }

  /** Link just switched on (or moved to another phone question): match the form's old slips. */
  @OnEvent(OPS_FORM_LEAD_LINK_CHANGED_EVENT, { async: true })
  async onLinkChanged(e: OpsFormLeadLinkChangedEvent) {
    try {
      const n = await this.relinkForm(e.organizationId, e.formId);
      this.logger.log(`Form ${e.formId}: linked ${n} old slip(s) to leads`);
    } catch (err) {
      this.logger.warn(`Form ${e.formId} re-link failed: ${err instanceof Error ? err.message : err}`);
    }
  }

  private async safeLink(e: OpsSubmissionEvent, fresh: boolean) {
    try {
      await this.linkSubmission(e.organizationId, e.submissionId, {
        actorId: e.actorId,
        createLead: fresh,
        runActions: fresh,
      });
    } catch (err) {
      this.logger.warn(
        `Slip ${e.submissionId} lead link failed: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  /**
   * Match one slip to its lead. Old slips (re-link) never create leads or run actions — they
   * only get linked and show on the lead timeline.
   */
  async linkSubmission(
    organizationId: string,
    submissionId: string,
    opts: { actorId: string | null; createLead: boolean; runActions: boolean },
  ): Promise<string | null> {
    const [row] = await this.db
      .select({
        id: opsFormSubmissions.id,
        payload: opsFormSubmissions.payload,
        leadId: opsFormSubmissions.leadId,
        createdAt: opsFormSubmissions.createdAt,
        deletedAt: opsFormSubmissions.deletedAt,
        formId: opsForms.id,
        formName: opsForms.name,
        fields: opsForms.fields,
        settings: opsForms.settings,
        formDeletedAt: opsForms.deletedAt,
      })
      .from(opsFormSubmissions)
      .innerJoin(opsForms, eq(opsForms.id, opsFormSubmissions.formId))
      .where(
        and(
          eq(opsFormSubmissions.id, submissionId),
          eq(opsFormSubmissions.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row || row.deletedAt || row.formDeletedAt) return null;

    const key = leadLinkFieldKey(row.fields as OpsFieldDefinition[]);
    if (!key) return row.leadId;
    const payload = (row.payload ?? {}) as Record<string, unknown>;
    const last10 = phoneLast10(payload[key]);
    const link = ((row.settings as { leadLink?: OpsFormLeadLink } | null)?.leadLink ?? {}) as OpsFormLeadLink;

    let leadId = last10 ? await this.findLeadByPhone(organizationId, last10) : null;
    if (!leadId && last10 && opts.createLead && link.createLead) {
      const nameAnswer = link.nameKey ? payload[link.nameKey] : undefined;
      const name =
        (typeof nameAnswer === 'string' && nameAnswer.trim()) || String(payload[key] ?? last10);
      const created = await this.leadsService.create(organizationId, opts.actorId, {
        name: name.slice(0, 255),
        phone: String(payload[key]),
      });
      leadId = created?.id ?? null;
    }
    if (leadId === row.leadId) return leadId;

    await this.db
      .update(opsFormSubmissions)
      .set({ leadId, leadLinkedAt: leadId ? new Date() : null })
      .where(eq(opsFormSubmissions.id, row.id));
    if (!leadId) return null;

    await this.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'form_submitted',
      description: `Filled "${row.formName}"`,
      performedById: opts.actorId,
      metadata: {
        formId: row.formId,
        formName: row.formName,
        submissionId: row.id,
      },
      createdAt: row.createdAt,
    });

    // Sales ledger (S1): a sale entry saved before this link now gets its lead.
    const linked: OpsSubmissionLeadLinkedEvent = { organizationId, submissionId: row.id, leadId };
    this.events?.emit(OPS_SUBMISSION_LEAD_LINKED_EVENT, linked);

    if (opts.runActions && link.actions) {
      await this.applyActions(organizationId, leadId, opts.actorId, row.formName, payload, link);
    }
    // A slip on an ad lead (the visit form among them): tell Meta within minutes, not at the hourly sync.
    if (opts.runActions) {
      const signal: MetaCapiSignalEvent = { organizationId, leadId, reason: 'visit_form' };
      this.events?.emit(META_CAPI_SIGNAL_EVENT, signal);
    }
    return leadId;
  }

  /** Re-match every live slip of a form (no lead creation, no actions). */
  async relinkForm(organizationId: string, formId: string): Promise<number> {
    const rows = await this.db
      .select({ id: opsFormSubmissions.id })
      .from(opsFormSubmissions)
      .where(
        and(
          eq(opsFormSubmissions.organizationId, organizationId),
          eq(opsFormSubmissions.formId, formId),
          isNull(opsFormSubmissions.deletedAt),
        ),
      );
    let linked = 0;
    for (const r of rows) {
      const id = await this.linkSubmission(organizationId, r.id, {
        actorId: null,
        createLead: false,
        runActions: false,
      });
      if (id) linked += 1;
    }
    return linked;
  }

  /** Forms with a phone question linked to leads, and how many leads filled each (Filled form filter). */
  async listLinkedForms(organizationId: string, scope?: { userId: string; role: string }) {
    const agentOnly = scope?.role === 'agent' ? sql`AND l.assigned_user_id = ${scope.userId}` : sql``;
    const result = await this.db.execute(sql`
      SELECT f.id AS form_id, f.name,
        ${isVisitFormSql} AS is_visit_form,
        (
          SELECT count(DISTINCT s.lead_id)::int
          FROM ops_form_submissions s
          JOIN leads l ON l.id = s.lead_id AND l.deleted_at IS NULL ${agentOnly}
          WHERE s.form_id = f.id AND s.organization_id = ${organizationId} AND s.deleted_at IS NULL
        ) AS lead_count
      FROM ops_forms f
      WHERE f.organization_id = ${organizationId}
        AND f.deleted_at IS NULL
        AND f.fields @> '[{"linkToLead": true}]'::jsonb
      ORDER BY f.name
    `);
    const rows = ((result as any)?.rows ?? result) as any[];
    return rows.map((r) => ({
      formId: String(r.form_id),
      name: String(r.name ?? ''),
      isVisitForm: r.is_visit_form === true,
      leadCount: Number(r.lead_count) || 0,
    }));
  }

  /** Open deal first, then the most recently touched one. */
  private async findLeadByPhone(organizationId: string, last10: string): Promise<string | null> {
    const result = await this.db.execute(sql`
      SELECT l.id
      FROM leads l
      LEFT JOIN conversations c ON c.id = l.conversation_id
      WHERE l.organization_id = ${organizationId}
        AND l.deleted_at IS NULL
        AND (
          ${last10Sql(sql`l.phone`)} = ${last10}
          OR ${last10Sql(sql`c.customer_phone`)} = ${last10}
        )
      ORDER BY l.is_open DESC, l.updated_at DESC
      LIMIT 1
    `);
    const rows = ((result as any)?.rows ?? result) as Array<{ id: string }>;
    return rows[0]?.id ?? null;
  }

  /** Each action stands alone: one failing (e.g. a deleted stage) does not stop the rest. */
  private async applyActions(
    organizationId: string,
    leadId: string,
    actorId: string | null,
    formName: string,
    payload: Record<string, unknown>,
    link: OpsFormLeadLink,
  ) {
    const actions = link.actions!;
    const run = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (err) {
        this.logger.warn(
          `Form "${formName}" → lead ${leadId}: ${what} failed: ${err instanceof Error ? err.message : err}`,
        );
      }
    };
    const [lead] = await this.db
      .select({
        tags: leads.tags,
        stageId: leads.stageId,
        assignedUserId: leads.assignedUserId,
        stageKind: leadStages.kind,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!lead) return;

    const closed = lead.stageKind === 'won' || lead.stageKind === 'lost';
    if (actions.stageId && actions.stageId !== lead.stageId && !closed) {
      await run('stage', () =>
        this.leadsService.update(organizationId, actorId, leadId, { stageId: actions.stageId }, undefined, {
          stageChangeDescription: `Stage changed by form "${formName}"`,
          stageChangeMetadata: { source: 'ops_form', formName },
        }),
      );
    }
    if (actions.tags?.length) {
      const current = (lead.tags ?? []) as string[];
      const lower = new Set(current.map((t) => t.toLowerCase()));
      const add = actions.tags.filter((t) => !lower.has(t.toLowerCase()));
      if (add.length) {
        await run('tags', () =>
          this.leadsService.update(organizationId, actorId, leadId, { tags: [...current, ...add] }),
        );
      }
    }
    if (actions.fieldMap) {
      const values: Record<string, unknown> = {};
      for (const [leadKey, formKey] of Object.entries(actions.fieldMap)) {
        const v = payload[formKey];
        if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue;
        values[leadKey] = Array.isArray(v) ? v.join(', ') : v;
      }
      if (Object.keys(values).length) {
        await run('lead fields', () =>
          this.leadsService.updateLeadFields(organizationId, actorId as string, leadId, values),
        );
      }
    }
    if (actions.assign) {
      const target = actions.assign.mode === 'submitter' ? actorId : actions.assign.userId;
      const skip =
        !target ||
        target === lead.assignedUserId ||
        (actions.assign.onlyIfUnassigned !== false && !!lead.assignedUserId);
      if (!skip) {
        await run('assign', () =>
          this.leadsService.assign(organizationId, actorId, leadId, { userId: target }),
        );
      }
    }
    if (actions.note) {
      await run('note', () =>
        this.leadsService.addNote(organizationId, actorId, leadId, {
          content: actions.note!.replace(/\{form\}/g, formName),
        }),
      );
    }
  }
}
