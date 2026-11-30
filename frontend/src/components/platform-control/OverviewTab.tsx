'use client';

import { useQuery } from '@tanstack/react-query';
import { Button, Card, Group, SimpleGrid, Skeleton, Stack, Text, UnstyledButton } from '@mantine/core';
import { ErrorState } from './states';
import {
  IconAlertTriangle,
  IconBuildingStore,
  IconChevronRight,
  IconCircleCheck,
  IconListCheck,
  IconPointFilled,
  IconShieldCheck,
  IconSparkles,
  IconUserPlus,
} from '@tabler/icons-react';
import { fmtUsd, tenantHealth } from './format';
import { plural } from './fields';
import { useT, type AppKey } from '@/i18n/app';
import { PC_KEYS, platformControlApi, type PlatformPulse } from './api';

export function usePlatformPulse(enabled = true) {
  return useQuery<PlatformPulse>({
    queryKey: PC_KEYS.pulse,
    queryFn: () => platformControlApi.pulse(),
    enabled,
    staleTime: 60_000,
    refetchInterval: 120_000,
  });
}

export { fmtUsd } from './format';

function Stat({ label, value, hint, icon, tone }: { label: string; value: string; hint?: string; icon: React.ReactNode; tone?: string }) {
  return (
    <Card withBorder padding="md" radius="lg">
      <Group gap="xs" c={tone ?? 'dimmed'} wrap="nowrap" align="flex-start">
        {icon}
        <Text size="xs" fw={600} tt="uppercase" style={{ overflowWrap: 'anywhere' }}>
          {label}
        </Text>
      </Group>
      <Text fz={30} fw={700} mt={6} lh={1.1} c={tone}>
        {value}
      </Text>
      {hint ? (
        <Text size="xs" c="dimmed">
          {hint}
        </Text>
      ) : null}
    </Card>
  );
}

/**
 * What needs the Super Admin now: templates with failed pushes or linked tenants behind, and
 * tenants that are locked or have WhatsApp down. Each line goes to the tab that fixes it.
 */
function Attention({ onTab }: { onTab: (tab: string) => void }) {
  const { t } = useT();
  const templates = useQuery({ queryKey: PC_KEYS.templates(undefined), queryFn: () => platformControlApi.templates() });
  const tenants = useQuery({ queryKey: PC_KEYS.tenants, queryFn: () => platformControlApi.tenants(), staleTime: 60_000 });
  if (templates.isLoading || tenants.isLoading) return <Skeleton h={88} radius="lg" />;
  const items: { key: string; tone: string; text: string; tab: string }[] = [];
  for (const tpl of templates.data?.templates ?? []) {
    if (tpl.failed) items.push({ key: `f-${tpl.id}`, tone: 'danger', text: plural(t, 'webPlatform.attention.failed', tpl.failed, { name: tpl.name }), tab: 'templates' });
    if (tpl.behind) items.push({ key: `b-${tpl.id}`, tone: 'warning', text: plural(t, 'webPlatform.attention.behind', tpl.behind, { name: tpl.name }), tab: 'templates' });
  }
  for (const o of tenants.data?.organizations ?? []) {
    const h = tenantHealth(o);
    if (h.key === 'webPlatform.health.locked' || h.key === 'webPlatform.health.whatsapp')
      items.push({ key: `t-${o.id}`, tone: h.color, text: `${o.name}: ${t(h.key)}`, tab: 'tenants' });
  }
  const shown = items.slice(0, 6);
  return (
    <Card withBorder radius="lg" padding="md" data-testid="platform-attention">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Text fw={600}>{t('webPlatform.attention.title')}</Text>
        {items.length > shown.length ? (
          <Text size="xs" c="dimmed">
            {t('webPlatform.attention.more', { n: items.length - shown.length })}
          </Text>
        ) : null}
      </Group>
      {!shown.length ? (
        <Group gap="xs" mt={6}>
          <IconCircleCheck size={16} color="var(--color-status-success-fg)" />
          <Text size="sm" c="dimmed">
            {t('webPlatform.attention.clear')}
          </Text>
        </Group>
      ) : (
        <Stack gap={2} mt={6}>
          {shown.map((it) => (
            <UnstyledButton key={it.key} onClick={() => onTab(it.tab)} py={6} px={4} style={{ borderRadius: 8 }}>
              <Group gap="xs" wrap="nowrap" align="flex-start">
                <IconPointFilled size={14} color={`var(--mantine-color-${it.tone}-6)`} style={{ flexShrink: 0, marginTop: 3 }} />
                <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
                  {it.text}
                </Text>
                <IconChevronRight size={14} style={{ marginLeft: 'auto', flexShrink: 0, marginTop: 3 }} />
              </Group>
            </UnstyledButton>
          ))}
        </Stack>
      )}
    </Card>
  );
}

export function OverviewTab({ onTab }: { onTab: (tab: string) => void }) {
  const { t } = useT();
  const q = usePlatformPulse();
  const d = q.data;
  if (q.isLoading)
    return (
      <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} aria-busy="true" data-testid="platform-loading">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} h={112} radius="md" />
        ))}
      </SimpleGrid>
    );
  if (q.isError || !d) return <ErrorState onRetry={() => void q.refetch()} />;
  const tx = (k: AppKey, vars?: Record<string, string | number>) => t(k, vars);
  return (
    <Stack gap="md" data-testid="platform-overview">
      <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }}>
        <Stat
          label={tx('webPlatform.pulse.tenants')}
          value={String(d.tenants.active + d.tenants.trial)}
          hint={tx('webPlatform.pulse.tenantsHint', { active: d.tenants.active, trial: d.tenants.trial, total: d.tenants.total })}
          icon={<IconBuildingStore size={16} />}
        />
        <Stat
          label={tx('webPlatform.pulse.signups')}
          value={String(d.signups.last7Days)}
          hint={tx('webPlatform.pulse.signupsHint', { n: d.signups.last30Days })}
          icon={<IconUserPlus size={16} />}
        />
        <Stat
          label={tx('webPlatform.pulse.aiSpend')}
          value={fmtUsd(d.aiSpendUsd.today)}
          hint={tx('webPlatform.pulse.aiSpendHint', { amount: fmtUsd(d.aiSpendUsd.last30Days) })}
          icon={<IconSparkles size={16} />}
        />
        <Stat
          label={tx('webPlatform.pulse.errors')}
          value={String(d.errors.toolErrors24h)}
          hint={plural(t, 'webPlatform.pulse.errorsHint', d.errors.failedPushes)}
          icon={<IconAlertTriangle size={16} />}
          tone={d.errors.toolErrors24h || d.errors.failedPushes ? 'danger' : undefined}
        />
      </SimpleGrid>
      <Attention onTab={onTab} />
      <Card withBorder radius="lg" padding="md">
        <Text fw={600}>{t('webPlatform.how.title')}</Text>
        <Text size="sm" c="dimmed" mt={4}>
          {t('webPlatform.how.body')}
        </Text>
        <Group mt="sm" gap="xs">
          <Button size="xs" leftSection={<IconListCheck size={14} />} onClick={() => onTab('templates')}>
            {t('webPlatform.how.templates')}
          </Button>
          <Button size="xs" variant="light" onClick={() => onTab('tenants')}>
            {t('webPlatform.how.tenants')}
          </Button>
          <Button size="xs" variant="default" leftSection={<IconShieldCheck size={14} />} onClick={() => onTab('audit')}>
            {t('webPlatform.how.audit', { n: d.accessEvents7d })}
          </Button>
        </Group>
      </Card>
    </Stack>
  );
}
