/**
 * Form phone answers. S4: the code lives in the one shared phone utility; these names stay so every
 * import keeps working.
 */
import {
  normalizeIndiaTenDigit,
  phoneAnswerForStorage,
} from '../../../shared/utils/phone.util.js';

export { normalizeIndiaTenDigit };

export function normalizeOpsPhone(
  raw: unknown,
  allowCountrySelect: boolean,
): string | null {
  return phoneAnswerForStorage(raw, allowCountrySelect);
}
