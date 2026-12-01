'use client';

import React, { useMemo, useState } from 'react';
import {
  Card,
  Center,
  Group,
  Loader,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  OpsFormsService,
  type OpsForm,
} from '@/services/operations.service';
import { OpsFormAnswersExplorer } from '@/components/operations/OpsFormAnswersExplorer';
import { seriesColorNames } from '@/theme/tokens.generated';
import { useT, type AppT } from '@/i18n/app';

const BREAKDOWN_COLORS = seriesColorNames;

const WIDGET_LABELS = (t: AppT): Record<string, string> => ({
  stats: t('webWork.opsUi.wStats'),
  trend: t('webWork.opsUi.wTrend'),
  numeric: t('webWork.opsUi.wNumeric'),
  breakdown: t('webWork.opsUi.wBreakdown'),
  answers: t('webWork.opsUi.wAnswers'),
  topSubmitters: t('webWork.opsUi.wTopSubmitters'),
  health: t('webWork.opsUi.wHealth'),
});

function StatCard({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <Card withBorder p="md">
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={700} size="xl">{value}</Text>
      {sub && <Text size="xs" c="dimmed">{sub}</Text>}
    </Card>
  );
}

function formatFillTime(seconds: number | null, t: AppT) {
  if (seconds == null || Number.isNaN(seconds)) return t('webWork.opsUi.na');
  if (seconds < 60) return t('webWork.opsUi.seconds', { n: Math.round(seconds) });
  return t('webWork.opsUi.minutes', { n: Math.round(seconds / 60) });
}

function formatBreakdownValue(raw: string, t: AppT) {
  if (raw === 'true') return t('app.yes');
  if (raw === 'false') return t('app.no');
  return raw;
}

export function OpsFormDashboard({ forms }: { forms: OpsForm[] }) {
  const { t } = useT();
  const widgetLabels = WIDGET_LABELS(t);
  const queryClient = useQueryClient();
  const [formId, setFormId] = useState<string | null>(null);
  const [days, setDays] = useState('30');

  const selectedId = formId ?? forms[0]?.id ?? null;
  const selectedForm = forms.find((f) => f.id === selectedId) ?? forms[0];

  const { data: flags } = useQuery({
    queryKey: ['ops-forms-flags'],
    queryFn: () => OpsFormsService.getFlags(),
  });

  const { data: analytics, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['ops-form-analytics', selectedId, days],
    queryFn: () => OpsFormsService.getAnalytics(selectedId!, Number(days)),
    enabled: !!selectedId,
    retry: 1,
  });

  const { data: widgetState } = useQuery({
    queryKey: ['ops-form-widgets', selectedId],
    queryFn: () => OpsFormsService.getDashboardWidgets(selectedId!),
    enabled: !!selectedId,
  });

  const saveWidgets = useMutation({
    mutationFn: (widgets: { widgetKey: string; enabled: boolean }[]) =>
      OpsFormsService.updateDashboardWidgets(selectedId!, widgets),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ops-form-widgets', selectedId] });
    },
  });

  const enabledMap = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const w of widgetState?.widgets ?? []) m.set(w.widgetKey, w.enabled);
    return m;
  }, [widgetState]);

  const show = (key: string) => enabledMap.get(key) !== false;

  const period = analytics?.period;
  const totals = period?.totals ?? analytics?.totals;
  const numericTotals = period?.numericTotals ?? analytics?.numericTotals ?? [];
  const selectBreakdowns = period?.selectBreakdowns ?? analytics?.selectBreakdowns ?? [];
  const topSubmitters = period?.topSubmitters ?? analytics?.topSubmitters ?? [];

  if (forms.length === 0) {
    return (
      <Center py="xl">
        <Text c="dimmed">{t('webWork.opsUi.createFormFirst')}</Text>
      </Center>
    );
  }

  return (
    <Stack gap="lg">
      <Group justify="space-between" wrap="wrap">
        <Select
          label={t('webWork.opsUi.selectForm')}
          data={forms.map((f) => ({ value: f.id, label: f.name }))}
          value={selectedId}
          onChange={setFormId}
          w={320}
        />
        <SegmentedControl
          value={days}
          onChange={setDays}
          data={[
            { value: '7', label: t('webWork.opsUi.nDays', { n: 7 }) },
            { value: '30', label: t('webWork.opsUi.nDays', { n: 30 }) },
            { value: '90', label: t('webWork.opsUi.nDays', { n: 90 }) },
          ]}
        />
      </Group>

      {widgetState?.customizationEnabled && (
        <Card withBorder p="md">
          <Text fw={600} size="sm" mb="xs">{t('webWork.opsUi.widgets')}</Text>
          <Group gap="md">
            {(widgetState.widgets ?? []).map((w) => {
              if (w.widgetKey === 'health' && !flags?.health) return null;
              return (
                <Switch
                  key={w.widgetKey}
                  size="xs"
                  label={widgetLabels[w.widgetKey] ?? w.widgetKey}
                  checked={w.enabled}
                  onChange={(e) => {
                    const next = (widgetState.widgets ?? []).map((x) =>
                      x.widgetKey === w.widgetKey
                        ? { ...x, enabled: e.currentTarget.checked }
                        : x,
                    );
                    saveWidgets.mutate(next);
                  }}
                />
              );
            })}
          </Group>
        </Card>
      )}

      {show('answers') && selectedForm && (
        <Card withBorder p="md">
          <OpsFormAnswersExplorer form={selectedForm} days={Number(days)} />
        </Card>
      )}

      {isError ? (
        <Center h={200}>
          <Text c="danger" size="sm">
            {t('webWork.opsUi.analyticsLoadFailed')}
            {(error as Error)?.message ? `: ${(error as Error).message}` : ''}.{' '}
            <Text span td="underline" style={{ cursor: 'pointer' }} onClick={() => refetch()}>
              {t('app.retry')}
            </Text>
          </Text>
        </Center>
      ) : isLoading || !analytics ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : (
        <>
          {show('stats') && totals && (
            <SimpleGrid cols={{ base: 2, sm: 4 }}>
              <StatCard label={t('webWork.opsUi.thisPeriod', { n: analytics.days })} value={totals.total} />
              <StatCard label={t('app.today')} value={totals.today} />
              <StatCard label={t('webWork.opsUi.lastNDays', { n: 7 })} value={totals.last7d} />
              <StatCard label={t('webWork.opsUi.lastNDays', { n: 30 })} value={totals.last30d} />
            </SimpleGrid>
          )}

          {show('trend') && (
            <Card withBorder p="md">
              <Title order={5} mb="sm">{t('webWork.opsUi.trendTitle', { n: analytics.days })}</Title>
              {analytics.trend.length === 0 ? (
                <Text c="dimmed" size="sm">{t('webWork.opsUi.noSubmissionsPeriod')}</Text>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <AreaChart data={analytics.trend}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                    <XAxis dataKey="day" fontSize={11} tickFormatter={(d: string) => d.slice(5)} />
                    <YAxis allowDecimals={false} fontSize={11} width={30} />
                    <ChartTooltip />
                    <Area type="monotone" dataKey="count" name={t('webWork.forms.colSubmissions')} fillOpacity={0.25} strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </Card>
          )}

          {show('health') && flags?.health && (
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <StatCard
                label={t('webWork.opsUi.avgFillTime')}
                value={
                  analytics.health?.available
                    ? formatFillTime(analytics.health.avgFillSeconds, t)
                    : t('webWork.opsUi.na')
                }
                sub={
                  analytics.health?.available
                    ? undefined
                    : t('webWork.opsUi.noOpenData')
                }
              />
              <StatCard
                label={t('webWork.opsUi.dropOff')}
                value={
                  analytics.health?.available && analytics.health.dropOffRate != null
                    ? `${Math.round(analytics.health.dropOffRate * 100)}%`
                    : t('webWork.opsUi.na')
                }
                sub={
                  analytics.health?.available
                    ? t('webWork.opsUi.submitOpen', { done: analytics.health.completes, opens: analytics.health.opens })
                    : t('webWork.opsUi.noData')
                }
              />
            </SimpleGrid>
          )}

          {show('numeric') && numericTotals.length > 0 && (
            <div>
              <Title order={5} mb="sm">{t('webWork.opsUi.wNumeric')}</Title>
              <SimpleGrid cols={{ base: 2, sm: 4 }}>
                {numericTotals.map((n) => (
                  <StatCard
                    key={n.key}
                    label={n.label}
                    value={n.sum.toLocaleString('en-IN')}
                    sub={t('webWork.opsUi.avgEntries', { avg: Math.round(n.avg).toLocaleString('en-IN'), n: n.count })}
                  />
                ))}
              </SimpleGrid>
            </div>
          )}

          {show('breakdown') && selectBreakdowns.length > 0 && (
            <div>
              <Title order={5} mb="sm">{t('webWork.opsUi.wBreakdown')}</Title>
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                {selectBreakdowns.map((b) => {
                  const max = Math.max(...b.values.map((v) => v.count), 1);
                  const total = b.values.reduce((s, v) => s + v.count, 0);
                  return (
                    <Card key={b.key} withBorder p="md">
                      <Text fw={600} size="sm" mb="xs">{b.label}</Text>
                      <Stack gap={6}>
                        {b.values.map((v, i) => (
                          <div key={v.value}>
                            <Group justify="space-between" gap="xs" wrap="nowrap">
                              <Text size="xs" lineClamp={1} style={{ flex: 1 }}>
                                {formatBreakdownValue(v.value, t)}
                              </Text>
                              <Text size="xs" c="dimmed">
                                {v.count} ({Math.round((v.count / total) * 100)}%)
                              </Text>
                            </Group>
                            <Progress
                              value={(v.count / max) * 100}
                              size="sm"
                              color={BREAKDOWN_COLORS[i % BREAKDOWN_COLORS.length]}
                            />
                          </div>
                        ))}
                      </Stack>
                    </Card>
                  );
                })}
              </SimpleGrid>
            </div>
          )}

          {show('topSubmitters') && topSubmitters.length > 0 && (
            <Card withBorder p="md">
              <Title order={5} mb="sm">{t('webWork.opsUi.wTopSubmitters')}</Title>
              <Table>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>#</Table.Th>
                    <Table.Th>{t('webWork.opsUi.member')}</Table.Th>
                    <Table.Th>{t('webWork.forms.colSubmissions')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {topSubmitters.map((s, i) => (
                    <Table.Tr key={s.userId ?? i}>
                      <Table.Td>{i + 1}</Table.Td>
                      <Table.Td>{s.name || t('app.unknown')}</Table.Td>
                      <Table.Td>{s.count}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Card>
          )}
        </>
      )}
    </Stack>
  );
}
