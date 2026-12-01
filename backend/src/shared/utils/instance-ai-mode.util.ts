import { DatabaseService } from '../../core/database/database.service.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { instagramInstances } from '../../core/database/schema/instagram.js';
import { messengerInstances } from '../../core/database/schema/messenger.js';
import { emailAddresses } from '../../core/database/schema/email.js';
import { users } from '../../core/database/schema/users.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { eq, and, desc, isNull } from 'drizzle-orm';
import { messages } from '../../core/database/schema/conversations.js';

/**
 * Checks if the given ID has a valid UUID format.
 */
function isValidUuid(id: string | null | undefined): boolean {
  if (!id) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    id,
  );
}

/**
 * Resolves the AI mode for a given provider instance ID.
 * Returns 'active', 'passive', or 'disabled'. Defaults to 'active'.
 */
export async function resolveInstanceAiMode(
  db: DatabaseService,
  providerInstanceId: string | undefined,
): Promise<'active' | 'passive' | 'disabled'> {
  if (!providerInstanceId) {
    return 'active';
  }

  // 1. Look up whatsapp_instances by providerInstanceId
  const [wa] = await db.db
    .select({ aiMode: whatsappInstances.aiMode })
    .from(whatsappInstances)
    .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
    .limit(1);

  if (wa) {
    return (wa.aiMode as 'active' | 'passive' | 'disabled') || 'active';
  }

  // 2. Look up instagram_instances by id (must be valid UUID)
  if (isValidUuid(providerInstanceId)) {
    const [insta] = await db.db
      .select({ aiMode: instagramInstances.aiMode })
      .from(instagramInstances)
      .where(eq(instagramInstances.id, providerInstanceId))
      .limit(1);

    if (insta) {
      return (insta.aiMode as 'active' | 'passive' | 'disabled') || 'active';
    }

    // 3. Look up messenger_instances by id (must be valid UUID)
    const [messenger] = await db.db
      .select({ aiMode: messengerInstances.aiMode })
      .from(messengerInstances)
      .where(eq(messengerInstances.id, providerInstanceId))
      .limit(1);

    if (messenger) {
      return (
        (messenger.aiMode as 'active' | 'passive' | 'disabled') || 'active'
      );
    }

    // 4. Email addresses (email channel) by id
    const [mail] = await db.db
      .select({ aiMode: emailAddresses.aiMode })
      .from(emailAddresses)
      .where(eq(emailAddresses.id, providerInstanceId))
      .limit(1);
    if (mail) {
      return (mail.aiMode as 'active' | 'passive' | 'disabled') || 'active';
    }
  }

  return 'active';
}

export type WhatsappFollowupGate = {
  followupsEnabled: boolean;
  minGapSeconds: number | null;
  maxPerHour: number | null;
  maxPerDay: number | null;
};

/**
 * WhatsApp-only follow-up send gate. Instagram/Messenger have no toggle yet
 * and are treated as enabled.
 */
export async function resolveWhatsappFollowupGate(
  db: DatabaseService,
  providerInstanceId: string | undefined,
): Promise<WhatsappFollowupGate> {
  const enabled: WhatsappFollowupGate = {
    followupsEnabled: true,
    minGapSeconds: null,
    maxPerHour: null,
    maxPerDay: null,
  };
  if (!providerInstanceId) return enabled;

  const [wa] = await db.db
    .select({
      followupsEnabled: whatsappInstances.followupsEnabled,
      followupMinGapSeconds: whatsappInstances.followupMinGapSeconds,
      followupMaxPerHour: whatsappInstances.followupMaxPerHour,
      followupMaxPerDay: whatsappInstances.followupMaxPerDay,
    })
    .from(whatsappInstances)
    .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
    .limit(1);

  if (!wa) return enabled;

  return {
    followupsEnabled: wa.followupsEnabled !== false,
    minGapSeconds: wa.followupMinGapSeconds ?? null,
    maxPerHour: wa.followupMaxPerHour ?? null,
    maxPerDay: wa.followupMaxPerDay ?? null,
  };
}

/** Last-message WhatsApp instance for this thread. Non-WA channels stay enabled. */
export async function resolveFollowupGateForConversation(
  db: DatabaseService,
  conversationId: string | null | undefined,
): Promise<WhatsappFollowupGate> {
  const enabled: WhatsappFollowupGate = {
    followupsEnabled: true,
    minGapSeconds: null,
    maxPerHour: null,
    maxPerDay: null,
  };
  if (!conversationId) return enabled;

  const [last] = await db.db
    .select({ metadata: messages.metadata })
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, conversationId),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);

  const pid = last?.metadata?.providerInstanceId;
  return resolveWhatsappFollowupGate(
    db,
    typeof pid === 'string' ? pid : undefined,
  );
}

/**
 * Resolves the human owner of a WhatsApp instance (any AI mode).
 * Pick Option C: Explicit ownedByUserId -> phone suffix match -> null.
 */
export async function resolveInstanceOwner(
  db: DatabaseService,
  orgId: string,
  providerInstanceId: string | undefined,
): Promise<string | null> {
  if (!providerInstanceId) {
    return null;
  }

  // 1. Check explicit ownedByUserId
  const [wa] = await db.db
    .select({
      ownedByUserId: whatsappInstances.ownedByUserId,
      phoneNumber: whatsappInstances.phoneNumber,
    })
    .from(whatsappInstances)
    .where(
      and(
        eq(whatsappInstances.organizationId, orgId),
        eq(whatsappInstances.providerInstanceId, providerInstanceId),
      ),
    )
    .limit(1);

  if (wa?.ownedByUserId) {
    return wa.ownedByUserId;
  }

  // Email address: its assigned agent, else the member whose mailbox it is.
  if (!wa && isValidUuid(providerInstanceId)) {
    const [mail] = await db.db
      .select({
        assignedUserId: emailAddresses.assignedUserId,
        userId: emailAddresses.userId,
      })
      .from(emailAddresses)
      .where(
        and(
          eq(emailAddresses.organizationId, orgId),
          eq(emailAddresses.id, providerInstanceId),
        ),
      )
      .limit(1);
    if (mail) return mail.assignedUserId || mail.userId || null;
  }

  // 2. Suffix-based phone match fallback
  if (wa?.phoneNumber) {
    const digits = wa.phoneNumber.replace(/\D/g, '');
    if (digits.length >= 10) {
      const candidates = await db.db
        .select({ id: users.id, profile: users.profile })
        .from(users)
        .innerJoin(
          organizationMemberships,
          eq(users.id, organizationMemberships.userId),
        )
        .where(eq(organizationMemberships.organizationId, orgId));

      for (const u of candidates) {
        const profileNum = (u.profile as any)?.whatsappNumber;
        if (profileNum) {
          const cleanProfileNum = String(profileNum).replace(/\D/g, '');
          if (
            cleanProfileNum === digits ||
            (cleanProfileNum.length >= 10 &&
              cleanProfileNum.slice(-10) === digits.slice(-10))
          ) {
            return u.id;
          }
        }
      }
    }
  }

  return null;
}
