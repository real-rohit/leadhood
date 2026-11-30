'use client';

import { ActionIcon, Menu, Text, Tooltip } from '@mantine/core';
import { IconListCheck } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

export const QUICK_NOTES_QUERY_KEY = ['inbox-quick-notes'] as const;

export function useQuickNotes() {
  return useQuery({
    queryKey: QUICK_NOTES_QUERY_KEY,
    queryFn: async () => (await api.get<{ notes?: string[] }>('/inbox/quick-notes')).notes ?? [],
    staleTime: 5 * 60_000,
  });
}

/** One-tap call outcomes for the private-note box (list set by owner / admin). */
export function QuickNoteMenu({ onPick, disabled }: { onPick: (text: string) => void; disabled?: boolean }) {
  const { t } = useT();
  const { data: notes = [] } = useQuickNotes();
  if (!notes.length) return null;
  return (
    <Menu shadow="md" width={260} position="top-start" withinPortal>
      <Menu.Target>
        <Tooltip label={t('webWork.inboxUi.quickNote')} withArrow>
          <ActionIcon size={32} variant="subtle" color="warning" disabled={disabled} aria-label={t('webWork.inboxUi.quickNote')}>
            <IconListCheck size={18} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown mah={320} style={{ overflowY: 'auto' }}>
        <Menu.Label>{t('webWork.inboxUi.quickNote')}</Menu.Label>
        {notes.map((note) => (
          <Menu.Item key={note} onClick={() => onPick(note)}>
            <Text size="sm">{note}</Text>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
