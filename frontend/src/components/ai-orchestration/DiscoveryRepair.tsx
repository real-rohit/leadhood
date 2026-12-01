'use client';

import { useState } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Collapse,
  Divider,
  Group,
  Loader,
  Modal,
  NumberInput,
  Progress,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import Link from 'next/link';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

const P = 'webDiscovery.repair';

type Counts = {
  liveProducts: number;
  textVectors: { current: number; oldFormat: number; otherModel: number; textChanged: number; missing: number };
  deadVectors: { vectors: number; products: number };
  colours: { blank: number; caseDuplicates: number };
  noPrice: number;
};

type Report = Counts & {
  format: string;
  model: string;
  cutover: boolean;
  colourClusters: { keep: string; others: { value: string; count: number }[]; count: number }[];
  blankColour: { id: string; name: string }[];
  noPriceItems: { id: string; name: string }[];
};

type Estimate = {
  toEmbed: number;
  liveProducts: number;
  byReason: Record<string, number>;
  estimatedTokens: number;
  estimatedUsd: number;
  deadVectorsToPurge: number;
  minutesAtDefaultRate: number;
  activeRunId: string | null;
};

type Run = {
  id: string;
  status: 'running' | 'stopping' | 'stopped' | 'stuck' | 'done' | 'failed';
  total: number;
  done: number;
  embedded: number;
  unchanged: number;
  failed: number;
  estimateUsd: number;
  spentUsd: number;
  perMinute: number;
  reportBefore: Counts | null;
  reportAfter: (Counts & { purgedVectors?: number }) | null;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
};

type ColourPreview = {
  keep?: string;
  from?: string[];
  changes: { id: string; name: string; before: string; after: string; synced: boolean }[];
  total: number;
};

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;
const usd = (n: number) => `$${(Number(n) || 0).toFixed(n < 0.01 ? 4 : 2)}`;
const ACTIVE = new Set(['running', 'stopping']);

/**
 * Search data repair (chat brain v3, D0): text-vector format, the resumable re-embed run with a cost
 * check first, dead vectors, colour spellings, and the lists of lots without colour or price.
 * Lives inside the Discovery health card. Owner / admin (the API refuses everyone else).
 */
export function DiscoveryRepair() {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const [estimateOpen, setEstimateOpen] = useState(false);
  const [perMinute, setPerMinute] = useState<number>(30);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [colourPreview, setColourPreview] = useState<ColourPreview | null>(null);
  const [showBlank, setShowBlank] = useState(false);
  const [showNoPrice, setShowNoPrice] = useState(false);

  const report = useQuery({
    queryKey: ['discovery-repair-report'],
    queryFn: () => api.get<Report>('/products/discovery/repair/report'),
  });
  const runs = useQuery({
    queryKey: ['discovery-repair-runs'],
    queryFn: () => api.get<{ runs: Run[] }>('/products/discovery/repair/reembed/runs?limit=1'),
    refetchInterval: (q) => {
      const latest = (q.state.data as { runs: Run[] } | undefined)?.runs?.[0];
      return latest && ACTIVE.has(latest.status) ? 5000 : false;
    },
  });
  const estimate = useQuery({
    queryKey: ['discovery-repair-estimate'],
    queryFn: () => api.get<Estimate>('/products/discovery/repair/reembed/estimate'),
    enabled: estimateOpen,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['discovery-repair-report'] });
    queryClient.invalidateQueries({ queryKey: ['discovery-repair-runs'] });
    queryClient.invalidateQueries({ queryKey: ['discovery-health'] });
  };
  const onError = (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) });

  const start = useMutation({
    mutationFn: () => api.post<any>('/products/discovery/repair/reembed/start', { confirm: true, perMinute }),
    onSuccess: () => {
      setEstimateOpen(false);
      notifications.show({ color: 'primary', message: t(`${P}.started`) });
      refresh();
    },
    onError,
  });
  const runAction = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'stop' | 'resume' }) =>
      api.post<any>(`/products/discovery/repair/reembed/runs/${id}/${action}`, {}),
    onSuccess: refresh,
    onError,
  });
  const purge = useMutation({
    mutationFn: () => api.post<{ vectors: number }>('/products/discovery/repair/purge-dead-vectors', { confirm: true }),
    onSuccess: (res) => {
      setPurgeOpen(false);
      notifications.show({ color: 'primary', message: t(`${P}.purged`, { n: res?.vectors ?? 0 }) });
      refresh();
    },
    onError,
  });
  const colours = useMutation({
    mutationFn: (body: { keep?: string; from?: string[]; confirm?: boolean }) =>
      api.post<any>('/products/discovery/repair/colours', body),
    onSuccess: (res, body) => {
      if (res?.preview) {
        setColourPreview({ keep: body.keep, from: body.from, changes: res.changes || [], total: res.total ?? 0 });
        return;
      }
      setColourPreview(null);
      notifications.show({ color: 'primary', message: t(`${P}.coloursFixed`, { n: res?.changed ?? 0 }) });
      refresh();
    },
    onError,
  });

  if (report.isLoading) {
    return (
      <Group gap="xs">
        <Loader size="xs" />
        <Text size="xs" c="dimmed">
          {t(`${P}.loading`)}
        </Text>
      </Group>
    );
  }
  if (report.isError || !report.data) {
    return (
      <Alert color="danger" title={t(`${P}.title`)}>
        <Group justify="space-between">
          <Text size="sm">{errorMessage(report.error, t('app.tryAgain'))}</Text>
          <Button size="compact-xs" variant="light" onClick={() => report.refetch()}>
            {t(`${P}.retry`)}
          </Button>
        </Group>
      </Alert>
    );
  }

  const r = report.data;
  const tv = r.textVectors;
  const needWork = tv.oldFormat + tv.otherModel + tv.textChanged + tv.missing;
  const latest = runs.data?.runs?.[0];
  const active = latest && ACTIVE.has(latest.status);
  const pct = latest && latest.total ? Math.round((latest.done / latest.total) * 100) : 0;

  return (
    <Stack gap="sm">
      <Divider label={t(`${P}.title`)} labelPosition="left" />

      {/* Text vectors and the re-embed run */}
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          <Text size="sm">
            {t(`${P}.textVectors`, { current: tv.current, total: r.liveProducts })}{' '}
            <Badge size="xs" variant="light" color={r.cutover ? 'success' : needWork ? 'warning' : 'gray'}>
              {r.cutover ? t(`${P}.cutoverOn`) : t(`${P}.cutoverOff`)}
            </Badge>
          </Text>
          {needWork > 0 && (
            <Text size="xs" c="dimmed">
              {t(`${P}.needWork`, {
                old: tv.oldFormat,
                model: tv.otherModel,
                changed: tv.textChanged,
                missing: tv.missing,
              })}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {t(`${P}.textVectorsHelp`)}
          </Text>
        </Stack>
        <Button
          size="compact-xs"
          variant={needWork ? 'filled' : 'light'}
          disabled={!!active}
          onClick={() => setEstimateOpen(true)}
        >
          {t(`${P}.checkCost`)}
        </Button>
      </Group>

      {latest && (
        <Stack gap={4}>
          <Group justify="space-between" wrap="nowrap">
            <Text size="xs">
              {t(`${P}.run.${latest.status}`)} · {t(`${P}.run.progress`, { done: latest.done, total: latest.total })} ·{' '}
              {t(`${P}.run.spent`, { spent: usd(latest.spentUsd), estimate: usd(latest.estimateUsd) })}
            </Text>
            {active ? (
              <Button
                size="compact-xs"
                variant="light"
                color="danger"
                loading={runAction.isPending}
                disabled={latest.status === 'stopping'}
                onClick={() => runAction.mutate({ id: latest.id, action: 'stop' })}
              >
                {t(`${P}.stop`)}
              </Button>
            ) : ['stopped', 'failed', 'stuck'].includes(latest.status) ? (
              <Button
                size="compact-xs"
                variant="light"
                loading={runAction.isPending}
                onClick={() => runAction.mutate({ id: latest.id, action: 'resume' })}
              >
                {t(`${P}.resume`)}
              </Button>
            ) : null}
          </Group>
          {latest.status !== 'done' && <Progress value={pct} size="sm" animated={!!active} />}
          {latest.lastError && (
            <Text size="xs" c="danger" lineClamp={2}>
              {latest.lastError}
            </Text>
          )}
          {latest.status === 'done' && latest.reportBefore && latest.reportAfter && (
            <Table fz="xs" withRowBorders={false} verticalSpacing={2}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th />
                  <Table.Th>{t(`${P}.before`)}</Table.Th>
                  <Table.Th>{t(`${P}.after`)}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                <Table.Tr>
                  <Table.Td>{t(`${P}.row.current`)}</Table.Td>
                  <Table.Td>{latest.reportBefore.textVectors.current}</Table.Td>
                  <Table.Td>{latest.reportAfter.textVectors.current}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>{t(`${P}.row.old`)}</Table.Td>
                  <Table.Td>{latest.reportBefore.textVectors.oldFormat}</Table.Td>
                  <Table.Td>{latest.reportAfter.textVectors.oldFormat}</Table.Td>
                </Table.Tr>
                <Table.Tr>
                  <Table.Td>{t(`${P}.row.dead`)}</Table.Td>
                  <Table.Td>{latest.reportBefore.deadVectors.vectors}</Table.Td>
                  <Table.Td>{latest.reportAfter.deadVectors.vectors}</Table.Td>
                </Table.Tr>
              </Table.Tbody>
            </Table>
          )}
        </Stack>
      )}

      {/* Dead vectors */}
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" style={{ flex: 1 }}>
          {r.deadVectors.vectors
            ? t(`${P}.dead`, { n: r.deadVectors.vectors, products: r.deadVectors.products })
            : t(`${P}.deadNone`)}
        </Text>
        {r.deadVectors.vectors > 0 && (
          <Button size="compact-xs" variant="light" onClick={() => setPurgeOpen(true)}>
            {t(`${P}.remove`)}
          </Button>
        )}
      </Group>

      {/* Colour spellings */}
      {r.colourClusters.length > 0 && (
        <Stack gap={4}>
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm" fw={500}>
              {t(`${P}.coloursTitle`, { n: r.colours.caseDuplicates })}
            </Text>
            <Button size="compact-xs" variant="light" loading={colours.isPending} onClick={() => colours.mutate({})}>
              {t(`${P}.previewAll`)}
            </Button>
          </Group>
          {r.colourClusters.slice(0, 10).map((c) => (
            <Group key={c.keep} justify="space-between" wrap="nowrap">
              <Text size="xs" style={{ flex: 1 }}>
                {c.others.map((o) => `${o.value} (${o.count})`).join(', ')} → <b>{c.keep}</b>
              </Text>
              <Button
                size="compact-xs"
                variant="subtle"
                loading={colours.isPending}
                onClick={() => colours.mutate({ keep: c.keep, from: c.others.map((o) => o.value) })}
              >
                {t(`${P}.preview`)}
              </Button>
            </Group>
          ))}
        </Stack>
      )}

      {/* Lots without colour / price */}
      <ItemList
        label={t(`${P}.blankColour`, { n: r.colours.blank })}
        items={r.blankColour}
        total={r.colours.blank}
        open={showBlank}
        onToggle={() => setShowBlank((v) => !v)}
        t={t}
      />
      <ItemList
        label={t(`${P}.noPrice`, { n: r.noPrice })}
        items={r.noPriceItems}
        total={r.noPrice}
        open={showNoPrice}
        onToggle={() => setShowNoPrice((v) => !v)}
        t={t}
      />

      <Modal opened={estimateOpen} onClose={() => setEstimateOpen(false)} title={t(`${P}.estimateTitle`)}>
        {estimate.isLoading ? (
          <Loader size="sm" />
        ) : estimate.isError || !estimate.data ? (
          <Alert color="danger">{errorMessage(estimate.error, t('app.tryAgain'))}</Alert>
        ) : estimate.data.toEmbed === 0 ? (
          <Stack gap="xs">
            <Text size="sm">{t(`${P}.estimateNothing`)}</Text>
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setEstimateOpen(false)}>
                {t('app.cancel')}
              </Button>
            </Group>
          </Stack>
        ) : (
          <Stack gap="xs">
            <Text size="sm">
              {t(`${P}.estimateBody`, {
                n: estimate.data.toEmbed,
                total: estimate.data.liveProducts,
                usd: usd(estimate.data.estimatedUsd),
                tokens: estimate.data.estimatedTokens,
              })}
            </Text>
            <Text size="xs" c="dimmed">
              {Object.entries(estimate.data.byReason)
                .map(([k, v]) => `${t(`${P}.reason.${k}`)}: ${v}`)
                .join(' · ')}
            </Text>
            {estimate.data.deadVectorsToPurge > 0 && (
              <Text size="xs" c="dimmed">
                {t(`${P}.estimatePurge`, { n: estimate.data.deadVectorsToPurge })}
              </Text>
            )}
            <NumberInput
              label={t(`${P}.rate`)}
              description={t(`${P}.rateHelp`, { minutes: Math.ceil(estimate.data.toEmbed / Math.max(1, perMinute)) })}
              min={1}
              max={120}
              value={perMinute}
              onChange={(v) => setPerMinute(Math.min(120, Math.max(1, Number(v) || 30)))}
            />
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setEstimateOpen(false)}>
                {t('app.cancel')}
              </Button>
              <Button loading={start.isPending} onClick={() => start.mutate()}>
                {t(`${P}.start`, { usd: usd(estimate.data.estimatedUsd) })}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal opened={purgeOpen} onClose={() => setPurgeOpen(false)} title={t(`${P}.purgeTitle`)}>
        <Stack gap="xs">
          <Text size="sm">{t(`${P}.purgeBody`, { n: r.deadVectors.vectors, products: r.deadVectors.products })}</Text>
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setPurgeOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button color="danger" loading={purge.isPending} onClick={() => purge.mutate()}>
              {t(`${P}.remove`)}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={!!colourPreview} onClose={() => setColourPreview(null)} title={t(`${P}.colourPreviewTitle`)} size="lg">
        <Stack gap="xs">
          {(colourPreview?.changes || []).length === 0 ? (
            <Text size="sm">{t(`${P}.colourNothing`)}</Text>
          ) : (
            <>
              <Text size="xs" c="dimmed">
                {t(`${P}.colourPreviewHelp`)}
              </Text>
              {(colourPreview?.changes || []).slice(0, 40).map((c) => (
                <Text key={c.id} size="xs">
                  {c.name.split(' (')[0]}: {c.before} → <b>{c.after}</b>
                  {c.synced ? ` · ${t(`${P}.fromFeed`)}` : ''}
                </Text>
              ))}
            </>
          )}
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setColourPreview(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              disabled={!colourPreview?.changes.length}
              loading={colours.isPending}
              onClick={() =>
                colourPreview && colours.mutate({ keep: colourPreview.keep, from: colourPreview.from, confirm: true })
              }
            >
              {t(`${P}.colourConfirm`, { n: colourPreview?.total ?? 0 })}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function ItemList({
  label,
  items,
  total,
  open,
  onToggle,
  t,
}: {
  label: string;
  items: { id: string; name: string }[];
  total: number;
  open: boolean;
  onToggle: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  if (!total) return null;
  return (
    <Stack gap={2}>
      <Group justify="space-between" wrap="nowrap">
        <Text size="sm" style={{ flex: 1 }}>
          {label}
        </Text>
        <Group gap="xs" wrap="nowrap">
          <Anchor component="button" type="button" size="xs" onClick={onToggle}>
            {open ? t(`${P}.hideList`) : t(`${P}.showList`)}
          </Anchor>
          <Anchor component={Link} href="/dashboard/products" size="xs">
            {t(`${P}.openProducts`)}
          </Anchor>
        </Group>
      </Group>
      <Collapse expanded={open}>
        <Text size="xs" c="dimmed">
          {items.map((i) => i.name.split(' (')[0]).join(', ')}
          {total > items.length ? ` ${t(`${P}.andMore`, { n: total - items.length })}` : ''}
        </Text>
      </Collapse>
    </Stack>
  );
}
