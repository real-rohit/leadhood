import { SQL, sql } from 'drizzle-orm';
import { leads, leadStates } from '../../../core/database/schema/index.js';

/** Text of one scalar JSON key, or NULL (objects / arrays / blanks don't count). */
export function scalarJsonText(jsonbColumn: unknown, key: string): SQL {
  return sql`
      CASE
        WHEN jsonb_typeof(${jsonbColumn}->${key}) IN ('string', 'number', 'boolean')
          THEN NULLIF(TRIM(${jsonbColumn}->>${key}), '')
        ELSE NULL
      END
    `;
}

/**
 * A Lead Field's value in SQL — the same priority the lead profile resolver uses (lead-profile.util):
 * the AI's facts, then the old extracted_data, then customer_data (IndiaMART / mobile), then legacy
 * ai_memory; within a store, the field key before its aliases. Shared by Lead Intelligence widgets and
 * the lead list filter so a widget count always equals the filtered list.
 */
export function leadFieldValueParts(names: string[]): SQL[] {
  const parts: SQL[] = [];
  for (const column of [leadStates.facts, leadStates.extractedData, leads.customerData, leads.aiMemory])
    for (const name of names) parts.push(scalarJsonText(column, name));
  return parts;
}

export function leadFieldValueSql(names: string[]): SQL {
  const parts = leadFieldValueParts(names);
  return parts.length === 1 ? parts[0] : sql`COALESCE(${sql.join(parts, sql`, `)})`;
}
