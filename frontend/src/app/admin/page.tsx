'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Grid,
  Group,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBrandWhatsapp,
  IconBuildingSkyscraper,
  IconChevronRight,
  IconCircleCheck,
  IconClockExclamation,
  IconCoin,
  IconHourglassEmpty,
  IconLayoutDashboard,
  IconMessages,
  IconMoodEmpty,
  IconRefresh,
  IconTargetArrow,
  IconUserPlus,
  IconUsers,
  IconZzz,
  type TablerIcon,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { compactNum, fromNow, money, num } from './components/format';
import {
  EmptyState,
  ErrorBlock,
  KpiTile,
  LoadingBlock,
  PageHeader,
  SubscriptionBadges,
  TileStat,
} from './components/ui';
import classes from './components/admin.module.css';
import { TenantsButton } from './components/TenantsLink';
import { StudioAnalyticsCard } from './components/StudioAnalyticsCard';
import type { AdminOrgRow, AdminOverview } from './components/types';

const ATTENTION_META: Record<string, { icon: TablerIcon; color: string; label: string }> = {
  trial_expiring: { icon: IconHourglassEmpty, color: 'caution', label: 'Trial ending' },
  expired: { icon: IconClockExclamation, color: 'danger', label: 'Expired' },
  whatsapp_disconnected: { icon: IconBrandWhatsapp, color: 'danger', label: 'WhatsApp down' },
  inactive: { icon: IconZzz, color: 'neutral', label: 'Inactive' },
};

function SignupsChart({ data }: { data: AdminOverview['signups'] }) {
  const max = Math.max(1, ...data.map((d) => d.organizations));
  const total = data.reduce((s, d) => s + d.organizations, 0);
  const first = data[0]?.date;
  const last = data[data.length - 1]?.date;
  return (
    <Card padding="lg" h="100%">
      <Group justify="space-between" align="flex-start" mb="md">
        <div>
          <Text fw={600}>New organizations</Text>
          <Text size="xs" c="dimmed">
            Signups per day, last 30 days
          </Text>
        </div>
        <Stack gap={0} align="flex-end">
          <Text fw={700} fz={22} lh={1.1}>
            {num(total)}
          </Text>
          <Text size="xs" c="dimmed">
            in 30 days
          </Text>
        </Stack>
      </Group>
      {data.length === 0 ? (
        <Text size="sm" c="dimmed">
          No signup data yet.
        </Text>
      ) : (
        <>
          <Box
            role="img"
            aria-label={`Organizations created per day, ${total} in the last 30 days`}
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              gap: 3,
              height: 150,
              paddingBottom: 1,
              borderBottom: '1px solid var(--color-border-default)',
            }}
          >
            {data.map((d) => {
              const pct = d.organizations === 0 ? 0 : Math.max(6, (d.organizations / max) * 100);
              return (
                <Tooltip
                  key={d.date}
                  label={`${dayjs(d.date).format('ddd, D MMM')}: ${d.organizations} new`}
                  withArrow
                  openDelay={50}
                >
                  <Box style={{ flex: 1, height: '100%', display: 'flex', alignItems: 'flex-end', cursor: 'default' }}>
                    <Box
                      style={{
                        width: '100%',
                        height: d.organizations === 0 ? 2 : `${pct}%`,
                        borderRadius: '4px 4px 1px 1px',
                        background:
                          d.organizations === 0 ? 'var(--color-border-default)' : 'var(--color-action-primary)',
                        opacity: d.organizations === 0 ? 1 : 0.88,
                      }}
                    />
                  </Box>
                </Tooltip>
              );
            })}
          </Box>
          <Group justify="space-between" mt={6}>
            <Text size="xs" c="dimmed">
              {first ? dayjs(first).format('D MMM') : ''}
            </Text>
            <Text size="xs" c="dimmed">
              Peak {max === 1 && total === 0 ? 0 : max}/day
            </Text>
            <Text size="xs" c="dimmed">
              {last ? dayjs(last).format('D MMM') : ''}
            </Text>
          </Group>
        </>
      )}
    </Card>
  );
}

export default function AdminOverviewPage() {
  const overview = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => api.get<AdminOverview>('/admin/overview'),
    refetchInterval: 120_000,
    retry: false,
  });
  const orgs = useQuery({
    queryKey: ['admin-organizations'],
    queryFn: () => api.get<{ organizations: AdminOrgRow[] }>('/admin/organizations'),
    retry: false,
  });

  const recent = useMemo(
    () =>
      [...(orgs.data?.organizations ?? [])]
        .sort((a, b) => dayjs(b.createdAt).valueOf() - dayjs(a.createdAt).valueOf())
        .slice(0, 6),
    [orgs.data],
  );

  const d = overview.data;

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconLayoutDashboard size={22} />}
        title="Platform overview"
        description={
          d?.generatedAt
            ? `Health of every tenant at a glance · Updated ${dayjs(d.generatedAt).format('HH:mm')}`
            : 'Health of every tenant at a glance'
        }
        actions={
          <>
            <Tooltip label="Refresh">
              <ActionIcon
                variant="light"
                size="lg"
                aria-label="Refresh overview"
                loading={overview.isFetching}
                onClick={() => {
                  void overview.refetch();
                  void orgs.refetch();
                }}
              >
                <IconRefresh size={18} />
              </ActionIcon>
            </Tooltip>
            <TenantsButton />
            <Button component={Link} href="/admin/onboard" leftSection={<IconUserPlus size={16} />} size="sm">
              Onboard tenant
            </Button>
          </>
        }
      />

      {overview.isLoading ? (
        <LoadingBlock label="Gathering platform metrics…" />
      ) : overview.error || !d ? (
        <ErrorBlock error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, md: 3, xl: 6 }} spacing="md">
            <KpiTile label="Organizations" value={num(d.organizations.total)} icon={<IconBuildingSkyscraper size={16} />}>
              <Group gap={4}>
                <Badge size="xs" variant="light" color="success">
                  {d.organizations.active} active
                </Badge>
                <Badge size="xs" variant="light" color="caution">
                  {d.organizations.trial} trial
                </Badge>
                {d.organizations.expired > 0 ? (
                  <Badge size="xs" variant="light" color="danger">
                    {d.organizations.expired} expired
                  </Badge>
                ) : null}
                {d.organizations.suspended > 0 ? (
                  <Badge size="xs" variant="light" color="neutral">
                    {d.organizations.suspended} suspended
                  </Badge>
                ) : null}
              </Group>
              <TileStat value={`+${d.organizations.newLast30Days}`} label="new in 30 days" color="success" />
            </KpiTile>

            <KpiTile label="People" value={num(d.users.total)} icon={<IconUsers size={16} />} color="info">
              <TileStat value={num(d.users.activeLast7Days)} label="active in 7 days" />
              <TileStat value={num(d.users.superAdmins)} label="super admins" />
            </KpiTile>

            <KpiTile label="Leads today" value={num(d.leads.today)} icon={<IconTargetArrow size={16} />} color="accent">
              <TileStat value={num(d.leads.last7Days)} label="in 7 days" />
              <TileStat value={compactNum(d.leads.total)} label="all time" />
            </KpiTile>

            <KpiTile label="Messages 24h" value={compactNum(d.messages.last24h)} icon={<IconMessages size={16} />} color="info">
              <TileStat value={compactNum(d.messages.last7Days)} label="in 7 days" />
            </KpiTile>

            <KpiTile
              label="WhatsApp"
              value={`${d.whatsapp.connected}/${d.whatsapp.total}`}
              icon={<IconBrandWhatsapp size={16} />}
              color="success"
              alert={d.whatsapp.disconnected > 0}
            >
              {d.whatsapp.disconnected > 0 ? (
                <Group gap={4} wrap="nowrap">
                  <IconAlertTriangle size={13} style={{ color: 'var(--color-status-danger-fg)' }} />
                  <Text size="xs" c="danger" fw={600}>
                    {d.whatsapp.disconnected} disconnected
                  </Text>
                </Group>
              ) : (
                <Group gap={4} wrap="nowrap">
                  <IconCircleCheck size={13} style={{ color: 'var(--color-status-success-fg)' }} />
                  <Text size="xs" c="dimmed">
                    All numbers connected
                  </Text>
                </Group>
              )}
            </KpiTile>

            <KpiTile label="AI cost 30d" value={money(d.ai.costLast30Days)} icon={<IconCoin size={16} />} color="accent">
              <TileStat value={compactNum(d.ai.tokensLast30Days)} label="tokens" />
            </KpiTile>
          </SimpleGrid>

          <Grid gap="md">
            <Grid.Col span={{ base: 12, lg: 7 }}>
              <SignupsChart data={d.signups ?? []} />
            </Grid.Col>
            <Grid.Col span={{ base: 12, lg: 5 }}>
            <Card padding="lg" h="100%">
              <Group justify="space-between" mb="sm">
                <div>
                  <Text fw={600}>Needs attention</Text>
                  <Text size="xs" c="dimmed">
                    Trials ending, expired accounts, dead numbers, quiet tenants
                  </Text>
                </div>
                {d.attention.length > 0 ? (
                  <Badge color="danger" variant="light">
                    {d.attention.length}
                  </Badge>
                ) : null}
              </Group>
              {d.attention.length === 0 ? (
                <EmptyState icon={<IconCircleCheck size={22} />} title="All clear" hint="Nothing needs a superadmin right now." />
              ) : (
                <Stack gap={4} mah={260} style={{ overflowY: 'auto' }}>
                  {d.attention.map((item, i) => {
                    const meta = ATTENTION_META[item.kind] ?? ATTENTION_META.inactive;
                    const Icon = meta.icon;
                    return (
                      <UnstyledButton
                        key={`${item.organizationId}-${item.kind}-${i}`}
                        component={Link}
                        href={`/admin/organizations/${item.organizationId}`}
                        className={classes.rowLink}
                        style={{ borderRadius: 8, padding: '8px 8px' }}
                      >
                        <Group gap="sm" wrap="nowrap">
                          <ThemeIcon color={meta.color} variant="light" radius="md" size="md">
                            <Icon size={16} />
                          </ThemeIcon>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <Text size="sm" fw={600} truncate>
                              {item.name}
                            </Text>
                            <Text size="xs" c="dimmed" truncate>
                              {item.detail}
                            </Text>
                          </div>
                          <IconChevronRight size={16} style={{ color: 'var(--color-text-muted)', flexShrink: 0 }} />
                        </Group>
                      </UnstyledButton>
                    );
                  })}
                </Stack>
              )}
            </Card>
            </Grid.Col>
          </Grid>
        </>
      )}

      <Card padding="lg">
        <Group justify="space-between" mb="sm">
          <div>
            <Text fw={600}>Recent organizations</Text>
            <Text size="xs" c="dimmed">
              Newest tenants first
            </Text>
          </div>
          <Anchor component={Link} href="/admin/organizations" size="sm">
            <Group gap={4}>
              All organizations <IconArrowRight size={14} />
            </Group>
          </Anchor>
        </Group>
        {orgs.isLoading ? (
          <LoadingBlock h={120} />
        ) : recent.length === 0 ? (
          <EmptyState icon={<IconMoodEmpty size={22} />} title="No organizations yet" hint="Onboard the first tenant to get started." />
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
            {recent.map((org) => (
              <UnstyledButton
                key={org.id}
                component={Link}
                href={`/admin/organizations/${org.id}`}
                className={classes.rowLink}
                style={{ border: '1px solid var(--color-border-default)', borderRadius: 10, padding: 12 }}
              >
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                  <div style={{ minWidth: 0 }}>
                    <Text fw={600} size="sm" truncate>
                      {org.name}
                    </Text>
                    <Text size="xs" c="dimmed" truncate>
                      {org.owners[0]?.email ?? 'No owner'} · {fromNow(org.createdAt)}
                    </Text>
                  </div>
                  <Box style={{ flexShrink: 0 }}>
                    <SubscriptionBadges subscription={org.subscription} showPlan={false} showNote={false} />
                  </Box>
                </Group>
                <Group gap="md" mt={8}>
                  <TileStat value={org.membersCount} label="members" />
                  <TileStat value={num(org.leads7d)} label="leads 7d" />
                  <TileStat
                    value={`${org.whatsapp.connected}/${org.whatsapp.total}`}
                    label="WhatsApp"
                    color={org.whatsapp.connected < org.whatsapp.total ? 'danger' : undefined}
                  />
                </Group>
              </UnstyledButton>
            ))}
          </SimpleGrid>
        )}
      </Card>

      <StudioAnalyticsCard />
    </Stack>
  );
}
