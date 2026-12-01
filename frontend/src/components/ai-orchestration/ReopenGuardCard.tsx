'use client';

import React, { useEffect, useState } from 'react';
import { Badge, Button, Card, Group, NumberInput, Stack, Switch, TagsInput, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { useT } from '@/i18n/app';

const QUERY_KEY = ['ai-settings-reopen-guard'] as const;
const EDIT_ROLES = ['owner', 'admin', 'manager'];

type ReopenGuard = {
  enabled: boolean;
  greetingWords: string[];
  greetingWordsIsDefault: boolean;
  requirementWords: string[];
  requirementWordsIsDefault: boolean;
  greetingSenderMinHolds: number;
  greetingSenderWindowDays: number;
};

type Patch = Partial<Omit<ReopenGuard, 'greetingWords' | 'requirementWords'>> & {
  greetingWords?: string[] | null;
  requirementWords?: string[] | null;
};

const cleanWords = (words: string[]) =>
  words
    .flatMap((w) => w.toLowerCase().split(/\s+/))
    .map((w) => w.trim())
    .filter((w, i, all) => w && all.indexOf(w) === i);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((w, i) => w === b[i]);

/**
 * Closed-deal reopen guard (backend: GET/PUT /ai/settings/reopen-guard; MCP
 * get/update_ai_orchestration_settings). Which messages on a Won/Lost deal open a new deal.
 */
export function ReopenGuardCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { userRole, isSuperAdmin } = usePermissions();
  const canEdit = isSuperAdmin || EDIT_ROLES.includes(userRole || '');

  const { data: saved, isLoading } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<ReopenGuard>('/ai/settings/reopen-guard'),
  });

  const [greeting, setGreeting] = useState<string[]>([]);
  const [requirement, setRequirement] = useState<string[]>([]);
  const [minHolds, setMinHolds] = useState<number>(3);
  const [windowDays, setWindowDays] = useState<number>(14);
  useEffect(() => {
    if (!saved) return;
    setGreeting(saved.greetingWords);
    setRequirement(saved.requirementWords);
    setMinHolds(saved.greetingSenderMinHolds);
    setWindowDays(saved.greetingSenderWindowDays);
  }, [saved]);

  const dirty =
    !!saved &&
    (!same(greeting, saved.greetingWords) ||
      !same(requirement, saved.requirementWords) ||
      minHolds !== saved.greetingSenderMinHolds ||
      windowDays !== saved.greetingSenderWindowDays);

  const save = useMutation({
    mutationFn: (body: Patch) => api.put<ReopenGuard>('/ai/settings/reopen-guard', body),
    onSuccess: (res) => {
      queryClient.setQueryData(QUERY_KEY, res);
      notifications.show({ message: t('webAi.reopenGuard.saved'), color: 'success' });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webAi.reopenGuard.saveFailed'), message: err.message, color: 'danger' }),
  });

  const saveLists = () => {
    if (!saved) return;
    const body: Patch = { greetingSenderMinHolds: minHolds, greetingSenderWindowDays: windowDays };
    if (!same(greeting, saved.greetingWords)) body.greetingWords = greeting;
    if (!same(requirement, saved.requirementWords)) body.requirementWords = requirement;
    save.mutate(body);
  };

  const disabled = !canEdit || isLoading || save.isPending;
  const defaultBadge = (isDefault?: boolean) =>
    saved && (
      <Badge variant="light" color={isDefault ? 'neutral' : 'primary'}>
        {isDefault ? t('webAi.reopenGuard.usingDefault') : t('webAi.reopenGuard.custom')}
      </Badge>
    );

  return (
    <Card withBorder radius="md" p="lg">
      <Group justify="space-between" mb={4}>
        <Text fw={600}>{t('webAi.reopenGuard.title')}</Text>
        <Switch
          checked={saved?.enabled ?? true}
          disabled={disabled}
          onChange={(e) => save.mutate({ enabled: e.currentTarget.checked })}
          label={saved?.enabled === false ? t('webAi.reopenGuard.off') : t('webAi.reopenGuard.on')}
        />
      </Group>
      <Text size="sm" c="dimmed" mb="md">
        {t('webAi.reopenGuard.intro')}
      </Text>

      <Stack gap="md" opacity={saved?.enabled === false ? 0.6 : 1}>
        <div>
          <Group justify="space-between" mb={4}>
            <Text size="sm" fw={500}>{t('webAi.reopenGuard.requirementTitle')}</Text>
            {defaultBadge(saved?.requirementWordsIsDefault)}
          </Group>
          <Text size="xs" c="dimmed" mb={6}>{t('webAi.reopenGuard.requirementHelp')}</Text>
          <TagsInput
            value={requirement}
            onChange={(w) => setRequirement(cleanWords(w))}
            placeholder={canEdit ? t('webAi.reopenGuard.placeholder') : undefined}
            disabled={disabled}
            clearable={canEdit}
          />
          {canEdit && (
            <Button
              mt={6}
              size="xs"
              variant="subtle"
              disabled={!saved || saved.requirementWordsIsDefault || save.isPending}
              onClick={() => save.mutate({ requirementWords: null })}
            >
              {t('webAi.reopenGuard.useDefault')}
            </Button>
          )}
        </div>

        <div>
          <Group justify="space-between" mb={4}>
            <Text size="sm" fw={500}>{t('webAi.reopenGuard.greetingTitle')}</Text>
            {defaultBadge(saved?.greetingWordsIsDefault)}
          </Group>
          <Text size="xs" c="dimmed" mb={6}>{t('webAi.reopenGuard.greetingHelp')}</Text>
          <TagsInput
            value={greeting}
            onChange={(w) => setGreeting(cleanWords(w))}
            placeholder={canEdit ? t('webAi.reopenGuard.placeholder') : undefined}
            disabled={disabled}
            clearable={canEdit}
          />
          {canEdit && (
            <Button
              mt={6}
              size="xs"
              variant="subtle"
              disabled={!saved || saved.greetingWordsIsDefault || save.isPending}
              onClick={() => save.mutate({ greetingWords: null })}
            >
              {t('webAi.reopenGuard.useDefault')}
            </Button>
          )}
        </div>

        <div>
          <Text size="sm" fw={500} mb={4}>{t('webAi.reopenGuard.senderTitle')}</Text>
          <Text size="xs" c="dimmed" mb={6}>{t('webAi.reopenGuard.senderHelp')}</Text>
          <Group grow>
            <NumberInput
              label={t('webAi.reopenGuard.senderMinHolds')}
              value={minHolds}
              onChange={(v) => setMinHolds(typeof v === 'number' ? v : 3)}
              min={1}
              max={50}
              disabled={disabled}
            />
            <NumberInput
              label={t('webAi.reopenGuard.senderWindowDays')}
              value={windowDays}
              onChange={(v) => setWindowDays(typeof v === 'number' ? v : 14)}
              min={1}
              max={90}
              disabled={disabled}
            />
          </Group>
        </div>
      </Stack>

      {canEdit ? (
        <Group justify="flex-end" gap="xs" mt="md">
          <Button
            variant="default"
            disabled={!dirty || save.isPending}
            onClick={() => {
              if (!saved) return;
              setGreeting(saved.greetingWords);
              setRequirement(saved.requirementWords);
              setMinHolds(saved.greetingSenderMinHolds);
              setWindowDays(saved.greetingSenderWindowDays);
            }}
          >
            {t('webAi.reopenGuard.undo')}
          </Button>
          <Button loading={save.isPending} disabled={!dirty} onClick={saveLists}>
            {t('app.save')}
          </Button>
        </Group>
      ) : (
        <Text size="xs" c="dimmed" mt="md">
          {t('webAi.stopLabels.onlyManagers')}
        </Text>
      )}
    </Card>
  );
}
