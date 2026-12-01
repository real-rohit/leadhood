import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { DiscoveryFeedbackSearchRow } from '../../../../core/database/schema/discovery_feedback.js';
import { DiscoveryFeedbackRepository } from './discovery-feedback.repository.js';
import { DiscoveryFeedbackService } from './discovery-feedback.service.js';
import {
  isAiMessage,
  isAskedAgain,
  looksLikeRejection,
  otherProductsSent,
} from './signals.util.js';

const EVERY_MS = 60 * 60_000;
const FIRST_RUN_MS = 5 * 60_000;
/** Look at a search once this much chat time has passed after it. */
const AFTER_MIN = 60;
const WINDOW_MS = 60 * 60_000;

export interface SignalRunResult {
  scanned: number;
  proposed: number;
  evidence: number;
}

/**
 * Automatic signals of "teach product search" (D5). Hourly (off under DISABLE_BACKGROUND_WORKERS
 * and in tests) and on demand. Everything it finds is a PROPOSAL in the corrections queue; nothing
 * changes search until the owner or an admin approves it.
 *
 * - staff_sent_other: a person sent other products (message productIds) within an hour of the AI's suggestion.
 * - customer_rejected / asked_again: the customer said "not this" or asked the same thing again soon after.
 * - outcome: a shown lot later led to a visit, proforma or sale (ledger outcomes), with counts.
 */
@Injectable()
export class DiscoveryFeedbackSignalsService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(DiscoveryFeedbackSignalsService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly repo: DiscoveryFeedbackRepository,
    private readonly feedback: DiscoveryFeedbackService,
  ) {}

  onModuleInit() {
    if (
      process.env.DISABLE_BACKGROUND_WORKERS === 'true' ||
      process.env.NODE_ENV === 'test'
    )
      return;
    const first = setTimeout(() => void this.runAll(), FIRST_RUN_MS);
    const every = setInterval(() => void this.runAll(), EVERY_MS);
    first.unref();
    every.unref();
    this.timers.push(first, every);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  async runAll() {
    if (this.running) return;
    this.running = true;
    try {
      for (const org of await this.repo.orgsWithEngineV2()) {
        try {
          const r = await this.runOrg(org);
          if (r.proposed || r.evidence)
            this.logger.log(
              `[search-feedback] org=${org} scanned=${r.scanned} proposed=${r.proposed} evidence=${r.evidence}`,
            );
        } catch (e: any) {
          this.logger.warn(
            `[search-feedback] signals failed (org=${org}): ${e?.message || e}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  async runOrg(organizationId: string): Promise<SignalRunResult> {
    const s = await this.feedback.settings(organizationId);
    if (!s.active || !s.autoSignals)
      return { scanned: 0, proposed: 0, evidence: 0 };
    const searches = await this.repo.searchesToScan(organizationId, AFTER_MIN);
    let proposed = 0;
    for (const search of searches)
      proposed += await this.scanSearch(organizationId, search);
    await this.repo.markScanned(
      organizationId,
      searches.map((x) => x.id),
    );
    const evidence = await this.outcomeEvidence(organizationId);
    return { scanned: searches.length, proposed, evidence };
  }

  /** Chat right after one search: staff sent other products, the customer said no, or asked again. */
  async scanSearch(
    org: string,
    search: DiscoveryFeedbackSearchRow,
  ): Promise<number> {
    if (!search.conversationId || !search.shownIds.length) return 0;
    const from = search.createdAt;
    const to = new Date(from.getTime() + WINDOW_MS);
    const msgs: any[] = await this.repo.messagesBetween(
      org,
      search.conversationId,
      from,
      to,
      80,
    );
    const text = search.askedFor || search.query;
    const line = (m: any) => ({
      who: m.senderType === 'customer' ? 'customer' : 'business',
      text: String(m.content || '').slice(0, 300),
      at: new Date(m.createdAt).toISOString(),
    });
    let n = 0;
    const staff = msgs.find(
      (m) =>
        m.senderType === 'user' &&
        !isAiMessage(m.senderType, m.metadata) &&
        otherProductsSent(m.metadata, search.shownIds).length,
    );
    if (staff) {
      const other = otherProductsSent(staff.metadata, search.shownIds);
      const names = await this.feedback.productNames(org, [other[0]]);
      const r = await this.feedback.proposeSignal(org, search, {
        kind: 'pair',
        signal: 'staff_sent_other',
        title: `A team member sent ${names.get(other[0]) || 'another product'} right after the AI's suggestion for "${text}"`,
        payload: {
          positiveProductId: other[0],
          negativeProductIds: search.shownIds,
          otherProductIds: other,
        },
        evidence: { messages: [line(staff)] },
        dedupeKey: `staff:${search.id}`,
      });
      if (r) n++;
    }
    // Customer lines after the AI's answer.
    const firstAi = msgs.findIndex((m) =>
      isAiMessage(m.senderType, m.metadata),
    );
    const after = firstAi >= 0 ? msgs.slice(firstAi + 1) : [];
    const reject = after.find(
      (m) =>
        m.senderType === 'customer' &&
        looksLikeRejection(String(m.content || '')),
    );
    if (reject) {
      const r = await this.feedback.proposeSignal(org, search, {
        kind: 'miss',
        signal: 'customer_rejected',
        title: `The customer turned down what was shown for "${text}"`,
        payload: { shownIds: search.shownIds },
        evidence: { messages: [line(reject)] },
        dedupeKey: `reject:${search.id}`,
      });
      if (r) n++;
    }
    const again = (
      await this.repo.searchesForConversation(org, search.conversationId, 50)
    ).find(
      (x) =>
        x.id !== search.id &&
        x.createdAt > from &&
        x.createdAt <= to &&
        isAskedAgain(search.requestKey, x.requestKey),
    );
    if (again && !reject) {
      const r = await this.feedback.proposeSignal(org, search, {
        kind: 'miss',
        signal: 'asked_again',
        title: `The customer asked again for "${text}" soon after the AI's answer`,
        payload: { shownIds: search.shownIds, againSearchId: again.id },
        evidence: { againAskedFor: again.askedFor || again.query },
        dedupeKey: `again:${search.id}`,
      });
      if (r) n++;
    }
    return n;
  }

  /**
   * Shown lots that later led to a visit, proforma or sale (ledger outcomes of the chat's lead, up to
   * 30 days after). A proforma counts for the lots on it; a visit or sale counts for the first shown lot.
   * One proposal per request and lot; a pending one gets its counts refreshed.
   */
  async outcomeEvidence(org: string): Promise<number> {
    const searches = await this.repo.searchesWithShown(org, 1, 30);
    const agg = new Map<
      string,
      {
        search: DiscoveryFeedbackSearchRow;
        productId: string;
        visits: Set<string>;
        proformas: Set<string>;
        sales: Set<string>;
        leads: Set<string>;
      }
    >();
    const leadOf = new Map<string, string | null>();
    for (const s of searches) {
      if (!s.conversationId || !s.requestKey) continue;
      if (!leadOf.has(s.conversationId))
        leadOf.set(
          s.conversationId,
          await this.repo.conversationLead(org, s.conversationId),
        );
      const lead = leadOf.get(s.conversationId);
      if (!lead) continue;
      const events: any[] = await this.repo.outcomesAfter(
        org,
        lead,
        s.createdAt,
      );
      if (!events.length) continue;
      const proformaIds = events
        .map((e) => String(e.sourceRef || ''))
        .filter((r) => r.startsWith('proforma_invoices:'))
        .map((r) => r.split(':')[1]);
      const items = await this.repo.proformaProductIds(org, proformaIds);
      for (const e of events) {
        const kind = String(e.payload?.kind || '');
        const ref = String(e.sourceRef || '');
        const credit = (
          productId: string,
          bucket: 'visits' | 'proformas' | 'sales',
          id: string,
        ) => {
          const k = `${s.requestKey}|${productId}`;
          const cur = agg.get(k) ?? {
            search: s,
            productId,
            visits: new Set(),
            proformas: new Set(),
            sales: new Set(),
            leads: new Set(),
          };
          cur[bucket].add(id);
          cur.leads.add(lead);
          agg.set(k, cur);
        };
        if (
          kind.startsWith('proforma') &&
          ref.startsWith('proforma_invoices:')
        ) {
          const pid = ref.split(':')[1];
          for (const id of (items.get(pid) || []).filter((x) =>
            s.shownIds.includes(x),
          ))
            credit(id, 'proformas', pid);
        } else if (
          kind === 'stage_changed' &&
          /visit/i.test(
            String(e.payload?.toStageKind || e.payload?.toStageName || ''),
          )
        )
          credit(s.shownIds[0], 'visits', `${lead}:${ref}`);
        else if (kind === 'won' || kind === 'sale_recorded')
          credit(s.shownIds[0], 'sales', `${lead}:${ref}`);
      }
    }
    let n = 0;
    for (const [k, a] of agg) {
      const counts = {
        visits: a.visits.size,
        proformas: a.proformas.size,
        sales: a.sales.size,
        leads: a.leads.size,
      };
      const dedupeKey = `evidence:${k}`;
      const existing = await this.repo.getProposalByDedupe(org, dedupeKey);
      if (existing) {
        if (existing.status === 'pending')
          await this.repo.updateProposal(org, existing.id, {
            evidence: { ...existing.evidence, counts },
          });
        continue;
      }
      const names = await this.feedback.productNames(org, [a.productId]);
      const parts = [
        counts.visits && `${counts.visits} visit(s)`,
        counts.proformas && `${counts.proformas} proforma(s)`,
        counts.sales && `${counts.sales} sale(s)`,
      ]
        .filter(Boolean)
        .join(', ');
      const r = await this.feedback.proposeSignal(org, a.search, {
        kind: 'evidence',
        signal: 'outcome',
        title: `${names.get(a.productId) || 'A shown lot'} led to ${parts} after "${a.search.askedFor || a.search.query}"`,
        payload: { productId: a.productId },
        evidence: { counts },
        dedupeKey,
      });
      if (r) n++;
    }
    return n;
  }
}
