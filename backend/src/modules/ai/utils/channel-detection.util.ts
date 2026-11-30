import { DatabaseService } from '../../../core/database/database.service.js';
import { messages } from '../../../core/database/schema/conversations.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { eq, desc } from 'drizzle-orm';

/**
 * Detects whether a lead's channel is 'whatsapp', 'instagram', or 'messenger'.
 */
export async function detectChannel(
  db: DatabaseService,
  customerPhone?: string | null,
  conversationId?: string | null,
): Promise<'whatsapp' | 'instagram' | 'messenger' | 'email'> {
  if (customerPhone?.startsWith('email:')) return 'email';
  // Priority 1: Phone heuristic - Instagram Page-Scoped IDs are long numeric strings (>= 15 digits)
  if (customerPhone) {
    const cleanPhone = customerPhone.replace(/\D/g, '');
    if (cleanPhone.length >= 15) {
      return 'instagram';
    }
  }

  // Priority 2: Look at message metadata channel for the conversation
  if (conversationId) {
    const recentMessages = await db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(10);

    for (const msg of recentMessages) {
      const channel = msg.metadata?.channel;
      if (
        channel === 'instagram' ||
        channel === 'messenger' ||
        channel === 'whatsapp' ||
        channel === 'email'
      ) {
        return channel;
      }
    }

    // Priority 3: Check if providerInstanceId matches any known instances
    for (const msg of recentMessages) {
      const providerInstanceId = msg.metadata?.providerInstanceId;
      if (providerInstanceId) {
        // Check WhatsApp instances
        const [wa] = await db.db
          .select({ id: whatsappInstances.id })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.providerInstanceId, providerInstanceId))
          .limit(1);
        if (wa) return 'whatsapp';

        // Check Instagram instances
        const [insta] = await db.db
          .select({ id: instagramInstances.id })
          .from(instagramInstances)
          .where(eq(instagramInstances.id, providerInstanceId))
          .limit(1);
        if (insta) return 'instagram';

        // Check Messenger instances
        const [messenger] = await db.db
          .select({ id: messengerInstances.id })
          .from(messengerInstances)
          .where(eq(messengerInstances.id, providerInstanceId))
          .limit(1);
        if (messenger) return 'messenger';
      }
    }
  }

  // Fallback to whatsapp
  return 'whatsapp';
}
