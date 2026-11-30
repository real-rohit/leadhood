/**
 * The per-business inputs of `situationFromLead` (fix package F1): the org's lead-field dictionary
 * (settings.leadFields, else the starter fields) and its product words. Both are cached per org by
 * their loaders, so the episode builder can call this per stretch.
 */
import type { DatabaseService } from '../../core/database/database.service.js';
import { orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import { loadBusinessVocabulary } from '../products/business-vocabulary/business-vocabulary.query.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  LeadFieldIndex,
  normalizeLeadFields,
} from '../leads/utils/lead-fields.util.js';
import type { SituationLookup } from './episode-boundaries.util.js';

export async function loadSituationLookup(
  database: Pick<DatabaseService, 'db'>,
  organizationId: string,
): Promise<SituationLookup> {
  const [settings, vocab] = await Promise.all([
    orgSettingsCached(database.db, organizationId).catch(() => ({}) as Record<string, unknown>),
    loadBusinessVocabulary(database, organizationId),
  ]);
  const stored = (settings as any)?.leadFields?.fields;
  let index = DEFAULT_LEAD_FIELD_INDEX;
  if (Array.isArray(stored) && stored.length) {
    try {
      index = new LeadFieldIndex(normalizeLeadFields(stored));
    } catch {
      index = new LeadFieldIndex(stored);
    }
  }
  return { index, vocab };
}
