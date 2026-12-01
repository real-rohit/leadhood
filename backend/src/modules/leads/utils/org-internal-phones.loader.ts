import { and, eq, isNull } from 'drizzle-orm';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { isOrgInternalCustomerPhone } from './org-internal-phone.util.js';
import { memberWhatsappNumbers } from '../../../shared/utils/member-phones.util.js';

/** Extra organization numbers added in Settings → Organization Phone Numbers. */
export type OrgExtraPhone = { phone: string; label?: string | null; addedAt?: string };

export function readExtraOrgPhones(settings: unknown): OrgExtraPhone[] {
  const raw = (settings as Record<string, unknown> | null)?.internalPhoneNumbers;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r) => r && typeof (r as OrgExtraPhone).phone === 'string')
    .map((r) => r as OrgExtraPhone);
}

/**
 * Numbers that belong to this org: connected WhatsApp instances, teammate profile
 * numbers and the extra Organization Phone Numbers. Chats, leads, AI and call
 * recordings on these are internal (never a customer).
 */
export async function loadOrgInternalPhones(
  db: any,
  organizationId: string,
): Promise<string[]> {
  const [instances, members, orgRows] = await Promise.all([
    db
      .select({ phone: whatsappInstances.phoneNumber })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, organizationId)),
    db
      .select({ profile: users.profile })
      .from(users)
      .innerJoin(
        organizationMemberships,
        eq(users.id, organizationMemberships.userId),
      )
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
        ),
      ),
    db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId)),
  ]);
  const phones: string[] = [];
  for (const row of instances as Array<{ phone: string | null }>) {
    if (row.phone) phones.push(row.phone);
  }
  for (const row of members as Array<{ profile: any }>) {
    phones.push(...memberWhatsappNumbers(row.profile));
  }
  for (const extra of readExtraOrgPhones((orgRows as Array<{ settings: unknown }>)[0]?.settings)) {
    phones.push(extra.phone);
  }
  return phones;
}

/** True when any of the given phones is one of the org's own numbers. */
export async function isAnyOrgInternalPhone(
  db: any,
  organizationId: string,
  phones: Array<string | null | undefined>,
): Promise<boolean> {
  const candidates = phones.filter((p): p is string => !!p && !!p.trim());
  if (candidates.length === 0) return false;
  const internal = await loadOrgInternalPhones(db, organizationId);
  if (internal.length === 0) return false;
  return candidates.some((p) => isOrgInternalCustomerPhone(p, internal));
}
