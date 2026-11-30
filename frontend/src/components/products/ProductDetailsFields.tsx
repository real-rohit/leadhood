'use client';

import { useMemo } from 'react';
import { Select, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { OrganizationsService } from '@/services/organizations.service';
import { useT } from '@/i18n/app';

/**
 * Product details from Settings → Product fields (per category). Used by the product create / edit
 * forms so they ask for the same details as the WhatsApp group AI. Values live flat in
 * product.metadata (same keys as EasyStone-synced products).
 */
export type ProductFieldDef = {
  key: string;
  label: string;
  type: 'text' | 'number' | 'select';
  required: boolean;
  options?: string[];
  unit?: string;
  role?: 'name' | 'lot' | 'price';
  hint?: string;
  /** EasyStone block field it maps to. */
  easystoneKey?: string;
};
type FieldList = { fields: ProductFieldDef[] };
type ProductFieldSettings = { default: FieldList; byCategory: Record<string, FieldList> };

export function useProductFields() {
  const { data: settings } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
  });
  const pf = settings?.productFields as ProductFieldSettings | undefined;
  return useMemo(() => {
    const listFor = (categoryId: string | null | undefined): ProductFieldDef[] =>
      (pf && ((categoryId && pf.byCategory?.[categoryId]) || pf.default)?.fields) || [];
    const allKeys = new Set<string>();
    if (pf) for (const l of [pf.default, ...Object.values(pf.byCategory || {})]) for (const f of l?.fields || []) allKeys.add(f.key);
    return { ready: !!pf, listFor, allKeys };
  }, [pf]);
}

/** Fields shown in the details section (name and price have their own inputs on the form). */
export function detailFields(list: ProductFieldDef[]): ProductFieldDef[] {
  return list.filter((f) => f.role !== 'name' && f.role !== 'price');
}

export function missingDetails(list: ProductFieldDef[], values: Record<string, string>): string[] {
  return detailFields(list)
    .filter((f) => f.required && !String(values[f.key] ?? '').trim())
    .map((f) => f.label);
}

const isPlain = (v: unknown) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/**
 * Split a product's metadata: product-field values (also read from older `groupFields`), other simple
 * key/values the user typed, and internal data (objects like easystone / media) kept untouched.
 */
export function splitProductMetadata(metadata: Record<string, any> | null | undefined, fieldKeys: Set<string>) {
  const meta = metadata || {};
  const group = meta.groupFields && typeof meta.groupFields === 'object' ? meta.groupFields : {};
  const details: Record<string, string> = {};
  const extra: Array<{ key: string; value: string }> = [];
  const keep: Record<string, unknown> = {};
  for (const key of fieldKeys) {
    const v = meta[key] ?? group[key];
    if (isPlain(v) && String(v).trim()) details[key] = String(v);
  }
  for (const [key, value] of Object.entries(meta)) {
    if (fieldKeys.has(key)) continue;
    if (isPlain(value)) extra.push({ key, value: String(value) });
    else keep[key] = value;
  }
  return { details, extra, keep };
}

/** Product metadata to save: internal data + other details + product-field values. */
export function joinProductMetadata(
  keep: Record<string, unknown>,
  extra: Array<{ key: string; value: string }>,
  details: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...keep };
  for (const row of extra) if (row.key.trim()) out[row.key.trim()] = row.value.trim();
  for (const [k, v] of Object.entries(details)) {
    if (String(v).trim()) out[k] = String(v).trim();
    else delete out[k];
  }
  return out;
}

export function ProductDetailsFields({
  fields,
  values,
  onChange,
  enforceRequired = true,
}: {
  fields: ProductFieldDef[];
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  /** Off when editing older products that may miss details added later. */
  enforceRequired?: boolean;
}) {
  const { t } = useT();
  const shown = detailFields(fields);
  if (!shown.length) return null;
  const set = (key: string, v: string) => onChange({ ...values, [key]: v });
  return (
    <Stack gap={6}>
      <div>
        <Text size="sm" fw={600}>
          {t('webMore.productParts.productDetails')}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webMore.productParts.productDetailsHelp')}
        </Text>
      </div>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" verticalSpacing="xs">
        {shown.map((f) =>
          f.type === 'select' ? (
            <Select
              key={f.key}
              label={f.label}
              required={enforceRequired && f.required}
              data={f.options || []}
              value={values[f.key] || null}
              onChange={(v) => set(f.key, v || '')}
              searchable
              clearable={!f.required}
            />
          ) : (
            <TextInput
              key={f.key}
              label={f.unit ? `${f.label} (${f.unit})` : f.label}
              required={enforceRequired && f.required}
              placeholder={f.hint}
              inputMode={f.type === 'number' ? 'decimal' : undefined}
              value={values[f.key] || ''}
              onChange={(e) => set(f.key, e.currentTarget.value)}
            />
          ),
        )}
      </SimpleGrid>
    </Stack>
  );
}
