'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

interface Settings {
  scheduleOn: boolean;
  quietHours: { from: string; to: string };
  pagesPerSitePerDay: number;
}

interface Schedule {
  id: string;
  name: string;
  kind: 'list' | 'detail' | 'lookup';
  recipeKey: string | null;
  recipeLabel: string | null;
  datasetKey: string | null;
  urls: string[];
  maxPages: number;
  via: 'browser' | 'server';
  every: 'daily' | 'weekdays' | 'hours';
  atTime: string;
  everyHours: number | null;
  active: boolean;
  userId: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: string | null;
  broken: boolean;
}

interface Run {
  id: string;
  scheduleId: string;
  scheduleName: string;
  status: string;
  trigger: string;
  pages: number;
  added: number;
  alreadySaved: number;
  detailMerged: number;
  emptyColumns: string[];
  repair: { tried?: boolean; fixed?: boolean } | null;
  error: string | null;
  createdAt: string;
}

type Draft = Omit<Schedule, 'id' | 'recipeLabel' | 'nextRunAt' | 'lastRunAt' | 'lastStatus' | 'broken'> & { id?: string };

const EMPTY: Draft = {
  name: '',
  kind: 'list',
  recipeKey: null,
  datasetKey: null,
  urls: [],
  maxPages: 5,
  via: 'browser',
  every: 'daily',
  atTime: '06:00',
  everyHours: 6,
  active: true,
  userId: null,
};

const STATUS_COLOR: Record<string, string> = {
  done: 'success',
  broken: 'danger',
  failed: 'danger',
  missed: 'warning',
  skipped: 'warning',
  waiting_device: 'neutral',
  queued: 'neutral',
  running: 'neutral',
};

const when = (d: string | null) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** Capture schedules: saved recipes read again on a timetable into data sets (never into leads). */
export function CaptureSchedulesCard({ canChangeSettings }: { canChangeSettings: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['capture-schedules'], queryFn: () => api.get<{ settings: Settings; items: Schedule[] }>('/capture/schedules') });
  const runsQ = useQuery({ queryKey: ['capture-schedule-runs'], queryFn: () => api.get<{ items: Run[] }>('/capture/schedules/runs?limit=20') });
  const sourcesQ = useQuery({
    queryKey: ['capture-sources'],
    queryFn: () => api.get<{ items: Array<{ key: string; label: string; recipe: { list?: unknown; detail?: unknown } }> }>('/capture/sources'),
  });
  const datasetsQ = useQuery({ queryKey: ['capture-datasets'], queryFn: () => api.get<{ items: Array<{ key: string; label: string }> }>('/capture/datasets') });
  const membersQ = useQuery({ queryKey: ['organization-members', 'capture-schedules'], queryFn: () => api.get<Array<{ id: string; userId?: string; name?: string }>>('/organizations/members') });

  const [draft, setDraft] = useState<Draft | null>(null);
  const [urlsText, setUrlsText] = useState('');
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    if (q.data?.settings) setSettings(q.data.settings);
  }, [q.data?.settings]);

  const fail = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['capture-schedules'] });
    qc.invalidateQueries({ queryKey: ['capture-schedule-runs'] });
    qc.invalidateQueries({ queryKey: ['capture-datasets'] });
  };

  const saveSettings = useMutation({
    mutationFn: (patch: Partial<Settings>) => api.patch<Settings>('/capture/schedules/settings', patch),
    onSuccess: (s) => {
      setSettings(s);
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureSchedules.settings.saved') });
    },
    onError: fail,
  });
  const save = useMutation({
    mutationFn: (d: Draft) => {
      const { id, ...body } = d;
      const payload = { ...body, urls: urlsText.split('\n').map((u) => u.trim()).filter(Boolean), everyHours: body.every === 'hours' ? body.everyHours : null };
      if (payload.kind !== 'list') payload.urls = [];
      return id ? api.patch(`/capture/schedules/${id}`, payload) : api.post('/capture/schedules', payload);
    },
    onSuccess: () => {
      setDraft(null);
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureSchedules.saved') });
    },
    onError: fail,
  });
  const runNow = useMutation({
    mutationFn: (id: string) => api.post(`/capture/schedules/${id}/run`),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'primary', message: t('webCaptureSchedules.started') });
    },
    onError: fail,
  });
  const pause = useMutation({
    mutationFn: (s: Schedule) => api.post(`/capture/schedules/${s.id}/pause`, { paused: s.active }),
    onSuccess: refresh,
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/capture/schedules/${id}`),
    onSuccess: refresh,
    onError: fail,
  });

  const open = (s?: Schedule) => {
    setDraft(s ? { ...s, everyHours: s.everyHours ?? 6 } : { ...EMPTY });
    setUrlsText((s?.urls ?? []).join('\n'));
  };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  const items = q.data?.items ?? [];
  const runs = runsQ.data?.items ?? [];
  const sources = (sourcesQ.data?.items ?? []).filter((s) => (draft?.kind === 'detail' ? !!s.recipe?.detail : !!s.recipe?.list));
  const timing = (s: Pick<Schedule, 'every' | 'atTime' | 'everyHours'>) =>
    s.every === 'hours' ? t('webCaptureSchedules.every.hours', { n: s.everyHours ?? 0 }) : t(`webCaptureSchedules.every.${s.every}` as AppKey, { time: s.atTime });
  const status = (st: string) => t(`webCaptureSchedules.status.${st}` as AppKey);

  return (
    <Card withBorder radius="md" p="lg">
      <Group justify="space-between" align="flex-start" mb="xs">
        <div>
          <Title order={4}>{t('webCaptureSchedules.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webCaptureSchedules.intro')}
          </Text>
        </div>
        <Button onClick={() => open()}>{t('webCaptureSchedules.add')}</Button>
      </Group>

      {settings && (
        <Card withBorder radius="sm" p="sm" mb="sm">
          <Text fw={600} size="sm" mb={6}>
            {t('webCaptureSchedules.settings.title')}
          </Text>
          <Group align="flex-end" gap="md" wrap="wrap">
            <Switch
              label={t('webCaptureSchedules.settings.on')}
              description={t('webCaptureSchedules.settings.onHelp')}
              checked={settings.scheduleOn}
              disabled={!canChangeSettings || saveSettings.isPending}
              onChange={(e) => saveSettings.mutate({ scheduleOn: e.currentTarget.checked })}
            />
            <TextInput
              label={t('webCaptureSchedules.settings.quietFrom')}
              type="time"
              w={130}
              value={settings.quietHours.from}
              disabled={!canChangeSettings}
              onChange={(e) => setSettings({ ...settings, quietHours: { ...settings.quietHours, from: e.currentTarget.value } })}
              onBlur={() => q.data && settings.quietHours.from !== q.data.settings.quietHours.from && saveSettings.mutate({ quietHours: settings.quietHours })}
            />
            <TextInput
              label={t('webCaptureSchedules.settings.quietTo')}
              type="time"
              w={130}
              value={settings.quietHours.to}
              disabled={!canChangeSettings}
              onChange={(e) => setSettings({ ...settings, quietHours: { ...settings.quietHours, to: e.currentTarget.value } })}
              onBlur={() => q.data && settings.quietHours.to !== q.data.settings.quietHours.to && saveSettings.mutate({ quietHours: settings.quietHours })}
            />
            <NumberInput
              label={t('webCaptureSchedules.settings.pages')}
              w={190}
              min={1}
              max={500}
              value={settings.pagesPerSitePerDay}
              disabled={!canChangeSettings}
              onChange={(v) => setSettings({ ...settings, pagesPerSitePerDay: Number(v) || 1 })}
              onBlur={() => q.data && settings.pagesPerSitePerDay !== q.data.settings.pagesPerSitePerDay && saveSettings.mutate({ pagesPerSitePerDay: settings.pagesPerSitePerDay })}
            />
          </Group>
          <Text size="xs" c="dimmed" mt={4}>
            {t('webCaptureSchedules.settings.quietHelp')} {t('webCaptureSchedules.settings.pagesHelp')}
          </Text>
        </Card>
      )}

      {settings && !settings.scheduleOn && items.length > 0 && (
        <Alert color="warning" mb="sm">
          {t('webCaptureSchedules.offNote')}
        </Alert>
      )}

      {items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCaptureSchedules.none')}
        </Text>
      ) : (
        <ScrollArea>
          <Table striped verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webCaptureSchedules.col.name')}</Table.Th>
                <Table.Th>{t('webCaptureSchedules.col.reads')}</Table.Th>
                <Table.Th>{t('webCaptureSchedules.col.when')}</Table.Th>
                <Table.Th>{t('webCaptureSchedules.col.last')}</Table.Th>
                <Table.Th>{t('webCaptureSchedules.col.next')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((s) => (
                <Table.Tr key={s.id}>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {s.name}
                    </Text>
                    {!s.active && <Badge color="gray">{t('webCaptureSchedules.paused')}</Badge>}
                    {s.broken && <Badge color="danger">{t('webCaptureSchedules.broken')}</Badge>}
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{t(`webCaptureSchedules.kind.${s.kind}` as AppKey)}</Text>
                    <Text size="xs" c="dimmed">
                      {[s.recipeLabel || s.recipeKey, s.datasetKey && `→ ${s.datasetKey}`].filter(Boolean).join(' ')}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{timing(s)}</Text>
                    <Text size="xs" c="dimmed">
                      {t(`webCaptureSchedules.f.via.${s.via}` as AppKey)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {s.lastStatus ? (
                      <Badge color={STATUS_COLOR[s.lastStatus] ?? 'neutral'}>{status(s.lastStatus)}</Badge>
                    ) : (
                      <Text size="xs" c="dimmed">
                        {t('webCaptureSchedules.never')}
                      </Text>
                    )}
                    <Text size="xs" c="dimmed">
                      {when(s.lastRunAt)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{s.active ? when(s.nextRunAt) : '—'}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      <Button size="xs" variant="light" loading={runNow.isPending && runNow.variables === s.id} onClick={() => runNow.mutate(s.id)}>
                        {t('webCaptureSchedules.runNow')}
                      </Button>
                      <Button size="xs" variant="subtle" onClick={() => pause.mutate(s)}>
                        {s.active ? t('webCaptureSchedules.pause') : t('webCaptureSchedules.resume')}
                      </Button>
                      <Button size="xs" variant="subtle" onClick={() => open(s)}>
                        {t('webCaptureSchedules.edit')}
                      </Button>
                      <Button
                        size="xs"
                        variant="subtle"
                        color="danger"
                        onClick={() => void askConfirm(t('webCaptureSchedules.deleteConfirm', { name: s.name }), { danger: true }).then((ok) => ok && remove.mutate(s.id))}
                      >
                        {t('webCaptureSchedules.delete')}
                      </Button>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}

      <Title order={5} mt="md" mb={4}>
        {t('webCaptureSchedules.runs.title')}
      </Title>
      {runs.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webCaptureSchedules.runs.none')}
        </Text>
      ) : (
        <Stack gap={6}>
          {runs.map((r) => (
            <Group key={r.id} gap="xs" wrap="wrap">
              <Badge color={STATUS_COLOR[r.status] ?? 'neutral'}>{status(r.status)}</Badge>
              <Text size="sm" fw={600}>
                {r.scheduleName}
              </Text>
              <Text size="xs" c="dimmed">
                {when(r.createdAt)}
              </Text>
              {r.pages > 0 && <Text size="xs">{t('webCaptureSchedules.runs.pages', { n: r.pages })}</Text>}
              {(r.added > 0 || r.alreadySaved > 0) && <Text size="xs">{t('webCaptureSchedules.lastRows', { added: r.added, already: r.alreadySaved })}</Text>}
              {r.detailMerged > 0 && <Text size="xs">{t('webCaptureSchedules.runs.detail', { n: r.detailMerged })}</Text>}
              {r.emptyColumns.length > 0 && (
                <Text size="xs" c="dimmed">
                  {t('webCaptureSchedules.runs.empty', { cols: r.emptyColumns.join(', ') })}
                </Text>
              )}
              {r.repair?.tried && (
                <Text size="xs" c={r.repair.fixed ? undefined : 'dimmed'}>
                  {r.repair.fixed ? t('webCaptureSchedules.runs.repairFixed') : t('webCaptureSchedules.runs.repairFailed')}
                </Text>
              )}
              {r.error && (
                <Text size="xs" c="dimmed">
                  {r.error.slice(0, 160)}
                </Text>
              )}
            </Group>
          ))}
        </Stack>
      )}

      <Modal opened={!!draft} onClose={() => setDraft(null)} title={draft?.id ? t('webCaptureSchedules.edit') : t('webCaptureSchedules.add')} size="lg">
        {draft && (
          <Stack gap="sm">
            <TextInput label={t('webCaptureSchedules.f.name')} value={draft.name} maxLength={80} onChange={(e) => set('name', e.currentTarget.value)} />
            <Select
              label={t('webCaptureSchedules.f.kind')}
              value={draft.kind}
              allowDeselect={false}
              data={(['list', 'detail', 'lookup'] as const).map((k) => ({ value: k, label: t(`webCaptureSchedules.kind.${k}` as AppKey) }))}
              onChange={(v) => v && set('kind', v as Draft['kind'])}
            />
            {draft.kind !== 'lookup' && (
              <Select
                label={t('webCaptureSchedules.f.recipe')}
                value={draft.recipeKey}
                data={sources.map((s) => ({ value: s.key, label: s.label }))}
                onChange={(v) => set('recipeKey', v)}
                searchable
              />
            )}
            <Select
              label={t('webCaptureSchedules.f.dataset')}
              description={draft.kind === 'list' ? t('webCaptureSchedules.f.datasetHelp') : undefined}
              value={draft.datasetKey}
              data={(datasetsQ.data?.items ?? []).map((d) => ({ value: d.key, label: d.label }))}
              onChange={(v) => set('datasetKey', v)}
              clearable
              searchable
            />
            {draft.kind === 'list' && (
              <>
                <Textarea label={t('webCaptureSchedules.f.urls')} autosize minRows={2} maxRows={8} value={urlsText} onChange={(e) => setUrlsText(e.currentTarget.value)} />
                <NumberInput label={t('webCaptureSchedules.f.maxPages')} min={1} max={20} value={draft.maxPages} onChange={(v) => set('maxPages', Number(v) || 1)} />
              </>
            )}
            <Group grow align="flex-end">
              <Select
                label={t('webCaptureSchedules.f.every')}
                value={draft.every}
                allowDeselect={false}
                data={(['daily', 'weekdays', 'hours'] as const).map((k) => ({ value: k, label: t(`webCaptureSchedules.f.every.${k}` as AppKey) }))}
                onChange={(v) => v && set('every', v as Draft['every'])}
              />
              {draft.every === 'hours' ? (
                <NumberInput label={t('webCaptureSchedules.f.everyHours')} min={1} max={24} value={draft.everyHours ?? 6} onChange={(v) => set('everyHours', Number(v) || 1)} />
              ) : (
                <TextInput label={t('webCaptureSchedules.f.atTime')} type="time" value={draft.atTime} onChange={(e) => set('atTime', e.currentTarget.value)} />
              )}
            </Group>
            <Select
              label={t('webCaptureSchedules.f.via')}
              description={t('webCaptureSchedules.f.viaHelp')}
              value={draft.via}
              allowDeselect={false}
              data={(draft.kind === 'lookup' ? (['browser'] as const) : (['browser', 'server'] as const)).map((k) => ({ value: k, label: t(`webCaptureSchedules.f.via.${k}` as AppKey) }))}
              onChange={(v) => v && set('via', v as Draft['via'])}
            />
            {draft.via === 'browser' && (
              <Select
                label={t('webCaptureSchedules.f.runner')}
                value={draft.userId}
                data={(membersQ.data ?? []).map((m) => ({ value: m.userId ?? m.id, label: m.name || m.userId || m.id }))}
                onChange={(v) => set('userId', v)}
                searchable
              />
            )}
            <Switch label={t('webCaptureSchedules.f.active')} checked={draft.active} onChange={(e) => set('active', e.currentTarget.checked)} />
            <Group justify="flex-end">
              <Button loading={save.isPending} onClick={() => save.mutate(draft)}>
                {t('webCaptureSchedules.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}
