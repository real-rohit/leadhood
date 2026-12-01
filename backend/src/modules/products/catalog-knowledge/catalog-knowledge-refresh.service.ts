import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { CatalogKnowledgeRepository } from './catalog-knowledge.repository.js';
import {
  CatalogKnowledgeService,
  type CatalogKnowledgeActor,
} from './catalog-knowledge.service.js';
import { nameKeys } from './catalog-knowledge-match.util.js';

/** A name becomes a draft when at least this many customers, or this many asks, are logged. */
export const MIN_CUSTOMERS = 2;
export const MIN_ASKS = 3;
const WINDOW_DAYS = 30;
const MAX_DRAFTS_PER_RUN = 25;
const EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_RUN_MS = 10 * 60 * 1000;

const JOB_ACTOR: CatalogKnowledgeActor = {
  userId: null,
  role: 'system',
  via: 'job',
};

export interface DraftFromMissesResult {
  created: Array<{ id: string; name: string; asks: number; customers: number }>;
  /** Repeated names already handled (an entry or alias exists, in any standing, rejected included). */
  alreadyKnown: number;
  /** Names asked too few times to draft yet. */
  belowThreshold: number;
}

/**
 * Keeps catalog knowledge current: names customers keep asking for that the catalog lacks
 * (product_demand_misses) become **draft** not-stocked entries for the owner to review. No AI call,
 * no cost; drafts never reach the AI until approved. A rejected name is never drafted again.
 * Runs every 6 hours (off under DISABLE_BACKGROUND_WORKERS and in tests) and on demand.
 */
@Injectable()
export class CatalogKnowledgeRefreshService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(CatalogKnowledgeRefreshService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly repo: CatalogKnowledgeRepository,
    private readonly service: CatalogKnowledgeService,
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

  async runAll(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const orgs = await this.repo.orgsWithMisses(WINDOW_DAYS);
      for (const org of orgs) {
        try {
          const r = await this.draftFromMisses(org, JOB_ACTOR);
          if (r.created.length)
            this.logger.log(
              `[catalog-knowledge] ${r.created.length} draft(s) from repeated misses (org=${org})`,
            );
        } catch (err) {
          this.logger.warn(
            `[catalog-knowledge] refresh failed (org=${org}): ${(err as Error).message}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }

  /** Turn repeated misses into draft entries. Idempotent: an existing name is never drafted twice. */
  async draftFromMisses(
    organizationId: string,
    actor: CatalogKnowledgeActor,
    opts: { days?: number } = {},
  ): Promise<DraftFromMissesResult> {
    this.service.assertCanEdit(actor);
    const days = Math.min(
      365,
      Math.max(1, Math.round(opts.days ?? WINDOW_DAYS)),
    );
    const groups = await this.repo.missGroups(organizationId, days);
    const [entries, aliases] = await Promise.all([
      this.repo.list(organizationId, 'entry'),
      this.repo.list(organizationId, 'alias'),
    ]);
    const known = new Set<string>();
    for (const e of entries) {
      const k = nameKeys(e.name);
      known.add(k.key);
      known.add(k.looseKey);
    }
    for (const a of aliases) {
      known.add(a.aliasKey);
      known.add(a.looseKey);
    }
    const result: DraftFromMissesResult = {
      created: [],
      alreadyKnown: 0,
      belowThreshold: 0,
    };
    for (const g of groups) {
      if (g.customers < MIN_CUSTOMERS && g.asks < MIN_ASKS) {
        result.belowThreshold++;
        continue;
      }
      const k = nameKeys(g.name);
      if (!k.key || known.has(k.key) || known.has(k.looseKey)) {
        result.alreadyKnown++;
        continue;
      }
      if (result.created.length >= MAX_DRAFTS_PER_RUN) break;
      try {
        const row = await this.service.createEntry(
          organizationId,
          actor,
          { name: g.name },
          {
            source: actor.via === 'job' ? 'learned' : 'person',
            evidence: {
              from: 'product_demand_misses',
              asks: g.asks,
              customers: g.customers,
              lastAsked: g.lastAsked,
              queries: g.queries,
              windowDays: days,
            },
          },
        );
        known.add(k.key);
        known.add(k.looseKey);
        result.created.push({
          id: row.id,
          name: row.name,
          asks: g.asks,
          customers: g.customers,
        });
      } catch {
        result.alreadyKnown++; // raced with a person adding the same name
      }
    }
    return result;
  }
}
