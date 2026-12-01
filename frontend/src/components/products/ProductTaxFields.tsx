'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import { Autocomplete, Group, NumberInput } from '@mantine/core';
import { DocumentsService } from '@/services/documents.service';
import { useT } from '@/i18n/app';

/**
 * HSN/HS code + GST % of a product or category, used on proforma invoices.
 * Blank = taken from the category, then the org's HSN rate list.
 */
export function ProductTaxFields({
  hsnCode,
  taxRatePct,
  onChange,
  forCategory = false,
  disabled = false,
}: {
  hsnCode: string;
  taxRatePct: number | '';
  onChange: (v: { hsnCode: string; taxRatePct: number | '' }) => void;
  forCategory?: boolean;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [q] = useDebouncedValue(hsnCode.trim(), 300);
  const searchQ = useQuery({
    queryKey: ['hsn-search', q],
    queryFn: () => DocumentsService.searchHsn(q, 10),
    enabled: q.length >= 2,
    staleTime: 60_000,
  });
  const [shownRate, setShownRate] = useState<number | null>(null);
  const options = (searchQ.data || []).map((r) => ({
    value: r.code,
    label: `${r.code} · ${r.description.slice(0, 70)}${r.orgRatePct !== null ? ` · ${r.orgRatePct}%` : ''}`,
  }));

  return (
    <Group grow align="flex-start">
      <Autocomplete
        label={t('webMore.products.hsnCode')}
        description={t(forCategory ? 'webMore.products.hsnHintCategory' : 'webMore.products.hsnHint')}
        placeholder={t('webMore.products.hsnPlaceholder')}
        value={hsnCode}
        disabled={disabled}
        data={options}
        filter={({ options: o }) => o}
        onChange={(v) => {
          // Picking an option gives "code · description"; keep the digits only.
          const code = v.split(' ')[0].replace(/[^\d]/g, '');
          const hit = (searchQ.data || []).find((r) => r.code === code);
          setShownRate(hit?.orgRatePct ?? null);
          onChange({ hsnCode: v.includes('·') ? code : v.replace(/[^\d\s]/g, ''), taxRatePct });
        }}
      />
      <NumberInput
        label={t('webMore.products.gstPct')}
        description={
          shownRate !== null && taxRatePct === ''
            ? t('webMore.products.gstFromList', { pct: shownRate })
            : t(forCategory ? 'webMore.products.gstHintCategory' : 'webMore.products.gstHint')
        }
        placeholder={t('webMore.products.gstAuto')}
        min={0}
        max={100}
        decimalScale={2}
        suffix="%"
        value={taxRatePct}
        disabled={disabled}
        onChange={(v) => onChange({ hsnCode, taxRatePct: v === '' ? '' : Number(v) })}
      />
    </Group>
  );
}

/** API value for the two fields: '' / blank = null (clear). */
export function taxPayload(hsnCode: string, taxRatePct: number | '') {
  const code = hsnCode.replace(/\s/g, '');
  return { hsnCode: code || null, taxRatePct: taxRatePct === '' ? null : taxRatePct };
}
