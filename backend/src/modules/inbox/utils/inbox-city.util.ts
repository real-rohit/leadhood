import { SQL, sql } from 'drizzle-orm';
import { leadFieldValueSql } from '../../leads/filter/lead-field-value.sql.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  type LeadFieldIndex,
} from '../../leads/utils/lead-fields.util.js';
import { DECLINED, NOT_RELEVANT } from '../../leads/utils/lead-profile.util.js';

/** Most cities the inbox City facet returns (by count). */
export const INBOX_CITY_FACET_LIMIT = 100;

/**
 * Filter / facet key for a city: lower-case, trimmed, commas and runs of spaces folded to one
 * space ("Jaipur,  Rajasthan" → "jaipur rajasthan"), so keys are CSV-safe.
 */
export function normalizeCityKey(raw: string): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[\s,]+/g, ' ')
    .trim();
}

/** SQL twin of normalizeCityKey; NULL for blanks. */
export function cityKeySql(value: SQL): SQL {
  return sql`NULLIF(btrim(regexp_replace(lower(${value}), '[[:space:],]+', ' ', 'g')), '')`;
}

/**
 * The lead's city through the org's city-role Lead Field (key + aliases), same store order as the
 * lead profile. Needs `leads` and `lead_states` in scope. Declined / not-relevant count as unknown.
 */
export function leadCityValueSql(index?: LeadFieldIndex): SQL {
  const field =
    index?.forRole('city') ?? DEFAULT_LEAD_FIELD_INDEX.forRole('city');
  const names = field ? [field.key, ...field.aliases] : ['city', 'location'];
  return sql`NULLIF(NULLIF(${leadFieldValueSql(names)}, ${DECLINED}), ${NOT_RELEVANT})`;
}

/** Shown label: most common spelling, initcap'd when it is all lower / upper case. */
export function tidyCityLabelSql(label: SQL): SQL {
  return sql`CASE WHEN ${label} = lower(${label}) OR ${label} = upper(${label}) THEN initcap(${label}) ELSE ${label} END`;
}

/** MCP `city` arg (string CSV or array of names / facet values) → the inbox `city` CSV param. */
export function cityArgToCsv(v: unknown): string | undefined {
  const items = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const keys = [
    ...new Set(
      items
        .map((x) => normalizeCityKey(String(x ?? '')))
        .filter(Boolean),
    ),
  ];
  return keys.length ? keys.join(',') : undefined;
}
