import { BadRequestException } from '@nestjs/common';
import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { validateFormula } from '../utils/formula.util.js';

type Place = { field: OpsFieldDefinition; repeatGroup: string | null };

const isNumberQuestion = (f: OpsFieldDefinition) =>
  f.type === 'number' || f.type === 'integer';

/**
 * Builder check for `autoFill` on number questions. The value itself is worked out on
 * the fill form only; what the worker leaves there is what gets saved.
 */
export function validateAutoFillFields(fields: OpsFieldDefinition[]): void {
  const places = new Map<string, Place>();
  const walk = (list: OpsFieldDefinition[], repeatGroup: string | null) => {
    for (const f of list ?? []) {
      if (f.key && !places.has(f.key)) places.set(f.key, { field: f, repeatGroup });
      const repeats = f.type === 'group' && (f.repeatFromField || f.repeatMode === 'manual');
      if (f.fields?.length) walk(f.fields, repeats ? f.key : repeatGroup);
    }
  };
  walk(fields, null);

  for (const { field } of places.values()) {
    if (!field.emptyFormula?.trim()) continue;
    if (!isNumberQuestion(field)) {
      throw new BadRequestException('A formula for an empty answer works on number questions only');
    }
    const keys = [...places.keys()].filter((k) => k !== field.key);
    if (!validateFormula(field.emptyFormula, keys, [], { allowParent: false }).ok) {
      throw new BadRequestException('The formula for an empty answer is not valid or names a question that is not on this form');
    }
  }

  for (const { field, repeatGroup } of places.values()) {
    const rule = field.autoFill;
    if (!rule) continue;
    const label = field.label || field.key;
    if (!isNumberQuestion(field)) {
      throw new BadRequestException(`Auto-fill on "${label}" works on number questions only`);
    }
    const percent = Number(rule.percent);
    if (!Number.isFinite(percent) || percent <= 0 || percent > 1000) {
      throw new BadRequestException(`Auto-fill on "${label}" needs a percent above 0, up to 1000`);
    }
    const source = places.get(String(rule.fromKey ?? ''));
    if (!source || !isNumberQuestion(source.field)) {
      throw new BadRequestException(`Auto-fill on "${label}" must read a number question on this form`);
    }
    if (source.field.key === field.key) {
      throw new BadRequestException(`Auto-fill on "${label}" cannot read itself`);
    }
    if (source.field.autoFill) {
      throw new BadRequestException(
        `Auto-fill on "${label}" cannot read "${source.field.label || source.field.key}", which is auto-filled too`,
      );
    }
    if (source.repeatGroup !== repeatGroup) {
      throw new BadRequestException(
        `Auto-fill on "${label}" must read a question in the same repeat group`,
      );
    }
  }
}
