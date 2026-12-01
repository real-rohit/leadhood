'use client';

import { Select, Text } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useT } from '@/i18n/app';
import api from '@/utils/api';

interface GroupRow {
  id: string;
  subject: string;
  actionConfig?: { type?: string } | null;
}

const PAGE = 50;

/**
 * Picks the WhatsApp group that gets the daily Morning EM report. The list is paged on the server,
 * so typing searches by name there; the picked group is loaded on its own to keep its name.
 */
export function GroupPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 300);

  const pickedQ = useQuery({
    queryKey: ['whatsapp-group-pick', 'one', value],
    queryFn: () => api.get<GroupRow>(`/whatsapp-groups/${value}`),
    enabled: !!value,
    retry: false,
    staleTime: 60_000,
  });
  const picked = pickedQ.data && pickedQ.data.id === value ? pickedQ.data : null;
  // Once a group is picked the box shows its name; that is not a search.
  const term = picked && debounced.trim() === picked.subject ? '' : debounced.trim();
  const listQ = useQuery({
    queryKey: ['whatsapp-group-pick', 'list', term],
    queryFn: () => api.get<{ items: GroupRow[]; total?: number }>('/whatsapp-groups', { search: term || undefined, limit: PAGE }),
    staleTime: 60_000,
  });

  const items = Array.isArray(listQ.data?.items) ? listQ.data.items : [];
  const data = items.map((g) => ({ value: g.id, label: g.subject || g.id }));
  if (value && !data.some((o) => o.value === value)) {
    data.unshift({ value, label: picked?.subject || t('webMorningEm.report.pickedGroup') });
  }
  const more = Number(listQ.data?.total || 0) > items.length;
  const actionType = picked?.actionConfig ? picked.actionConfig.type ?? 'none' : null;

  return (
    <div>
      <Select
        label={t('webMorningEm.report.group')}
        description={more ? t('webMorningEm.report.groupMore', { n: PAGE }) : t('webMorningEm.report.groupHelp')}
        placeholder={t('webMorningEm.report.groupPh')}
        nothingFoundMessage={listQ.isLoading ? t('webMorningEm.report.searching') : t('webMorningEm.report.noGroups')}
        data={data}
        value={value}
        onChange={onChange}
        searchable
        clearable
        searchValue={search}
        onSearchChange={setSearch}
        filter={({ options }) => options}
      />
      <Text size="xs" c="dimmed" mt={6}>
        {t('webMorningEm.report.actionHelp')}{' '}
        <Link href="/dashboard/whatsapp-groups">{t('webMorningEm.report.openGroups')}</Link>
      </Text>
      {value && actionType ? (
        <Text size="xs" mt={4} c={actionType === 'em_meeting' ? 'success' : 'caution'}>
          {actionType === 'em_meeting' ? t('webMorningEm.report.actionOn') : t('webMorningEm.report.actionOff')}
        </Text>
      ) : null}
    </div>
  );
}
