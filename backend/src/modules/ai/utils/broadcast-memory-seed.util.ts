/**
 * System-seed extractedData from the broadcast template a customer replied to
 * (material type / origin / name), so the AI does not ask for them again.
 */

import type { LastOutboundTemplateContext } from './outbound-template-context.util.js';

export type BroadcastSeedResult = {
  seeded: Record<string, unknown>;
  changed: boolean;
};

function alreadySet(extracted: Record<string, unknown>, key: string): boolean {
  const val = extracted[key];
  if (val === undefined || val === null || val === '') return false;
  if (typeof val === 'string' && val.startsWith('__')) return false;
  return true;
}

function textBlob(parts: Array<string | null | undefined>): string {
  return parts.filter(Boolean).join('\n').toLowerCase();
}

/**
 * Infer marble/granite + origin + material name from the template name and body.
 * Only fills keys that are not already set.
 */
export function seedBroadcastMaterialFacts(params: {
  extractedData?: Record<string, unknown> | null;
  template?: LastOutboundTemplateContext | null;
}): BroadcastSeedResult {
  const extracted = { ...(params.extractedData || {}) };
  const seeded: Record<string, unknown> = {};
  const blob = textBlob([
    params.template?.templateName,
    params.template?.bodyText,
  ]);

  const setIfEmpty = (key: string, value: unknown) => {
    if (alreadySet(extracted, key)) return;
    extracted[key] = value;
    seeded[key] = value;
  };

  const isMarble =
    /\bmarble\b/.test(blob) ||
    /\bbreccia\b/.test(blob) ||
    /\bbrecia\b/.test(blob) ||
    /\bstatuario\b/.test(blob) ||
    /\bcalacatta\b/.test(blob);
  const isGranite = /\bgranite\b/.test(blob) && !isMarble;
  const isItalian =
    /\bitalian\b/.test(blob) ||
    /\bbreccia\b/.test(blob) ||
    /\bbrecia\b/.test(blob);
  const isIndian = /\bindian\b/.test(blob) && !isItalian;

  if (isMarble) {
    setIfEmpty('productTypeInterest', 'Marble');
    setIfEmpty('product_type', 'marble');
    setIfEmpty('productType', 'marble');
  } else if (isGranite) {
    setIfEmpty('productTypeInterest', 'Granite');
    setIfEmpty('product_type', 'granite');
    setIfEmpty('productType', 'granite');
  }

  if (isItalian) {
    setIfEmpty('marble_type', 'italian');
    setIfEmpty('marbleType', 'italian');
    setIfEmpty('marbleOrigin', 'Italian');
    setIfEmpty('currentMaterialType', 'Italian Marble');
  } else if (isIndian) {
    setIfEmpty('marble_type', 'indian');
    setIfEmpty('marbleType', 'indian');
    setIfEmpty('marbleOrigin', 'Indian');
  }

  // Specific material names
  if (/\bbreccia\b/.test(blob) || /\bbrecia\b/.test(blob)) {
    setIfEmpty('materialName', 'Italian Marble Breccia');
    setIfEmpty('materialInterested', 'Italian Marble Breccia');
    setIfEmpty('property_type', 'Italian Marble Breccia');
  } else if (/\blasa\s*white\b/.test(blob)) {
    setIfEmpty('materialName', 'Lasa White');
    setIfEmpty('materialInterested', 'Lasa White');
    setIfEmpty('property_type', 'Lasa White');
    setIfEmpty('colorPreference', 'White');
  }

  return {
    seeded,
    changed: Object.keys(seeded).length > 0,
  };
}

/**
 * Merge seeded fields into extractedData (does not overwrite existing real values).
 */
export function applyBroadcastMaterialSeed(
  extractedData: Record<string, unknown> | null | undefined,
  seed: BroadcastSeedResult,
): Record<string, unknown> {
  if (!seed.changed) return { ...(extractedData || {}) };
  const next = { ...(extractedData || {}) };
  for (const [key, value] of Object.entries(seed.seeded)) {
    if (alreadySet(next, key)) continue;
    next[key] = value;
  }
  return next;
}
