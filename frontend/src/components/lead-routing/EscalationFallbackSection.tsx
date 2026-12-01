'use client';

import { Card, MultiSelect, Select, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { EscalationAutoPoolCard } from '@/components/team/EscalationAutoPoolCard';
import { TaskLoadCard } from '@/components/team/TaskLoadCard';
import { useT, type AppT } from '@/i18n/app';

type DistributionMethod = 'round_robin' | 'least_loaded' | 'random';

const distributionOptions = (t: AppT) => [
  { value: 'round_robin', label: t('webSales.routing.distRoundRobin') },
  { value: 'least_loaded', label: t('webSales.routing.distLeastLoaded') },
  { value: 'random', label: t('webSales.routing.distRandom') },
];

interface Member {
  id: string;
  name: string;
  email: string;
  role: string;
  isDefaultEscalationAgent?: boolean;
}

/**
 * What happens when no routing rule matches an escalation with no owner: the escalation pool
 * (picked agents + auto pool) and how it is shared. Moved here from Team & Roles.
 */
export function EscalationFallbackSection() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const organizationId = userProfile?.organizationId;
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<DistributionMethod>('round_robin');

  const { data: members = [] } = useQuery({
    queryKey: ['organization-members', organizationId],
    queryFn: () => api.get<Member[]>('/organizations/members'),
    enabled: !!organizationId,
  });

  const { data: orgSettings } = useQuery({
    queryKey: ['organization-settings'],
    queryFn: () => api.get<Record<string, unknown>>('/organizations/settings'),
    enabled: !!organizationId,
  });

  useEffect(() => {
    const routing = orgSettings?.escalationRouting as { method?: DistributionMethod } | undefined;
    if (routing?.method) setMethod(routing.method);
  }, [orgSettings]);

  const saveMethod = useMutation({
    mutationFn: (next: DistributionMethod) =>
      api.patch('/organizations/settings', { escalationRouting: { method: next } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organization-settings'] });
      notifications.show({ title: t('app.saved'), message: t('webSales.routing.distSaved'), color: 'success' });
    },
    onError: () =>
      notifications.show({ title: t('app.failed'), message: t('webSales.routing.distSaveFailed'), color: 'danger' }),
  });

  const savePool = useMutation({
    mutationFn: async (changes: { userId: string; inPool: boolean }[]) => {
      for (const c of changes) {
        await api.patch(`/organizations/members/${c.userId}`, {
          isDefaultEscalationAgent: c.inPool,
        });
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organization-members'] });
      queryClient.invalidateQueries({ queryKey: ['escalation-pool-today'] });
      notifications.show({ title: t('app.saved'), message: t('webSales.routing.poolSaved'), color: 'success' });
    },
    onError: (error: Error) =>
      notifications.show({
        title: t('app.failed'),
        message: error?.message || t('webSales.routing.poolSaveFailed'),
        color: 'danger',
      }),
  });

  const poolIds = members.filter((m) => m.isDefaultEscalationAgent).map((m) => m.id);
  const autoPoolEnabled = Boolean(
    (orgSettings?.escalationAutoPool as { enabled?: boolean } | undefined)?.enabled,
  );

  return (
    <Stack gap="md">
      <div>
        <Title order={4}>{t('webSales.routing.noRuleTitle')}</Title>
        <Text size="sm" c="dimmed">
          {t('webSales.routing.noRuleBody')}
        </Text>
      </div>

      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <div>
            <Text fw={600} size="sm">{t('webSales.routing.poolTitle')}</Text>
            <Text size="xs" c="dimmed">
              {t('webSales.routing.poolBody')}
            </Text>
          </div>
          <MultiSelect
            label={t('webSales.routing.escalationAgents')}
            placeholder={poolIds.length ? undefined : t('webSales.routing.pickAgents')}
            data={members.map((m) => ({ value: m.id, label: `${m.name || m.email} (${m.role})` }))}
            value={poolIds}
            onChange={(next) => {
              const changes = [
                ...next.filter((id) => !poolIds.includes(id)).map((userId) => ({ userId, inPool: true })),
                ...poolIds.filter((id) => !next.includes(id)).map((userId) => ({ userId, inPool: false })),
              ];
              if (changes.length) savePool.mutate(changes);
            }}
            disabled={savePool.isPending}
            searchable
            clearable
          />
          <Select
            label={t('webSales.routing.distMethod')}
            description={t('webSales.routing.distMethodHint')}
            data={distributionOptions(t)}
            value={method}
            onChange={(val) => {
              const next = (val || 'round_robin') as DistributionMethod;
              setMethod(next);
              saveMethod.mutate(next);
            }}
            disabled={saveMethod.isPending || (poolIds.length === 0 && !autoPoolEnabled)}
            w={{ base: '100%', sm: 420 }}
          />
          {poolIds.length === 0 ? (
            <Text size="xs" c="warning">
              {autoPoolEnabled
                ? t('webSales.routing.noPoolAuto')
                : t('webSales.routing.noPoolPick')}
            </Text>
          ) : (
            <Text size="xs" c="dimmed">
              {t('webSales.routing.nInPool', { n: poolIds.length })}
            </Text>
          )}
        </Stack>
      </Card>

      <EscalationAutoPoolCard members={members} />

      <TaskLoadCard />
    </Stack>
  );
}
