'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Card, Group, Stack, Switch, Table, Text } from '@mantine/core';
import { IconArrowBackUp, IconChartLine, IconFlask, IconWand } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';

const P = 'webDiscovery';

type Overall = { labelled: number; right: number; rightPct: number | null };
type Accuracy = {
  photo: { labelled: number; top1: number; top3: number; top1Pct: number | null; top3Pct: number | null };
  text: { labelled: number; right: number; wrong: number; rightPct: number | null };
  overall: Overall;
};
type Replay = {
  change: { before: Accuracy; after: Accuracy; broke: string[]; fixed: string[]; worse: boolean };
  aiCheckSkipped: number;
  aiCheckCostUsd: number;
  labelled: number;
};
type Suggestion = {
  enough: boolean;
  labelled: number;
  needed?: number;
  message?: string;
  current?: Accuracy;
  best: { patch: Record<string, unknown>; accuracy: Accuracy } | null;
};
type Version = {
  id: string;
  createdAt: string;
  source: string;
  note: string | null;
  changed: { key: string; before: unknown; after: unknown }[];
  replay: { before?: Overall; after?: Overall } | null;
};
type Week = { weekStart: string; searches: number; zeroResultPct: number | null; labelled: number; rightPct: number | null };
type Measure = {
  base: { queries: number; top1Pct: number | null; top3Pct: number | null; sameLotTop1Pct: number | null };
  patches: { top1Pct: number | null; top3Pct: number | null } | null;
  patchesHelp: 'yes' | 'same' | 'no' | null;
  note: string | null;
};

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
const short = (v: unknown) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return !s ? '—' : s.length > 40 ? `${s.slice(0, 40)}…` : s;
};

/**
 * Safe self-tuning: re-test every checked search, "Suggest better settings" (applied only on a
 * yes), every save as a version with undo, the weekly trend and the photo-search measurement.
 * `canEdit` = owner / admin (managers see the numbers only).
 */
export function DiscoveryTuning({ canEdit, onApplied }: { canEdit: boolean; onApplied: () => void }) {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const { cost: creditCost } = useCreditText();
  const [aiCheck, setAiCheck] = useState(false);

  const trend = useQuery({
    queryKey: ['discovery-trend'],
    queryFn: () => api.get<{ weeks: Week[]; drops: { metric: string; now: number; before: number }[] }>('/products/discovery/trend'),
  });
  const versions = useQuery({
    queryKey: ['discovery-versions'],
    enabled: canEdit,
    queryFn: () => api.get<Version[]>('/products/discovery/versions'),
  });

  const retest = useMutation({
    mutationFn: () => api.post<Replay>('/products/discovery/retest', { aiCheck }),
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });
  const suggest = useMutation({
    mutationFn: () => api.post<Suggestion>('/products/discovery/suggest-settings', {}),
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });
  const apply = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      api.post<{ saved: boolean; warning?: string }>('/products/discovery/settings', { patch, source: 'suggest' }),
    onSuccess: (res) => {
      if (!res.saved) {
        notifications.show({ color: 'warning', message: res.warning || t(`${P}.tuning.notApplied`) });
        return;
      }
      suggest.reset();
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      queryClient.invalidateQueries({ queryKey: ['discovery-versions'] });
      onApplied();
      notifications.show({ color: 'primary', message: t(`${P}.tuning.applied`) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api.post(`/products/discovery/versions/${id}/undo`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['org-settings'] });
      queryClient.invalidateQueries({ queryKey: ['discovery-versions'] });
      onApplied();
      notifications.show({ color: 'primary', message: t(`${P}.versions.undone`) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });
  const measure = useMutation({
    mutationFn: () => api.post<Measure>('/products/discovery/measure-photos', {}),
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });

  const r = retest.data;
  const s = suggest.data;
  const m = measure.data;

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="md">
        <div>
          <Text fw={600}>{t(`${P}.tuning.title`)}</Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.tuning.help`)}
          </Text>
        </div>

        <Group wrap="wrap">
          <Button variant="light" leftSection={<IconFlask size={16} />} loading={retest.isPending} onClick={() => retest.mutate()}>
            {t(`${P}.tuning.retest`)}
          </Button>
          <Switch
            label={t(`${P}.tuning.withAiCheck`)}
            checked={aiCheck}
            onChange={(e) => setAiCheck(e.currentTarget.checked)}
          />
          <Button variant="light" leftSection={<IconWand size={16} />} loading={suggest.isPending} onClick={() => suggest.mutate()}>
            {t(`${P}.tuning.suggest`)}
          </Button>
        </Group>

        {r && (
          <Alert color={r.change.worse ? 'warning' : 'primary'} title={t(`${P}.tuning.retestTitle`, { n: r.labelled })}>
            <Stack gap={4}>
              <Text size="sm">
                {t(`${P}.tuning.beforeAfter`, {
                  before: pct(r.change.before.overall.rightPct),
                  after: pct(r.change.after.overall.rightPct),
                })}
              </Text>
              <Text size="xs">
                {t(`${P}.tuning.detail`, {
                  photoBefore: pct(r.change.before.photo.top1Pct),
                  photoAfter: pct(r.change.after.photo.top1Pct),
                  textBefore: pct(r.change.before.text.rightPct),
                  textAfter: pct(r.change.after.text.rightPct),
                  fixed: r.change.fixed.length,
                  broke: r.change.broke.length,
                })}
              </Text>
              {r.aiCheckSkipped > 0 && (
                <Text size="xs" c="dimmed">
                  {t(`${P}.tuning.aiSkipped`, { n: r.aiCheckSkipped, cost: creditCost(r.aiCheckCostUsd) })}
                </Text>
              )}
            </Stack>
          </Alert>
        )}

        {s && !s.enough && <Alert color="warning">{t(`${P}.tuning.needMore`, { n: s.labelled, needed: s.needed ?? 10 })}</Alert>}
        {s?.enough && !s.best && <Alert color="primary">{t(`${P}.tuning.alreadyBest`)}</Alert>}
        {s?.best && (
          <Alert color="primary" title={t(`${P}.tuning.suggestTitle`)}>
            <Stack gap="xs">
              <Text size="sm">
                {t(`${P}.tuning.suggestNumbers`, {
                  now: pct(s.current?.overall.rightPct),
                  next: pct(s.best.accuracy.overall.rightPct),
                  n: s.labelled,
                })}
              </Text>
              {Object.entries(s.best.patch).map(([k, v]) => (
                <Text key={k} size="xs">
                  {t(`${P}.${k}`)}: {short(v)}
                </Text>
              ))}
              {canEdit ? (
                <Group>
                  <Button size="xs" loading={apply.isPending} onClick={() => apply.mutate(s.best!.patch)}>
                    {t(`${P}.tuning.apply`)}
                  </Button>
                  <Button size="xs" variant="subtle" onClick={() => suggest.reset()}>
                    {t(`${P}.tuning.dismiss`)}
                  </Button>
                </Group>
              ) : (
                <Text size="xs" c="dimmed">
                  {t(`${P}.tuning.askOwner`)}
                </Text>
              )}
            </Stack>
          </Alert>
        )}

        <Stack gap={4}>
          <Group gap={6}>
            <IconChartLine size={16} />
            <Text size="sm" fw={500}>
              {t(`${P}.trend.title`)}
            </Text>
          </Group>
          {(trend.data?.drops || []).map((d) => (
            <Alert key={d.metric} color="warning" p="xs">
              {t(`${P}.trend.drop.${d.metric}`, { now: d.now, before: d.before })}
            </Alert>
          ))}
          {(trend.data?.weeks || []).length === 0 ? (
            <Text size="xs" c="dimmed">
              {t(`${P}.trend.empty`)}
            </Text>
          ) : (
            <Table.ScrollContainer minWidth={420}>
              <Table verticalSpacing={4} fz="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t(`${P}.trend.week`)}</Table.Th>
                    <Table.Th>{t(`${P}.trend.searches`)}</Table.Th>
                    <Table.Th>{t(`${P}.trend.zero`)}</Table.Th>
                    <Table.Th>{t(`${P}.trend.checked`)}</Table.Th>
                    <Table.Th>{t(`${P}.trend.right`)}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(trend.data?.weeks || []).map((w) => (
                    <Table.Tr key={w.weekStart}>
                      <Table.Td>{w.weekStart}</Table.Td>
                      <Table.Td>{w.searches}</Table.Td>
                      <Table.Td>{pct(w.zeroResultPct)}</Table.Td>
                      <Table.Td>{w.labelled}</Table.Td>
                      <Table.Td>{pct(w.rightPct)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </Stack>

        {canEdit && (
          <Stack gap={4}>
            <Group justify="space-between">
              <Text size="sm" fw={500}>
                {t(`${P}.measure.title`)}
              </Text>
              <Button size="compact-xs" variant="light" loading={measure.isPending} onClick={() => measure.mutate()}>
                {t(`${P}.measure.run`)}
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              {t(`${P}.measure.help`)}
            </Text>
            {m && (
              <Text size="xs">
                {t(`${P}.measure.result`, {
                  n: m.base.queries,
                  top1: pct(m.base.top1Pct),
                  top3: pct(m.base.top3Pct),
                  lot: pct(m.base.sameLotTop1Pct),
                })}
                {m.patches
                  ? ` ${t(`${P}.measure.patches`, { top1: pct(m.patches.top1Pct), top3: pct(m.patches.top3Pct) })} ${t(`${P}.measure.help.${m.patchesHelp}`)}`
                  : ` ${t(`${P}.measure.noPatches`)}`}
              </Text>
            )}
          </Stack>
        )}

        {canEdit && (versions.data || []).length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t(`${P}.versions.title`)}
            </Text>
            {(versions.data || []).slice(0, 8).map((v) => (
              <Group key={v.id} justify="space-between" wrap="nowrap" align="flex-start">
                <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                  <Group gap={6}>
                    <Text size="xs">{new Date(v.createdAt).toLocaleString()}</Text>
                    <Badge size="xs" variant="light">
                      {t(`${P}.versions.source.${v.source}`)}
                    </Badge>
                    {v.replay?.before && v.replay?.after && (
                      <Text size="xs" c="dimmed">
                        {pct(v.replay.before.rightPct)} → {pct(v.replay.after.rightPct)}
                      </Text>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" lineClamp={2}>
                    {v.changed.map((c) => `${t(`${P}.${c.key}`)}: ${short(c.before)} → ${short(c.after)}`).join(' · ') || v.note || '—'}
                  </Text>
                </Stack>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  leftSection={<IconArrowBackUp size={12} />}
                  loading={undo.isPending && undo.variables === v.id}
                  onClick={() => undo.mutate(v.id)}
                >
                  {t(`${P}.versions.undo`)}
                </Button>
              </Group>
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
