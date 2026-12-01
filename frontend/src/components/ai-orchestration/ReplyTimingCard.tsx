'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Group, NumberInput, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

/**
 * AI Orchestration → Handoff: how long the AI waits to group short messages, and how long it stays
 * paused after an agent replies. Saved in aiSettings (PUT /ai/settings merges the given fields).
 */
export function ReplyTimingCard() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: aiSettings, isLoading } = useQuery<any>({
    queryKey: ['aiSettings'],
    queryFn: () => api.get('/ai/settings'),
  });
  const [delay, setDelay] = useState(15);
  const [pauseMinutes, setPauseMinutes] = useState(30);

  useEffect(() => {
    if (!aiSettings) return;
    setDelay(typeof aiSettings.messageAggregationDelay === 'number' ? aiSettings.messageAggregationDelay : 15);
    setPauseMinutes(typeof aiSettings.agentReplyPauseMinutes === 'number' ? aiSettings.agentReplyPauseMinutes : 30);
  }, [aiSettings]);

  const save = useMutation({
    mutationFn: () =>
      api.put('/ai/settings', { messageAggregationDelay: delay, agentReplyPauseMinutes: pauseMinutes }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSettings'] });
      queryClient.invalidateQueries({ queryKey: ['ai-settings'] });
      notifications.show({ message: t('app.saved'), color: 'success' });
    },
    onError: (err: any) =>
      notifications.show({
        color: 'danger',
        title: t('app.notSaved'),
        message: err?.response?.data?.message || err?.message || t('app.tryAgain'),
      }),
  });

  return (
    <Card withBorder radius="md" p="lg">
      <Stack gap="md">
        <div>
          <Text fw={600} mb={4}>{t('webSettings.ai.delay')}</Text>
          <Text size="sm" c="dimmed" mb="xs">{t('webSettings.ai.delayHelp')}</Text>
          <NumberInput
            value={delay}
            onChange={(v) => setDelay(typeof v === 'number' && v >= 0 ? v : 15)}
            min={0}
            max={60}
            suffix=" s"
            description={t('webSettings.ai.delayRec')}
            disabled={isLoading}
            w={{ base: '100%', sm: 300 }}
          />
        </div>
        <div>
          <Text fw={600} mb={4}>{t('webSettings.ai.autoPause')}</Text>
          <Text size="sm" c="dimmed" mb="xs">{t('webSettings.ai.autoPauseHelp')}</Text>
          <NumberInput
            label={t('webSettings.ai.pauseWindow')}
            description={t('webSettings.ai.pauseWindowHelp')}
            value={pauseMinutes}
            onChange={(v) => setPauseMinutes(typeof v === 'number' && v > 0 ? v : 30)}
            min={1}
            max={240}
            suffix=" min"
            disabled={isLoading}
            w={{ base: '100%', sm: 300 }}
          />
        </div>
        <Group>
          <Button onClick={() => save.mutate()} loading={save.isPending} disabled={isLoading}>
            {t('app.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
