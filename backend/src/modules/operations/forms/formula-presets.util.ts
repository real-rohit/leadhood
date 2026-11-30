import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

/**
 * Formula presets: ready-made formulas an org keeps for its Form builder (e.g.
 * "Area = length × width"). Each org writes its own — nothing is built in, so no
 * industry's formulas ship with the product. Stored on organizations.settings
 * under FORMULA_PRESETS_SETTINGS_KEY (additive jsonb key, no migration).
 */
export const FORMULA_PRESETS_SETTINGS_KEY = 'opsFormulaPresets';
export const FORMULA_PRESETS_MAX = 50;
export const FORMULA_PRESET_NAME_MAX = 80;
export const FORMULA_PRESET_EXPRESSION_MAX = 2000;
export const FORMULA_PRESET_DESCRIPTION_MAX = 300;
export const FORMULA_PRESET_ID_MAX = 64;
/** Who may change the list (everyone with Operations view can read it). */
export const FORMULA_PRESET_EDITOR_ROLES = new Set(['owner', 'admin']);

export interface FormulaPreset {
  id: string;
  name: string;
  expression: string;
  description?: string;
}

/** Saved presets, dropping anything malformed (never throws). */
export function readFormulaPresets(
  settings: Record<string, unknown> | null | undefined,
): FormulaPreset[] {
  const raw = settings?.[FORMULA_PRESETS_SETTINGS_KEY];
  if (!Array.isArray(raw)) return [];
  const out: FormulaPreset[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    if (
      typeof row.id !== 'string' ||
      typeof row.name !== 'string' ||
      typeof row.expression !== 'string'
    )
      continue;
    const preset: FormulaPreset = {
      id: row.id,
      name: row.name,
      expression: row.expression,
    };
    if (typeof row.description === 'string' && row.description)
      preset.description = row.description;
    out.push(preset);
    if (out.length >= FORMULA_PRESETS_MAX) break;
  }
  return out;
}

/** Validates a full replacement list; throws 400 with a plain message when wrong. */
export function normalizeFormulaPresets(input: unknown): FormulaPreset[] {
  if (!Array.isArray(input)) throw new BadRequestException('presets must be a list');
  if (input.length > FORMULA_PRESETS_MAX)
    throw new BadRequestException(`At most ${FORMULA_PRESETS_MAX} formula presets`);
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  return input.map((item, index) => {
    const n = index + 1;
    if (!item || typeof item !== 'object' || Array.isArray(item))
      throw new BadRequestException(`Preset ${n} is not valid`);
    const row = item as Record<string, unknown>;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const expression = typeof row.expression === 'string' ? row.expression.trim() : '';
    const description = typeof row.description === 'string' ? row.description.trim() : '';
    if (!name) throw new BadRequestException(`Preset ${n}: name is required`);
    if (name.length > FORMULA_PRESET_NAME_MAX)
      throw new BadRequestException(
        `Preset ${n}: name is longer than ${FORMULA_PRESET_NAME_MAX} characters`,
      );
    if (!expression) throw new BadRequestException(`Preset ${n}: formula is required`);
    if (expression.length > FORMULA_PRESET_EXPRESSION_MAX)
      throw new BadRequestException(
        `Preset ${n}: formula is longer than ${FORMULA_PRESET_EXPRESSION_MAX} characters`,
      );
    if (description.length > FORMULA_PRESET_DESCRIPTION_MAX)
      throw new BadRequestException(
        `Preset ${n}: description is longer than ${FORMULA_PRESET_DESCRIPTION_MAX} characters`,
      );
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey))
      throw new BadRequestException(`Preset ${n}: the name "${name}" is used twice`);
    seenNames.add(nameKey);
    let id =
      typeof row.id === 'string' && row.id.trim()
        ? row.id.trim().slice(0, FORMULA_PRESET_ID_MAX)
        : randomUUID();
    if (seenIds.has(id)) id = randomUUID();
    seenIds.add(id);
    const preset: FormulaPreset = { id, name, expression };
    if (description) preset.description = description;
    return preset;
  });
}
