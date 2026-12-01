'use client';

import { Group, SegmentedControl, Select, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { AssistantAudience, DirectiveListFilter } from '@/services/assistant.service';

export type InstructionFilterState = { status: NonNullable<DirectiveListFilter['status']> | 'open'; memberId: string | null; q: string };

/** Status (Open · Done · Archived · All) · member · text search. "Open" = active + paused + snoozed (client side). */
export function InstructionFilters({
  value,
  onChange,
  audience,
  counts,
}: {
  value: InstructionFilterState;
  onChange: (next: InstructionFilterState) => void;
  audience?: AssistantAudience;
  counts?: { open: number; done: number };
}) {
  const { t } = useT();
  return (
    <Group gap="sm" wrap="wrap" align="center">
      <SegmentedControl
        size="xs"
        value={value.status}
        onChange={(v) => onChange({ ...value, status: v as InstructionFilterState['status'] })}
        data={[
          { value: 'open', label: counts ? t('webAgent.directives.active', { n: counts.open }) : t('webAgent.instructions.status.active') },
          { value: 'done', label: counts ? `${t('webAgent.instructions.status.done')} (${counts.done})` : t('webAgent.instructions.status.done') },
          { value: 'archived', label: t('webAgent.instructions.status.archived') },
          { value: 'all', label: t('webAgent.instructions.filters.all') },
        ]}
      />
      <Select
        size="xs"
        w={200}
        clearable
        searchable
        placeholder={t('webAgent.instructions.filters.member')}
        data={(audience?.members ?? []).map((m) => ({ value: m.id, label: m.name }))}
        value={value.memberId}
        onChange={(memberId) => onChange({ ...value, memberId })}
        nothingFoundMessage={t('webAgent.common.nothingFound')}
        aria-label={t('webAgent.instructions.filters.member')}
      />
      <TextInput
        size="xs"
        w={220}
        leftSection={<IconSearch size={14} />}
        placeholder={t('webAgent.instructions.search')}
        value={value.q}
        onChange={(e) => onChange({ ...value, q: e.currentTarget.value })}
        aria-label={t('webAgent.instructions.search')}
      />
    </Group>
  );
}
