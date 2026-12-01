import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  leads,
  negotiationRules,
  nurtureSegments,
  policies,
  policyVersions,
  pricingRules,
  productCategories,
  products,
} from '../../core/database/schema/index.js';
import type { PolicyAuthorKind } from '../../core/database/schema/policies.js';
import {
  isPolicyKind,
  normalizePolicyValue,
  normalizeScope,
  POLICY_KINDS,
  type PolicyKind,
  type PolicyScope,
  type PolicyValues,
} from './policy-values.util.js';
import {
  resolveEffectivePolicy,
  type ActivePolicyRow,
  type EffectivePolicy,
  type LegacyPolicyValues,
} from './policy-resolve.util.js';

/** Who is changing a policy. */
export interface PolicyActor {
  organizationId: string;
  userId: string | null;
  role: string;
  /** web (settings page), mcp, import, system. */
  via: PolicyAuthorKind;
}

const READ_ROLES = ['owner', 'admin', 'manager', 'super_admin'];
const WRITE_ROLES = ['owner', 'admin', 'super_admin'];

/** Discount limits and floors are money: owner / admin change them; managers may read them. */
export function assertCanReadPolicies(role: string | null | undefined) {
  if (!READ_ROLES.includes(String(role || '')))
    throw new ForbiddenException(
      'Only an owner, admin or manager can see the sales limits',
    );
}
export function assertCanWritePolicies(role: string | null | undefined) {
  if (!WRITE_ROLES.includes(String(role || '')))
    throw new ForbiddenException(
      'Only an owner or admin can change the sales limits',
    );
}

export interface PolicyListItem {
  id: string;
  kind: PolicyKind;
  productId: string | null;
  productFamily: string | null;
  customerType: string | null;
  isActive: boolean;
  version: number | null;
  value: unknown;
  authorId: string | null;
  authorKind: string | null;
  changedAt: string | null;
  /** Name of the scoped product / category, for people (null when not scoped or deleted). */
  productName?: string | null;
  categoryName?: string | null;
}

/** The owner-friendly save from the settings page (and update_discount_limits over MCP). */
export interface NegotiationPolicyInput {
  discountLimitPercent?: number;
  floorMinPrice?: number | null;
  floorMaxPercentBelowList?: number | null;
  floorUnit?: string | null;
  steps?: number[];
  fullLimitNeedsTrade?: boolean;
  pushesPastLimit?: number;
  belowFloorAsk?: boolean;
  note?: string | null;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The policy store (chat brain v3 P3): read the active version per kind and scope, write a new version on
 * every change (author + time), import today's pricing_rules / negotiation_rules. Every query is scoped by
 * organization_id.
 */
@Injectable()
export class PolicyService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  /** Active policies with their active version, for one org. */
  async activeRows(organizationId: string): Promise<ActivePolicyRow[]> {
    const rows = await this.db
      .select({
        policyId: policies.id,
        versionId: policyVersions.id,
        version: policyVersions.version,
        kind: policies.kind,
        productId: policies.productId,
        productFamily: policies.productFamily,
        customerType: policies.customerType,
        value: policyVersions.value,
        authorId: policyVersions.authorId,
        authorKind: policyVersions.authorKind,
        updatedAt: policyVersions.createdAt,
      })
      .from(policies)
      .innerJoin(
        policyVersions,
        and(
          eq(policyVersions.id, policies.activeVersionId),
          eq(policyVersions.organizationId, policies.organizationId),
        ),
      )
      .where(
        and(
          eq(policies.organizationId, organizationId),
          eq(policies.isActive, true),
        ),
      );
    return rows.filter((r) => isPolicyKind(r.kind));
  }

  /** Today's values in the old tables (read only; never changed by this module). */
  async legacy(organizationId: string): Promise<LegacyPolicyValues> {
    const [neg, floors] = await Promise.all([
      this.db
        .select({ max: negotiationRules.maxDiscountPercent })
        .from(negotiationRules)
        .where(eq(negotiationRules.organizationId, organizationId))
        .limit(1),
      this.db
        .select({
          productId: pricingRules.productId,
          minimumPrice: pricingRules.minimumPrice,
        })
        .from(pricingRules)
        .where(
          and(
            eq(pricingRules.organizationId, organizationId),
            eq(pricingRules.isActive, true),
            eq(pricingRules.ruleType, 'minimum_price_floor'),
          ),
        ),
    ]);
    const max = neg[0]?.max;
    return {
      maxDiscountPercent: max == null ? null : Number(max),
      floors: floors
        .map((f) => ({
          productId: f.productId ?? null,
          minPrice: Number(f.minimumPrice),
        }))
        .filter((f) => Number.isFinite(f.minPrice) && f.minPrice > 0),
    };
  }

  async effective(
    organizationId: string,
    scope?: (PolicyScope & { leadId?: string | null }) | null,
  ): Promise<EffectivePolicy> {
    const [rows, legacy, full] = await Promise.all([
      this.activeRows(organizationId),
      this.legacy(organizationId),
      this.completeScope(organizationId, scope),
    ]);
    return resolveEffectivePolicy(rows, legacy, full);
  }

  /**
   * Category slug of each of this org's products (the "product family" scope). Products without a
   * category are left out. Callers that know only the product still get its category's limit.
   */
  async familiesFor(
    organizationId: string,
    productIds: Array<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(productIds.filter((x): x is string => !!x && UUID_RE.test(x))),
    ];
    if (!ids.length) return new Map();
    const rows = await this.db
      .select({ id: products.id, slug: productCategories.slug })
      .from(products)
      .innerJoin(
        productCategories,
        and(
          eq(productCategories.id, products.categoryId),
          eq(productCategories.organizationId, products.organizationId),
        ),
      )
      .where(
        and(eq(products.organizationId, organizationId), inArray(products.id, ids)),
      );
    return new Map(
      rows
        .filter((r: { slug: string | null }) => !!r.slug)
        .map((r: { id: string; slug: string }) => [r.id, r.slug]),
    );
  }

  /** Customer type (segment slug) of one of this org's leads, or null. */
  async customerTypeOfLead(
    organizationId: string,
    leadId: string | null | undefined,
  ): Promise<string | null> {
    if (!leadId || !UUID_RE.test(leadId)) return null;
    const [row] = await this.db
      .select({ slug: nurtureSegments.slug })
      .from(leads)
      .innerJoin(
        nurtureSegments,
        and(
          eq(nurtureSegments.id, leads.segmentId),
          eq(nurtureSegments.organizationId, leads.organizationId),
        ),
      )
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    return row?.slug ?? null;
  }

  /**
   * Fill the parts of a scope the caller left out: the product's category (product family) and, with a
   * lead, the lead's customer type. What the caller gave always wins.
   */
  async completeScope(
    organizationId: string,
    scope?: (PolicyScope & { leadId?: string | null }) | null,
  ): Promise<PolicyScope> {
    const s: PolicyScope = {
      productId: scope?.productId ?? null,
      productFamily: scope?.productFamily ?? null,
      customerType: scope?.customerType ?? null,
    };
    try {
      if (s.productId && !s.productFamily)
        s.productFamily =
          (await this.familiesFor(organizationId, [s.productId])).get(
            s.productId,
          ) ?? null;
      if (!s.customerType && scope?.leadId)
        s.customerType = await this.customerTypeOfLead(
          organizationId,
          scope.leadId,
        );
    } catch {
      // A lookup failure keeps the scope the caller gave (wider limit, never a looser one by itself).
    }
    return s;
  }

  /**
   * "Which limit applies?": the resolved discount limit (and floor, steps) for a product and an optional
   * customer type, with where each came from. Uses the same resolver as the gate.
   */
  async explain(
    organizationId: string,
    role: string,
    input: {
      productId?: string | null;
      productFamily?: string | null;
      customerType?: string | null;
    },
  ) {
    assertCanReadPolicies(role);
    let product: {
      id: string;
      name: string;
      basePrice: string | null;
      categoryName: string | null;
      categorySlug: string | null;
    } | null = null;
    if (input.productId) {
      if (!UUID_RE.test(input.productId))
        throw new NotFoundException('Product not found');
      const [row] = await this.db
        .select({
          id: products.id,
          name: products.name,
          basePrice: products.basePrice,
          categoryName: productCategories.name,
          categorySlug: productCategories.slug,
        })
        .from(products)
        .leftJoin(
          productCategories,
          and(
            eq(productCategories.id, products.categoryId),
            eq(productCategories.organizationId, products.organizationId),
          ),
        )
        .where(
          and(
            eq(products.id, input.productId),
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundException('Product not found');
      product = {
        ...row,
        basePrice: row.basePrice == null ? null : String(row.basePrice),
      };
    }
    const eff = await this.effective(organizationId, {
      productId: product?.id ?? null,
      productFamily: product ? (product.categorySlug ?? null) : (input.productFamily ?? null),
      customerType: input.customerType ?? null,
    });
    const src = eff.sources.discount_limit;
    const level: 'product' | 'category' | 'customer_type' | 'business' | 'legacy' | 'default' =
      src.from === 'legacy'
        ? 'legacy'
        : src.from === 'default'
          ? 'default'
          : src.scope?.productId
            ? 'product'
            : src.scope?.productFamily
              ? 'category'
              : src.scope?.customerType
                ? 'customer_type'
                : 'business';
    const listPrice = product?.basePrice != null ? Number(product.basePrice) : NaN;
    return {
      product: product
        ? {
            id: product.id,
            name: product.name,
            listPrice: Number.isFinite(listPrice) ? listPrice : null,
            categoryName: product.categoryName,
            categorySlug: product.categorySlug,
          }
        : null,
      scope: eff.scope,
      discountLimitPercent: eff.values.discount_limit.maxPercent,
      lowestPriceByLimit:
        Number.isFinite(listPrice) && listPrice > 0
          ? Math.round(listPrice * (1 - eff.values.discount_limit.maxPercent / 100) * 100) / 100
          : null,
      from: level,
      source: src,
      floor: eff.values.price_floor,
      floorFrom: eff.sources.price_floor,
      steps: eff.values.concession_schedule,
      stepsFrom: eff.sources.concession_schedule,
    };
  }

  /** Every policy row (active or not) with its active version, newest change first. */
  async list(organizationId: string, role: string): Promise<PolicyListItem[]> {
    assertCanReadPolicies(role);
    const rows = await this.db
      .select({
        id: policies.id,
        kind: policies.kind,
        productId: policies.productId,
        productFamily: policies.productFamily,
        customerType: policies.customerType,
        isActive: policies.isActive,
        version: policyVersions.version,
        value: policyVersions.value,
        authorId: policyVersions.authorId,
        authorKind: policyVersions.authorKind,
        changedAt: policyVersions.createdAt,
      })
      .from(policies)
      .leftJoin(
        policyVersions,
        and(
          eq(policyVersions.id, policies.activeVersionId),
          eq(policyVersions.organizationId, policies.organizationId),
        ),
      )
      .where(eq(policies.organizationId, organizationId))
      .orderBy(desc(policies.updatedAt));
    const names = await this.scopeNames(
      organizationId,
      rows.map((r) => r.productId),
      rows.map((r) => r.productFamily),
    ).catch(() => ({ products: new Map<string, string>(), categories: new Map<string, string>() }));
    return rows.map((r) => ({
      ...r,
      kind: r.kind,
      changedAt: r.changedAt ? new Date(r.changedAt).toISOString() : null,
      productName: r.productId ? (names.products.get(r.productId) ?? null) : null,
      categoryName: r.productFamily
        ? (names.categories.get(r.productFamily) ?? null)
        : null,
    }));
  }

  /** Product names by id and category names by slug (this org only). */
  private async scopeNames(
    organizationId: string,
    productIds: Array<string | null>,
    families: Array<string | null>,
  ) {
    const ids = [...new Set(productIds.filter((x): x is string => !!x))];
    const slugs = [...new Set(families.filter((x): x is string => !!x))];
    const [prods, cats] = await Promise.all([
      ids.length
        ? this.db
            .select({ id: products.id, name: products.name })
            .from(products)
            .where(and(eq(products.organizationId, organizationId), inArray(products.id, ids)))
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      slugs.length
        ? this.db
            .select({ slug: productCategories.slug, name: productCategories.name })
            .from(productCategories)
            .where(
              and(
                eq(productCategories.organizationId, organizationId),
                inArray(productCategories.slug, slugs),
                isNull(productCategories.deletedAt),
              ),
            )
        : Promise.resolve([] as Array<{ slug: string; name: string }>),
    ]);
    const categories = new Map<string, string>();
    for (const c of cats) if (!categories.has(c.slug)) categories.set(c.slug, c.name);
    return {
      products: new Map(prods.map((p) => [p.id, p.name] as [string, string])),
      categories,
    };
  }

  /** All versions of one policy, newest first. */
  async history(
    organizationId: string,
    role: string,
    policyId: string,
    limit = 50,
  ) {
    assertCanReadPolicies(role);
    const own = await this.db
      .select({ id: policies.id })
      .from(policies)
      .where(
        and(
          eq(policies.id, policyId),
          eq(policies.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!own.length) throw new NotFoundException('Policy not found');
    const rows = await this.db
      .select()
      .from(policyVersions)
      .where(
        and(
          eq(policyVersions.policyId, policyId),
          eq(policyVersions.organizationId, organizationId),
        ),
      )
      .orderBy(desc(policyVersions.version))
      .limit(Math.min(Math.max(limit, 1), 200));
    return rows.map((v) => ({
      id: v.id,
      version: v.version,
      value: v.value,
      note: v.note,
      authorId: v.authorId,
      authorKind: v.authorKind,
      createdAt: new Date(v.createdAt).toISOString(),
    }));
  }

  /**
   * Set one kind for one scope. Writes a new version (and makes it active) unless the value is unchanged.
   * Returns the version that is active afterwards.
   */
  async set<K extends PolicyKind>(
    actor: PolicyActor,
    kind: K,
    rawValue: unknown,
    scopeIn?: PolicyScope | null,
    note?: string | null,
  ): Promise<{
    policyId: string;
    version: number;
    changed: boolean;
    value: PolicyValues[K];
  }> {
    assertCanWritePolicies(actor.role);
    if (!isPolicyKind(kind))
      throw new BadRequestException('Unknown policy kind');
    const value = normalizePolicyValue(kind, rawValue);
    const scope = normalizeScope(scopeIn);
    const org = actor.organizationId;
    const cleanNote = note ? String(note).trim().slice(0, 500) || null : null;
    if (
      scope.productId &&
      !(await this.ownProductIds(org, [scope.productId])).has(scope.productId)
    )
      throw new NotFoundException('Product not found');

    return this.db.transaction(async (tx: any) => {
      await tx
        .insert(policies)
        .values({ organizationId: org, kind, ...scope })
        .onConflictDoNothing();
      const [p] = await tx
        .select()
        .from(policies)
        .where(
          and(
            eq(policies.organizationId, org),
            eq(policies.kind, kind),
            sql`${policies.productId} IS NOT DISTINCT FROM ${scope.productId}::uuid`,
            sql`${policies.productFamily} IS NOT DISTINCT FROM ${scope.productFamily}::text`,
            sql`${policies.customerType} IS NOT DISTINCT FROM ${scope.customerType}::text`,
          ),
        )
        .for('update');
      if (!p) throw new BadRequestException('Could not save the policy');

      const [last] = await tx
        .select()
        .from(policyVersions)
        .where(
          and(
            eq(policyVersions.policyId, p.id),
            eq(policyVersions.organizationId, org),
          ),
        )
        .orderBy(desc(policyVersions.version))
        .limit(1);
      const activeIsLast = last && p.activeVersionId === last.id;
      if (last && activeIsLast && p.isActive && sameValue(last.value, value)) {
        return { policyId: p.id, version: last.version, changed: false, value };
      }
      const version = (last?.version ?? 0) + 1;
      const [v] = await tx
        .insert(policyVersions)
        .values({
          organizationId: org,
          policyId: p.id,
          version,
          value: value as unknown as Record<string, unknown>,
          note: cleanNote,
          authorId: actor.userId,
          authorKind: actor.via,
        })
        .returning({ id: policyVersions.id });
      await tx
        .update(policies)
        .set({ activeVersionId: v.id, isActive: true, updatedAt: new Date() })
        .where(and(eq(policies.id, p.id), eq(policies.organizationId, org)));
      return { policyId: p.id, version, changed: true, value };
    });
  }

  /** Switch a scoped policy off (the wider one applies again). The business-wide row cannot be switched off. */
  async deactivate(actor: PolicyActor, policyId: string) {
    assertCanWritePolicies(actor.role);
    const [p] = await this.db
      .select()
      .from(policies)
      .where(
        and(
          eq(policies.id, policyId),
          eq(policies.organizationId, actor.organizationId),
        ),
      )
      .limit(1);
    if (!p) throw new NotFoundException('Policy not found');
    if (!p.productId && !p.productFamily && !p.customerType)
      throw new BadRequestException(
        'The business-wide limit cannot be switched off; change its value instead',
      );
    await this.db
      .update(policies)
      .set({ isActive: false, updatedAt: new Date() })
      .where(
        and(
          eq(policies.id, policyId),
          eq(policies.organizationId, actor.organizationId),
        ),
      );
    return { policyId, isActive: false };
  }

  /** The owner-friendly save: discount limit, floor, steps, hand-over in one call. Only given keys change. */
  async saveNegotiation(
    actor: PolicyActor,
    input: NegotiationPolicyInput,
    scope?: PolicyScope | null,
  ) {
    assertCanWritePolicies(actor.role);
    const current = await this.effective(actor.organizationId, scope);
    const out: Partial<
      Record<PolicyKind, { version: number; changed: boolean }>
    > = {};
    const note = input.note ?? null;

    // Validate everything before writing anything.
    const plan: Array<[PolicyKind, unknown]> = [];
    if (input.discountLimitPercent !== undefined)
      plan.push(['discount_limit', { maxPercent: input.discountLimitPercent }]);
    if (
      input.floorMinPrice !== undefined ||
      input.floorMaxPercentBelowList !== undefined ||
      input.floorUnit !== undefined
    )
      plan.push([
        'price_floor',
        {
          minPrice:
            input.floorMinPrice !== undefined
              ? input.floorMinPrice
              : current.values.price_floor.minPrice,
          maxPercentBelowList:
            input.floorMaxPercentBelowList !== undefined
              ? input.floorMaxPercentBelowList
              : current.values.price_floor.maxPercentBelowList,
          unit:
            input.floorUnit !== undefined
              ? input.floorUnit
              : current.values.price_floor.unit,
        },
      ]);
    if (input.steps !== undefined || input.fullLimitNeedsTrade !== undefined)
      plan.push([
        'concession_schedule',
        {
          steps: input.steps ?? current.values.concession_schedule.steps,
          fullLimitNeedsTrade:
            input.fullLimitNeedsTrade ??
            current.values.concession_schedule.fullLimitNeedsTrade,
        },
      ]);
    if (
      input.pushesPastLimit !== undefined ||
      input.belowFloorAsk !== undefined
    )
      plan.push([
        'handover_conditions',
        {
          pushesPastLimit:
            input.pushesPastLimit ??
            current.values.handover_conditions.pushesPastLimit,
          belowFloorAsk:
            input.belowFloorAsk ??
            current.values.handover_conditions.belowFloorAsk,
        },
      ]);
    if (!plan.length)
      throw new BadRequestException('Send at least one setting');
    for (const [kind, v] of plan) normalizePolicyValue(kind, v);

    for (const [kind, v] of plan) {
      const r = await this.set(actor, kind, v, scope, note);
      out[kind] = { version: r.version, changed: r.changed };
    }
    return out;
  }

  /**
   * Copy today's negotiation_rules / pricing_rules values into the store (author "import"). Skips a kind and
   * scope that already has a policy, so it is safe to run twice. The old rows are left as they are.
   */
  async importLegacy(actor: PolicyActor) {
    assertCanWritePolicies(actor.role);
    const org = actor.organizationId;
    const importer: PolicyActor = { ...actor, via: 'import' };
    const legacy = await this.legacy(org);
    const existing = await this.db
      .select({
        kind: policies.kind,
        productId: policies.productId,
        productFamily: policies.productFamily,
        customerType: policies.customerType,
      })
      .from(policies)
      .where(eq(policies.organizationId, org));
    const has = (kind: PolicyKind, productId: string | null) =>
      existing.some(
        (e) =>
          e.kind === kind &&
          (e.productId ?? null) === productId &&
          !e.productFamily &&
          !e.customerType,
      );

    const created: string[] = [];
    const skipped: string[] = [];
    if (legacy.maxDiscountPercent != null) {
      if (has('discount_limit', null)) skipped.push('discount_limit');
      else {
        await this.set(
          importer,
          'discount_limit',
          { maxPercent: Math.min(legacy.maxDiscountPercent, 90) },
          null,
          'Imported from negotiation rules',
        );
        created.push('discount_limit');
      }
    }
    const byProduct = new Map<string | null, number>();
    for (const f of legacy.floors)
      byProduct.set(
        f.productId,
        Math.max(byProduct.get(f.productId) ?? 0, f.minPrice),
      );
    for (const [productId, minPrice] of byProduct) {
      const label = productId ? `price_floor:${productId}` : 'price_floor';
      if (has('price_floor', productId)) {
        skipped.push(label);
        continue;
      }
      try {
        await this.set(
          importer,
          'price_floor',
          { minPrice, maxPercentBelowList: null, unit: null },
          { productId },
          'Imported from pricing rules',
        );
        created.push(label);
      } catch (err) {
        // A floor on a deleted product stays in pricing_rules only.
        if (err instanceof NotFoundException) skipped.push(label);
        else throw err;
      }
    }
    return { created, skipped };
  }

  /** Ids of this org's products among the given ones (tenant check for product scopes). */
  async ownProductIds(
    organizationId: string,
    ids: string[],
  ): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.db
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, ids),
          isNull(products.deletedAt),
        ),
      );
    return new Set(rows.map((r: { id: string }) => r.id));
  }

  kinds() {
    return POLICY_KINDS;
  }
}
