'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Drawer,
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
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconDownload, IconSearch } from '@tabler/icons-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useT, type AppKey } from '@/i18n/app';
import {
  USAGE_AREAS,
  tenantsUsageService,
  type SpendView,
  type TenantUsageRow,
  type TenantsUsageReport,
  type TenantsUsageSort,
  type TenantsUsageTrendPoint,
} from '@/services/tenants-usage.service';

type Period = 'today' | 'week' | 'month';
type Filter = 'all' | 'near_quota' | 'loss_making';

const PLANS = ['trial', 'starter', 'growth', 'business', 'custom'];
const SORTS: TenantsUsageSort[] = ['cost', 'margin', 'credits', 'used_pct', 'name'];
const inr = (v: number) => `${v < 0 ? '−' : ''}₹${Math.abs(Math.round(v)).toLocaleString('en-IN')}`;
const usd = (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
const whole = (v: number) => Math.round(v).toLocaleString('en-IN');
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const marginColor = (v: number) => (v < 0 ? 'danger' : v > 0 ? 'success' : undefined);

function sortRows(rows: TenantUsageRow[], sort: TenantsUsageSort): TenantUsageRow[] {
  const by: Record<TenantsUsageSort, (a: TenantUsageRow, b: TenantUsageRow) => number> = {
    cost: (a, b) => b.spend.month.costUsd - a.spend.month.costUsd,
    margin: (a, b) => a.spend.month.marginInr - b.spend.month.marginInr,
    credits: (a, b) => b.spend.month.credits - a.spend.month.credits,
    used_pct: (a, b) => (b.credits.usedPct ?? -1) - (a.credits.usedPct ?? -1),
    name: (a, b) => a.name.localeCompare(b.name),
  };
  return [...rows].sort((a, b) => by[sort](a, b) || a.name.localeCompare(b.name));
}

function sumViews(list: SpendView[]): SpendView {
  return list.reduce(
    (a, v) => ({
      calls: a.calls + v.calls,
      credits: a.credits + v.credits,
      revenueCredits: a.revenueCredits + v.revenueCredits,
      revenueInr: a.revenueInr + v.revenueInr,
      costUsd: a.costUsd + v.costUsd,
      costInr: a.costInr + v.costInr,
      marginInr: a.marginInr + v.marginInr,
      ownKeyUsd: a.ownKeyUsd + v.ownKeyUsd,
    }),
    { calls: 0, credits: 0, revenueCredits: 0, revenueInr: 0, costUsd: 0, costInr: 0, marginInr: 0, ownKeyUsd: 0 },
  );
}

function TrendChart({ data, height = 240 }: { data: TenantsUsageTrendPoint[]; height?: number }) {
  const { t } = useT();
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <LineChart data={data.map((d) => ({ ...d, label: d.day.slice(5) }))}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-default)" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} width={56} />
          <Tooltip formatter={(v) => inr(Number(v))} />
          <Legend />
          <Line type="monotone" dataKey="revenueInr" name={t('webTenantsUsage.trend.revenue')} stroke="var(--mantine-color-primary-6)" dot={false} strokeWidth={2} />
          <Line type="monotone" dataKey="costInr" name={t('webTenantsUsage.trend.cost')} stroke="var(--mantine-color-red-6)" dot={false} strokeWidth={2} />
          <Line type="monotone" dataKey="marginInr" name={t('webTenantsUsage.trend.margin')} stroke="var(--mantine-color-green-7)" dot={false} strokeWidth={1.5} strokeDasharray="4 3" />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Card withBorder radius="md" padding="sm">
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={700} size="lg" c={color}>{value}</Text>
      {sub && <Text size="xs" c="dimmed">{sub}</Text>}
    </Card>
  );
}

function StatusBadges({ row }: { row: TenantUsageRow }) {
  const { t } = useT();
  const color = row.status === 'locked' ? 'danger' : row.status === 'trial' ? 'caution' : 'success';
  return (
    <Group gap={4} wrap="wrap">
      <Badge size="xs" variant="light" color={color}>{t(`webTenantsUsage.status.${row.status}` as AppKey)}</Badge>
      <Badge size="xs" variant="outline" color="gray">{row.plan}</Badge>
      {row.exempt && <Badge size="xs" variant="light" color="blue">{t('webTenantsUsage.flag.exempt')}</Badge>}
      {row.byok && <Badge size="xs" variant="light" color="gray">{t('webTenantsUsage.flag.byok')}</Badge>}
      {row.lossMaking && <Badge size="xs" color="danger">{t('webTenantsUsage.flag.loss')}</Badge>}
      {row.credits.exhausted ? (
        <Badge size="xs" color="danger" variant="outline">{t('webTenantsUsage.flag.out')}</Badge>
      ) : (
        row.credits.nearQuota && <Badge size="xs" color="caution" variant="outline">{t('webTenantsUsage.flag.near')}</Badge>
      )}
    </Group>
  );
}

function CreditsCell({ row, warnPct }: { row: TenantUsageRow; warnPct: number }) {
  const { t } = useT();
  const c = row.credits;
  if (c.unlimited) {
    return (
      <Stack gap={2}>
        <Text size="sm">{t('webTenantsUsage.unlimited')}</Text>
        <Text size="xs" c="dimmed">{t('webTenantsUsage.usedOnly', { used: whole(c.used) })}</Text>
      </Stack>
    );
  }
  const pct = c.usedPct ?? 0;
  return (
    <Stack gap={4} miw={150}>
      <Progress value={pct} color={pct >= 100 ? 'danger' : pct >= warnPct ? 'caution' : 'primary'} size="sm" />
      <Text size="xs">{t('webTenantsUsage.usedOf', { used: whole(c.used), quota: whole(c.quota ?? 0), left: whole(c.remaining ?? 0) })} · {pct}%</Text>
    </Stack>
  );
}

function MoneyCells({ v }: { v: SpendView }) {
  return (
    <>
      <Table.Td ta="right"><Text size="sm">{whole(v.credits)}</Text></Table.Td>
      <Table.Td ta="right"><Text size="sm">{inr(v.revenueInr)}</Text></Table.Td>
      <Table.Td ta="right">
        <Text size="sm">{inr(v.costInr)}</Text>
        <Text size="xs" c="dimmed">{usd(v.costUsd)}</Text>
      </Table.Td>
      <Table.Td ta="right"><Text size="sm" fw={600} c={marginColor(v.marginInr)}>{inr(v.marginInr)}</Text></Table.Td>
    </>
  );
}

function SpendTable({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ key: string; label: string; sub?: string | null; v: SpendView }>;
}) {
  const { t } = useT();
  return (
    <Stack gap={6}>
      <Text fw={600} size="sm">{title}</Text>
      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webTenantsUsage.detail.none')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={520}>
          <Table striped verticalSpacing={4} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th />
                <Table.Th ta="right">{t('webTenantsUsage.col.calls')}</Table.Th>
                <Table.Th ta="right">{t('webTenantsUsage.col.spentCredits')}</Table.Th>
                <Table.Th ta="right">{t('webTenantsUsage.col.revenue')}</Table.Th>
                <Table.Th ta="right">{t('webTenantsUsage.col.cost')}</Table.Th>
                <Table.Th ta="right">{t('webTenantsUsage.col.margin')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td>
                    <Text size="sm">{r.label}</Text>
                    {r.sub && <Text size="xs" c="dimmed">{r.sub}</Text>}
                  </Table.Td>
                  <Table.Td ta="right">{whole(r.v.calls)}</Table.Td>
                  <MoneyCells v={r.v} />
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function AreaTable({ byArea }: { byArea: TenantsUsageReport['totals']['byArea'] }) {
  const { t } = useT();
  return (
    <SpendTable
      title={t('webTenantsUsage.areas')}
      rows={USAGE_AREAS.filter((a) => byArea[a].calls > 0).map((a) => ({
        key: a,
        label: t(`webTenantsUsage.area.${a}` as AppKey),
        v: byArea[a],
      }))}
    />
  );
}

function TenantDetail({ id, name, onClose }: { id: string | null; name: string; onClose: () => void }) {
  const { t } = useT();
  const q = useQuery({
    queryKey: ['tenants-usage', 'detail', id],
    queryFn: () => tenantsUsageService.detail(id!),
    enabled: !!id,
  });
  const d = q.data;
  return (
    <Drawer opened={!!id} onClose={onClose} position="right" size="xl" title={t('webTenantsUsage.detail.title', { name })}>
      {q.isLoading && <Loader />}
      {q.error && <Alert color="danger">{errMsg(q.error)}</Alert>}
      {d && (
        <Stack gap="lg">
          <StatusBadges row={d.tenant} />
          <SimpleGrid cols={{ base: 2, sm: 4 }}>
            <Kpi label={t('webTenantsUsage.kpi.revenue')} value={inr(d.tenant.spend.month.revenueInr)} />
            <Kpi label={t('webTenantsUsage.kpi.cost')} value={inr(d.tenant.spend.month.costInr)} sub={usd(d.tenant.spend.month.costUsd)} />
            <Kpi label={t('webTenantsUsage.kpi.margin')} value={inr(d.tenant.spend.month.marginInr)} color={marginColor(d.tenant.spend.month.marginInr)} />
            <Kpi label={t('webTenantsUsage.kpi.credits')} value={whole(d.tenant.spend.month.credits)} />
          </SimpleGrid>
          {d.tenant.spend.month.ownKeyUsd > 0 && (
            <Text size="xs" c="dimmed">{t('webTenantsUsage.ownKey', { usd: usd(d.tenant.spend.month.ownKeyUsd) })}</Text>
          )}
          <Stack gap={6}>
            <Text fw={600} size="sm">{t('webTenantsUsage.detail.trend')}</Text>
            <TrendChart data={d.trend} height={200} />
          </Stack>
          <AreaTable byArea={d.tenant.byArea} />
          <SpendTable
            title={t('webTenantsUsage.detail.features')}
            rows={d.topFeatures.map((f) => ({ key: f.operationType, label: f.operationType, sub: f.service, v: f }))}
          />
          <SpendTable title={t('webTenantsUsage.detail.services')} rows={d.byService.map((s) => ({ key: s.service, label: s.service, v: s }))} />
          <SpendTable
            title={t('webTenantsUsage.detail.users')}
            rows={d.topUsers.map((u) => ({
              key: u.userId ?? 'system',
              label: u.name || u.email || t('webTenantsUsage.detail.system'),
              sub: u.name ? u.email : null,
              v: u,
            }))}
          />
          <Stack gap={6}>
            <Text fw={600} size="sm">{t('webTenantsUsage.detail.bigCalls')}</Text>
            {d.bigCalls.length === 0 ? (
              <Text size="sm" c="dimmed">{t('webTenantsUsage.detail.none')}</Text>
            ) : (
              <Table.ScrollContainer minWidth={560}>
                <Table striped verticalSpacing={4} fz="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webTenantsUsage.col.when')}</Table.Th>
                      <Table.Th>{t('webTenantsUsage.col.feature')}</Table.Th>
                      <Table.Th>{t('webTenantsUsage.col.model')}</Table.Th>
                      <Table.Th>{t('webTenantsUsage.col.user')}</Table.Th>
                      <Table.Th ta="right">{t('webTenantsUsage.col.spentCredits')}</Table.Th>
                      <Table.Th ta="right">{t('webTenantsUsage.col.cost')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {d.bigCalls.map((c) => (
                      <Table.Tr key={c.id}>
                        <Table.Td>{new Date(c.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</Table.Td>
                        <Table.Td>
                          <Text size="sm">{c.operationType}</Text>
                          {c.billedBy && <Text size="xs" c="dimmed">{c.billedBy}</Text>}
                        </Table.Td>
                        <Table.Td><Text size="xs">{c.provider} · {c.model}</Text></Table.Td>
                        <Table.Td>{c.user ?? '—'}</Table.Td>
                        <Table.Td ta="right">{whole(c.credits)}</Table.Td>
                        <Table.Td ta="right">
                          <Text size="sm">{inr(c.costInr)}</Text>
                          <Text size="xs" c="dimmed">{usd(c.costUsd)}</Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Stack>
        </Stack>
      )}
    </Drawer>
  );
}

/** Tenants → AI usage: credits, vendor cost and margin per customer workspace (Leadhood workspace only). */
export default function TenantsUsagePage() {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState<string>('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<TenantsUsageSort>('cost');
  const [period, setPeriod] = useState<Period>('month');
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);

  const access = useQuery({ queryKey: ['tenants-usage', 'access'], queryFn: tenantsUsageService.access });
  const allowed = access.data?.allowed === true;
  const report = useQuery({ queryKey: ['tenants-usage'], queryFn: tenantsUsageService.report, enabled: allowed });
  const r = report.data;

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (r?.rows ?? []).filter((x) => {
      if (plan !== 'all' && x.plan !== plan) return false;
      if (filter === 'near_quota' && !x.credits.nearQuota) return false;
      if (filter === 'loss_making' && !x.lossMaking) return false;
      if (needle && ![x.name, x.slug, x.organizationId].some((v) => String(v ?? '').toLowerCase().includes(needle))) return false;
      return true;
    });
    return sortRows(list, sort);
  }, [r, q, plan, filter, sort]);
  const shownTotal = useMemo(() => sumViews(rows.map((x) => x.spend[period])), [rows, period]);

  const csv = useMutation({
    mutationFn: () => tenantsUsageService.csv({ plan, filter, search: q.trim() || undefined, sort }),
    onSuccess: (res) => {
      const url = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  if (access.isLoading) return <Center h={300}><Loader /></Center>;
  if (!allowed) return <Alert color="caution" m="md">{t('webTenantsUsage.noAccess')}</Alert>;

  const tot = r?.totals;
  return (
    <Stack p="md" gap="md">
      <div>
        <Button component={Link} href="/dashboard/tenants" variant="subtle" size="compact-sm" leftSection={<IconArrowLeft size={14} />} px={0}>
          {t('webTenantsUsage.back')}
        </Button>
        <Title order={2}>{t('webTenantsUsage.title')}</Title>
        <Text c="dimmed" size="sm">{t('webTenantsUsage.subtitle')}</Text>
        {r && (
          <Text c="dimmed" size="xs">
            {t('webTenantsUsage.rateNote', { margin: r.settings.margin, usdInr: r.settings.usdInr, cpr: r.settings.creditsPerRupee, warn: r.settings.warnPct })}
          </Text>
        )}
      </div>
      {r && !r.settings.enabled && <Alert color="blue" py="xs">{t('webTenantsUsage.creditsOff')}</Alert>}
      {report.isLoading && <Loader />}
      {report.error && <Alert color="danger">{t('webTenantsUsage.loadFailed')}</Alert>}

      {r && tot && (
        <>
          <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }}>
            <Kpi label={t('webTenantsUsage.kpi.revenue')} value={inr(tot.spend.month.revenueInr)} sub={t('webTenantsUsage.kpi.today', { cost: inr(tot.spend.today.costInr), margin: inr(tot.spend.today.marginInr) })} />
            <Kpi label={t('webTenantsUsage.kpi.cost')} value={inr(tot.spend.month.costInr)} sub={usd(tot.spend.month.costUsd)} />
            <Kpi
              label={t('webTenantsUsage.kpi.margin')}
              value={inr(tot.spend.month.marginInr)}
              color={marginColor(tot.spend.month.marginInr)}
              sub={t('webTenantsUsage.kpi.week', { cost: inr(tot.spend.week.costInr), margin: inr(tot.spend.week.marginInr) })}
            />
            <Kpi label={t('webTenantsUsage.kpi.credits')} value={whole(tot.spend.month.credits)} sub={t('webTenantsUsage.kpi.flags', { loss: tot.lossMaking, near: tot.nearQuota })} />
            <Kpi label={t('webTenantsUsage.kpi.topups')} value={inr(tot.topupsThisMonth.inr)} sub={t('webTenantsUsage.kpi.topupsCount', { n: tot.topupsThisMonth.count })} />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 1, lg: 2 }}>
            <Card withBorder radius="md">
              <Text fw={600} size="sm" mb="xs">{t('webTenantsUsage.trend')}</Text>
              <TrendChart data={r.trend} />
            </Card>
            <Card withBorder radius="md">
              <AreaTable byArea={tot.byArea} />
            </Card>
          </SimpleGrid>

          <Group wrap="wrap" align="flex-end">
            <TextInput leftSection={<IconSearch size={14} />} placeholder={t('webTenantsUsage.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={240} maw="100%" />
            <Select
              label={t('webTenantsUsage.plan')}
              w={150}
              value={plan}
              onChange={(v) => setPlan(v || 'all')}
              data={[{ value: 'all', label: t('webTenantsUsage.allPlans') }, ...PLANS.map((p) => ({ value: p, label: p }))]}
            />
            <SegmentedControl
              value={filter}
              onChange={(v) => setFilter(v as Filter)}
              data={[
                { value: 'all', label: t('webTenantsUsage.filter.all') },
                { value: 'near_quota', label: t('webTenantsUsage.filter.near') },
                { value: 'loss_making', label: t('webTenantsUsage.filter.loss') },
              ]}
            />
            <Select
              label={t('webTenantsUsage.sort')}
              w={180}
              value={sort}
              onChange={(v) => setSort((v as TenantsUsageSort) || 'cost')}
              data={SORTS.map((s) => ({ value: s, label: t(`webTenantsUsage.sort.${s}` as AppKey) }))}
            />
            <Select
              label={t('webTenantsUsage.period')}
              w={150}
              value={period}
              onChange={(v) => setPeriod((v as Period) || 'month')}
              data={(['today', 'week', 'month'] as const).map((p) => ({ value: p, label: t(`webTenantsUsage.period.${p}` as AppKey) }))}
            />
            <Button variant="default" leftSection={<IconDownload size={16} />} loading={csv.isPending} onClick={() => csv.mutate()}>
              {t('webTenantsUsage.csv')}
            </Button>
          </Group>

          {rows.length === 0 ? (
            <Text c="dimmed">{t('webTenantsUsage.empty')}</Text>
          ) : (
            <Table.ScrollContainer minWidth={980}>
              <Table striped highlightOnHover verticalSpacing="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webTenantsUsage.col.workspace')}</Table.Th>
                    <Table.Th>{t('webTenantsUsage.col.credits')}</Table.Th>
                    <Table.Th ta="right">{t('webTenantsUsage.col.topup')}</Table.Th>
                    <Table.Th ta="right">{t('webTenantsUsage.col.spentCredits')}</Table.Th>
                    <Table.Th ta="right">{t('webTenantsUsage.col.revenue')}</Table.Th>
                    <Table.Th ta="right">{t('webTenantsUsage.col.cost')}</Table.Th>
                    <Table.Th ta="right">{t('webTenantsUsage.col.margin')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((x) => (
                    <Table.Tr
                      key={x.organizationId}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setOpen({ id: x.organizationId, name: x.name })}
                      bg={x.lossMaking ? 'var(--mantine-color-red-light)' : undefined}
                    >
                      <Table.Td>
                        <Text fw={600} size="sm">{x.name}</Text>
                        <StatusBadges row={x} />
                      </Table.Td>
                      <Table.Td><CreditsCell row={x} warnPct={r.settings.warnPct} /></Table.Td>
                      <Table.Td ta="right">
                        <Text size="sm">{whole(x.credits.topupBalance)}</Text>
                        {x.credits.topupsThisMonth.inr > 0 && (
                          <Text size="xs" c="dimmed">{t('webTenantsUsage.topupBought', { inr: inr(x.credits.topupsThisMonth.inr) })}</Text>
                        )}
                      </Table.Td>
                      <MoneyCells v={x.spend[period]} />
                    </Table.Tr>
                  ))}
                  <Table.Tr>
                    <Table.Td colSpan={3}>
                      <Text fw={700} size="sm">{t('webTenantsUsage.totalRow', { n: rows.length })}</Text>
                    </Table.Td>
                    <MoneyCells v={shownTotal} />
                  </Table.Tr>
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </>
      )}

      <TenantDetail id={open?.id ?? null} name={open?.name ?? ''} onClose={() => setOpen(null)} />
    </Stack>
  );
}
