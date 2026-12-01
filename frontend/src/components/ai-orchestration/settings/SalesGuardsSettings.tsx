'use client';

import { useEffect, useState } from 'react';
import { Button, Card, Group, SegmentedControl, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

/** Same names and modes as backend sales-guards.util.ts. */
const GUARDS = ['priceFloor', 'bindingPhrase', 'identity'] as const;
type Guard = (typeof GUARDS)[number];
type Mode = 'off' | 'shadow' | 'enforce';
const DEFAULTS: Record<Guard, Mode> = { priceFloor: 'shadow', bindingPhrase: 'shadow', identity: 'enforce' };

const LABEL: Record<Guard, { title: AppKey; help: AppKey }> = {
  priceFloor: { title: 'webAi.guards.priceFloor', help: 'webAi.guards.priceFloorHelp' },
  bindingPhrase: { title: 'webAi.guards.bindingPhrase', help: 'webAi.guards.bindingPhraseHelp' },
  identity: { title: 'webAi.guards.identity', help: 'webAi.guards.identityHelp' },
};

/**
 * Sales guards (roadmap R6): deterministic checks on every AI draft. Shadow logs a hit on the AI
 * mistakes list and sends the reply; enforce makes the AI rewrite once before sending.
 */
export function SalesGuardsSettings() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: settings } = useQuery<{ salesGuards?: Partial<Record<Guard, Mode>> }>({
    queryKey: ['aiSettings'],
    queryFn: () => api.get('/ai/settings'),
  });
  const [modes, setModes] = useState<Record<Guard, Mode>>(DEFAULTS);
  useEffect(() => {
    if (!settings) return;
    setModes({ ...DEFAULTS, ...(settings.salesGuards || {}) });
  }, [settings]);

  const save = useMutation({
    mutationFn: () => api.put('/ai/settings', { salesGuards: modes }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['aiSettings'] });
      notifications.show({ message: t('webAi.guards.saved'), color: 'success' });
    },
    onError: (error: any) => {
      notifications.show({ title: t('app.failed'), message: error.message || t('webAi.guards.saveFailed'), color: 'danger' });
    },
  });

  return (
    <Card withBorder radius="md" p="lg" mt="lg">
      <Text fw={600} mb={4}>{t('webAi.guards.title')}</Text>
      <Text size="sm" c="dimmed" mb="md">{t('webAi.guards.help')}</Text>
      <Stack gap="md">
        {GUARDS.map((g) => (
          <Group key={g} justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <div style={{ flex: 1, minWidth: 220 }}>
              <Text size="sm" fw={600}>{t(LABEL[g].title)}</Text>
              <Text size="xs" c="dimmed">{t(LABEL[g].help)}</Text>
            </div>
            <SegmentedControl
              size="xs"
              value={modes[g]}
              onChange={(v) => setModes((prev) => ({ ...prev, [g]: v as Mode }))}
              data={[
                { value: 'off', label: t('webAi.guards.modeOff') },
                { value: 'shadow', label: t('webAi.guards.modeShadow') },
                { value: 'enforce', label: t('webAi.guards.modeEnforce') },
              ]}
            />
          </Group>
        ))}
        <Group justify="flex-end">
          <Button onClick={() => save.mutate()} loading={save.isPending}>{t('app.save')}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
