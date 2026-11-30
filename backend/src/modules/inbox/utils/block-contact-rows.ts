import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { conversations } from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { isPlatformSenderId } from '../../leads/utils/phone.util.js';
import { digitsLast10 } from '../../leads/utils/org-internal-phone.util.js';

type BlockTx = {
  select: (...args: any[]) => any;
  update: (...args: any[]) => any;
};

/**
 * Block this conversation and every same-last10 twin in the org, then hide
 * their leads/tasks. Prevents a leftover live thread from reopening a lead
 * after block.
 */
export async function applyContactBlock(
  tx: BlockTx,
  params: {
    organizationId: string;
    conversationId: string;
    customerPhone: string;
    performedById: string | null;
    extraLeadId?: string | null;
  },
): Promise<{ conversationIds: string[]; leadIds: string[] }> {
  const now = new Date();
  const last10 = isPlatformSenderId(params.customerPhone)
    ? null
    : digitsLast10(params.customerPhone);

  const convWhere = last10
    ? and(
        eq(conversations.organizationId, params.organizationId),
        or(
          eq(conversations.id, params.conversationId),
          and(
            sql`length(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g')) BETWEEN 10 AND 13`,
            sql`right(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g'), 10) = ${last10}`,
          ),
        ),
      )
    : and(
        eq(conversations.organizationId, params.organizationId),
        eq(conversations.id, params.conversationId),
      );

  const convRows: Array<{ id: string }> = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(convWhere);

  const conversationIds = [
    ...new Set([params.conversationId, ...convRows.map((r) => r.id)]),
  ];

  await tx
    .update(conversations)
    .set({
      blockedAt: now,
      blockedById: params.performedById,
      deletedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(conversations.organizationId, params.organizationId),
        inArray(conversations.id, conversationIds),
      ),
    );

  const leadFilter = params.extraLeadId
    ? or(
        inArray(leads.conversationId, conversationIds),
        eq(leads.id, params.extraLeadId),
      )
    : inArray(leads.conversationId, conversationIds);

  const leadRows: Array<{ id: string }> = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.organizationId, params.organizationId),
        isNull(leads.deletedAt),
        leadFilter,
      ),
    );

  const leadIds = [
    ...new Set(
      [
        params.extraLeadId,
        ...leadRows.map((r) => r.id),
      ].filter((id): id is string => !!id),
    ),
  ];

  if (leadIds.length > 0) {
    await tx
      .update(leads)
      .set({
        isOpen: false,
        deletedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(leads.organizationId, params.organizationId),
          inArray(leads.id, leadIds),
        ),
      );

    await tx
      .update(tasks)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(tasks.organizationId, params.organizationId),
          inArray(tasks.leadId, leadIds),
          isNull(tasks.deletedAt),
        ),
      );
  }

  return { conversationIds, leadIds };
}
