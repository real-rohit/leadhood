import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  productReembedRuns,
  products,
} from '../../../core/database/schema/products.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { EMBEDDING_FORMAT_VERSION } from '../../ai/utils/multimodal-embedding.util.js';
import { ProductEmbeddingService } from '../product-embedding.service.js';
import { normalizeTags } from '../product-profile.util.js';
import { categoryDefinition } from '../category-alias.util.js';
import { productPrice } from '../product-search-filter.util.js';
import {
  DISCOVERY_REPAIR_JOB,
  DISCOVERY_REPAIR_QUEUE,
  type DiscoveryRepairJobData,
} from '../product-embed.constants.js';
import {
  REEMBED_BATCH_SIZE,
  REEMBED_DEFAULT_PER_MINUTE,
  REEMBED_MAX_PER_MINUTE,
  REEMBED_STUCK_MS,
  colourClusters,
  colourKey,
  estimateReembedCost,
  readColourMap,
  textVectorHash,
  textVectorNeed,
  type ColourCluster,
  type TextVectorNeed,
} from './discovery-repair.util.js';

const REPAIR_ROLES = new Set(['owner', 'admin', 'super_admin']);
export type RepairActor = { userId: string | null; role: string };

function assertCanRepair(actor: RepairActor) {
  if (!REPAIR_ROLES.has(actor.role)) {
    throw new ForbiddenException(
      'Only an owner or admin can repair search data',
    );
  }
}

/** Counts shown before and after a re-embed run, and in the Discovery health panel. */
export type RepairCounts = {
  liveProducts: number;
  textVectors: {
    current: number;
    oldFormat: number;
    otherModel: number;
    textChanged: number;
    missing: number;
  };
  deadVectors: { vectors: number; products: number };
  colours: { blank: number; caseDuplicates: number };
  noPrice: number;
};

export type DataReport = RepairCounts & {
  format: string;
  model: string;
  cutover: boolean;
  colourClusters: ColourCluster[];
  blankColour: Array<{ id: string; name: string }>;
  noPriceItems: Array<{ id: string; name: string }>;
  colourMap: Record<string, string>;
};

type PlanRow = { id: string; name: string; text: string; need: TextVectorNeed };

/**
 * Discovery data repair (chat brain v3, D0): the data report (vector format, stale and dead
 * vectors, colour spellings, blank colours, lots without price), the resumable per-org re-embed
 * run (dry run with cost first, then rate-limited batches with progress, stop and resume), the dead
 * vector purge and the owner-confirmed colour tidy. Every query is filtered by organization.
 */
@Injectable()
export class DiscoveryRepairService {
  private readonly logger = new Logger(DiscoveryRepairService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly embeddings: ProductEmbeddingService,
    @InjectQueue(DISCOVERY_REPAIR_QUEUE)
    private readonly queue: Queue<DiscoveryRepairJobData>,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Every live product with the text its vector should be made from, and why it needs work. */
  private async plan(
    organizationId: string,
  ): Promise<{ rows: PlanRow[]; model: string }> {
    const model = await this.embeddings.currentModel(organizationId);
    const raw = (await this.db.execute(sql`
      SELECT p.id, p.name, p.description, p.category_id, p.metadata,
        pc.name AS category_name, pc.description AS category_description,
        vp.description AS profile_description, vp.tags AS profile_tags,
        pe.model AS vec_model, pe.model_version AS vec_version, pe.content_hash AS vec_hash,
        (pe.id IS NOT NULL) AS has_vec
      FROM products p
      LEFT JOIN product_categories pc ON pc.id = p.category_id AND pc.organization_id = p.organization_id
      LEFT JOIN product_variety_profiles vp
        ON vp.organization_id = p.organization_id AND vp.variety_key = p.variety_key
      LEFT JOIN product_embeddings pe
        ON pe.product_id = p.id AND pe.organization_id = p.organization_id AND pe.kind = 'text'
      WHERE p.organization_id = ${organizationId} AND p.is_active = true AND p.deleted_at IS NULL
      ORDER BY p.id
      LIMIT 20000
    `)) as unknown as any[];
    const rows: PlanRow[] = [];
    for (const r of raw) {
      const category = r.category_name
        ? {
            name: String(r.category_name),
            definition: categoryDefinition(r.category_description),
          }
        : null;
      // Same builder as the embed path, so the hash compares like with like.
      const text = await this.embeddings.searchTextFor(
        organizationId,
        {
          id: String(r.id),
          name: String(r.name || ''),
          description: r.description ?? null,
          metadata: (r.metadata as Record<string, unknown> | null) ?? null,
        },
        r.profile_description != null
          ? {
              description: String(r.profile_description),
              tags: normalizeTags(r.profile_tags),
            }
          : null,
        category,
      );
      const need = textVectorNeed(
        r.has_vec
          ? {
              model: r.vec_model ?? null,
              modelVersion: r.vec_version ?? null,
              contentHash: r.vec_hash ?? null,
            }
          : null,
        {
          model,
          format: EMBEDDING_FORMAT_VERSION,
          hash: textVectorHash(text, String(r.name || '')),
        },
      );
      rows.push({ id: String(r.id), name: String(r.name || ''), text, need });
    }
    return { rows, model };
  }

  /** The full data report for the health panel (no AI call, no change). */
  async dataReport(organizationId: string): Promise<DataReport> {
    const [{ rows, model }, dead, cutover, catalog, orgRow] = await Promise.all(
      [
        this.plan(organizationId),
        this.embeddings.purgeDeadVectors(organizationId, { dryRun: true }),
        this.embeddings.textFormatCutover(organizationId),
        this.db.execute(sql`
        SELECT p.id, p.name, p.base_price, p.metadata->>'color' AS color, p.metadata
        FROM products p
        WHERE p.organization_id = ${organizationId} AND p.is_active = true AND p.deleted_at IS NULL
        ORDER BY p.name
        LIMIT 20000`) as unknown as Promise<any[]>,
        this.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .limit(1),
      ],
    );
    const clusters = colourClusters(catalog.map((r) => r.color));
    const blankColour = catalog
      .filter((r) => !String(r.color || '').trim())
      .map((r) => ({ id: String(r.id), name: String(r.name || '') }));
    const noPriceItems = catalog
      .filter((r) => productPrice({ basePrice: r.base_price }) === null)
      .map((r) => ({ id: String(r.id), name: String(r.name || '') }));
    const count = (n: TextVectorNeed) =>
      rows.filter((r) => r.need === n).length;
    return {
      format: EMBEDDING_FORMAT_VERSION,
      model,
      cutover,
      liveProducts: rows.length,
      textVectors: {
        current: count(null),
        oldFormat: count('old_format'),
        otherModel: count('other_model'),
        textChanged: count('text_changed'),
        missing: count('missing'),
      },
      deadVectors: { vectors: dead.vectors, products: dead.products },
      colours: {
        blank: blankColour.length,
        caseDuplicates: clusters.reduce((n, c) => n + c.count, 0),
      },
      noPrice: noPriceItems.length,
      colourClusters: clusters,
      blankColour: blankColour.slice(0, 200),
      noPriceItems: noPriceItems.slice(0, 200),
      colourMap: readColourMap(orgRow[0]?.settings),
    };
  }

  private counts(report: DataReport): RepairCounts {
    return {
      liveProducts: report.liveProducts,
      textVectors: report.textVectors,
      deadVectors: report.deadVectors,
      colours: report.colours,
      noPrice: report.noPrice,
    };
  }

  /** Dry run: what a re-embed run would do and what it would cost. Nothing changes. */
  async estimateReembed(organizationId: string) {
    const { rows, model } = await this.plan(organizationId);
    const todo = rows.filter((r) => r.need !== null);
    const cost = estimateReembedCost(
      todo.map((r) => ({ text: r.text, title: r.name })),
    );
    const dead = await this.embeddings.purgeDeadVectors(organizationId, {
      dryRun: true,
    });
    const byReason: Record<string, number> = {};
    for (const r of todo)
      byReason[String(r.need)] = (byReason[String(r.need)] || 0) + 1;
    const active = await this.activeRun(organizationId);
    return {
      dryRun: true,
      format: EMBEDDING_FORMAT_VERSION,
      model,
      liveProducts: rows.length,
      toEmbed: todo.length,
      byReason,
      estimatedTokens: cost.tokens,
      estimatedUsd: cost.usd,
      deadVectorsToPurge: dead.vectors,
      minutesAtDefaultRate: Math.ceil(todo.length / REEMBED_DEFAULT_PER_MINUTE),
      activeRunId: active?.id ?? null,
      sample: todo
        .slice(0, 10)
        .map((r) => ({ id: r.id, name: r.name, reason: r.need })),
    };
  }

  private async activeRun(organizationId: string) {
    const [row] = await this.db
      .select()
      .from(productReembedRuns)
      .where(
        and(
          eq(productReembedRuns.organizationId, organizationId),
          inArray(productReembedRuns.status, ['running', 'stopping']),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Start a run. `confirm` must be true (the caller showed the dry run first). The list of products
   * is fixed now; batches then run at `perMinute` products a minute until done, stopped or failed.
   */
  async startReembed(
    organizationId: string,
    actor: RepairActor,
    input: { confirm?: boolean; perMinute?: number } = {},
  ) {
    assertCanRepair(actor);
    if (input.confirm !== true) {
      return {
        ...(await this.estimateReembed(organizationId)),
        started: false,
      };
    }
    if (await this.activeRun(organizationId)) {
      throw new ConflictException(
        'A re-embed run is already going for this business',
      );
    }
    const report = await this.dataReport(organizationId);
    const { rows, model } = await this.plan(organizationId);
    const todo = rows.filter((r) => r.need !== null);
    const cost = estimateReembedCost(
      todo.map((r) => ({ text: r.text, title: r.name })),
    );
    const perMinute = clampRate(input.perMinute);
    let run: typeof productReembedRuns.$inferSelect;
    try {
      [run] = await this.db
        .insert(productReembedRuns)
        .values({
          organizationId,
          status: 'running',
          format: EMBEDDING_FORMAT_VERSION,
          model,
          startedBy: actor.userId,
          perMinute,
          total: todo.length,
          productIds: todo.map((r) => r.id),
          estimateUsd: String(cost.usd),
          reportBefore: this.counts(report),
          heartbeatAt: new Date(),
        })
        .returning();
    } catch (err: any) {
      // Unique index on one active run per org: a second click raced the first.
      if (
        String(err?.code) === '23505' ||
        /one_active/.test(String(err?.message))
      ) {
        throw new ConflictException(
          'A re-embed run is already going for this business',
        );
      }
      throw err;
    }
    await this.enqueueBatch(run.organizationId, run.id, 0);
    this.logger.log(
      `re-embed run ${run.id} org=${organizationId} products=${todo.length} est=$${cost.usd}`,
    );
    return { started: true, run: this.view(run) };
  }

  /** Stop after the current product. A stopped run can be resumed. */
  async stopReembed(organizationId: string, actor: RepairActor, runId: string) {
    assertCanRepair(actor);
    const run = await this.getRunRow(organizationId, runId);
    if (run.status !== 'running' && run.status !== 'stopping') {
      return { run: this.view(run), changed: false };
    }
    const [row] = await this.db
      .update(productReembedRuns)
      .set({ status: 'stopping' })
      .where(
        and(
          eq(productReembedRuns.id, runId),
          eq(productReembedRuns.organizationId, organizationId),
        ),
      )
      .returning();
    return { run: this.view(row), changed: true };
  }

  /** Go on from where a stopped, failed or stuck run left off (already-done products are not redone). */
  async resumeReembed(
    organizationId: string,
    actor: RepairActor,
    runId: string,
  ) {
    assertCanRepair(actor);
    const run = await this.getRunRow(organizationId, runId);
    const stuck =
      run.status === 'running' &&
      (!run.heartbeatAt ||
        Date.now() - new Date(run.heartbeatAt).getTime() > REEMBED_STUCK_MS);
    if (!['stopped', 'failed'].includes(run.status) && !stuck) {
      throw new BadRequestException(
        'Only a stopped, failed or stuck run can be resumed',
      );
    }
    if (!stuck) {
      const other = await this.activeRun(organizationId);
      if (other && other.id !== runId) {
        throw new ConflictException(
          'A re-embed run is already going for this business',
        );
      }
    }
    const [row] = await this.db
      .update(productReembedRuns)
      .set({
        status: 'running',
        lastError: null,
        heartbeatAt: new Date(),
        finishedAt: null,
      })
      .where(
        and(
          eq(productReembedRuns.id, runId),
          eq(productReembedRuns.organizationId, organizationId),
        ),
      )
      .returning();
    await this.enqueueBatch(organizationId, runId, row.cursor);
    return { run: this.view(row), resumed: true };
  }

  async listRuns(organizationId: string, limit = 10) {
    const rows = await this.db
      .select()
      .from(productReembedRuns)
      .where(eq(productReembedRuns.organizationId, organizationId))
      .orderBy(desc(productReembedRuns.createdAt))
      .limit(Math.min(Math.max(limit, 1), 50));
    return { runs: rows.map((r) => this.view(r)) };
  }

  async getRun(organizationId: string, runId: string) {
    return { run: this.view(await this.getRunRow(organizationId, runId)) };
  }

  private async getRunRow(organizationId: string, runId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(String(runId || '')))
      throw new NotFoundException('Re-embed run not found');
    const [row] = await this.db
      .select()
      .from(productReembedRuns)
      .where(
        and(
          eq(productReembedRuns.id, runId),
          eq(productReembedRuns.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Re-embed run not found');
    return row;
  }

  private view(r: typeof productReembedRuns.$inferSelect) {
    const stuck =
      r.status === 'running' &&
      !!r.heartbeatAt &&
      Date.now() - new Date(r.heartbeatAt).getTime() > REEMBED_STUCK_MS;
    return {
      id: r.id,
      status: stuck ? 'stuck' : r.status,
      format: r.format,
      model: r.model,
      perMinute: r.perMinute,
      total: r.total,
      done: r.done,
      embedded: r.embedded,
      unchanged: r.unchanged,
      failed: r.failed,
      estimateUsd: Number(r.estimateUsd),
      spentUsd: Number(r.spentUsd),
      reportBefore: r.reportBefore ?? null,
      reportAfter: r.reportAfter ?? null,
      lastError: r.lastError ?? null,
      createdAt: r.createdAt,
      finishedAt: r.finishedAt ?? null,
    };
  }

  private async enqueueBatch(
    organizationId: string,
    runId: string,
    cursor: number,
    delay = 0,
  ) {
    await this.queue.add(
      DISCOVERY_REPAIR_JOB,
      { organizationId, runId, cursor },
      {
        // Same run + cursor = same job: a double resume never runs a batch twice.
        jobId: `reembed-${runId}-${cursor}`,
        delay,
        removeOnComplete: { count: 200, age: 86400 },
        removeOnFail: { count: 200, age: 7 * 86400 },
        attempts: 1,
      },
    );
  }

  /**
   * One batch (called by the queue worker). Each product is embedded only if its text vector is not
   * current (content hash), with a pause between products for the rate limit. The cursor and counts
   * are saved after every product, so a crash loses at most one product's work.
   */
  async runBatch(
    job: DiscoveryRepairJobData,
    sleep = defaultSleep,
  ): Promise<'more' | 'done' | 'stopped' | 'failed' | 'skipped'> {
    const { organizationId, runId } = job;
    let run = await this.getRunRow(organizationId, runId).catch(() => null);
    if (!run) return 'skipped';
    if (run.status === 'stopping') {
      await this.setStatus(run, 'stopped');
      return 'stopped';
    }
    if (run.status !== 'running') return 'skipped';
    // A stale job for an older cursor (after a resume) does nothing.
    if (job.cursor !== run.cursor) return 'skipped';
    const ids = (run.productIds || []).slice(
      run.cursor,
      run.cursor + REEMBED_BATCH_SIZE,
    );
    const gapMs = Math.floor(60_000 / Math.max(1, run.perMinute));
    const perItemUsd = run.total ? Number(run.estimateUsd) / run.total : 0;
    for (let i = 0; i < ids.length; i++) {
      if (i > 0) await sleep(gapMs);
      const [fresh] = await this.db
        .select({ status: productReembedRuns.status })
        .from(productReembedRuns)
        .where(
          and(
            eq(productReembedRuns.id, runId),
            eq(productReembedRuns.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (fresh?.status === 'stopping') {
        await this.setStatus(run, 'stopped');
        return 'stopped';
      }
      let outcome: 'embedded' | 'unchanged' | 'missing' | 'failed';
      let error: string | null = null;
      try {
        outcome = await this.embeddings.embedProductText(
          organizationId,
          ids[i],
          { noProfile: true },
        );
      } catch (err: any) {
        outcome = 'failed';
        error = String(err?.message || err).slice(0, 500);
      }
      const spendCap = !!error && /spend cap|spending cap|budget/i.test(error);
      const [updated] = await this.db
        .update(productReembedRuns)
        .set({
          cursor: sql`${productReembedRuns.cursor} + 1`,
          done: sql`${productReembedRuns.done} + 1`,
          embedded:
            outcome === 'embedded'
              ? sql`${productReembedRuns.embedded} + 1`
              : undefined,
          unchanged:
            outcome === 'unchanged' || outcome === 'missing'
              ? sql`${productReembedRuns.unchanged} + 1`
              : undefined,
          failed:
            outcome === 'failed'
              ? sql`${productReembedRuns.failed} + 1`
              : undefined,
          spentUsd:
            outcome === 'embedded'
              ? sql`${productReembedRuns.spentUsd} + ${perItemUsd}`
              : undefined,
          lastError: error ?? undefined,
          heartbeatAt: new Date(),
        })
        .where(
          and(
            eq(productReembedRuns.id, runId),
            eq(productReembedRuns.organizationId, organizationId),
          ),
        )
        .returning();
      run = updated;
      if (spendCap) {
        // The AI spend cap stopped it: fail the run (resumable) instead of failing every product.
        await this.setStatus(run, 'failed', error);
        return 'failed';
      }
    }
    if (run.cursor < (run.productIds || []).length) {
      await this.enqueueBatch(organizationId, runId, run.cursor, gapMs);
      return 'more';
    }
    await this.finish(run);
    return 'done';
  }

  private async setStatus(
    run: typeof productReembedRuns.$inferSelect,
    status: string,
    error?: string | null,
  ) {
    await this.db
      .update(productReembedRuns)
      .set({
        status,
        lastError: error ?? undefined,
        finishedAt: ['stopped', 'failed', 'done'].includes(status)
          ? new Date()
          : undefined,
      })
      .where(
        and(
          eq(productReembedRuns.id, run.id),
          eq(productReembedRuns.organizationId, run.organizationId),
        ),
      );
  }

  /** Last batch: purge dead vectors, write the after report, mark done (this is the cutover). */
  private async finish(run: typeof productReembedRuns.$inferSelect) {
    const purged = await this.embeddings.purgeDeadVectors(run.organizationId);
    const after = await this.dataReport(run.organizationId);
    await this.db
      .update(productReembedRuns)
      .set({
        status: 'done',
        finishedAt: new Date(),
        reportAfter: { ...this.counts(after), purgedVectors: purged.vectors },
      })
      .where(
        and(
          eq(productReembedRuns.id, run.id),
          eq(productReembedRuns.organizationId, run.organizationId),
        ),
      );
    this.embeddings.clearCutoverCache(run.organizationId);
    this.logger.log(
      `re-embed run ${run.id} done: ${run.embedded} embedded, ${run.failed} failed, ${purged.vectors} dead vectors purged`,
    );
  }

  /** Remove vectors of deleted / inactive lots now (`confirm` false = count only). */
  async purgeDeadVectors(
    organizationId: string,
    actor: RepairActor,
    input: { confirm?: boolean } = {},
  ) {
    assertCanRepair(actor);
    return this.embeddings.purgeDeadVectors(organizationId, {
      dryRun: input.confirm !== true,
    });
  }

  /**
   * Colour spellings: preview (default) or apply. Applying writes the owner-confirmed spelling to
   * the lots now and to the org's colour map, which catalog sync applies to the feed from then on.
   * `keep` + `from` pick one cluster; without them every suggested cluster is used.
   */
  async fixColours(
    organizationId: string,
    actor: RepairActor,
    input: { keep?: string; from?: string[]; confirm?: boolean } = {},
  ) {
    assertCanRepair(actor);
    const report = await this.dataReport(organizationId);
    let clusters = report.colourClusters;
    if (input.keep) {
      const keep = input.keep.trim();
      const fromKeys = new Set((input.from || []).map((f) => f));
      clusters = clusters
        .filter((c) => colourKey(c.keep) === colourKey(keep))
        .map((c) => ({
          ...c,
          keep,
          others: [...c.others, { value: c.keep, count: 0 }].filter(
            (o) =>
              o.value !== keep && (!fromKeys.size || fromKeys.has(o.value)),
          ),
        }));
      if (!clusters.length)
        throw new BadRequestException(
          'No colour written several ways matches keep',
        );
    }
    const values = clusters.flatMap((c) => c.others.map((o) => o.value));
    const rows = values.length
      ? ((await this.db.execute(sql`
          SELECT id, name, metadata->>'color' AS color, source FROM products
          WHERE organization_id = ${organizationId} AND is_active = true AND deleted_at IS NULL
            AND metadata->>'color' IN (${sql.join(
              values.map((v) => sql`${v}`),
              sql`, `,
            )})
          ORDER BY name LIMIT 5000`)) as unknown as any[])
      : [];
    const target = (color: string) =>
      clusters.find((c) => c.others.some((o) => o.value === color))?.keep ||
      color;
    const changes = rows.map((r) => ({
      id: String(r.id),
      name: String(r.name || ''),
      before: String(r.color),
      after: target(String(r.color)),
      synced: r.source === 'external_mirror',
    }));
    if (input.confirm !== true) {
      return {
        preview: true,
        clusters,
        changes: changes.slice(0, 200),
        total: changes.length,
      };
    }
    const map: Record<string, string> = { ...report.colourMap };
    for (const c of clusters) {
      map[colourKey(c.keep)] = c.keep;
      for (const o of c.others) map[colourKey(o.value)] = c.keep;
    }
    // jsonb_set on the one key, so other settings are never overwritten.
    await this.db.execute(sql`
      UPDATE organizations
      SET settings = jsonb_set(
        coalesce(settings, '{}'::jsonb),
        '{catalogDataFixes}',
        coalesce(settings->'catalogDataFixes', '{}'::jsonb) || jsonb_build_object('colourMap', ${JSON.stringify(map)}::jsonb),
        true
      )
      WHERE id = ${organizationId}`);
    for (const c of changes) {
      await this.db
        .update(products)
        .set({
          metadata: sql`jsonb_set(coalesce(${products.metadata}, '{}'::jsonb), '{color}', to_jsonb(${c.after}::text), true)`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(products.id, c.id),
            eq(products.organizationId, organizationId),
          ),
        );
      await this.embeddings
        .enqueueTextReembed(organizationId, c.id)
        .catch(() => undefined);
    }
    return { preview: false, changed: changes.length, colourMap: map };
  }
}

function clampRate(n: unknown): number {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v) || v <= 0) return REEMBED_DEFAULT_PER_MINUTE;
  return Math.min(v, REEMBED_MAX_PER_MINUTE);
}

function defaultSleep(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}
