import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  customers,
  customerPurchases,
  leads,
  leadProducts,
  leadStages,
  products,
  conversations,
} from '../../core/database/schema/index.js';
import { normalizePhoneNumber } from '../leads/utils/phone.util.js';
import { CustomerQueryDto, UpdateCustomerDto } from './dto/customer.dto.js';
import { parseClientBoundary } from '../../shared/utils/client-datetime.util.js';

/**
 * Fully qualified outer-row id for correlated subqueries. Drizzle prints a bare `"id"` for
 * `${customers.id}` inside a select-list sql``, which Postgres then binds to the inner table
 * (cp.id / l.id) — every customer showed 0 purchases and "no open deal".
 */
const CUSTOMER_ID = sql.raw('"customers"."id"');

type DbTx = Parameters<
  Parameters<DatabaseService['db']['transaction']>[0]
>[0];

export type UpsertWonInput = {
  organizationId: string;
  leadId: string;
  phone: string | null | undefined;
  name: string;
  email?: string | null;
  company?: string | null;
  value?: string | number | null;
  closedAt?: Date;
};

@Injectable()
export class CustomersService {
  constructor(private readonly databaseService: DatabaseService) {}

  private get db() {
    return this.databaseService.db;
  }

  async findAll(organizationId: string, query: CustomerQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const offset = (page - 1) * limit;

    const filters = [
      eq(customers.organizationId, organizationId),
      isNull(customers.deletedAt),
    ];

    if (query.search?.trim()) {
      const q = `%${query.search.trim()}%`;
      filters.push(
        or(
          ilike(customers.name, q),
          ilike(customers.phone, q),
          ilike(customers.company, q),
        )!,
      );
    }

    if (query.from) {
      filters.push(sql`${customers.lastWonAt} >= ${parseClientBoundary(query.from, 'start') ?? new Date(query.from)}`);
    }
    if (query.to) {
      filters.push(sql`${customers.lastWonAt} <= ${parseClientBoundary(query.to, 'end') ?? new Date(query.to)}`);
    }

    if (query.hasOpenDeal === true) {
      filters.push(
        sql`exists (
          select 1 from leads l
          where l.customer_id = ${CUSTOMER_ID}
            and l.is_open = true
            and l.deleted_at is null
        )`,
      );
    } else if (query.hasOpenDeal === false) {
      filters.push(
        sql`not exists (
          select 1 from leads l
          where l.customer_id = ${CUSTOMER_ID}
            and l.is_open = true
            and l.deleted_at is null
        )`,
      );
    }

    const whereClause = and(...filters);

    const [{ total }] = await this.db
      .select({ total: count() })
      .from(customers)
      .where(whereClause);

    const rows = await this.db
      .select({
        id: customers.id,
        name: customers.name,
        phone: customers.phone,
        email: customers.email,
        company: customers.company,
        firstWonAt: customers.firstWonAt,
        lastWonAt: customers.lastWonAt,
        notes: customers.notes,
        createdAt: customers.createdAt,
        updatedAt: customers.updatedAt,
        purchaseCount: sql<number>`(
          select count(*)::int from customer_purchases cp
          where cp.customer_id = ${CUSTOMER_ID}
        )`,
        lastPurchaseSummary: sql<string | null>`(
          select cp.summary from customer_purchases cp
          where cp.customer_id = ${CUSTOMER_ID}
          order by cp.closed_at desc
          limit 1
        )`,
        hasOpenDeal: sql<boolean>`exists (
          select 1 from leads l
          where l.customer_id = ${CUSTOMER_ID}
            and l.is_open = true
            and l.deleted_at is null
        )`,
      })
      .from(customers)
      .where(whereClause)
      .orderBy(desc(customers.lastWonAt), desc(customers.updatedAt))
      .limit(limit)
      .offset(offset);

    return {
      items: rows,
      total: Number(total) || 0,
      page,
      limit,
    };
  }

  async findOne(organizationId: string, id: string) {
    const [customer] = await this.db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.id, id),
          eq(customers.organizationId, organizationId),
          isNull(customers.deletedAt),
        ),
      )
      .limit(1);

    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    const purchases = await this.db
      .select()
      .from(customerPurchases)
      .where(
        and(
          eq(customerPurchases.customerId, id),
          eq(customerPurchases.organizationId, organizationId),
        ),
      )
      .orderBy(desc(customerPurchases.closedAt));

    const deals = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        value: leads.value,
        stageId: leads.stageId,
        stageName: leadStages.name,
        stageKind: leadStages.kind,
        dealSequence: leads.dealSequence,
        isOpen: leads.isOpen,
        conversationId: leads.conversationId,
        createdAt: leads.createdAt,
        updatedAt: leads.updatedAt,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          eq(leads.customerId, id),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.dealSequence), desc(leads.createdAt));

    const [conversation] = await this.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        activeLeadId: conversations.activeLeadId,
        status: conversations.status,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.customerId, id),
          isNull(conversations.deletedAt),
        ),
      )
      .orderBy(desc(conversations.lastMessageAt))
      .limit(1);

    return { ...customer, purchases, deals, conversation: conversation || null };
  }

  async update(organizationId: string, id: string, dto: UpdateCustomerDto) {
    await this.findOne(organizationId, id);

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.email !== undefined) patch.email = dto.email;
    if (dto.company !== undefined) patch.company = dto.company;
    if (dto.notes !== undefined) patch.notes = dto.notes;

    const [updated] = await this.db
      .update(customers)
      .set(patch)
      .where(
        and(
          eq(customers.id, id),
          eq(customers.organizationId, organizationId),
          isNull(customers.deletedAt),
        ),
      )
      .returning();

    return updated;
  }

  async findByPhone(
    organizationId: string,
    phone: string,
    tx?: DbTx,
  ): Promise<typeof customers.$inferSelect | null> {
    const db = tx ?? this.db;
    const normalized = normalizePhoneNumber(phone);
    if (!normalized || normalized.length < 8) return null;

    const last10 = normalized.slice(-10);
    const [row] = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, organizationId),
          isNull(customers.deletedAt),
          sql`right(regexp_replace(coalesce(${customers.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
        ),
      )
      .limit(1);

    return row || null;
  }

  async listPurchasesForPrompt(
    organizationId: string,
    customerId: string,
    limit = 5,
  ) {
    return this.db
      .select({
        summary: customerPurchases.summary,
        value: customerPurchases.value,
        currency: customerPurchases.currency,
        closedAt: customerPurchases.closedAt,
        products: customerPurchases.products,
      })
      .from(customerPurchases)
      .where(
        and(
          eq(customerPurchases.organizationId, organizationId),
          eq(customerPurchases.customerId, customerId),
        ),
      )
      .orderBy(desc(customerPurchases.closedAt))
      .limit(limit);
  }

  /**
   * Upsert thin customer + immutable purchase snapshot for a Won lead.
   * Also sets lead.customerId, isOpen=false, clears conversation.activeLeadId.
   * Returns null when phone is missing (caller still closes the deal).
   */
  async upsertOnWon(input: UpsertWonInput, tx?: DbTx) {
    const run = async (db: DbTx | typeof this.db) => {
      const phoneRaw = (input.phone || '').trim();
      if (!phoneRaw) {
        // Still close the deal flags — customer row needs a phone key.
        await db
          .update(leads)
          .set({ isOpen: false, updatedAt: new Date() })
          .where(eq(leads.id, input.leadId));
        return null;
      }
      const phone = normalizePhoneNumber(phoneRaw) || phoneRaw;
      const closedAt = input.closedAt || new Date();

      let customer = await this.findByPhone(input.organizationId, phone, db as DbTx);

      if (!customer) {
        const [created] = await db
          .insert(customers)
          .values({
            organizationId: input.organizationId,
            phone,
            name: input.name || `Customer ${phone.slice(-4)}`,
            email: input.email || null,
            company: input.company || null,
            firstWonAt: closedAt,
            lastWonAt: closedAt,
          })
          .returning();
        customer = created;
      } else {
        const [updated] = await db
          .update(customers)
          .set({
            name: input.name || customer.name,
            email: input.email ?? customer.email,
            company: input.company ?? customer.company,
            firstWonAt: customer.firstWonAt || closedAt,
            lastWonAt: closedAt,
            updatedAt: new Date(),
          })
          .where(eq(customers.id, customer.id))
          .returning();
        customer = updated;
      }

      const cart = await db
        .select({
          productId: leadProducts.productId,
          quantity: leadProducts.quantity,
          name: products.name,
        })
        .from(leadProducts)
        .leftJoin(products, eq(products.id, leadProducts.productId))
        .where(eq(leadProducts.leadId, input.leadId));

      const productPayload = cart.map((p) => ({
        productId: p.productId,
        name: p.name,
        quantity: p.quantity,
      }));

      const summary =
        productPayload
          .map((p) =>
            p.name
              ? `${p.name}${p.quantity && p.quantity > 1 ? ` x${p.quantity}` : ''}`
              : null,
          )
          .filter(Boolean)
          .join(', ') || null;

      await db
        .insert(customerPurchases)
        .values({
          organizationId: input.organizationId,
          customerId: customer.id,
          leadId: input.leadId,
          closedAt,
          value: String(input.value ?? '0.00'),
          currency: 'INR',
          products: productPayload,
          summary,
        })
        .onConflictDoNothing({ target: customerPurchases.leadId });

      const [leadRow] = await db
        .update(leads)
        .set({
          customerId: customer.id,
          isOpen: false,
          updatedAt: new Date(),
        })
        .where(eq(leads.id, input.leadId))
        .returning({
          id: leads.id,
          conversationId: leads.conversationId,
        });

      if (leadRow?.conversationId) {
        await db
          .update(conversations)
          .set({
            customerId: customer.id,
            activeLeadId: null,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, leadRow.conversationId));
      }

      return customer;
    };

    if (tx) return run(tx);
    return this.db.transaction((inner) => run(inner));
  }

  /** First open-kind stage for org (for Deal #N spawn). */
  async resolveFirstOpenStageId(organizationId: string, tx?: DbTx) {
    const db = tx ?? this.db;
    const [stage] = await db
      .select({ id: leadStages.id })
      .from(leadStages)
      .where(
        and(
          eq(leadStages.organizationId, organizationId),
          eq(leadStages.kind, 'open'),
        ),
      )
      .orderBy(asc(leadStages.order))
      .limit(1);
    if (stage) return stage.id;

    const [anyFirst] = await db
      .select({ id: leadStages.id })
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId))
      .orderBy(asc(leadStages.order))
      .limit(1);
    return anyFirst?.id || null;
  }
}
