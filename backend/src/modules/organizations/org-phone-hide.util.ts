import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { conversations } from '../../core/database/schema/conversations.js';
import { leads } from '../../core/database/schema/leads.js';
import { tasks } from '../../core/database/schema/tasks.js';
import { orgPhoneHiddenItems } from '../../core/database/schema/org_phone_hidden_items.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { users } from '../../core/database/schema/users.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { memberWhatsappNumbers } from '../../shared/utils/member-phones.util.js';
import { readExtraOrgPhones } from '../leads/utils/org-internal-phones.loader.js';
import { isPlaygroundDummyInstance } from '../playground/playground.util.js';

/** The org's own numbers are never customers: hide their existing chats, leads and tasks. */
export type OrgPhoneHideResult = { conversations: number; leads: number };
export type OrgPhoneRestoreResult = { conversations: number; leads: number; tasks: number };

type Realtime = {
  emitToOrganization: (organizationId: string, event: string, payload: unknown) => void;
} | null | undefined;

type Logger = { warn: (message: string) => void } | null | undefined;

/** The playground dummy instance number (+10000000000) and other all-zero numbers never count. */
const IGNORED_LAST10 = new Set(['0000000000']);

/**
 * A phone as a match key: its digits (10–13), with a trunk "0" before a 10-digit number dropped.
 * A bare 10-digit key has no country code; a longer key keeps it. null = not a usable phone.
 */
export function orgPhoneKey(raw: string | null | undefined): string | null {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 10 || digits.length > 13) return null;
  if (IGNORED_LAST10.has(digits.slice(-10))) return null;
  return digits;
}

/**
 * Same person's number? The last 10 digits must agree. When both sides carry a country code, all
 * digits must agree (+91 91755 51234 is not +1 917-555-1234); a bare 10-digit side matches any
 * country code.
 */
export function orgPhoneKeysMatch(a: string, b: string): boolean {
  if (a.slice(-10) !== b.slice(-10)) return false;
  return a.length === 10 || b.length === 10 || a === b;
}

/** Usable match keys of these phones, deduped (see orgPhoneKey). */
export function orgPhoneKeys(phones: Array<string | null | undefined>): string[] {
  const out = new Set<string>();
  for (const raw of phones) {
    const key = orgPhoneKey(raw);
    if (key) out.add(key);
  }
  return [...out];
}

/** Keys in `after` that were not in `before`. */
export function newOrgPhoneKeys(
  before: Array<string | null | undefined>,
  after: Array<string | null | undefined>,
): string[] {
  const old = new Set(orgPhoneKeys(before));
  return orgPhoneKeys(after).filter((k) => !old.has(k));
}

/** Member numbers (main + extra) added by this profile change. */
export function newMemberPhoneKeys(beforeProfile: unknown, afterProfile: unknown): string[] {
  return newOrgPhoneKeys(memberWhatsappNumbers(beforeProfile), memberWhatsappNumbers(afterProfile));
}

/** Member numbers (main + extra) removed by this profile change. */
export function removedMemberPhoneKeys(beforeProfile: unknown, afterProfile: unknown): string[] {
  return newOrgPhoneKeys(memberWhatsappNumbers(afterProfile), memberWhatsappNumbers(beforeProfile));
}

/** The org key this phone matches, or null. */
function matchingKey(phone: string | null | undefined, keys: string[]): string | null {
  const key = orgPhoneKey(phone);
  if (!key) return null;
  return keys.find((k) => orgPhoneKeysMatch(key, k)) ?? null;
}

/** SQL: the phone's match key (digits, trunk 0 dropped). */
function sqlPhoneKey(expr: unknown) {
  const digits = sql`regexp_replace(COALESCE(${expr}, ''), '[^0-9]', '', 'g')`;
  return sql`(CASE WHEN length(${digits}) = 11 AND left(${digits}, 1) = '0' THEN right(${digits}, 10) ELSE ${digits} END)`;
}

const sqlList = (values: string[]) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

/** SQL twin of orgPhoneKeysMatch: this phone column matches one of the keys. */
export function phoneInKeys(expr: unknown, keys: string[]) {
  const k = sqlPhoneKey(expr);
  const last10 = [...new Set(keys.map((x) => x.slice(-10)))];
  const bare = keys.filter((x) => x.length === 10);
  const full = keys.filter((x) => x.length > 10);
  const which = [sql`length(${k}) = 10`];
  if (bare.length) which.push(sql`right(${k}, 10) IN (${sqlList(bare)})`);
  if (full.length) which.push(sql`${k} IN (${sqlList(full)})`);
  return sql`(length(${k}) BETWEEN 10 AND 13 AND right(${k}, 10) IN (${sqlList(last10)}) AND (${sql.join(
    which,
    sql` OR `,
  )}))`;
}

/** SQL: this lead has no usable phone of its own (empty, short, or a platform id). */
function leadHasNoPhone() {
  const k = sqlPhoneKey(leads.phone);
  return sql`(length(${k}) NOT BETWEEN 10 AND 13)`;
}

type HidePlan = {
  convs: Array<{ id: string; key: string }>;
  leads: Array<{ id: string; key: string; isOpen: boolean }>;
};

/**
 * What a hide of these keys would touch (read only; dry run and real run share it):
 * - live chats whose phone matches;
 * - live leads whose own phone matches, unless they belong to a live chat on another number;
 * - live leads of a matched chat that have no phone of their own.
 * A lead of a matched chat whose own phone is a different, real number is left alone.
 */
async function planHide(db: any, organizationId: string, keys: string[]): Promise<HidePlan> {
  const convRows: Array<{ id: string; phone: string }> = await db
    .select({ id: conversations.id, phone: conversations.customerPhone })
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, organizationId),
        isNull(conversations.deletedAt),
        phoneInKeys(conversations.customerPhone, keys),
      ),
    );
  const convs = convRows
    .map((c) => ({ id: c.id, key: matchingKey(c.phone, keys) }))
    .filter((c): c is { id: string; key: string } => !!c.key);
  const convKey = new Map(convs.map((c) => [c.id, c.key]));
  const convIds = [...convKey.keys()];

  const noLiveChatElsewhere = or(
    isNull(leads.conversationId),
    ...(convIds.length ? [inArray(leads.conversationId, convIds)] : []),
    sql`NOT EXISTS (SELECT 1 FROM ${conversations} c WHERE c.id = ${leads.conversationId} AND c.deleted_at IS NULL)`,
  );
  const leadRows: Array<{
    id: string;
    phone: string | null;
    conversationId: string | null;
    isOpen: boolean;
  }> = await db
    .select({
      id: leads.id,
      phone: leads.phone,
      conversationId: leads.conversationId,
      isOpen: leads.isOpen,
    })
    .from(leads)
    .where(
      and(
        eq(leads.organizationId, organizationId),
        isNull(leads.deletedAt),
        or(
          and(phoneInKeys(leads.phone, keys), noLiveChatElsewhere),
          ...(convIds.length ? [and(inArray(leads.conversationId, convIds), leadHasNoPhone())] : []),
        ),
      ),
    );
  const planLeads: HidePlan['leads'] = [];
  for (const l of leadRows) {
    const key =
      matchingKey(l.phone, keys) ?? (l.conversationId ? convKey.get(l.conversationId) : null);
    if (key) planLeads.push({ id: l.id, key, isOpen: !!l.isOpen });
  }
  return { convs, leads: planLeads };
}

const CHUNK = 500;
function chunks<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK) out.push(rows.slice(i, i + CHUNK));
  return out;
}

/** Hides already running, by org + keys: overlapping triggers share one run. */
const inFlight = new Map<string, Promise<OrgPhoneHideResult>>();

/**
 * Hide (soft delete, like Block contact) the chats, leads and tasks of these phones in ONE org.
 * Chats get blocked_at / blocked_by_id = performedById. Every hidden item is written to
 * org_phone_hidden_items, so restoreOrgPhoneContacts can undo it when the number is removed.
 * Chats already deleted are never touched again. dryRun only counts (same plan as the real run).
 */
export async function hideOrgPhoneContacts(
  db: any,
  organizationId: string,
  phones: Array<string | null | undefined>,
  opts: {
    performedById?: string | null;
    dryRun?: boolean;
    realtime?: Realtime;
    source?: string;
  } = {},
): Promise<OrgPhoneHideResult> {
  const keys = orgPhoneKeys(phones);
  if (!organizationId || !keys.length) return { conversations: 0, leads: 0 };

  if (opts.dryRun) {
    const plan = await planHide(db, organizationId, keys);
    return { conversations: plan.convs.length, leads: plan.leads.length };
  }

  const flightKey = `${organizationId}|${[...keys].sort().join(',')}`;
  const running = inFlight.get(flightKey);
  if (running) return running;
  const run = runHide(db, organizationId, keys, opts).finally(() => inFlight.delete(flightKey));
  inFlight.set(flightKey, run);
  return run;
}

async function runHide(
  db: any,
  organizationId: string,
  keys: string[],
  opts: { performedById?: string | null; realtime?: Realtime; source?: string },
): Promise<OrgPhoneHideResult> {
  const performedById = opts.performedById ?? null;
  const source = (opts.source ?? 'org number').slice(0, 32);
  const now = new Date();

  const done: { convIds: string[]; leadIds: string[] } = await db.transaction(async (tx: any) => {
    const plan = await planHide(tx, organizationId, keys);
    const ledger: Array<Record<string, unknown>> = [];
    const row = (entityType: string, entityId: string, phoneKey: string, wasOpen?: boolean) => ({
      organizationId,
      entityType,
      entityId,
      phoneKey,
      wasOpen: wasOpen ?? null,
      source,
      hiddenById: performedById,
      hiddenAt: now,
    });

    const convIds: string[] = [];
    const convKey = new Map(plan.convs.map((c) => [c.id, c.key]));
    for (const part of chunks(plan.convs.map((c) => c.id))) {
      const hidden: Array<{ id: string }> = await tx
        .update(conversations)
        .set({ blockedAt: now, blockedById: performedById, deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            inArray(conversations.id, part),
            isNull(conversations.deletedAt),
          ),
        )
        .returning({ id: conversations.id });
      for (const h of hidden) {
        convIds.push(h.id);
        ledger.push(row('conversation', h.id, convKey.get(h.id)!));
      }
    }

    const leadIds: string[] = [];
    const leadInfo = new Map(plan.leads.map((l) => [l.id, l]));
    for (const part of chunks(plan.leads.map((l) => l.id))) {
      const hidden: Array<{ id: string }> = await tx
        .update(leads)
        .set({ isOpen: false, deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(leads.organizationId, organizationId),
            inArray(leads.id, part),
            isNull(leads.deletedAt),
          ),
        )
        .returning({ id: leads.id });
      for (const h of hidden) {
        const info = leadInfo.get(h.id)!;
        leadIds.push(h.id);
        ledger.push(row('lead', h.id, info.key, info.isOpen));
      }
    }

    for (const part of chunks(leadIds)) {
      const hidden: Array<{ id: string; leadId: string }> = await tx
        .update(tasks)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(tasks.organizationId, organizationId),
            inArray(tasks.leadId, part),
            isNull(tasks.deletedAt),
          ),
        )
        .returning({ id: tasks.id, leadId: tasks.leadId });
      for (const h of hidden) ledger.push(row('task', h.id, leadInfo.get(h.leadId)!.key));
    }

    for (const part of chunks(ledger)) {
      await tx.insert(orgPhoneHiddenItems).values(part);
    }
    return { convIds, leadIds };
  });

  const realtime = opts.realtime;
  if (realtime) {
    for (const id of done.convIds) {
      realtime.emitToOrganization(organizationId, 'conversation_deleted', { conversationId: id });
    }
    for (const id of done.leadIds) {
      realtime.emitToOrganization(organizationId, 'lead:lead:updated', { id, deleted: true });
    }
    if (done.convIds.length || done.leadIds.length) {
      realtime.emitToOrganization(organizationId, 'task:updated', {
        timestamp: new Date().toISOString(),
      });
    }
  }
  return { conversations: done.convIds.length, leads: done.leadIds.length };
}

/**
 * Every current org number: team members (main + extra), WhatsApp numbers (no playground) and
 * the extra numbers list.
 */
export async function currentOrgPhones(db: any, organizationId: string): Promise<string[]> {
  const [members, instances, [org]] = await Promise.all([
    db
      .select({ profile: users.profile })
      .from(users)
      .innerJoin(organizationMemberships, eq(users.id, organizationMemberships.userId))
      .where(
        and(eq(organizationMemberships.organizationId, organizationId), isNull(users.deletedAt)),
      ),
    db
      .select({
        organizationId: whatsappInstances.organizationId,
        name: whatsappInstances.name,
        providerInstanceId: whatsappInstances.providerInstanceId,
        phoneNumber: whatsappInstances.phoneNumber,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId)),
    db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1),
  ]);
  return [
    ...members.flatMap((m: { profile: unknown }) => memberWhatsappNumbers(m.profile)),
    ...instances
      .filter((i: any) => !isPlaygroundDummyInstance(i))
      .map((i: any) => i.phoneNumber as string | null),
    ...readExtraOrgPhones(org?.settings).map((e) => e.phone),
  ].filter((p): p is string => !!p);
}

/**
 * Undo hides for numbers that are no longer org numbers (a member number removed or corrected,
 * an extra number taken off the list). Only items this feature hid come back, and only while
 * they are still in the state the hide left them (deleted_at = hidden_at): an item someone
 * deleted or restored by hand since is not touched. A key still matched by any current org
 * number stays hidden. Restored leads reopen only when their chat has no other open lead.
 */
export async function restoreOrgPhoneContacts(
  db: any,
  organizationId: string,
  removedPhones: Array<string | null | undefined>,
  opts: { realtime?: Realtime } = {},
): Promise<OrgPhoneRestoreResult> {
  const empty = { conversations: 0, leads: 0, tasks: 0 };
  const removed = orgPhoneKeys(removedPhones);
  if (!organizationId || !removed.length) return empty;

  const candidates: Array<{ id: string; phoneKey: string }> = await db
    .select({ id: orgPhoneHiddenItems.id, phoneKey: orgPhoneHiddenItems.phoneKey })
    .from(orgPhoneHiddenItems)
    .where(
      and(
        eq(orgPhoneHiddenItems.organizationId, organizationId),
        isNull(orgPhoneHiddenItems.restoredAt),
        sql`right(${orgPhoneHiddenItems.phoneKey}, 10) IN (${sqlList([
          ...new Set(removed.map((k) => k.slice(-10))),
        ])})`,
      ),
    );
  if (!candidates.length) return empty;
  const current = orgPhoneKeys(await currentOrgPhones(db, organizationId));
  const ids = candidates
    .filter(
      (c) =>
        removed.some((k) => orgPhoneKeysMatch(c.phoneKey, k)) &&
        !current.some((k) => orgPhoneKeysMatch(c.phoneKey, k)),
    )
    .map((c) => c.id);
  if (!ids.length) return empty;

  const now = new Date();
  // postgres-js cannot bind a Date inside raw sql: pass ISO text.
  const nowIso = now.toISOString();
  const res = await db.transaction(async (tx: any) => {
    const convIds: string[] = [];
    const leadIds: string[] = [];
    let taskCount = 0;
    for (const part of chunks(ids)) {
      const items = sql`(${sqlList(part)})`;
      const convRows = await tx.execute(sql`
        UPDATE conversations c
           SET deleted_at = NULL, blocked_at = NULL, blocked_by_id = NULL, updated_at = ${nowIso}::timestamptz
          FROM org_phone_hidden_items h
         WHERE h.id::text IN ${items} AND h.entity_type = 'conversation'
           AND c.id = h.entity_id AND c.organization_id = h.organization_id
           AND c.deleted_at = h.hidden_at
           AND NOT EXISTS (
             SELECT 1 FROM conversations o
              WHERE o.organization_id = c.organization_id AND o.customer_phone = c.customer_phone
                AND o.deleted_at IS NULL AND o.id <> c.id)
        RETURNING c.id`);
      for (const r of convRows as Array<{ id: string }>) convIds.push(r.id);

      const leadRows = await tx.execute(sql`
        UPDATE leads l
           SET deleted_at = NULL, updated_at = ${nowIso}::timestamptz,
               is_open = COALESCE(h.was_open, false) AND (l.conversation_id IS NULL OR NOT EXISTS (
                 SELECT 1 FROM leads o
                  WHERE o.conversation_id = l.conversation_id AND o.id <> l.id
                    AND o.deleted_at IS NULL AND o.is_open)
               AND NOT EXISTS (
                 SELECT 1 FROM org_phone_hidden_items h2 JOIN leads l2 ON l2.id = h2.entity_id
                  WHERE h2.id::text IN ${items} AND h2.entity_type = 'lead' AND h2.was_open
                    AND l2.conversation_id = l.conversation_id AND l2.id > l.id))
          FROM org_phone_hidden_items h
         WHERE h.id::text IN ${items} AND h.entity_type = 'lead'
           AND l.id = h.entity_id AND l.organization_id = h.organization_id
           AND l.deleted_at = h.hidden_at
        RETURNING l.id`);
      for (const r of leadRows as Array<{ id: string }>) leadIds.push(r.id);

      const taskRows = await tx.execute(sql`
        UPDATE tasks t
           SET deleted_at = NULL, updated_at = ${nowIso}::timestamptz
          FROM org_phone_hidden_items h
         WHERE h.id::text IN ${items} AND h.entity_type = 'task'
           AND t.id = h.entity_id AND t.organization_id = h.organization_id
           AND t.deleted_at = h.hidden_at
        RETURNING t.id`);
      taskCount += (taskRows as unknown[]).length;

      await tx
        .update(orgPhoneHiddenItems)
        .set({ restoredAt: now })
        .where(inArray(orgPhoneHiddenItems.id, part));
    }
    return { convIds, leadIds, taskCount };
  });

  const realtime = opts.realtime;
  if (realtime) {
    for (const id of res.convIds) {
      realtime.emitToOrganization(organizationId, 'conversation_updated', {
        conversationId: id,
        unblocked: true,
      });
    }
    for (const id of res.leadIds) {
      realtime.emitToOrganization(organizationId, 'lead:lead:updated', { id, deleted: false });
    }
    if (res.convIds.length || res.leadIds.length || res.taskCount) {
      realtime.emitToOrganization(organizationId, 'task:updated', {
        timestamp: new Date().toISOString(),
      });
    }
  }
  return { conversations: res.convIds.length, leads: res.leadIds.length, tasks: res.taskCount };
}

/**
 * Same as hideOrgPhoneContacts, but never throws: a failed hide must not fail the save that
 * made the number an org number (member profile, WhatsApp instance). Logs and returns zeros.
 */
export async function hideOrgPhoneContactsSafe(
  db: any,
  organizationId: string,
  phones: Array<string | null | undefined>,
  opts: { performedById?: string | null; realtime?: Realtime; logger?: Logger; source?: string } = {},
): Promise<OrgPhoneHideResult> {
  try {
    return await hideOrgPhoneContacts(db, organizationId, phones, opts);
  } catch (err) {
    opts.logger?.warn(
      `Org phone hide (${opts.source ?? 'save'}) failed for org ${organizationId}: ${(err as Error)?.message ?? err}`,
    );
    return { conversations: 0, leads: 0 };
  }
}

/** Same as restoreOrgPhoneContacts, but never throws (logs and returns zeros). */
export async function restoreOrgPhoneContactsSafe(
  db: any,
  organizationId: string,
  removedPhones: Array<string | null | undefined>,
  opts: { realtime?: Realtime; logger?: Logger; source?: string } = {},
): Promise<OrgPhoneRestoreResult> {
  try {
    return await restoreOrgPhoneContacts(db, organizationId, removedPhones, opts);
  } catch (err) {
    opts.logger?.warn(
      `Org phone restore (${opts.source ?? 'save'}) failed for org ${organizationId}: ${(err as Error)?.message ?? err}`,
    );
    return { conversations: 0, leads: 0, tasks: 0 };
  }
}

/** Instance phones hidden lately (org + key → time): repeated status syncs skip a fresh run. */
const recentInstanceHides = new Map<string, number>();
const RECENT_INSTANCE_HIDE_MS = 10 * 60 * 1000;

/**
 * A WhatsApp number's phone was set or changed: that phone is now the org's own, so hide its
 * existing chats and leads in that org. Only a NEW number counts; the playground dummy instance
 * never does. Status sync, connect, status check and the health check can all see the same new
 * phone at once: they share one run, and a phone hidden in the last 10 minutes is skipped.
 * Never throws.
 */
export async function hideForNewInstancePhone(
  db: any,
  instance: {
    organizationId: string;
    providerInstanceId?: string | null;
    name?: string | null;
    phoneNumber?: string | null;
  },
  nextPhone: string | null | undefined,
  opts: { realtime?: Realtime; logger?: Logger; performedById?: string | null } = {},
): Promise<OrgPhoneHideResult> {
  if (!instance?.organizationId || !nextPhone || isPlaygroundDummyInstance(instance)) {
    return { conversations: 0, leads: 0 };
  }
  const keys = newOrgPhoneKeys([instance.phoneNumber], [nextPhone]);
  if (!keys.length) return { conversations: 0, leads: 0 };
  const recentKey = `${instance.organizationId}|${[...keys].sort().join(',')}`;
  const nowMs = Date.now();
  for (const [k, at] of recentInstanceHides) {
    if (nowMs - at > RECENT_INSTANCE_HIDE_MS) recentInstanceHides.delete(k);
  }
  if (recentInstanceHides.has(recentKey)) return { conversations: 0, leads: 0 };
  recentInstanceHides.set(recentKey, nowMs);
  return hideOrgPhoneContactsSafe(db, instance.organizationId, keys, {
    ...opts,
    source: 'WhatsApp number',
  });
}

/** Test hook: forget the recent instance hides. */
export function resetOrgPhoneHideMemory() {
  recentInstanceHides.clear();
  inFlight.clear();
}
