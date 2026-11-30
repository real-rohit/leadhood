'use client';

import { useEffect, useRef } from 'react';
import { ActionIcon, Box, Button, Group, Loader, Paper, ScrollArea, Stack, Text, Textarea } from '@mantine/core';
import { IconSend } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS,
  type StudioBrainstormMessage,
} from '@/services/video-studio-brainstorm.service';

const STARTERS = ['webStudioBrainstorm.starter.week', 'webStudioBrainstorm.starter.question', 'webStudioBrainstorm.starter.new'] as const;

/** The conversation with the AI: messages, starter prompts and the box to write in. */
export function BrainstormChat({
  messages,
  draft,
  onDraftChange,
  onSend,
  thinking,
  disabled,
}: {
  messages: StudioBrainstormMessage[];
  draft: string;
  onDraftChange: (text: string) => void;
  onSend: (text: string) => void;
  thinking: boolean;
  disabled: boolean;
}) {
  const { t } = useT();
  const viewport = useRef<HTMLDivElement>(null);

  // Keep the newest message in view.
  useEffect(() => {
    const el = viewport.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length, thinking]);

  const send = () => {
    const text = draft.trim();
    if (text && !thinking && !disabled) onSend(text);
  };

  return (
    <Stack gap="xs">
      <Paper withBorder radius="md" p={0}>
        <ScrollArea h={380} viewportRef={viewport} type="auto">
          <Stack gap="xs" p="sm">
            {!messages.length && (
              <Stack gap="xs">
                <Text size="sm" c="dimmed">{t('webStudioBrainstorm.chat.empty')}</Text>
                <Group gap={6}>
                  {STARTERS.map((key) => (
                    <Button key={key} variant="light" size="xs" radius="xl" disabled={thinking || disabled} onClick={() => onSend(t(key))}>
                      {t(key)}
                    </Button>
                  ))}
                </Group>
              </Stack>
            )}
            {messages.map((m, i) => (
              <Box key={i} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
                <Paper
                  radius="md"
                  px="sm"
                  py={6}
                  bg={m.role === 'user' ? 'var(--mantine-primary-color-light)' : 'var(--mantine-color-default-hover)'}
                >
                  <Text size="xs" c="dimmed" fw={500}>
                    {m.role === 'user' ? t('webStudioBrainstorm.chat.you') : t('webStudioBrainstorm.chat.ai')}
                  </Text>
                  <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{m.text}</Text>
                </Paper>
              </Box>
            ))}
            {thinking && (
              <Group gap={6} role="status">
                <Loader size="xs" />
                <Text size="sm" c="dimmed">{t('webStudioBrainstorm.chat.thinking')}</Text>
              </Group>
            )}
          </Stack>
        </ScrollArea>
      </Paper>
      <Group gap="xs" align="flex-end" wrap="nowrap">
        <Textarea
          style={{ flex: 1 }}
          aria-label={t('webStudioBrainstorm.chat.label')}
          placeholder={t('webStudioBrainstorm.chat.placeholder')}
          autosize
          minRows={1}
          maxRows={5}
          maxLength={STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS}
          value={draft}
          disabled={disabled}
          onChange={(e) => onDraftChange(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <ActionIcon
          size="lg"
          variant="filled"
          aria-label={t('webStudioBrainstorm.chat.send')}
          loading={thinking}
          disabled={disabled || !draft.trim()}
          onClick={send}
        >
          <IconSend size={18} />
        </ActionIcon>
      </Group>
      <Text size="xs" c="dimmed">{t('webStudioBrainstorm.chat.hint')}</Text>
    </Stack>
  );
}
