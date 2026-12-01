'use client';

import React, { useEffect, useState } from 'react';
import { Badge, Button, Card, Group, Switch, TagsInput, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';

const IGNORE_WORDS_QUERY_KEY = ['inbox-paused-reply-ignore-words'] as const;
const EDIT_ROLES = ['owner', 'admin', 'manager'];

type IgnoreWords = { words: string[]; isDefault: boolean; defaults: string[]; ackTaskOnlyAfterQuestion: boolean };

const sameWords = (a: string[], b: string[]) => a.length === b.length && a.every((w, i) => w === b[i]);

/**
 * Words that, alone, never open a paused-chat task (backend: GET/PUT /inbox/paused-reply/ignore-words).
 * Unsaved orgs use the built-in default list; "Use default list" goes back to it.
 */
export function PausedReplyIgnoreWordsCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { userRole, isSuperAdmin } = usePermissions();
  const canEdit = isSuperAdmin || EDIT_ROLES.includes(userRole || '');

  const { data: saved, isLoading } = useQuery({
    queryKey: IGNORE_WORDS_QUERY_KEY,
    queryFn: () => api.get<IgnoreWords>('/inbox/paused-reply/ignore-words'),
  });

  const [draft, setDraft] = useState<string[]>([]);
  // Keyed on the saved words: flipping the switch below keeps an unsaved word draft.
  const savedWordsKey = saved ? saved.words.join('\n') : null;
  useEffect(() => {
    if (savedWordsKey !== null) setDraft(savedWordsKey ? savedWordsKey.split('\n') : []);
  }, [savedWordsKey]);
  const dirty = !!saved && !sameWords(draft, saved.words);

  const save = useMutation({
    mutationFn: (body: { words?: string[]; reset?: boolean; ackTaskOnlyAfterQuestion?: boolean }) =>
      api.put<IgnoreWords>('/inbox/paused-reply/ignore-words', body),
    onSuccess: (res, body) => {
      queryClient.setQueryData(IGNORE_WORDS_QUERY_KEY, res);
      const onlyAck = body.ackTaskOnlyAfterQuestion !== undefined && body.words === undefined && !body.reset;
      notifications.show({
        message: t(onlyAck ? 'webAi.ignoreWords.ackSaved' : 'webAi.ignoreWords.savedTitle'),
        color: 'success',
      });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.ignoreWords.saveFailed'), message: err.message, color: 'danger' }),
  });

  return (
    <Card withBorder radius="md" p="lg">
      <Group justify="space-between" mb={4}>
        <Text fw={600}>{t('webAi.ignoreWords.title')}</Text>
        {saved && (
          <Badge variant="light" color={saved.isDefault ? 'neutral' : 'primary'}>
            {saved.isDefault ? t('webAi.ignoreWords.usingDefault') : t('webAi.ignoreWords.custom')}
          </Badge>
        )}
      </Group>
      <Text size="sm" c="dimmed" mb="md">
        {t('webAi.ignoreWords.intro')}
      </Text>
      <TagsInput
        placeholder={canEdit ? t('webAi.ignoreWords.placeholder') : undefined}
        value={draft}
        onChange={(words) =>
          setDraft(
            words
              .flatMap((w) => w.toLowerCase().split(/\s+/))
              .map((w) => w.trim())
              .filter((w, i, all) => w && all.indexOf(w) === i),
          )
        }
        disabled={!canEdit || isLoading}
        clearable={canEdit}
        mb="md"
      />
      <Switch
        mb="md"
        label={t('webAi.ignoreWords.ackLabel')}
        description={t('webAi.ignoreWords.ackHelp')}
        checked={saved?.ackTaskOnlyAfterQuestion ?? true}
        disabled={!canEdit || isLoading || save.isPending}
        onChange={(e) => save.mutate({ ackTaskOnlyAfterQuestion: e.currentTarget.checked })}
      />
      {canEdit ? (
        <Group justify="flex-end" gap="xs">
          <Button
            variant="subtle"
            disabled={!saved || saved.isDefault || save.isPending}
            onClick={() => save.mutate({ reset: true })}
          >
            {t('webAi.ignoreWords.useDefault')}
          </Button>
          <Button variant="default" disabled={!dirty || save.isPending} onClick={() => setDraft(saved?.words || [])}>
            {t('webAi.ignoreWords.undo')}
          </Button>
          <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate({ words: draft })}>
            {t('app.save')}
          </Button>
        </Group>
      ) : (
        <Text size="xs" c="dimmed">
          {t('webAi.stopLabels.onlyManagers')}
        </Text>
      )}
    </Card>
  );
}
