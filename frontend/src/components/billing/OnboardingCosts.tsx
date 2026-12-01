'use client';

import { useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  TagsInput,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

const AREAS = ['text', 'photo', 'embedding', 'website', 'voice', 'video'] as const;
type Area = (typeof AREAS)[number];
type Money = { usd: number; inr: number };
type Row = {
  organizationId: string;
  name: string;
  plan: string;
  exempt: boolean;
  createdAt: string;
  windowEndsAt: string;
  completedAt: string | null;
  status: 'done' | 'in_progress' | 'ended';
  calls: number;
  usd: number;
  inr: number;
  byArea: Record<Area, Money>;
  credits: number;
  paidByVentaiq: number;
};
export type OnboardingCostsReport = {
  from: string;
  to: string;
  plan: string | null;
  days: number;
  capCredits: number;
  margin: number;
  usdInr: number;
  rows: Row[];
  totals: { onboardings: number; withAiUse: number; calls: number; usd: number; inr: number; credits: number; paidByVentaiq: number; byArea: Record<Area, Money> };
  average: { usd: number; inr: number; credits: number };
};
export type OnboardingCreditSettings = { enabled: boolean; days: number; capCredits: number; operations: string[] };

const PLANS = ['trial', 'starter', 'growth', 'business', 'custom'];
const inr = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const usd = (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;
const whole = (v: number) => Math.round(v).toLocaleString('en-IN');
const STATUS_COLOR = { done: 'success', in_progress: 'blue', ended: 'gray' } as const;

/**
 * Onboarding cost report (plan doc §9.2). `basePath` is the System Console route
 * (/admin/ai-platform/onboarding-costs) or Leadhood's own workspace route (/ai/onboarding-costs).
 */
export function OnboardingCostsReportView({ basePath }: { basePath: string }) {
  const { t } = useT();
  const [from, setFrom] = useState(dayjs().subtract(90, 'day').format('YYYY-MM-DD'));
  const [to, setTo] = useState(dayjs().format('YYYY-MM-DD'));
  const [plan, setPlan] = useState<string>('all');
  const params = { from, to, plan };
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to);
  const { data, isLoading, error } = useQuery({
    queryKey: ['onboarding-costs', basePath, from, to, plan],
    queryFn: () => api.get<OnboardingCostsReport>(basePath, params),
    enabled: valid,
  });
  const csv = useMutation({
    mutationFn: () => api.get<{ filename: string; csv: string }>(`${basePath}/csv`, params),
    onSuccess: (res) => {
      const url = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">{t('webOnboardingCosts.subtitle')}</Text>
      <Group align="flex-end" wrap="wrap">
        <TextInput type="date" label={t('webOnboardingCosts.from')} value={from} onChange={(e) => setFrom(e.currentTarget.value)} w={180} />
        <TextInput type="date" label={t('webOnboardingCosts.to')} value={to} onChange={(e) => setTo(e.currentTarget.value)} w={180} />
        <Select
          label={t('webOnboardingCosts.plan')}
          w={180}
          allowDeselect={false}
          data={[{ value: 'all', label: t('webOnboardingCosts.allPlans') }, ...PLANS.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))]}
          value={plan}
          onChange={(v) => setPlan(v || 'all')}
        />
        <Button variant="default" leftSection={<IconDownload size={16} />} loading={csv.isPending} disabled={!valid} onClick={() => csv.mutate()}>
          {t('webOnboardingCosts.csv')}
        </Button>
      </Group>
      {error ? <Text c="danger" size="sm">{(error as Error).message}</Text> : null}
      {isLoading || !data ? null : (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
            <Card withBorder padding="md">
              <Text size="xs" c="dimmed">{t('webOnboardingCosts.onboardings')}</Text>
              <Text fw={700} size="xl">{data.totals.onboardings}</Text>
              <Text size="xs" c="dimmed">{t('webOnboardingCosts.withAi', { n: data.totals.withAiUse })}</Text>
            </Card>
            <Card withBorder padding="md">
              <Text size="xs" c="dimmed">{t('webOnboardingCosts.totalCost')}</Text>
              <Text fw={700} size="xl">{inr(data.totals.inr)}</Text>
              <Text size="xs" c="dimmed">{usd(data.totals.usd)}</Text>
            </Card>
            <Card withBorder padding="md">
              <Text size="xs" c="dimmed">{t('webOnboardingCosts.average')}</Text>
              <Text fw={700} size="xl">{inr(data.average.inr)}</Text>
              <Text size="xs" c="dimmed">{usd(data.average.usd)} · {whole(data.average.credits)} {t('webOnboardingCosts.col.credits')}</Text>
            </Card>
            <Card withBorder padding="md">
              <Text size="xs" c="dimmed">{t('webOnboardingCosts.credits')}</Text>
              <Text fw={700} size="xl">{whole(data.totals.credits)}</Text>
              <Text size="xs" c="dimmed">{t('webOnboardingCosts.paid', { n: whole(data.totals.paidByVentaiq) })}</Text>
            </Card>
          </SimpleGrid>
          <Group gap="xs">
            {AREAS.map((a) => (
              <Badge key={a} variant="light" color="gray">
                {t(`webOnboardingCosts.area.${a}` as AppKey)}: {inr(data.totals.byArea[a].inr)} ({usd(data.totals.byArea[a].usd)})
              </Badge>
            ))}
          </Group>
          <Text size="xs" c="dimmed">
            {t('webOnboardingCosts.window', { days: data.days, cap: whole(data.capCredits), margin: data.margin, rate: data.usdInr })}
          </Text>
          {!data.rows.length ? (
            <Text c="dimmed">{t('webOnboardingCosts.empty')}</Text>
          ) : (
            <ScrollArea>
              <Table striped highlightOnHover miw={1100}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webOnboardingCosts.col.workspace')}</Table.Th>
                    <Table.Th>{t('webOnboardingCosts.plan')}</Table.Th>
                    <Table.Th>{t('webOnboardingCosts.col.started')}</Table.Th>
                    <Table.Th>{t('webOnboardingCosts.col.done')}</Table.Th>
                    <Table.Th>{t('webOnboardingCosts.col.status')}</Table.Th>
                    <Table.Th ta="right">{t('webOnboardingCosts.col.calls')}</Table.Th>
                    <Table.Th ta="right">{t('webOnboardingCosts.col.cost')}</Table.Th>
                    {AREAS.map((a) => (
                      <Table.Th key={a} ta="right">{t(`webOnboardingCosts.area.${a}` as AppKey)}</Table.Th>
                    ))}
                    <Table.Th ta="right">{t('webOnboardingCosts.col.credits')}</Table.Th>
                    <Table.Th ta="right">{t('webOnboardingCosts.col.paid')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {data.rows.map((r) => (
                    <Table.Tr key={r.organizationId}>
                      <Table.Td>
                        <Text size="sm" fw={500}>{r.name}</Text>
                        {r.exempt ? <Badge size="xs" variant="light">{t('webOnboardingCosts.exempt')}</Badge> : null}
                      </Table.Td>
                      <Table.Td>{r.plan}</Table.Td>
                      <Table.Td>{dayjs(r.createdAt).format('DD MMM YYYY')}</Table.Td>
                      <Table.Td>{r.completedAt ? dayjs(r.completedAt).format('DD MMM YYYY') : '—'}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={STATUS_COLOR[r.status]}>{t(`webOnboardingCosts.status.${r.status}` as AppKey)}</Badge>
                      </Table.Td>
                      <Table.Td ta="right">{r.calls}</Table.Td>
                      <Table.Td ta="right">
                        {inr(r.inr)}
                        <Text size="xs" c="dimmed">{usd(r.usd)}</Text>
                      </Table.Td>
                      {AREAS.map((a) => (
                        <Table.Td key={a} ta="right">{r.byArea[a].usd > 0 ? inr(r.byArea[a].inr) : '—'}</Table.Td>
                      ))}
                      <Table.Td ta="right">{whole(r.credits)}</Table.Td>
                      <Table.Td ta="right">{whole(r.paidByVentaiq)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </>
      )}
    </Stack>
  );
}

/** System Console → AI platform → Onboarding: what Leadhood pays for (§9.1). */
export function OnboardingCreditSettingsCard({
  value,
  defaults,
  realInrPerCredit,
  queryKey,
}: {
  value: OnboardingCreditSettings;
  defaults: OnboardingCreditSettings;
  realInrPerCredit: number;
  queryKey: string[];
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState(value);
  useEffect(() => setForm(value), [value]);
  const save = useMutation({
    mutationFn: (onboarding: OnboardingCreditSettings) => api.put<unknown>('/admin/ai-platform/credits', { onboarding }),
    onSuccess: (res) => {
      qc.setQueryData(queryKey, res);
      void qc.invalidateQueries({ queryKey: ['onboarding-costs'] });
      notifications.show({ color: 'success', message: t('webOnboardingCosts.settings.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  return (
    <Card padding="lg">
      <Text fw={600}>{t('webOnboardingCosts.settings.title')}</Text>
      <Text size="sm" c="dimmed" mb="sm">{t('webOnboardingCosts.settings.body')}</Text>
      <Stack gap="sm">
        <Switch
          checked={form.enabled}
          onChange={(e) => {
            const checked = e.currentTarget.checked;
            setForm((f) => ({ ...f, enabled: checked }));
          }}
          label={t('webOnboardingCosts.settings.enabled')}
        />
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          <NumberInput
            label={t('webOnboardingCosts.settings.days')}
            description={t('webOnboardingCosts.settings.daysHelp')}
            min={1}
            max={365}
            allowDecimal={false}
            value={form.days}
            onChange={(v) => setForm((f) => ({ ...f, days: Number(v) || 1 }))}
          />
          <NumberInput
            label={t('webOnboardingCosts.settings.cap')}
            description={t('webOnboardingCosts.settings.capHelp', { inr: whole(form.capCredits * realInrPerCredit) })}
            min={0}
            allowDecimal={false}
            thousandSeparator=","
            value={form.capCredits}
            onChange={(v) => setForm((f) => ({ ...f, capCredits: Number(v) || 0 }))}
          />
        </SimpleGrid>
        <TagsInput
          label={t('webOnboardingCosts.settings.operations')}
          description={t('webOnboardingCosts.settings.operationsHelp')}
          value={form.operations}
          onChange={(ops) => setForm((f) => ({ ...f, operations: ops }))}
          clearable
        />
        <Group justify="flex-end">
          <Button variant="subtle" onClick={() => setForm(defaults)}>{t('webOnboardingCosts.settings.reset')}</Button>
          <Button loading={save.isPending} onClick={() => save.mutate(form)}>{t('webOnboardingCosts.settings.save')}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
