'use client';

/**
 * App usage (owner / admin): which screens the team opens, for how long, and how much of it in
 * Desktop mode. Fed by useScreenViews (route patterns + visible seconds only, no content).
 * Screens nobody opens stay in the app (owner's rule): "Not opened in 30 days" is information only.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Card,
  Center,
  Group,
  Loader,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconInfoCircle, IconLock } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import { matchApp, useAppRegistry } from '@/components/desktop/useAppRegistry';
import { toRoutePattern } from '@/utils/route-pattern';
import { APP_USAGE_KEY, appUsageService, type AppUsageFilter } from '@/services/app-usage.service';

const ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
const DAY_MS = 86_400_000;

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysBefore = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);
const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** Opens per day as a tiny line (theme colour, no literals). */
function Spark({ values, label }: { values: number[]; label: string }) {
  const w = 100;
  const h = 24;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={96} height={h} preserveAspectRatio="none" role="img" aria-label={label} data-testid="app-usage-spark">
      {values.length > 1 ? (
        <polyline
          points={pts}
          fill="none"
          stroke="var(--mantine-primary-color-filled)"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
    </svg>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card withBorder radius="md" p="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="xl" fw={700}>
        {value}
      </Text>
    </Card>
  );
}

export default function AppUsagePage() {
  const { t } = useT();
  const { userProfile } = useAuthStore();
  const registry = useAppRegistry();
  const canRead = !!userProfile?.isSuperAdmin || userProfile?.role === 'owner' || userProfile?.role === 'admin';

  const today = istToday();
  const [from, setFrom] = useState(daysBefore(today, 13));
  const [to, setTo] = useState(today);
  const [role, setRole] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [shell, setShell] = useState('all');

  const filter: AppUsageFilter = {
    from,
    to,
    role: role ?? undefined,
    userId: userId ?? undefined,
    shell: shell === 'all' ? undefined : shell,
  };
  const { data, isLoading, isError } = useQuery({
    queryKey: [...APP_USAGE_KEY, userProfile?.organizationId, filter],
    queryFn: () => appUsageService.summary(filter),
    enabled: canRead,
    retry: false,
  });

  const duration = (seconds: number) => {
    if (seconds < 60) return t('webAppUsage.dur.s', { n: seconds });
    const mins = Math.round(seconds / 60);
    if (mins < 60) return t('webAppUsage.dur.m', { n: mins });
    return t('webAppUsage.dur.hm', { h: Math.floor(mins / 60), m: mins % 60 });
  };
  const allApps = useMemo(() => [...registry.apps, registry.settingsApp], [registry.apps, registry.settingsApp]);
  const screenName = (route: string) => {
    if (route === '/dashboard') return registry.apps.find((a) => a.id === 'dashboard')?.label ?? route;
    return matchApp(allApps, route)?.label ?? route;
  };
  const roleName = (r: string) => (ROLES.includes(r as (typeof ROLES)[number]) ? t(`webAppUsage.roleName.${r}` as AppKey) : r);

  // Screens of the app (this member's menu) with no open in the last 30 days, under the same filters.
  const quiet = useMemo(() => {
    if (!data) return [];
    const last = new Map<string, string | null>();
    for (const s of data.screens) last.set(s.route, s.lastSeenAt);
    for (const s of data.notInRange) if (!last.has(s.route)) last.set(s.route, s.lastSeenAt);
    const cutoff = Date.parse(`${today}T00:00:00+05:30`) - 29 * DAY_MS;
    const seen = new Set<string>();
    const out: { id: string; label: string; lastSeenAt: string | null }[] = [];
    for (const app of allApps) {
      const pattern = toRoutePattern(app.href);
      if (!pattern || seen.has(pattern)) continue;
      seen.add(pattern);
      const at = last.get(pattern) ?? null;
      if (!at || Date.parse(at) < cutoff) out.push({ id: app.id, label: app.label, lastSeenAt: at });
    }
    return out;
  }, [data, allApps, today]);

  if (!canRead) {
    return (
      <Alert color="gray" icon={<IconLock size={18} />}>
        {t('webAppUsage.locked')}
      </Alert>
    );
  }

  const memberOptions = (data?.members ?? []).map((m) => ({ value: m.userId, label: m.name || m.userId }));
  if (userId && !memberOptions.some((o) => o.value === userId)) memberOptions.unshift({ value: userId, label: userId });

  return (
    <Stack gap="md" data-testid="app-usage-page">
      <div>
        <Title order={2}>{t('webAppUsage.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webAppUsage.subtitle')}
        </Text>
      </div>

      <Card withBorder radius="md" p="md">
        <Group gap="md" align="flex-end" wrap="wrap">
          <TextInput type="date" label={t('webAppUsage.from')} value={from} max={to} onChange={(e) => e.currentTarget.value && setFrom(e.currentTarget.value)} />
          <TextInput type="date" label={t('webAppUsage.to')} value={to} min={from} max={today} onChange={(e) => e.currentTarget.value && setTo(e.currentTarget.value)} />
          <Select
            label={t('webAppUsage.role')}
            placeholder={t('webAppUsage.allRoles')}
            data={ROLES.map((r) => ({ value: r, label: roleName(r) }))}
            value={role}
            onChange={setRole}
            clearable
            w={160}
            data-testid="app-usage-role"
          />
          <Select
            label={t('webAppUsage.member')}
            placeholder={t('webAppUsage.allMembers')}
            data={memberOptions}
            value={userId}
            onChange={setUserId}
            clearable
            searchable
            w={200}
          />
          <SegmentedControl
            value={shell}
            onChange={setShell}
            data={[
              { value: 'all', label: t('webAppUsage.shellAll') },
              { value: 'classic', label: t('webAppUsage.shellClassic') },
              { value: 'desktop', label: t('webAppUsage.shellDesktop') },
            ]}
          />
        </Group>
      </Card>

      {isLoading ? (
        <Center py="xl">
          <Loader />
        </Center>
      ) : isError || !data ? (
        <Alert color="red">{t('webAppUsage.loadError')}</Alert>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }}>
            <Stat label={t('webAppUsage.stat.opens')} value={data.totals.opens.toLocaleString('en-IN')} />
            <Stat label={t('webAppUsage.stat.time')} value={duration(data.totals.totalSeconds)} />
            <Stat label={t('webAppUsage.stat.screens')} value={String(data.totals.screens)} />
            <Stat label={t('webAppUsage.stat.members')} value={String(data.totals.members)} />
            <Stat label={t('webAppUsage.stat.desktop')} value={`${data.totals.desktopShare}%`} />
          </SimpleGrid>

          <Card withBorder radius="md" p="md">
            <Text fw={600} mb="xs">
              {t('webAppUsage.screens')}
            </Text>
            {data.screens.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webAppUsage.empty')}
              </Text>
            ) : (
              <Table.ScrollContainer minWidth={900}>
                <Table striped highlightOnHover data-testid="app-usage-screens">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAppUsage.col.screen')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.opens')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.time')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.median')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.members')}</Table.Th>
                      <Table.Th>{t('webAppUsage.col.desktop')}</Table.Th>
                      <Table.Th>{t('webAppUsage.col.trend')}</Table.Th>
                      <Table.Th>{t('webAppUsage.col.lastSeen')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.screens.map((s) => (
                      <Table.Tr key={s.route}>
                        <Table.Td>
                          <Text size="sm" fw={500}>
                            {screenName(s.route)}
                          </Text>
                          <Text size="xs" c="dimmed" ff="monospace">
                            {s.route}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">{s.opens.toLocaleString('en-IN')}</Table.Td>
                        <Table.Td ta="right">{duration(s.totalSeconds)}</Table.Td>
                        <Table.Td ta="right">{duration(s.medianSeconds)}</Table.Td>
                        <Table.Td ta="right">{s.members}</Table.Td>
                        <Table.Td>
                          <Group gap={6} wrap="nowrap">
                            <Progress value={s.desktopShare} w={60} size="sm" />
                            <Text size="xs">{s.desktopShare}%</Text>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Spark values={s.daily} label={t('webAppUsage.col.trend')} />
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{fmtDate(s.lastSeenAt)}</Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Card>

          {data.members.length > 0 ? (
            <Card withBorder radius="md" p="md">
              <Text fw={600} mb="xs">
                {t('webAppUsage.members')}
              </Text>
              <Table.ScrollContainer minWidth={640}>
                <Table striped data-testid="app-usage-members">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAppUsage.col.member')}</Table.Th>
                      <Table.Th>{t('webAppUsage.col.role')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.opens')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.time')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.screensUsed')}</Table.Th>
                      <Table.Th ta="right">{t('webAppUsage.col.desktop')}</Table.Th>
                      <Table.Th>{t('webAppUsage.col.lastSeen')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {data.members.map((m) => (
                      <Table.Tr key={m.userId} style={{ cursor: 'pointer' }} onClick={() => setUserId(m.userId)}>
                        <Table.Td>{m.name || '—'}</Table.Td>
                        <Table.Td>{m.role ? roleName(m.role) : '—'}</Table.Td>
                        <Table.Td ta="right">{m.opens.toLocaleString('en-IN')}</Table.Td>
                        <Table.Td ta="right">{duration(m.totalSeconds)}</Table.Td>
                        <Table.Td ta="right">{m.screens}</Table.Td>
                        <Table.Td ta="right">{m.opens ? Math.round((m.desktopOpens / m.opens) * 100) : 0}%</Table.Td>
                        <Table.Td>
                          <Text size="xs">{fmtDate(m.lastSeenAt)}</Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </Card>
          ) : null}

          {quiet.length > 0 ? (
            <Card withBorder radius="md" p="md" data-testid="app-usage-quiet">
              <Text fw={600}>{t('webAppUsage.quiet')}</Text>
              <Group gap={6} mb="sm">
                <IconInfoCircle size={14} />
                <Text size="xs" c="dimmed">
                  {t('webAppUsage.quietHelp')}
                </Text>
              </Group>
              <Group gap={6}>
                {quiet.map((q) => (
                  <Badge key={q.id} variant="light" color="gray">
                    {q.label} · {q.lastSeenAt ? fmtDate(q.lastSeenAt) : t('webAppUsage.never')}
                  </Badge>
                ))}
              </Group>
            </Card>
          ) : null}
        </>
      )}
    </Stack>
  );
}
