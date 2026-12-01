'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Select } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useT } from '@/i18n/app';
import { knownLead, searchLeads } from '@/components/assistant/leadPicks';

/** Picks a lead by name / phone (GET /leads?search=…, the Leads page's own list). */
export function SaleLeadSelect({
  value,
  onChange,
  label,
  description,
  fallbackLabel,
  required,
}: {
  value: string | null;
  onChange: (id: string | null) => void;
  label?: string;
  description?: string;
  /** Shown for a lead already set that the search has not returned. */
  fallbackLabel?: string | null;
  required?: boolean;
}) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const leads = useQuery({
    queryKey: ['sales', 'lead-search', q],
    queryFn: () => searchLeads(q, 20),
    staleTime: 30_000,
  });
  const options = (leads.data ?? []).map((l) => ({ value: l.id, label: l.phone ? `${l.name} · ${l.phone}` : l.name }));
  if (value && !options.some((o) => o.value === value)) {
    options.unshift({ value, label: knownLead(value)?.name || fallbackLabel || t('webSalesLedger.editor.lead') });
  }
  return (
    <Select
      label={label ?? t('webSalesLedger.editor.lead')}
      description={description}
      placeholder={t('webSalesLedger.editor.leadSearch')}
      data={options}
      value={value}
      onChange={onChange}
      searchable
      searchValue={search}
      onSearchChange={setSearch}
      clearable={!required}
      required={required}
      nothingFoundMessage={leads.isFetching ? '…' : t('webSalesLedger.editor.noLead')}
      filter={({ options: o }) => o}
      comboboxProps={{ withinPortal: true }}
    />
  );
}
