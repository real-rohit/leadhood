import { sql } from 'drizzle-orm';
import { tasks } from '../../../core/database/schema/tasks.js';

/**
 * A task the owner gave from their own Claude (MCP) with no lead. The
 * work_kind column leaves it out of 'delegation' (registers, colours,
 * scoreboards stay as they are), but on the worker's card it works like one:
 * Done, Update, Ask more time, Help slip.
 */
export const mcpGivenTaskSql = sql`(${tasks.taskType} = 'human_owned_follow_up'
  AND ${tasks.source} = 'owner_created'
  AND lower(COALESCE(${tasks.metadata}->>'category', '')) = 'mcp'
  AND ${tasks.leadId} IS NULL)`;

export function isMcpGivenTask(t: {
  taskType: string | null;
  source?: string | null;
  leadId: string | null;
  metadata: unknown;
}): boolean {
  const category = (t.metadata as Record<string, unknown> | null)?.category;
  return (
    t.taskType === 'human_owned_follow_up' &&
    t.source === 'owner_created' &&
    !t.leadId &&
    typeof category === 'string' &&
    category.toLowerCase() === 'mcp'
  );
}
