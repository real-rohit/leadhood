'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Group, Select, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useT } from '@/i18n/app';
import { knownLead, searchLeads } from '@/components/assistant/leadPicks';

/** Picks the lead a pitch is for (searched by name / phone); empty = no lead. */
export function PitchLeadLink({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [q] = useDebouncedValue(search.trim(), 300);
  const leads = useQuery({ queryKey: ['pitches', 'lead-search', q], queryFn: () => searchLeads(q, 20), staleTime: 30_000 });
  const options = (leads.data ?? []).map((l) => ({ value: l.id, label: l.phone ? `${l.name} · ${l.phone}` : l.name }));
  const current = value ? knownLead(value) : undefined;
  if (value && !options.some((o) => o.value === value)) {
    options.unshift({ value, label: current?.name || t('webPitch.field.linkedLead') });
  }
  return (
    <Select
      label={t('webPitch.field.lead')}
      description={
        <Group gap={4} component="span">
          <Text span size="xs">{t('webPitch.field.leadHint')}</Text>
          {value && <Anchor href={`/dashboard/leads/${value}`} size="xs">{t('webPitch.field.openLead')}</Anchor>}
        </Group>
      }
      placeholder={t('webPitch.field.leadPlaceholder')}
      data={options}
      value={value}
      onChange={(v) => onChange(v)}
      searchable
      searchValue={search}
      onSearchChange={setSearch}
      clearable
      nothingFoundMessage={leads.isFetching ? '…' : t('webPitch.field.noLead')}
      filter={({ options: o }) => o}
    />
  );
}
