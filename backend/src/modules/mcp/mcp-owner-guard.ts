import { ForbiddenException } from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { leads } from '../../core/database/schema/leads.js';
import { conversations } from '../../core/database/schema/conversations.js';
import { users } from '../../core/database/schema/users.js';
import { confirmSatisfied } from './mcp-call-context.js';

/**
 * Owner guard for MCP (16 Nov 2026): an AI connection must not take a lead away from the agent who
 * already owns it. A scheduled Claude audit moved Iliyas's live leads to Priyanka every morning and
 * the team had to move them back by hand. Moving an owned lead to someone else now needs
 * confirm=true (a person's approval for AI kinds, same rule as requireConfirm). Leads with no owner,
 * or "assign to the same person", pass as before.
 */
export interface OwnedRecord {
  id: string;
  name: string | null;
  ownerId: string | null;
  ownerName: string | null;
}

/** Records whose current owner would change (set to someone else or unassigned). */
export function ownerChanges(
  rows: OwnedRecord[],
  targetUserId: string | null,
): OwnedRecord[] {
  return rows.filter((r) => !!r.ownerId && r.ownerId !== targetUserId);
}

export function ownerGuardMessage(
  tool: string,
  changed: OwnedRecord[],
): string {
  const shown = changed
    .slice(0, 5)
    .map(
      (r) =>
        `"${r.name || r.id}" (now with ${r.ownerName || 'another member'})`,
    )
    .join(', ');
  const more = changed.length > 5 ? ` and ${changed.length - 5} more` : '';
  return (
    `${tool}: ${shown}${more} already has an owner who may be working on it. ` +
    'Changing the owner of an owned lead needs confirm=true. Ask the person first and only pass ' +
    'confirm=true after they agree. A scheduled or automatic run must not move owned leads: ' +
    'assign only leads with no owner, and report a wrong owner instead.'
  );
}

type Db = any;

async function leadRows(
  db: Db,
  org: string,
  ids: string[],
): Promise<OwnedRecord[]> {
  if (!ids.length) return [];
  return db
    .select({
      id: leads.id,
      name: leads.name,
      ownerId: leads.assignedUserId,
      ownerName: users.name,
    })
    .from(leads)
    .leftJoin(users, eq(users.id, leads.assignedUserId))
    .where(and(eq(leads.organizationId, org), inArray(leads.id, ids)));
}

async function ownedBy(
  db: Db,
  org: string,
  userId: string,
): Promise<OwnedRecord[]> {
  return db
    .select({
      id: leads.id,
      name: leads.name,
      ownerId: leads.assignedUserId,
      ownerName: users.name,
    })
    .from(leads)
    .leftJoin(users, eq(users.id, leads.assignedUserId))
    .where(
      and(
        eq(leads.organizationId, org),
        eq(leads.assignedUserId, userId),
        isNull(leads.deletedAt),
      ),
    )
    .limit(6);
}

async function conversationRows(
  db: Db,
  org: string,
  id: string,
): Promise<OwnedRecord[]> {
  return db
    .select({
      id: conversations.id,
      name: conversations.customerPhone,
      ownerId: conversations.assignedUserId,
      ownerName: users.name,
    })
    .from(conversations)
    .leftJoin(users, eq(users.id, conversations.assignedUserId))
    .where(
      and(eq(conversations.organizationId, org), eq(conversations.id, id)),
    );
}

/** Throws when the call would move an owned lead / chat to someone else without confirm. */
export async function assertOwnerChangeAllowed(
  db: Db,
  org: string,
  tool: string,
  args: Record<string, unknown>,
  target: {
    leadIds?: string[];
    fromUserId?: string;
    conversationId?: string;
    userId: string | null;
  },
): Promise<void> {
  if (confirmSatisfied(args)) return;
  let rows: OwnedRecord[];
  if (target.conversationId) {
    rows = await conversationRows(db, org, target.conversationId);
  } else if (target.fromUserId) {
    rows = await ownedBy(db, org, target.fromUserId);
  } else {
    rows = await leadRows(db, org, target.leadIds || []);
  }
  const changed = ownerChanges(rows, target.userId);
  if (changed.length)
    throw new ForbiddenException(ownerGuardMessage(tool, changed));
}
