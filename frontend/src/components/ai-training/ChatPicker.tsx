'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Group, Loader, Paper, Stack, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { LEARNING_QUERY_KEY, LearningApi, chatName, messageText, type ChatSummary } from './learning-api';
import { fmtDateTime } from './training-text';

/** Search the inbox and pick one chat. */
export function ChatPicker({ selected, onSelect }: { selected: ChatSummary | null; onSelect: (c: ChatSummary | null) => void }) {
  const { t, locale } = useT();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(h);
  }, [search]);
  const q = useQuery({
    queryKey: [...LEARNING_QUERY_KEY, 'chats', debounced],
    queryFn: () => LearningApi.searchChats(debounced),
    enabled: !selected,
    staleTime: 30_000,
  });

  if (selected) {
    return (
      <Paper withBorder p="sm" radius="md">
        <Group justify="space-between" wrap="nowrap">
          <div style={{ minWidth: 0 }}>
            <Text size="sm" fw={600} truncate>{chatName(selected)}</Text>
            <Text size="xs" c="dimmed">{selected.customerPhone}</Text>
          </div>
          <UnstyledButton onClick={() => onSelect(null)}>
            <Text size="xs" fw={600} c="var(--color-action-primary)">{t('webAiTraining.picker.change')}</Text>
          </UnstyledButton>
        </Group>
      </Paper>
    );
  }

  return (
    <Stack gap="xs">
      <TextInput
        leftSection={<IconSearch size={14} />}
        placeholder={t('webAiTraining.picker.search')}
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />
      {q.isLoading && (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="xs" c="dimmed">{t('webAiTraining.picker.loading')}</Text>
        </Group>
      )}
      {q.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(q.error)}</Alert>}
      {q.isSuccess && q.data.length === 0 && <Text size="xs" c="dimmed">{t('webAiTraining.picker.empty')}</Text>}
      <Stack gap={4} mah={280} style={{ overflowY: 'auto' }}>
        {(q.data ?? []).map((c) => (
          <UnstyledButton key={c.id} onClick={() => onSelect(c)}>
            <Paper withBorder p="xs" radius="sm">
              <Group justify="space-between" wrap="nowrap" gap="xs">
                <Text size="sm" fw={500} truncate style={{ minWidth: 0 }}>{chatName(c)}</Text>
                <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>{fmtDateTime(c.lastMessageAt, locale)}</Text>
              </Group>
              {c.lastMessage?.content && (
                <Text size="xs" c="dimmed" lineClamp={1}>{messageText(c.lastMessage.content)}</Text>
              )}
            </Paper>
          </UnstyledButton>
        ))}
      </Stack>
    </Stack>
  );
}
