import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import type { SaleFormMapping } from '../../../core/database/schema/sales.js';
import { LeadsService } from '../../leads/leads.service.js';
import { draftFromFormEntry } from '../contracts.js';
import { rowsOf } from '../sales-db.util.js';
import { SalesWritersService } from '../sales-writers.service.js';
import { SalesService } from '../sales.service.js';
import {
  last10Of,
  nameSimilarity,
  productTermsOf,
  readGroupAnswer,
  type SaleLinkingSettings,
} from './linking.contracts.js';
import { SaleLinkingSettingsService } from './linking-settings.service.js';
import { SaleLinkingService, subjectOfSale } from './sale-linking.service.js';
import { SaleMatcherService } from './sale-matcher.service.js';

/** A choice the bot offers in the group ("1. Gupta Marbles (Jaipur)"). */
export interface GroupChoice {
  leadId: string;
  name: string;
  city: string | null;
}

/** What the group bot should do after a sale entry is saved. */
export type AfterSaleEntry =
  | { kind: 'none' }
  | {
      kind: 'linked';
      saleId: string;
      leadId: string;
      leadName: string;
      auto: boolean;
    }
  | { kind: 'ask'; saleId: string; choices: GroupChoice[] };

/** The pending question, kept by the bot (Redis) until answered or for two hours. */
export interface PendingGroupAsk {
  organizationId: string;
  saleId: string;
  choices: GroupChoice[];
  askedAt: string;
}

export type GroupAnswerResult =
  | { kind: 'not_an_answer' }
  | { kind: 'linked'; leadId: string; leadName: string; created: boolean }
  | { kind: 'failed'; error: string };

const FORM_TTL_MS = 60_000;

/** The parts of a form question this needs (the group bot's and the form's own shapes both fit). */
export interface SaleFormField {
  key: string;
  type: string;
  label?: string;
  options?: string[];
  referenceKind?: string;
  assigneeUserIds?: string[];
}

/**
 * The group bot's side of linking (package S2). Only for forms the owner marked "records a sale",
 * and only while the sales ledger is on; for every other form these return nothing and the bot
 * behaves as before. Reached by GroupActionService through ModuleRef (no module import).
 */
@Injectable()
export class SaleLinkGroupService {
  private readonly logger = new Logger(SaleLinkGroupService.name);
  private formCache = new Map<
    string,
    { at: number; mapping: SaleFormMapping | null }
  >();

  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesService,
    private readonly writers: SalesWritersService,
    private readonly settings: SaleLinkingSettingsService,
    private readonly matcher: SaleMatcherService,
    private readonly linking: SaleLinkingService,
    private readonly leads: LeadsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The form's sale mapping when it is a sale form and the ledger is on; else null (old behaviour). */
  async saleForm(
    organizationId: string,
    formId: string | null | undefined,
  ): Promise<SaleFormMapping | null> {
    if (!formId || !(await this.settings.moduleOn(organizationId))) return null;
    const key = `${organizationId}:${formId}`;
    const hit = this.formCache.get(key);
    if (hit && Date.now() - hit.at < FORM_TTL_MS) return hit.mapping;
    const m = await this.sales
      .getFormMapping(organizationId, formId)
      .catch(() => null);
    const mapping = m?.recordsSale
      ? ((m.mapping ?? {}) as SaleFormMapping)
      : null;
    this.formCache.set(key, { at: Date.now(), mapping });
    return mapping;
  }

  /**
   * Sale forms: fill the questions the bot used to skip. A "salesperson" question (assignee, or the
   * mapped salesperson select) gets the sender when empty; a customer question (lookup to leads) gets
   * the lead found by the entry's phone, or by the name when the match is certain. Returns only the
   * answers it adds, plus the shown text of a picked lead.
   */
  async fillLookups(
    organizationId: string,
    formId: string,
    fields: SaleFormField[],
    payload: Record<string, unknown>,
    sender: { userId: string | null; name: string | null },
  ): Promise<{
    answers: Record<string, unknown>;
    shown: Record<string, string>;
  } | null> {
    const mapping = await this.saleForm(organizationId, formId);
    if (!mapping) return null;
    const st = await this.settings.get(organizationId);
    const answers: Record<string, unknown> = {};
    const shown: Record<string, string> = {};
    for (const f of fields || []) {
      if (!f?.key || payload[f.key] !== undefined) continue;
      if (f.type === 'assignee' && st.senderIsSalesperson && sender.userId) {
        const allowed = f.assigneeUserIds?.filter(Boolean);
        if (!allowed?.length || allowed.includes(sender.userId))
          answers[f.key] = sender.userId;
      }
      if (
        f.type === 'select' &&
        f.key === mapping.salesperson &&
        st.senderIsSalesperson &&
        sender.name
      ) {
        const pick = (f.options || []).find(
          (o) => nameSimilarity(sender.name, o) >= 0.8,
        );
        if (pick) answers[f.key] = pick;
      }
    }
    const customer = (fields || []).find(
      (f) =>
        f?.key &&
        f.type === 'lookup' &&
        f.referenceKind === 'lead' &&
        payload[f.key] === undefined,
    );
    if (customer) {
      const draft = draftFromFormEntry(
        { ...payload, ...answers },
        mapping,
        new Date(),
      );
      const phoneField = (fields || []).find(
        (f) => f.type === 'phone' && payload[f.key] !== undefined,
      );
      const match = await this.matcher.match(
        organizationId,
        {
          customerName: draft.customerName ?? null,
          phoneLast10: last10Of(
            draft.customerPhone ??
              (phoneField ? payload[phoneField.key] : null),
          ),
          city: draft.city ?? null,
          salespersonId: sender.userId,
          saleDate: draft.saleDate,
          productTerms: productTermsOf(draft.items ?? []),
        },
        st,
        { allowAi: false },
      );
      if (match.autoLink && match.best) {
        answers[customer.key] = match.best.leadId;
        shown[customer.key] = match.best.name || '';
      }
    }
    return { answers, shown };
  }

  /**
   * After a sale-form entry from a group is saved: make its sale now (S1 writer, idempotent), match it,
   * and say what the bot should do: nothing, tell the link it made, or ask once for the customer.
   */
  async afterEntrySaved(
    organizationId: string,
    formId: string,
    submissionId: string,
  ): Promise<AfterSaleEntry> {
    try {
      if (!(await this.saleForm(organizationId, formId)))
        return { kind: 'none' };
      const sale = await this.writers.syncFormEntry(
        organizationId,
        submissionId,
      );
      if (!sale || sale.status === 'cancelled') return { kind: 'none' };
      if (sale.leadId) return { kind: 'none' }; // linked by the entry's own phone / link: nothing to say
      const out = await this.linking.processSale(
        organizationId,
        sale.id,
        'group',
      );
      if (!out) return { kind: 'none' };
      if (out.linked && out.leadId) {
        return {
          kind: 'linked',
          saleId: sale.id,
          leadId: out.leadId,
          leadName:
            out.match?.best?.name ||
            (await this.leadName(organizationId, out.leadId)),
          auto: true,
        };
      }
      const st = await this.settings.get(organizationId);
      if (!st.askInGroup || out.proposal.groupAsk) return { kind: 'none' };
      const choices = out.proposal.candidates
        .filter((c) => c.confidence >= 0.3)
        .slice(0, 3)
        .map((c) => ({ leadId: c.leadId, name: c.name || '-', city: c.city }));
      return { kind: 'ask', saleId: sale.id, choices };
    } catch (err) {
      this.logger.warn(
        `sale link after group entry failed: ${String((err as Error)?.message || err)}`,
      );
      return { kind: 'none' };
    }
  }

  /** The bot asked: remember it on the proposal, so it never asks twice for the same sale. */
  async markAsked(
    organizationId: string,
    saleId: string,
    ask: { messageId: string | null; groupJid: string },
  ) {
    await this.linking.setGroupAsk(organizationId, saleId, {
      ...ask,
      askedAt: new Date().toISOString(),
    });
  }

  /**
   * A reply to the bot's question. A phone number links to that lead (or creates the customer when no
   * lead has it), a listed number picks that choice, "new" creates the customer. Anything else is not
   * an answer: the bot drops the question and reads the message as usual.
   */
  async answer(
    ask: PendingGroupAsk,
    text: string,
    actorUserId: string | null,
  ): Promise<GroupAnswerResult> {
    const org = ask.organizationId;
    const a = readGroupAnswer(text, ask.choices.length);
    if (a.kind === 'none') return { kind: 'not_an_answer' };
    try {
      const sale = await this.sales.getRaw(org, ask.saleId);
      if (!sale || sale.status === 'cancelled')
        return { kind: 'failed', error: 'Sale not found' };
      if (sale.leadId)
        return {
          kind: 'linked',
          leadId: sale.leadId,
          leadName: await this.leadName(org, sale.leadId),
          created: false,
        };
      let leadId: string | null = null;
      let created = false;
      if (a.kind === 'choice') leadId = ask.choices[a.index]?.leadId ?? null;
      if (a.kind === 'phone') {
        const st = await this.settings.get(org);
        const m = await this.matcher.match(
          org,
          { ...subjectOfSale(sale), phoneLast10: a.last10 },
          st,
          { allowAi: false },
        );
        leadId = m.method === 'phone' ? (m.best?.leadId ?? null) : null;
        if (!leadId) {
          leadId = await this.createLead(
            org,
            actorUserId,
            sale.customerName,
            a.raw,
            sale.city,
            sale.salespersonId,
          );
          created = true;
        }
      }
      if (a.kind === 'new') {
        leadId = await this.createLead(
          org,
          actorUserId,
          sale.customerName,
          sale.customerPhone,
          sale.city,
          sale.salespersonId,
        );
        created = true;
      }
      if (!leadId) return { kind: 'not_an_answer' };
      await this.linking.linkSale(
        org,
        sale.id,
        leadId,
        actorUserId,
        created ? 'created_lead' : 'group',
      );
      return {
        kind: 'linked',
        leadId,
        leadName: await this.leadName(org, leadId),
        created,
      };
    } catch (err) {
      return {
        kind: 'failed',
        error: String((err as Error)?.message || err).slice(0, 200),
      };
    }
  }

  private async createLead(
    org: string,
    actorUserId: string | null,
    name: string | null,
    phone: string | null,
    city: string | null,
    salespersonId: string | null,
  ): Promise<string> {
    const lead = await this.leads.create(org, actorUserId, {
      name: (name || phone || 'Customer').slice(0, 255),
      ...(phone ? { phone } : {}),
      ...(city ? { customerData: { city } } : {}),
      ...(salespersonId ? { assignedUserId: salespersonId } : {}),
    });
    if (!lead?.id) throw new Error('The lead could not be created');
    return lead.id;
  }

  private async leadName(org: string, leadId: string): Promise<string> {
    const [r] = rowsOf<{ name: string | null }>(
      await this.db.execute(
        sql`select name from leads where id = ${leadId} and organization_id = ${org}`,
      ),
    );
    return r?.name || '';
  }

  /** For tests and the settings page: the linking settings in force. */
  linkingSettings(org: string): Promise<SaleLinkingSettings> {
    return this.settings.get(org);
  }
}
