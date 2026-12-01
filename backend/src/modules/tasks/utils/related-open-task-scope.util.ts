import { sql, type SQL } from 'drizzle-orm';
import { resolveDisplayPhone } from '../../leads/utils/phone.util.js';
import { phoneLast10 } from '../../leads/utils/social-wa-merge-match.util.js';

/**
 * Last-10 of the customer's real phone for pairing Messenger/IG tasks with a
 * WhatsApp twin. PSIDs and empty values never produce a match key.
 */
export function taskMatchLast10(params: {
  leadPhone?: string | null;
  conversationPhone?: string | null;
  extractedData?: Record<string, unknown> | null;
}): string | null {
  return phoneLast10(
    resolveDisplayPhone({
      leadPhone: params.leadPhone,
      conversationCustomerPhone: params.conversationPhone,
      extractedData: params.extractedData,
    }),
  );
}

export function collectRelatedConversationIds(params: {
  conversationId?: string | null;
  mergedIntoId?: string | null;
  mergedFromIds?: string[];
  phoneTwinIds?: string[];
}): string[] {
  const ids = new Set<string>();
  if (params.conversationId) ids.add(params.conversationId);
  if (params.mergedIntoId) ids.add(params.mergedIntoId);
  for (const id of params.mergedFromIds || []) {
    if (id) ids.add(id);
  }
  for (const id of params.phoneTwinIds || []) {
    if (id) ids.add(id);
  }
  return [...ids];
}

/**
 * Column/expression is a real phone (not a 14+ digit PSID) whose last 10
 * digits equal `last10`.
 */
export function sqlDigitsLast10Equals(
  expr: SQL,
  last10: string,
): SQL {
  return sql`(
    length(regexp_replace(coalesce(${expr}, ''), '[^0-9]', '', 'g')) BETWEEN 10 AND 13
    AND right(regexp_replace(coalesce(${expr}, ''), '[^0-9]', '', 'g'), 10) = ${last10}
  )`;
}
