/**
 * Auto-fill on number questions (`autoFill: { fromKey, percent }`), e.g. hardener = 50% of
 * chemical. Works from the answers alone, so nothing extra is saved on the slip: an answer
 * counts as untouched when it is empty or still equals what the old source value gives.
 * Kept in step with mobile/lib/features/ops/ops_auto_fill.dart.
 */
import {
  numericUnitAnswerKey,
  parseNumericUnits,
  repeatFieldKey,
  type OpsFieldDefinition,
} from './ops-field-types';

const UNIT_SUFFIX = numericUnitAnswerKey('');
const MAX_REPEAT_ROWS = 50;

function toNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function percentOf(raw: unknown, field: OpsFieldDefinition): number | null {
  const n = toNumber(raw);
  if (n === null || !field.autoFill) return null;
  const factor = field.type === 'integer' ? 1 : 100;
  return Math.round((n * field.autoFill.percent * factor) / 100) / factor;
}

type Rule = { target: OpsFieldDefinition; source: OpsFieldDefinition; inRepeat: boolean };

function collectRules(fields: OpsFieldDefinition[]): Rule[] {
  const byKey = new Map<string, OpsFieldDefinition>();
  const found: { target: OpsFieldDefinition; inRepeat: boolean }[] = [];
  const walk = (list: OpsFieldDefinition[], inRepeat: boolean) => {
    for (const f of list ?? []) {
      if (f.key) byKey.set(f.key, f);
      if (f.autoFill?.fromKey) found.push({ target: f, inRepeat });
      const repeats = f.type === 'group' && (f.repeatFromField || f.repeatMode === 'manual');
      if (f.fields?.length) walk(f.fields, inRepeat || Boolean(repeats));
    }
  };
  walk(fields, false);
  return found.flatMap(({ target, inRepeat }) => {
    const source = byKey.get(target.autoFill!.fromKey);
    return source ? [{ target, source, inRepeat }] : [];
  });
}

/** The [answer key, value] pairs to set along with `changedKey` = `changedValue`. */
export function autoFillChanges(
  fields: OpsFieldDefinition[],
  values: Record<string, unknown>,
  changedKey: string,
  changedValue: unknown,
): [string, unknown][] {
  const unitChanged = changedKey.endsWith(UNIT_SUFFIX);
  const answerKey = unitChanged ? changedKey.slice(0, -UNIT_SUFFIX.length) : changedKey;
  const out: [string, unknown][] = [];

  for (const { target, source, inRepeat } of collectRules(fields)) {
    let targetKey: string | null = null;
    if (!inRepeat) {
      if (source.key === answerKey) targetKey = target.key;
    } else {
      for (let row = 1; row <= MAX_REPEAT_ROWS && !targetKey; row++) {
        if (repeatFieldKey(source.key, '', row) === answerKey) {
          targetKey = repeatFieldKey(target.key, '', row);
        }
      }
    }
    if (!targetKey) continue;

    const before = percentOf(values[answerKey], target);
    const after = percentOf(unitChanged ? values[answerKey] : changedValue, target);
    const current = toNumber(values[targetKey]);
    const untouched =
      current === null || (before !== null && Math.abs(current - before) < 0.001);
    if (!untouched) continue;

    if (!unitChanged) out.push([targetKey, after ?? '']);
    if (after === null) continue;

    const targetUnits = parseNumericUnits(target.unit);
    if (!targetUnits.length) continue;
    const sourceUnit = String(
      (unitChanged ? changedValue : values[numericUnitAnswerKey(answerKey)]) ||
        parseNumericUnits(source.unit)[0] ||
        '',
    ).toLowerCase();
    const unit = targetUnits.find((u) => u.toLowerCase() === sourceUnit) ?? targetUnits[0];
    out.push([numericUnitAnswerKey(targetKey), unit]);
  }
  return out;
}
