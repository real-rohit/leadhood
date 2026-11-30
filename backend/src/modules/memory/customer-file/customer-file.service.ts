import { looksLikeContactNotName } from '../../leads/utils/lead-name.util.js';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { leads, memoryFacts } from '../../../core/database/schema/index.js';
import {
  FACT_TOPICS,
  type FactTopic,
  type MemoryFact,
  type MemoryScope,
} from '../contracts.js';
import { MemoryStoreService } from '../memory-store.service.js';
import {
  MemorySettingsService,
  assertCanManageMemory,
} from '../memory-settings.service.js';
import { MemoryEmbedderService } from '../memory-embedder.service.js';
import { MemoryService, type MemoryViewer } from '../memory.service.js';
import {
  BUYER_MIND_FIELDS,
  CUSTOMER_FILE_DEFAULT_TOKENS,
  type BuyerMindField,
  type CustomerFileForPrompt,
  type CustomerFileProvider,
  type CustomerFileView,
} from './customer-file.contracts.js';
import {
  buildCustomerFileText,
  clampBudget,
  groupFacts,
  toFileFact,
} from './customer-file.util.js';
import { BuyerMindService } from './buyer-mind.service.js';
import { DealMemoryService } from './deal-memory.service.js';
import { parseBusinessFacts } from './business-facts.util.js';

/** F4: an email / phone / link in the name field is not a name the AI may greet with. */
const nameOrNull = (n: string | null | undefined) =>
  n && !looksLikeContactNotName(n) ? n : null;

const FACTS_READ = 120;
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * The customer file (chat brain v3 P5). One short, always-in-prompt file per lead: who they are,
 * project, taste, what was shown, open objections, promises, last state (buyer mind) and the deal so
 * far, within a token budget. Implements CustomerFileProvider for brain v3 (P4): reading never calls
 * a model and never throws into a turn; markUsed counts the facts a sent reply used.
 *
 * Also the read / correct surface for the web panel, the phone card and MCP, with MemoryService's
 * permission rules (a lead's file: owner / admin / org-wide roles, or the assigned member).
 */
@Injectable()
export class CustomerFileService implements CustomerFileProvider {
  private readonly logger = new Logger(CustomerFileService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly store: MemoryStoreService,
    private readonly settings: MemorySettingsService,
    private readonly embedder: MemoryEmbedderService,
    private readonly memory: MemoryService,
    private readonly buyerMind: BuyerMindService,
    private readonly deals: DealMemoryService,
  ) {}

  private async enabled(organizationId: string): Promise<boolean> {
    try {
      const s = await this.settings.state(organizationId);
      return s.enabled && s.mode !== 'off' && s.customerFile;
    } catch {
      return false;
    }
  }

  private async leadRow(organizationId: string, leadId: string) {
    if (!UUID.test(leadId)) return null;
    const [row] = await this.database.db
      .select({ id: leads.id, name: leads.name })
      .from(leads)
      .where(
        and(eq(leads.organizationId, organizationId), eq(leads.id, leadId)),
      )
      .limit(1);
    return row ?? null;
  }

  /** Live lead-scope facts (not archived), most useful first. */
  private async leadFacts(
    organizationId: string,
    leadId: string,
  ): Promise<MemoryFact[]> {
    return this.store.listLive(organizationId, [{ kind: 'lead', id: leadId }], {
      limit: FACTS_READ,
    });
  }

  /** Build the text (no permission check: callers are the server-side reply path or a checked view). */
  private async build(
    organizationId: string,
    leadId: string,
    tokenBudget: number,
    name: string | null,
  ): Promise<CustomerFileForPrompt> {
    const [facts, mind, deal] = await Promise.all([
      this.leadFacts(organizationId, leadId),
      this.buyerMind.get(organizationId, leadId),
      this.deals.forLead(organizationId, leadId),
    ]);
    return buildCustomerFileText({
      name,
      facts,
      buyerMind: mind.state,
      buyerMindVersion: mind.version,
      deal,
      tokenBudget,
    });
  }

  // ───────────────────────── CustomerFileProvider (P4) ─────────────────────────

  async getForPrompt(
    organizationId: string,
    leadId: string,
    tokenBudget = CUSTOMER_FILE_DEFAULT_TOKENS,
  ): Promise<CustomerFileForPrompt> {
    const empty = (
      why: CustomerFileForPrompt['empty'],
    ): CustomerFileForPrompt => ({
      text: '',
      factIds: [],
      dealItemIds: [],
      tokens: 0,
      buyerMindVersion: 0,
      empty: why,
    });
    try {
      if (!(await this.enabled(organizationId))) return empty('off');
      const lead = await this.leadRow(organizationId, leadId);
      if (!lead) return empty('no_lead');
      return await this.build(
        organizationId,
        leadId,
        clampBudget(tokenBudget, CUSTOMER_FILE_DEFAULT_TOKENS),
        nameOrNull(lead.name),
      );
    } catch (e) {
      this.logger.warn(
        `customer file read failed for lead ${leadId}: ${e instanceof Error ? e.message : e}`,
      );
      return empty('nothing_known');
    }
  }

  /**
   * A sent reply used the file: bump used_count / last_used_at on those facts. Only ids that are live
   * facts of this lead in this org count (a stray id from elsewhere is ignored). Returns the count.
   */
  async markUsed(
    organizationId: string,
    leadId: string,
    factIds: string[],
  ): Promise<number> {
    try {
      const ids = [
        ...new Set((factIds || []).filter((i) => UUID.test(i))),
      ].slice(0, 50);
      if (!ids.length || !UUID.test(leadId)) return 0;
      const rows = await this.database.db
        .select({ id: memoryFacts.id })
        .from(memoryFacts)
        .where(
          and(
            eq(memoryFacts.organizationId, organizationId),
            eq(memoryFacts.scopeKind, 'lead'),
            eq(memoryFacts.scopeId, leadId),
            inArray(memoryFacts.id, ids),
            isNull(memoryFacts.deletedAt),
          ),
        );
      const own = rows.map((r) => r.id);
      await this.store.markUsed(organizationId, own);
      return own.length;
    } catch (e) {
      this.logger.warn(
        `customer file markUsed failed: ${e instanceof Error ? e.message : e}`,
      );
      return 0;
    }
  }

  // ───────────────────────── Web / app / MCP ─────────────────────────

  private scope(leadId: string): MemoryScope {
    if (!UUID.test(leadId)) throw new BadRequestException('leadId is required');
    return { kind: 'lead', id: leadId };
  }

  /** Same gate as the memory API (agentMemoryV2 module, api: 'memory'), so MCP and the web agree. */
  private async ensureMemoryOn(v: MemoryViewer): Promise<void> {
    const s = await this.settings.state(v.organizationId);
    if (!s.enabled)
      throw new ForbiddenException(
        'Agent memory v2 is off for this organization',
      );
  }

  async view(v: MemoryViewer, leadId: string): Promise<CustomerFileView> {
    await this.ensureMemoryOn(v);
    const scope = this.scope(leadId);
    await this.memory.assertScope(v, scope, false);
    const lead = await this.leadRow(v.organizationId, leadId);
    if (!lead) throw new NotFoundException('Lead not found');
    const [facts, mind, deal, enabled] = await Promise.all([
      this.leadFacts(v.organizationId, leadId),
      this.buyerMind.get(v.organizationId, leadId),
      this.deals.forLead(v.organizationId, leadId),
      this.enabled(v.organizationId),
    ]);
    const promptPreview = buildCustomerFileText({
      name: nameOrNull(lead.name),
      facts,
      buyerMind: mind.state,
      buyerMindVersion: mind.version,
      deal,
      tokenBudget: CUSTOMER_FILE_DEFAULT_TOKENS,
    });
    return {
      leadId,
      enabled,
      sections: groupFacts(facts).map((s) => ({
        topic: s.topic,
        facts: s.facts.map(toFileFact),
      })),
      buyerMind: {
        state: mind.state,
        version: mind.version,
        computedAt: mind.computedAt,
        model: mind.model,
      },
      deal,
      promptPreview,
    };
  }

  private async leadFact(
    v: MemoryViewer,
    leadId: string,
    factId: string,
  ): Promise<MemoryFact> {
    await this.ensureMemoryOn(v);
    const scope = this.scope(leadId);
    await this.memory.assertScope(v, scope, true);
    const f = await this.store.get(v.organizationId, factId);
    if (!f || f.scope.kind !== 'lead' || f.scope.id !== leadId)
      throw new NotFoundException('Memory not found');
    return f;
  }

  /**
   * Staff correction of one fact: edit the text (new version kept), confirm it (checked, trusted),
   * mark it wrong (removed, reason kept), move it to another section, or set a re-check date.
   */
  async correctFact(
    v: MemoryViewer,
    leadId: string,
    factId: string,
    input: {
      action: 'edit' | 'confirm' | 'wrong';
      text?: string;
      topic?: string;
      reviewAt?: string | null;
    },
  ) {
    const f = await this.leadFact(v, leadId, factId);
    if (f.validTo)
      throw new BadRequestException(
        'This fact was replaced; edit the newer one',
      );
    const topic =
      input.topic !== undefined ? this.topic(input.topic) : undefined;
    const reviewAt =
      input.reviewAt === undefined
        ? undefined
        : input.reviewAt
          ? this.date(input.reviewAt)
          : null;
    if (input.action === 'edit') {
      if (!input.text?.trim())
        throw new BadRequestException('text is required');
      const embedding = await this.embedder.embed(v.organizationId, input.text);
      await this.store.editText(
        v.organizationId,
        factId,
        { text: input.text },
        v.userId,
        embedding,
      );
      // An edit by a person is a check by a person.
      return this.store.classify(
        v.organizationId,
        factId,
        { verdict: 'confirm', topic, reviewAt },
        v.userId,
      );
    }
    if (input.action === 'confirm' || input.action === 'wrong') {
      return this.store.classify(
        v.organizationId,
        factId,
        { verdict: input.action, topic, reviewAt },
        v.userId,
      );
    }
    throw new BadRequestException('action must be edit, confirm or wrong');
  }

  /** A person adds a fact to the file (staff provenance: checked). */
  async addFact(
    v: MemoryViewer,
    leadId: string,
    input: { text: string; topic?: string; slotKey?: string },
  ) {
    await this.ensureMemoryOn(v);
    const scope = this.scope(leadId);
    await this.memory.assertScope(v, scope, true);
    if (!(await this.leadRow(v.organizationId, leadId)))
      throw new NotFoundException('Lead not found');
    if (!input.text?.trim()) throw new BadRequestException('text is required');
    const isOwner = ['owner', 'admin', 'super_admin'].includes(v.role);
    const embedding = await this.embedder.embed(v.organizationId, input.text);
    const res = await this.store.add(
      v.organizationId,
      {
        scope,
        text: input.text,
        slotKey: input.slotKey ?? null,
        provenance: isOwner ? 'owner' : 'staff',
        importance: 0.8,
        sourceRefs: [{ kind: 'manual' }],
        createdBy: v.userId,
        topic: input.topic ? this.topic(input.topic) : null,
        factClass: 'verified',
      },
      embedding,
    );
    return toFileFact(res.fact);
  }

  async correctBuyerMind(
    v: MemoryViewer,
    leadId: string,
    input: {
      field: string;
      verdict: 'confirm' | 'wrong';
      value?: string | null;
    },
  ) {
    await this.ensureMemoryOn(v);
    const scope = this.scope(leadId);
    await this.memory.assertScope(v, scope, true);
    if (!(BUYER_MIND_FIELDS as readonly string[]).includes(input.field))
      throw new BadRequestException('Unknown buyer-mind field');
    if (input.verdict !== 'confirm' && input.verdict !== 'wrong')
      throw new BadRequestException('verdict must be confirm or wrong');
    if (!(await this.leadRow(v.organizationId, leadId)))
      throw new NotFoundException('Lead not found');
    return this.buyerMind.correct(
      v.organizationId,
      leadId,
      input.field as BuyerMindField,
      { value: input.value, verdict: input.verdict },
      v.userId,
    );
  }

  /** Owner asks for a fresh buyer-mind read now (one model call). */
  async refreshBuyerMind(v: MemoryViewer, leadId: string) {
    await this.ensureMemoryOn(v);
    const scope = this.scope(leadId);
    await this.memory.assertScope(v, scope, true);
    if (!(await this.enabled(v.organizationId)))
      throw new BadRequestException(
        'Turn on the customer file in Settings → AI memory first',
      );
    return this.buyerMind.runForLead(v.organizationId, leadId, { force: true });
  }

  /**
   * Business facts (P2 seed shape) → trusted org-scope facts with owner provenance. Owner / admin only.
   * Each key is a slot (business.<key>), so importing again supersedes the old value instead of adding
   * a copy. Facts marked needs_owner_check are skipped unless includeUnchecked; they are imported with a
   * review date of today when included. dryRun reports without writing.
   */
  async importBusinessFacts(
    v: MemoryViewer,
    input: { facts: unknown; dryRun?: boolean; includeUnchecked?: boolean },
  ) {
    await this.ensureMemoryOn(v);
    assertCanManageMemory(v.role);
    let parsed;
    try {
      parsed = parseBusinessFacts(input.facts);
    } catch (e) {
      throw new BadRequestException(
        e instanceof Error ? e.message : 'Bad facts file',
      );
    }
    const scope: MemoryScope = { kind: 'org', id: v.organizationId };
    const out = {
      added: 0,
      superseded: 0,
      unchanged: 0,
      skipped: [...parsed.skipped],
      dryRun: !!input.dryRun,
      facts: [] as { slotKey: string; text: string; action: string }[],
    };
    for (const row of parsed.rows) {
      if (row.needsOwnerCheck && !input.includeUnchecked) {
        out.skipped.push({ key: row.slotKey, reason: 'needs owner check' });
        continue;
      }
      if (input.dryRun) {
        const cur = await this.store.liveSlot(
          v.organizationId,
          scope,
          row.slotKey,
        );
        const action = !cur
          ? 'add'
          : cur.text === row.text
            ? 'unchanged'
            : 'supersede';
        out.facts.push({ slotKey: row.slotKey, text: row.text, action });
        if (action === 'add') out.added++;
        else if (action === 'supersede') out.superseded++;
        else out.unchanged++;
        continue;
      }
      const now = new Date();
      const reviewAt = row.needsOwnerCheck
        ? now
        : row.reviewDays
          ? new Date(now.getTime() + row.reviewDays * 86_400_000)
          : null;
      const embedding = await this.embedder.embed(v.organizationId, row.text);
      const res = await this.store.add(
        v.organizationId,
        {
          scope,
          text: row.text,
          slotKey: row.slotKey,
          provenance: 'owner',
          importance: 0.8,
          confidence: row.needsOwnerCheck ? 0.6 : 0.95,
          memType: 'semantic',
          factClass: row.needsOwnerCheck ? 'stated' : 'verified',
          reviewAt,
          sourceRefs: [
            { kind: 'manual', table: 'business-facts.json' },
            ...row.ruleIds.map((id) => ({
              kind: 'legacy' as const,
              table: 'ai_behavior_rules',
              id,
            })),
          ],
          createdBy: v.userId,
        },
        embedding,
      );
      out.facts.push({
        slotKey: row.slotKey,
        text: row.text,
        action: res.action,
      });
      if (res.action === 'add') out.added++;
      else if (res.action === 'supersede') out.superseded++;
      else out.unchanged++;
    }
    return out;
  }

  private topic(t: string): FactTopic {
    if (!(FACT_TOPICS as readonly string[]).includes(t))
      throw new BadRequestException('Unknown section');
    return t as FactTopic;
  }

  private date(s: string): Date {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) throw new BadRequestException('Bad date');
    return d;
  }
}
