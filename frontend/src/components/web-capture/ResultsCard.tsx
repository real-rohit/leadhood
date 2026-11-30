'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  Group,
  Loader,
  NumberInput,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

interface Group {
  key: string;
  bought: number;
  replied: number;
  won: number;
  lost: number;
  revenue: number;
  replyRatePct: number;
}

interface Roi {
  days: number;
  creditPrice: number;
  totals: {
    bought: number;
    inCrm: number;
    replied: number;
    replyRatePct: number;
    won: number;
    lost: number;
    winRatePct: number;
    revenue: number;
    spend: number;
    costPerLead: number | null;
    costPerReply: number | null;
    costPerWin: number | null;
    roi: number | null;
  };
  byState: Group[];
  byProduct: Group[];
  byOrderValue: Group[];
  byHour: Group[];
}

interface Suggestion {
  id: string;
  field: string;
  action: 'add' | 'remove' | 'set';
  value: string | number;
  reason: string;
  safe: boolean;
}

interface TuneEntry {
  id: string;
  at: string;
  by: 'owner' | 'auto';
  summary: string;
}

interface Learning {
  level: 'watch' | 'approve' | 'auto';
  creditPrice: number;
  weeklyCreditBudget: number;
  selfTune: boolean;
  dailyLimit: number;
  effectiveDailyLimit: number;
}

const money = (n: number | null) => (n === null ? '–' : `₹${n.toLocaleString('en-IN')}`);
const DISMISSED_KEY = 'viqBuyleadCoachDismissed';

function readDismissed(): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(DISMISSED_KEY) || '[]');
  } catch {
    return [];
  }
}

function Kpi({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
        {label}
      </Text>
      <Text fz={22} fw={700} lh={1.2}>
        {value}
      </Text>
      {sub && (
        <Text size="xs" c="dimmed">
          {sub}
        </Text>
      )}
    </Paper>
  );
}

function GroupTable({ rows, label }: { rows: Group[]; label: string }) {
  const { t } = useT();
  if (!rows.length) return <Text size="sm" c="dimmed">{t('webCaptureLearning.noData')}</Text>;
  return (
    <Table.ScrollContainer minWidth={460}>
      <Table verticalSpacing="xs">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{label}</Table.Th>
            <Table.Th>{t('webCaptureLearning.col.bought')}</Table.Th>
            <Table.Th>{t('webCaptureLearning.col.replied')}</Table.Th>
            <Table.Th>{t('webCaptureLearning.col.won')}</Table.Th>
            <Table.Th>{t('webCaptureLearning.col.revenue')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.slice(0, 12).map((g) => (
            <Table.Tr key={g.key}>
              <Table.Td>{g.key}</Table.Td>
              <Table.Td>{g.bought}</Table.Td>
              <Table.Td>
                {g.replied} ({g.replyRatePct}%)
              </Table.Td>
              <Table.Td>{g.won}</Table.Td>
              <Table.Td>{money(g.revenue)}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/** What bought BuyLeads turned into, the rule coach (with Undo), and the money and self-tuning settings. */
export function ResultsCard({ canEdit }: { canEdit: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [days, setDays] = useState('30');
  const [tab, setTab] = useState<string>('state');
  const [dismissed, setDismissed] = useState<string[]>([]);
  useEffect(() => setDismissed(readDismissed()), []);

  const roiQ = useQuery({
    queryKey: ['buylead-roi', days],
    queryFn: () => api.get<Roi>('/indiamart/buyleads/roi', { days: Number(days) }),
  });
  const coachQ = useQuery({
    queryKey: ['buylead-coach'],
    queryFn: () => api.get<{ suggestions: Suggestion[]; tuneLog: TuneEntry[]; selfTune: boolean }>('/indiamart/buyleads/coach'),
  });
  const settingsQ = useQuery({
    queryKey: ['buylead-settings'],
    queryFn: () => api.get<Learning>('/indiamart/buyleads/settings'),
  });
  const s = settingsQ.data;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['buylead-coach'] });
    qc.invalidateQueries({ queryKey: ['buylead-settings'] });
    qc.invalidateQueries({ queryKey: ['buylead-roi'] });
    qc.invalidateQueries({ queryKey: ['buylead-decisions'] });
  };
  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const apply = useMutation({
    mutationFn: (ids: string[]) => api.post('/indiamart/buyleads/coach/apply', { ids }),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureLearning.applied') });
    },
    onError: fail,
  });
  const undo = useMutation({
    mutationFn: (id: string) => api.post('/indiamart/buyleads/coach/undo', { id }),
    onSuccess: refresh,
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch('/indiamart/buyleads/settings', body),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureLearning.saved') });
    },
    onError: fail,
  });

  const [money_, setMoney] = useState({ creditPrice: 0, weeklyCreditBudget: 0 });
  useEffect(() => {
    if (s) setMoney({ creditPrice: s.creditPrice, weeklyCreditBudget: s.weeklyCreditBudget });
  }, [s?.creditPrice, s?.weeklyCreditBudget]); // eslint-disable-line react-hooks/exhaustive-deps
  const moneyDirty = !!s && (money_.creditPrice !== s.creditPrice || money_.weeklyCreditBudget !== s.weeklyCreditBudget);

  const dismiss = (id: string) => {
    const next = [...dismissed, id];
    setDismissed(next);
    try {
      window.localStorage.setItem(DISMISSED_KEY, JSON.stringify(next.slice(-100)));
    } catch {
      /* storage blocked: it comes back next time */
    }
  };

  const r = roiQ.data;
  const suggestions = (coachQ.data?.suggestions ?? []).filter((x) => !dismissed.includes(x.id));
  const tuneLog = coachQ.data?.tuneLog ?? [];

  return (
    <Card withBorder radius="md" p="lg">
      <Group justify="space-between" align="flex-start" mb="sm">
        <div>
          <Title order={4}>{t('webCaptureLearning.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webCaptureLearning.intro')}
          </Text>
        </div>
        <SegmentedControl
          size="xs"
          value={days}
          onChange={setDays}
          data={[
            { value: '7', label: t('webCaptureLearning.d7') },
            { value: '30', label: t('webCaptureLearning.d30') },
            { value: '90', label: t('webCaptureLearning.d90') },
          ]}
        />
      </Group>

      {roiQ.isLoading || !r ? (
        <Loader size="sm" />
      ) : r.totals.bought === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCaptureLearning.none')}
        </Text>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4, lg: 7 }} spacing="sm">
            <Kpi label={t('webCaptureLearning.kpi.bought')} value={r.totals.bought} sub={`${r.totals.inCrm} ${t('webCaptureLearning.inCrm')}`} />
            <Kpi label={t('webCaptureLearning.kpi.replied')} value={`${r.totals.replyRatePct}%`} sub={`${r.totals.replied}`} />
            <Kpi label={t('webCaptureLearning.kpi.won')} value={r.totals.won} sub={`${r.totals.winRatePct}%`} />
            <Kpi label={t('webCaptureLearning.kpi.revenue')} value={money(r.totals.revenue)} />
            <Kpi label={t('webCaptureLearning.kpi.spend')} value={r.creditPrice ? money(r.totals.spend) : '–'} />
            <Kpi label={t('webCaptureLearning.kpi.costWin')} value={money(r.totals.costPerWin)} sub={r.totals.costPerReply !== null ? `${money(r.totals.costPerReply)} ${t('webCaptureLearning.perReply')}` : undefined} />
            <Kpi label={t('webCaptureLearning.kpi.roi')} value={r.totals.roi === null ? '–' : `${r.totals.roi}x`} />
          </SimpleGrid>
          <Tabs value={tab} onChange={(v) => setTab(v || 'state')} mt="md">
            <Tabs.List mb="xs">
              <Tabs.Tab value="state">{t('webCaptureLearning.by.state')}</Tabs.Tab>
              <Tabs.Tab value="product">{t('webCaptureLearning.by.product')}</Tabs.Tab>
              <Tabs.Tab value="order">{t('webCaptureLearning.by.order')}</Tabs.Tab>
              <Tabs.Tab value="hour">{t('webCaptureLearning.by.hour')}</Tabs.Tab>
            </Tabs.List>
          </Tabs>
          {tab === 'state' && <GroupTable rows={r.byState} label={t('webCaptureLearning.by.state')} />}
          {tab === 'product' && <GroupTable rows={r.byProduct} label={t('webCaptureLearning.by.product')} />}
          {tab === 'order' && <GroupTable rows={r.byOrderValue} label={t('webCaptureLearning.by.order')} />}
          {tab === 'hour' && <GroupTable rows={r.byHour} label={t('webCaptureLearning.by.hour')} />}
        </>
      )}

      <Stack gap="xs" mt="lg">
        <Group justify="space-between">
          <Text fw={600}>{t('webCaptureLearning.coachTitle')}</Text>
          {canEdit && suggestions.length > 1 && (
            <Button size="xs" variant="light" loading={apply.isPending} onClick={() => apply.mutate(suggestions.map((x) => x.id))}>
              {t('webCaptureLearning.applyAll')}
            </Button>
          )}
        </Group>
        {suggestions.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webCaptureLearning.coachNone')}
          </Text>
        ) : (
          suggestions.map((x) => (
            <Group key={x.id} justify="space-between" wrap="nowrap" align="flex-start">
              <div>
                <Text size="sm" fw={600}>
                  {x.field === 'minOrderValue'
                    ? t('webCaptureLearning.sug.minOrder', { v: String(x.value) })
                    : x.action === 'add'
                      ? t(x.field === 'excludeStates' ? 'webCaptureLearning.sug.addState' : 'webCaptureLearning.sug.addWord', { v: String(x.value) })
                      : t(x.field === 'excludeStates' ? 'webCaptureLearning.sug.removeState' : 'webCaptureLearning.sug.removeWord', { v: String(x.value) })}
                  {x.safe && (
                    <Badge ml={6} size="xs" variant="light">
                      {t('webCaptureLearning.safe')}
                    </Badge>
                  )}
                </Text>
                <Text size="xs" c="dimmed">
                  {x.reason}
                </Text>
              </div>
              <Group gap={6} wrap="nowrap">
                {canEdit && (
                  <Button size="compact-xs" loading={apply.isPending} onClick={() => apply.mutate([x.id])}>
                    {t('webCaptureLearning.apply')}
                  </Button>
                )}
                <Button size="compact-xs" variant="subtle" color="neutral" onClick={() => dismiss(x.id)}>
                  {t('webCaptureLearning.dismiss')}
                </Button>
              </Group>
            </Group>
          ))
        )}
      </Stack>

      {tuneLog.length > 0 && (
        <Stack gap={4} mt="md">
          <Text fw={600}>{t('webCaptureLearning.logTitle')}</Text>
          {tuneLog.slice(0, 6).map((e) => (
            <Group key={e.id} justify="space-between" wrap="nowrap">
              <Text size="xs" c="dimmed">
                {new Date(e.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ·{' '}
                {e.by === 'auto' ? t('webCaptureLearning.byAuto') : t('webCaptureLearning.byOwner')} · {e.summary}
              </Text>
              {canEdit && (
                <Button size="compact-xs" variant="subtle" color="neutral" loading={undo.isPending} onClick={() => undo.mutate(e.id)}>
                  {t('webCaptureLearning.undo')}
                </Button>
              )}
            </Group>
          ))}
        </Stack>
      )}

      {s && (
        <Stack gap="xs" mt="lg">
          <Text fw={600}>{t('webCaptureLearning.moneyTitle')}</Text>
          <Group align="flex-end">
            <NumberInput
              w={170}
              min={0}
              disabled={!canEdit}
              label={t('webCaptureLearning.creditPrice')}
              prefix="₹"
              value={money_.creditPrice}
              onChange={(v) => setMoney({ ...money_, creditPrice: Number(v) || 0 })}
            />
            <NumberInput
              w={200}
              min={0}
              disabled={!canEdit}
              label={t('webCaptureLearning.weeklyBudget')}
              description={t('webCaptureLearning.zeroOff')}
              value={money_.weeklyCreditBudget}
              onChange={(v) => setMoney({ ...money_, weeklyCreditBudget: Number(v) || 0 })}
            />
            {canEdit && (
              <Button size="xs" disabled={!moneyDirty} loading={save.isPending} onClick={() => save.mutate(money_)}>
                {t('app.save')}
              </Button>
            )}
          </Group>
          {s.weeklyCreditBudget > 0 && (
            <Text size="xs" c="dimmed">
              {t('webCaptureLearning.paceNote', { n: s.effectiveDailyLimit, max: s.dailyLimit })}
            </Text>
          )}
          <Switch
            checked={s.selfTune}
            disabled={!canEdit || s.level !== 'auto' || save.isPending}
            onChange={(e) => save.mutate({ selfTune: e.currentTarget.checked })}
            label={t('webCaptureLearning.selfTune')}
            description={s.level === 'auto' ? t('webCaptureLearning.selfTuneHelp') : t('webCaptureLearning.selfTuneNeedsAuto')}
          />
        </Stack>
      )}
    </Card>
  );
}
