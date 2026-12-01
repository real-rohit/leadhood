'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Button, Card, Group, Loader, NumberInput, SimpleGrid, Stack, Switch, Tabs, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconBell, IconPlayerPause, IconPlayerPlay, IconRefresh, IconWriting } from '@tabler/icons-react';
import { askConfirm } from '@/components/common/ConfirmHost';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { errorMessage } from '@/components/email-marketing/types';
import { BASE, StatusBadge } from '@/components/prospecting/shared';
import { HuntLog } from '@/components/prospecting/hunts/HuntLog';
import { HuntCompanies } from '@/components/prospecting/hunts/HuntCompanies';
import { UsagePanel } from '@/components/prospecting/hunts/UsagePanel';
import { HOT_SCORE, type HuntRow } from '@/components/prospecting/hunts/types';

/** One hunt: the agent's live steps, the scored companies with their signals and openers, the monitor. */
export default function HuntPage() {
  const { t } = useT();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const [tab, setTab] = useState<string | null>('companies');
  useMcpHintsTab(tab);
  const qc = useQueryClient();

  const hunt = useQuery<HuntRow>({
    queryKey: ['hunt', id],
    queryFn: () => api.get(`${BASE}/hunts/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'building' ? 4_000 : false),
  });
  const action = useMutation({
    mutationFn: (a: 'start' | 'pause' | 'write-openers') => api.post(`${BASE}/hunts/${id}/${a}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['hunt', id] });
      qc.invalidateQueries({ queryKey: ['hunt-companies', id] });
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) }),
  });

  if (hunt.error) return <Alert color="danger">{(hunt.error as Error).message}</Alert>;
  if (!hunt.data) return <Group justify="center" p="xl"><Loader /></Group>;
  const h = hunt.data;
  const running = h.status === 'building';

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Anchor component="button" size="sm" onClick={() => router.push('/dashboard/prospecting?tab=hunts')}>
            <Group gap={4}>
              <IconArrowLeft size={14} />
              {t('webLeadhood.hunt.back')}
            </Group>
          </Anchor>
          <Group gap="xs">
            <Title order={2}>{h.name}</Title>
            <StatusBadge status={h.status} />
          </Group>
          <Text size="sm" c="dimmed">
            {t('webLeadhood.hunt.rowSummary', { companies: h.companies, hot: h.hotCompanies, credits: h.hunt?.lastCredits ?? 0 })}
          </Text>
        </Stack>
        {!h.sample && <Group gap="xs">
          {!running && h.companies > 0 && (
            <Button variant="light" leftSection={<IconWriting size={16} />} loading={action.isPending && action.variables === 'write-openers'} onClick={() => action.mutate('write-openers')}>
              {t('webLeadhood.opener.write')}
            </Button>
          )}
          {running ? (
            <Button variant="light" color="caution" leftSection={<IconPlayerPause size={16} />} loading={action.isPending} onClick={() => action.mutate('pause')}>
              {t('webProspecting.action.pause')}
            </Button>
          ) : (
            <Button
              leftSection={h.status === 'draft' ? <IconPlayerPlay size={16} /> : <IconRefresh size={16} />}
              loading={action.isPending && action.variables === 'start'}
              onClick={() => void askConfirm(t('webLeadhood.hunt.rerunConfirm', { n: h.hunt?.creditBudget ?? 0 })).then((ok) => ok && action.mutate('start'))}
            >
              {h.status === 'draft' ? t('webProspecting.action.start') : t('webLeadhood.hunt.rerun')}
            </Button>
          )}
        </Group>}
      </Group>

      {h.sample && <Alert color="info" variant="light">{t('webLeadhood.hunt.demoNote')}</Alert>}

      {h.lastError && <Alert color="danger">{translateServerText(h.lastError)}</Alert>}
      {h.hunt?.summary && !running && (
        <Card withBorder radius="md" padding="md">
          <Text size="sm">{h.hunt.summary}</Text>
        </Card>
      )}

      <HuntLog huntId={id} running={running} />

      <Tabs value={tab} onChange={setTab} variant="pills" radius="md">
        <Tabs.List mb="md">
          <Tabs.Tab value="companies">{t('webLeadhood.tab.companies')}</Tabs.Tab>
          {!h.sample && <Tabs.Tab value="monitor" leftSection={<IconBell size={16} />}>{t('webLeadhood.tab.monitor')}</Tabs.Tab>}
          <Tabs.Tab value="usage">{t('webLeadhood.tab.usage')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="companies">
          <HuntCompanies huntId={id} running={running} readOnly={!!h.sample} />
        </Tabs.Panel>
        <Tabs.Panel value="monitor">
          <MonitorCard hunt={h} />
        </Tabs.Panel>
        <Tabs.Panel value="usage">{tab === 'usage' && <UsagePanel listId={id} />}</Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

/** A monitor re-runs the hunt on a schedule and alerts (in the app and by email) on new hot companies. */
function MonitorCard({ hunt }: { hunt: HuntRow }) {
  const { t } = useT();
  const qc = useQueryClient();
  const m = hunt.monitor;
  const [everyHours, setEveryHours] = useState<number>(m?.everyHours ?? 24);
  const [minScore, setMinScore] = useState<number>(m?.minScore ?? HOT_SCORE);
  const [enabled, setEnabled] = useState<boolean>(m?.enabled ?? true);
  useEffect(() => {
    if (m) {
      setEveryHours(m.everyHours);
      setMinScore(m.minScore);
      setEnabled(m.enabled);
    }
  }, [m?.everyHours, m?.minScore, m?.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = () => qc.invalidateQueries({ queryKey: ['hunt', hunt.id] });
  const onError = (err: unknown) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.failed')) });
  const save = useMutation({
    mutationFn: () => api.patch(`${BASE}/hunts/${hunt.id}/monitor`, { everyHours, minScore, enabled }),
    onSuccess: () => {
      done();
      notifications.show({ color: 'success', message: t('app.saved') });
    },
    onError,
  });
  const remove = useMutation({ mutationFn: () => api.delete(`${BASE}/hunts/${hunt.id}/monitor`), onSuccess: done, onError });
  const runNow = useMutation({ mutationFn: () => api.post(`${BASE}/hunts/${hunt.id}/monitor/run`), onSuccess: done, onError });

  return (
    <Card withBorder radius="md" padding="md" maw={720}>
      <Stack gap="sm">
        <Text fw={600}>{t('webLeadhood.monitor.title')}</Text>
        <Text size="sm" c="dimmed">{t('webLeadhood.monitor.help')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput label={t('webLeadhood.monitor.everyHours')} min={1} max={168} value={everyHours} onChange={(v) => setEveryHours(Number(v) || 24)} />
          <NumberInput label={t('webLeadhood.monitor.minScore')} description={t('webLeadhood.monitor.minScoreHelp')} min={1} max={100} value={minScore} onChange={(v) => setMinScore(Number(v) || HOT_SCORE)} />
        </SimpleGrid>
        <Switch label={t('webLeadhood.monitor.enabled')} checked={enabled} onChange={(e) => setEnabled(e.currentTarget.checked)} />
        {m && (
          <Text size="xs" c="dimmed">
            {t('webLeadhood.monitor.status', {
              last: m.lastRunAt ? new Date(m.lastRunAt).toLocaleString() : '—',
              next: new Date(m.nextRunAt).toLocaleString(),
              n: m.lastNewCount,
            })}
          </Text>
        )}
        <Group justify="flex-end" gap="xs">
          {m && (
            <>
              <Button variant="subtle" color="danger" loading={remove.isPending} onClick={() => void askConfirm(t('app.areYouSure'), { danger: true }).then((ok) => ok && remove.mutate())}>
                {t('webLeadhood.monitor.remove')}
              </Button>
              <Button variant="light" leftSection={<IconRefresh size={16} />} loading={runNow.isPending} disabled={hunt.status === 'building'} onClick={() => runNow.mutate()}>
                {t('webLeadhood.monitor.runNow')}
              </Button>
            </>
          )}
          <Button leftSection={<IconBell size={16} />} loading={save.isPending} onClick={() => save.mutate()}>
            {m ? t('app.save') : t('webLeadhood.monitor.create')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
