import { sql, SQL } from 'drizzle-orm';
import { leads } from '../../../core/database/schema/leads.js';

/**
 * SQL condition: lead originated on IndiaMART (tag and/or indiamart_leads).
 */
export function leadOriginIndiaMartCond(organizationId: string): SQL {
  return sql`(
    (${leads.tags}::jsonb ? 'indiamart')
    OR EXISTS (
      SELECT 1 FROM indiamart_leads il
      WHERE il.lead_id = ${leads.id}
        AND il.organization_id = ${organizationId}
    )
  )`;
}

/**
 * SQL condition: lead is NOT IndiaMART-origin.
 */
export function leadOriginNotIndiaMartCond(organizationId: string): SQL {
  return sql`(
    NOT (${leads.tags}::jsonb ? 'indiamart')
    AND NOT EXISTS (
      SELECT 1 FROM indiamart_leads il
      WHERE il.lead_id = ${leads.id}
        AND il.organization_id = ${organizationId}
    )
  )`;
}

/**
 * Each chat's origin: its earliest live message with a providerInstanceId or channel, stored on
 * the conversation by a trigger on messages (migration 0230) instead of a DISTINCT ON over every
 * message of the org on each call.
 * Alias columns: conversation_id, origin_instance, origin_channel.
 */
export function leadOriginMessagesSubquery(organizationId: string): SQL {
  return sql`(
    SELECT c.id AS conversation_id, c.origin_instance, c.origin_channel
    FROM conversations c
    WHERE c.organization_id = ${organizationId}
      AND c.origin_message_id IS NOT NULL
  )`;
}

/**
 * Filter leads whose conversation origin matches a specific providerInstanceId.
 */
/** A lead a Meta ad brought is filed under the ad (Meta form / click-to-WhatsApp), not its channel. */
const notMetaAdLead = sql`COALESCE(${leads.source}, '') NOT IN ('meta_form', 'meta_ctwa')`;

export function leadOriginInstanceCond(
  organizationId: string,
  instanceId: string,
): SQL {
  return sql`(
    ${leadOriginNotIndiaMartCond(organizationId)}
    AND ${notMetaAdLead}
    AND ${leads.conversationId} IN (
      SELECT o.conversation_id
      FROM ${leadOriginMessagesSubquery(organizationId)} o
      WHERE o.origin_instance = ${instanceId}
    )
  )`;
}

/**
 * Filter leads whose origin is Instagram or Messenger (any instance or channel meta).
 */
export function leadOriginChannelCond(
  organizationId: string,
  channel: 'instagram' | 'messenger',
  channelInstanceIds: string[],
): SQL {
  const instanceInList =
    channelInstanceIds.length > 0
      ? sql`o.origin_instance IN (${sql.join(
          channelInstanceIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql`FALSE`;

  return sql`(
    ${leadOriginNotIndiaMartCond(organizationId)}
    AND ${notMetaAdLead}
    AND (
      COALESCE(${leads.aiMemory}->>'origin_channel', '') = ${channel}
      OR ${leads.conversationId} IN (
        SELECT o.conversation_id
        FROM ${leadOriginMessagesSubquery(organizationId)} o
        WHERE ${instanceInList}
           OR COALESCE(o.origin_channel, '') = ${channel}
      )
    )
  )`;
}
