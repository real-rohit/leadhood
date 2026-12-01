'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Group, NumberInput, Stack, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';

type SignupTrial = { trialDays: number; startAfterDays: number };

/**
 * Free trial for new sign-ups: its length, and the day it starts anyway. The clock starts when the
 * workspace connects its first chat channel (WhatsApp, Instagram or a Facebook page), or
 * `startAfterDays` after sign-up when none is connected (0 = only on connect).
 */
export function SignupTrialCard() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ['admin-signup-trial'],
    queryFn: () => api.get<SignupTrial>('/admin/signup-trial'),
  });
  const [days, setDays] = useState<number>(7);
  const [after, setAfter] = useState<number>(3);
  useEffect(() => {
    if (data) {
      setDays(data.trialDays);
      setAfter(data.startAfterDays ?? 3);
    }
  }, [data]);
  const save = useMutation({
    mutationFn: (body: SignupTrial) => api.put<SignupTrial>('/admin/signup-trial', body),
    onSuccess: (next) => {
      queryClient.setQueryData(['admin-signup-trial'], next);
      notifications.show({
        color: 'success',
        message: `New sign-ups now get ${next.trialDays} days${next.startAfterDays ? `, starting by day ${next.startAfterDays} at the latest` : ''}.`,
      });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const changed = Boolean(data) && (days !== data?.trialDays || after !== (data?.startAfterDays ?? 3));

  return (
    <Card padding="lg" data-testid="signup-trial-card">
      <Stack gap="sm">
        <div>
          <Title order={5}>Free trial</Title>
          <Text size="sm" c="dimmed">
            Days of free trial for new sign-ups. The clock starts when the workspace connects its first chat channel
            (a WhatsApp number, an Instagram account or a Facebook page); until then the owner sees &quot;Trial starts
            when you connect WhatsApp or Instagram&quot;. If nothing is connected, it starts anyway after the days
            below (0 = only when a channel connects). Running trials and older workspaces keep their dates (give one
            workspace more days from its page).
          </Text>
        </div>
        <Group gap="md" align="flex-end">
          <NumberInput label="Trial days" min={1} max={60} value={days} onChange={(v) => setDays(Number(v) || 1)} maw={200} />
          <NumberInput
            label="Starts anyway after (days)"
            min={0}
            max={30}
            value={after}
            onChange={(v) => setAfter(Math.max(0, Number(v) || 0))}
            maw={220}
          />
        </Group>
        <Group justify="flex-end">
          <Button
            disabled={!changed}
            loading={save.isPending}
            onClick={() => save.mutate({ trialDays: days, startAfterDays: after })}
          >
            Save
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
