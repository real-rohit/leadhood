import type { ResolvedRequiredField } from '../orchestration-v2/resolve-required-fields.util.js';
import {
  NOT_RELEVANT,
  displayProfileValue,
  profileHas,
  type ProfileEntry,
  type ProfileSource,
} from '../../../leads/utils/lead-profile.util.js';

export interface KnownInfoItem {
  key: string;
  label: string;
  value: string;
  /** human = confirmed on the lead page; ai = saved by the reply engine; extracted = pre-extractor /
   * old engine; import = IndiaMART import; record = lead columns. */
  source: ProfileSource;
}

/** What the AI knows about a lead, for people to read — the merged lead profile (§10ba). */
export function buildKnownInfo(
  profile: Map<string, ProfileEntry>,
): KnownInfoItem[] {
  return [...profile.values()]
    .filter((e) => e.value !== NOT_RELEVANT)
    .map((e) => ({
      key: e.key,
      label: e.label,
      value: displayProfileValue(e.value),
      source: e.source,
    }));
}

/**
 * Required fields (stage exit criteria + customer-type fields) the profile doesn't have yet — same
 * rule as the stage gate (any alias counts; declined counts as answered; `false` does not).
 */
export function buildStillToCollect(
  fields: ResolvedRequiredField[],
  profile: Map<string, ProfileEntry>,
): Array<{
  key: string;
  label: string;
  source: ResolvedRequiredField['source'];
}> {
  return fields
    .filter((f) => !profileHas(profile, f.key))
    .map((f) => ({ key: f.key, label: f.label, source: f.source }));
}
