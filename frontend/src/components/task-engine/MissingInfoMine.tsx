'use client';

import React from 'react';
import Link from 'next/link';
import { Badge, Button, Card, Center, Group, Loader, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { MissingInfoApi } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';

export const MISSING_MINE_KEY = ['task-engine-missing-mine'];

/** Only asks the server whether to show the tab; the owner's setting decides. */
export function useMissingInfoMine() {
  return useQuery({
    queryKey: MISSING_MINE_KEY,
    queryFn: () => MissingInfoApi.mine(),
    staleTime: 60_000,
    retry: false,
  });
}

/** My Work → Missing info: forms I filled with blanks, each with a button to fill them. */
export function MissingInfoMine() {
  const { t, locale } = useTe();
  const { data, isLoading } = useMissingInfoMine();
  if (isLoading || !data) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  return (
    <Stack gap="md">
      <Stack gap={0}>
        <Title order={3}>{t('mi.mineTitle')}</Title>
        <Text size="sm" c="dimmed">
          {t('mi.mineHint')}
        </Text>
      </Stack>
      {!data.items.length ? (
        <Text c="dimmed" ta="center" py="lg">
          {t('mi.mineNone')}
        </Text>
      ) : (
        data.items.map((it) => (
          <Card key={it.submissionId} withBorder radius="lg" p="md">
            <Stack gap={6}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Text fw={700} style={{ wordBreak: 'break-word' }}>
                  {it.formName}
                </Text>
                {it.taskId && (
                  <Badge variant="light" color="primary" style={{ flexShrink: 0 }}>
                    {t('mi.hasTask')}
                  </Badge>
                )}
              </Group>
              <Text size="sm">{t('mi.blank', { list: it.missing.map((q) => (q.estimate != null ? `${q.label} (${t('mi.estimate', { value: q.estimate })})` : q.label)).join(', ') })}</Text>
              <Text size="xs" c="dimmed">
                {new Date(it.submittedAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}
              </Text>
              {it.taskId ? (
                // With its own task: the same form screen as any task (a full load opens it).
                <Button component="a" href={`/dashboard/tasks?task=${it.taskId}`} size="sm">
                  {t('mi.fill')}
                </Button>
              ) : (
                <Button
                  component={Link}
                  href={`/dashboard/operations/forms/${it.formId}?mode=fill&edit=${it.submissionId}`}
                  size="sm"
                >
                  {t('mi.fill')}
                </Button>
              )}
            </Stack>
          </Card>
        ))
      )}
    </Stack>
  );
}
