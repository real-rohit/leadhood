'use client';

import React, { useEffect, useState } from 'react';
import { Button, Card, Group, TagsInput, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';

const AI_STOP_LABELS_QUERY_KEY = ['inbox-ai-stop-labels'] as const;
const EDIT_ROLES = ['owner', 'admin', 'manager'];

const sameLabels = (a: string[], b: string[]) =>
  a.length === b.length && a.every((l, i) => l.toLowerCase() === b[i].toLowerCase());

/**
 * Chat labels that switch the AI off (backend: GET/PUT /inbox/labels/ai-stop). A chat carrying one
 * gets no AI reply, handoff/holding message or follow-up; removing the label turns the AI back on.
 * Labels are picked from the org's chat label catalog (the one used in the inbox and mobile app).
 */
export function AiStopLabelsCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { userRole, isSuperAdmin } = usePermissions();
  const canEdit = isSuperAdmin || EDIT_ROLES.includes(userRole || '');

  const { data: saved, isLoading } = useQuery({
    queryKey: AI_STOP_LABELS_QUERY_KEY,
    queryFn: async () => (await api.get<{ labels?: string[] }>('/inbox/labels/ai-stop')).labels ?? [],
  });
  const { data: catalog = [] } = useQuery({
    queryKey: ['inbox-label-catalog'],
    queryFn: async () => {
      const raw = await api.get<unknown>('/inbox/labels/catalog');
      return Array.isArray(raw) ? raw.map(String).filter(Boolean) : [];
    },
    staleTime: 60_000,
  });

  const [draft, setDraft] = useState<string[]>([]);
  useEffect(() => {
    if (saved) setDraft(saved);
  }, [saved]);
  const dirty = !!saved && !sameLabels(draft, saved);

  const save = useMutation({
    mutationFn: (labels: string[]) =>
      api.put<{ labels: string[]; pausedChats: number }>('/inbox/labels/ai-stop', { labels }),
    onSuccess: (res) => {
      queryClient.setQueryData(AI_STOP_LABELS_QUERY_KEY, res.labels);
      notifications.show({
        title: t('webAi.stopLabels.savedTitle'),
        message: res.pausedChats
          ? t('webAi.stopLabels.pausedChats', { n: res.pausedChats })
          : t('webAi.stopLabels.savedNoChats'),
        color: 'success',
      });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.stopLabels.saveFailed'), message: err.message, color: 'danger' }),
  });

  const options = [...new Set([...catalog, ...draft])];

  return (
    <Card withBorder radius="md" p="lg">
      <Text fw={600} mb={4}>
        {t('webAi.stopLabels.title')}
      </Text>
      <Text size="sm" c="dimmed" mb="md">
        {t('webAi.stopLabels.intro')}
      </Text>
      <TagsInput
        placeholder={canEdit ? t('webAi.stopLabels.placeholder') : undefined}
        data={options}
        value={draft}
        onChange={(labels) =>
          setDraft(
            labels
              .map((l) => l.trim())
              .filter((l, i, all) => l && all.findIndex((x) => x.toLowerCase() === l.toLowerCase()) === i),
          )
        }
        disabled={!canEdit || isLoading}
        clearable={canEdit}
        comboboxProps={{ withinPortal: true }}
        mb="md"
      />
      {canEdit ? (
        <Group justify="flex-end" gap="xs">
          <Button variant="default" disabled={!dirty || save.isPending} onClick={() => setDraft(saved || [])}>
            {t('webAi.stopLabels.reset')}
          </Button>
          <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate(draft)}>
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
