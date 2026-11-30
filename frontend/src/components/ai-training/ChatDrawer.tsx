'use client';

import React, { useEffect } from 'react';
import { Alert, Badge, Box, Drawer, Group, Loader, Paper, ScrollArea, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import { LEARNING_QUERY_KEY, LearningApi, isAiMessage, messageText, type ChatMessage } from './learning-api';
import { fmtDateTime, tk } from './training-text';

/** One chat, read-only, with the message that matters highlighted (evidence and pickers). */
export function ChatDrawer({
  conversationId,
  highlightId,
  onClose,
  onPick,
  pickLabel,
  pickFilter,
}: {
  conversationId: string | null;
  highlightId?: string | null;
  onClose: () => void;
  /** Picker mode: a button on each message that passes `pickFilter`. */
  onPick?: (m: ChatMessage) => void;
  pickLabel?: string;
  pickFilter?: (m: ChatMessage) => boolean;
}) {
  const { t, locale } = useT();
  const q = useQuery({
    queryKey: [...LEARNING_QUERY_KEY, 'chat', conversationId],
    queryFn: () => LearningApi.messages(conversationId as string),
    enabled: !!conversationId,
  });
  // Bring the message that matters into view once the chat is loaded.
  useEffect(() => {
    if (!highlightId || !q.isSuccess) return;
    const h = setTimeout(() => document.getElementById(`learning-msg-${highlightId}`)?.scrollIntoView({ block: 'center' }), 50);
    return () => clearTimeout(h);
  }, [highlightId, q.isSuccess, conversationId]);
  const msgs = (q.data ?? []).filter((m) => !m.isInternal).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return (
    <Drawer opened={!!conversationId} onClose={onClose} position="right" size="lg" title={t('webAiTraining.chat.title')}>
      {q.isLoading && (
        <Group gap="sm">
          <Loader size="sm" />
          <Text c="dimmed" size="sm">{t('webAiTraining.chat.loading')}</Text>
        </Group>
      )}
      {q.isError && (
        <Alert color="danger" variant="light" title={t('webAiTraining.chat.loadError')}>
          {readableApiErrorMessage(q.error)}
        </Alert>
      )}
      {q.isSuccess && msgs.length === 0 && <Text c="dimmed" size="sm">{t('webAiTraining.chat.empty')}</Text>}
      {msgs.length > 0 && (
        <ScrollArea.Autosize mah="calc(100vh - 120px)">
          <Stack gap="xs" pb="md">
            {msgs.map((m) => {
              const fromUs = m.senderType !== 'customer';
              const sender = isAiMessage(m) ? 'ai' : m.senderType;
              const hl = m.id === highlightId;
              const canPick = onPick && (!pickFilter || pickFilter(m));
              return (
                <Box key={m.id} id={`learning-msg-${m.id}`} style={{ display: 'flex', justifyContent: fromUs ? 'flex-end' : 'flex-start' }}>
                  <Paper
                    withBorder
                    p="xs"
                    radius="md"
                    maw="85%"
                    style={{
                      background: hl ? 'var(--color-status-warning-bg)' : fromUs ? 'var(--color-bg-subtle)' : 'var(--color-bg-card)',
                      borderColor: hl ? 'var(--color-status-warning-fg)' : undefined,
                    }}
                  >
                    <Group gap={6} mb={2}>
                      <Badge size="xs" variant="light" color={sender === 'ai' ? 'primary' : 'neutral'} tt="none">
                        {tk(t, `webAiTraining.chat.sender.${sender}`)}
                      </Badge>
                      <Text size="xs" c="dimmed">{fmtDateTime(m.createdAt, locale)}</Text>
                    </Group>
                    <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{messageText(m.content)}</Text>
                    {canPick && (
                      <Text
                        component="button"
                        type="button"
                        size="xs"
                        fw={600}
                        mt={4}
                        c="var(--color-action-primary)"
                        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
                        onClick={() => onPick?.(m)}
                      >
                        {pickLabel}
                      </Text>
                    )}
                  </Paper>
                </Box>
              );
            })}
          </Stack>
        </ScrollArea.Autosize>
      )}
    </Drawer>
  );
}
