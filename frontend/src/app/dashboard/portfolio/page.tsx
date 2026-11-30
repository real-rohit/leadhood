'use client';

import React, { useMemo } from 'react';
import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowRight,
  IconBrandWhatsapp,
  IconLayoutGrid,
  IconRefresh,
} from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useSwitchOrganization } from '@/components/layout/OrgSwitcher';
import { useT, type AppT } from '@/i18n/app';

/** GET /auth/organizations/overview — one entry per org where the user is owner/admin. */
interface PortfolioMetrics {
  leadsToday: number;
  leadsLast7Days: number;
  unreadConversations: number;
  needsAgentEscalations: number;
  pendingApprovals: number;
  followupsDueToday: number;
  overdueFollowups: number;
  unreadNotifications: number;
  whatsapp: { total: number; connected: number };
}

interface PortfolioOrg {
  id: string;
  name: string;
  slug?: string;
  role: string;
  timezone?: string;
  subscription?: { status?: string; [key: string]: unknown } | null;
  metrics: PortfolioMetrics;
}

interface PortfolioOverview {
  generatedAt: string;
  organizations: PortfolioOrg[];
}

const EMPTY_METRICS: PortfolioMetrics = {
  leadsToday: 0,
  leadsLast7Days: 0,
  unreadConversations: 0,
  needsAgentEscalations: 0,
  pendingApprovals: 0,
  followupsDueToday: 0,
  overdueFollowups: 0,
  unreadNotifications: 0,
  whatsapp: { total: 0, connected: 0 },
};

function metricsOf(org: PortfolioOrg): PortfolioMetrics {
  const m = org.metrics ?? EMPTY_METRICS;
  return {
    ...EMPTY_METRICS,
    ...m,
    whatsapp: { ...EMPTY_METRICS.whatsapp, ...(m.whatsapp ?? {}) },
  };
}

function disconnectedWhatsapp(m: PortfolioMetrics): number {
  return Math.max(0, m.whatsapp.total - m.whatsapp.connected);
}

/** Items someone has to act on: escalations, approvals, overdue follow-ups, dead WhatsApp numbers. */
function attentionScore(m: PortfolioMetrics): number {
  return (
    m.needsAgentEscalations +
    m.pendingApprovals +
    m.overdueFollowups +
    disconnectedWhatsapp(m)
  );
}

function roleLabel(t: AppT, role: string): string {
  if (role === 'owner') return t('webMore.portfolio.owner');
  if (role === 'admin') return t('webMore.portfolio.admin');
  return role;
}

function subscriptionLabel(t: AppT, status: string): string {
  if (status === 'active') return t('webMore.portfolio.subActive');
  if (status === 'trial') return t('webMore.portfolio.subTrial');
  if (status === 'expired') return t('webMore.portfolio.subExpired');
  if (status === 'suspended') return t('webMore.portfolio.subSuspended');
  return status;
}

function subscriptionColor(status?: string): string {
  if (status === 'active') return 'primary';
  if (status === 'trial') return 'caution';
  if (status === 'expired' || status === 'suspended') return 'danger';
  return 'neutral';
}

function StatCard({
  label,
  value,
  hint,
  color,
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  color?: string;
}) {
  return (
    <Card withBorder padding="sm" radius="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
        {label}
      </Text>
      <Text fw={700} size="xl" c={color}>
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

function MetricRow({
  label,
  value,
  alert,
}: {
  label: string;
  value: React.ReactNode;
  alert?: boolean;
}) {
  return (
    <Group justify="space-between" gap="xs" wrap="nowrap">
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text size="sm" fw={600} c={alert ? 'danger' : undefined}>
        {value}
      </Text>
    </Group>
  );
}

export default function PortfolioPage() {
  const { t } = useT();
  const router = useRouter();
  const currentOrgId = useAuthStore((state) => state.userProfile?.organizationId);
  const { switchTo, switchingId } = useSwitchOrganization();

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ['portfolio-overview'],
    queryFn: () => api.get<PortfolioOverview>('/auth/organizations/overview'),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const orgs = useMemo(() => {
    const list = data?.organizations ?? [];
    return [...list].sort((a, b) => {
      const diff = attentionScore(metricsOf(b)) - attentionScore(metricsOf(a));
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
  }, [data]);

  const totals = useMemo(() => {
    const sum: PortfolioMetrics = {
      ...EMPTY_METRICS,
      whatsapp: { total: 0, connected: 0 },
    };
    for (const org of orgs) {
      const m = metricsOf(org);
      sum.leadsToday += m.leadsToday;
      sum.leadsLast7Days += m.leadsLast7Days;
      sum.unreadConversations += m.unreadConversations;
      sum.needsAgentEscalations += m.needsAgentEscalations;
      sum.pendingApprovals += m.pendingApprovals;
      sum.followupsDueToday += m.followupsDueToday;
      sum.overdueFollowups += m.overdueFollowups;
      sum.unreadNotifications += m.unreadNotifications;
      sum.whatsapp.total += m.whatsapp.total;
      sum.whatsapp.connected += m.whatsapp.connected;
    }
    return sum;
  }, [orgs]);

  const openOrg = (org: PortfolioOrg) => {
    if (switchingId) return;
    if (org.id === currentOrgId) {
      router.push('/dashboard');
      return;
    }
    void switchTo(org.id, { target: '/dashboard', push: true });
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start">
        <Group gap="sm">
          <ThemeIcon color="primary" variant="light" size="lg" radius="md">
            <IconLayoutGrid size={20} />
          </ThemeIcon>
          <div>
            <Title order={2}>{t('webMore.portfolio.title')}</Title>
            <Text size="sm" c="dimmed">
              {t('webMore.portfolio.subtitle')}
              {data?.generatedAt
                ? ` · ${t('webMore.portfolio.updatedAt', { time: new Date(data.generatedAt).toLocaleTimeString() })}`
                : ''}
            </Text>
          </div>
        </Group>
        <Tooltip label={t('app.refresh')}>
          <ActionIcon
            variant="light"
            onClick={() => void refetch()}
            loading={isFetching}
            aria-label={t('webMore.portfolio.refresh')}
          >
            <IconRefresh size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>

      {isLoading ? (
        <Center h={240}>
          <Loader />
        </Center>
      ) : error ? (
        <Card withBorder padding="lg" radius="md">
          <Text c="danger" size="sm">
            {error instanceof Error ? error.message : t('webMore.portfolio.loadFailed')}
          </Text>
        </Card>
      ) : orgs.length === 0 ? (
        <Center h={240}>
          <Text c="dimmed">{t('webMore.portfolio.empty')}</Text>
        </Center>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4, lg: 8 }} spacing="sm">
            <StatCard label={t('webMore.portfolio.leadsToday')} value={totals.leadsToday} />
            <StatCard label={t('webMore.portfolio.leads7Days')} value={totals.leadsLast7Days} />
            <StatCard label={t('webMore.portfolio.unreadChats')} value={totals.unreadConversations} />
            <StatCard
              label={t('webMore.portfolio.escalations')}
              value={totals.needsAgentEscalations}
              color={totals.needsAgentEscalations > 0 ? 'danger' : undefined}
              hint={t('webMore.portfolio.needAgent')}
            />
            <StatCard
              label={t('webMore.portfolio.approvals')}
              value={totals.pendingApprovals}
              color={totals.pendingApprovals > 0 ? 'caution.8' : undefined}
              hint={t('webMore.portfolio.pending')}
            />
            <StatCard label={t('webMore.portfolio.followupsDue')} value={totals.followupsDueToday} hint={t('app.today')} />
            <StatCard
              label={t('webMore.portfolio.overdue')}
              value={totals.overdueFollowups}
              color={totals.overdueFollowups > 0 ? 'danger' : undefined}
              hint={t('webMore.portfolio.followups')}
            />
            <StatCard
              label="WhatsApp"
              value={`${totals.whatsapp.connected}/${totals.whatsapp.total}`}
              color={disconnectedWhatsapp(totals) > 0 ? 'danger' : 'primary'}
              hint={t('webMore.portfolio.connected')}
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
            {orgs.map((org) => {
              const m = metricsOf(org);
              const isCurrent = org.id === currentOrgId;
              const attention = attentionScore(m);
              const waDown = disconnectedWhatsapp(m);
              const status = org.subscription?.status;
              return (
                <Card
                  key={org.id}
                  withBorder
                  padding="md"
                  radius="md"
                  onClick={() => openOrg(org)}
                  style={{
                    cursor: 'pointer',
                    borderColor: isCurrent
                      ? 'var(--mantine-color-primary-filled)'
                      : attention > 0
                        ? 'var(--mantine-color-danger-filled)'
                        : undefined,
                  }}
                >
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start" wrap="nowrap">
                      <div style={{ minWidth: 0 }}>
                        <Text fw={700} truncate="end">
                          {org.name}
                        </Text>
                        <Group gap={6} mt={4}>
                          <Badge size="xs" variant="light" color={org.role === 'owner' ? 'primary' : 'caution'}>
                            {roleLabel(t, org.role)}
                          </Badge>
                          {status ? (
                            <Badge size="xs" variant="light" color={subscriptionColor(status)}>
                              {subscriptionLabel(t, status)}
                            </Badge>
                          ) : null}
                          {isCurrent ? (
                            <Badge size="xs" variant="filled" color="primary">
                              {t('webMore.portfolio.current')}
                            </Badge>
                          ) : null}
                        </Group>
                      </div>
                      {attention > 0 ? (
                        <Tooltip label={t('webMore.portfolio.attentionHint')}>
                          <Badge
                            color="danger"
                            variant="light"
                            leftSection={<IconAlertTriangle size={12} />}
                          >
                            {attention}
                          </Badge>
                        </Tooltip>
                      ) : null}
                    </Group>

                    <SimpleGrid cols={2} spacing={4} verticalSpacing={4}>
                      <MetricRow label={t('webMore.portfolio.leadsToday')} value={m.leadsToday} />
                      <MetricRow label={t('webMore.portfolio.leads7d')} value={m.leadsLast7Days} />
                      <MetricRow label={t('webMore.portfolio.unreadChats')} value={m.unreadConversations} />
                      <MetricRow label={t('webMore.portfolio.notifications')} value={m.unreadNotifications} />
                      <MetricRow
                        label={t('webMore.portfolio.escalations')}
                        value={m.needsAgentEscalations}
                        alert={m.needsAgentEscalations > 0}
                      />
                      <MetricRow
                        label={t('webMore.portfolio.approvals')}
                        value={m.pendingApprovals}
                        alert={m.pendingApprovals > 0}
                      />
                      <MetricRow label={t('webMore.portfolio.dueToday')} value={m.followupsDueToday} />
                      <MetricRow
                        label={t('webMore.portfolio.overdue')}
                        value={m.overdueFollowups}
                        alert={m.overdueFollowups > 0}
                      />
                    </SimpleGrid>

                    <Group justify="space-between" wrap="nowrap">
                      <Badge
                        variant="light"
                        color={m.whatsapp.total === 0 ? 'neutral' : waDown > 0 ? 'danger' : 'primary'}
                        leftSection={<IconBrandWhatsapp size={12} />}
                      >
                        {m.whatsapp.total === 0
                          ? t('webMore.portfolio.noWhatsapp')
                          : waDown > 0
                            ? t('webMore.portfolio.nConnected', { n: `${m.whatsapp.connected}/${m.whatsapp.total}` })
                            : t('webMore.portfolio.nConnected', { n: m.whatsapp.total })}
                      </Badge>
                      <Button
                        size="xs"
                        variant={isCurrent ? 'light' : 'filled'}
                        rightSection={<IconArrowRight size={14} />}
                        loading={switchingId === org.id}
                        disabled={Boolean(switchingId) && switchingId !== org.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          openOrg(org);
                        }}
                      >
                        {t('app.open')}
                      </Button>
                    </Group>
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>
        </>
      )}
    </Stack>
  );
}
