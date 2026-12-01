import { sql } from 'drizzle-orm';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';

/**
 * Merge the connection fields into whatsapp_instances.metadata without touching its other keys
 * (webhookUrl, takeover flags, ...). loggedOut=true stamps loggedOutAt, false removes it.
 */
export function connectionMetaSql(eventAtIso: string, loggedOut: boolean) {
  const base = sql`(coalesce(${whatsappInstances.metadata}, '{}'::jsonb) - 'loggedOutAt')`;
  return loggedOut
    ? sql`${base} || jsonb_build_object('connectionEventAt', ${eventAtIso}::text, 'loggedOutAt', ${eventAtIso}::text)`
    : sql`${base} || jsonb_build_object('connectionEventAt', ${eventAtIso}::text)`;
}
