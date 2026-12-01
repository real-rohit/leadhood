'use client';

import React, { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Drawer,
  Group,
  Loader,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconInfoCircle, IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  DISCOVERY_EVAL_QUERY_KEY,
  DISCOVERY_FAMILIES,
  DiscoveryEvalService,
  PHOTO_KINDS,
  type DiscoveryEstimate,
  type DiscoveryOverview,
  type DiscoveryRun,
  type DiscoveryRunStatus,
  type RateBlock,
  type StartDiscoveryBody,
} from '@/services/discovery-eval.service';

type T = ReturnType<typeof useT>['t'];

const STATUS_COLOR: Record<DiscoveryRunStatus, string> = {
  queued: 'neutral',
  running: 'info',
  done: 'success',
  stopped_budget: 'warning',
  cancelled: 'neutral',
  failed: 'danger',
};

const usd = (n: number | null | undefined) => (n == null ? '–' : `$${n.toFixed(n < 1 ? 3 : 2)}`);
const pct = (n: number | null | undefined) => (n == null ? '–' : `${n.toFixed(0)}%`);
const scoreColor = (s: number | null | undefined) => (s == null ? 'neutral' : s >= 70 ? 'success' : s >= 50 ? 'warning' : 'danger');
/** Lower is better (wrong substitutions, violations). */
const badColor = (s: number | null | undefined) => (s == null ? 'neutral' : s <= 5 ? 'success' : s <= 20 ? 'warning' : 'danger');

const famLabel = (t: T, f: string) =>
  (DISCOVERY_FAMILIES as readonly string[]).includes(f) ? t(`webAiSearchTests.family.${f}` as 'webAiSearchTests.family.named') : f;
const kindLabel = (t: T, k: string) =>
  (PHOTO_KINDS as readonly string[]).includes(k) ? t(`webAiSearchTests.photoKind.${k}` as 'webAiSearchTests.photoKind.not_stone') : k;
const engineLabel = (t: T, id: string, fallback: string) => (id === 'today' ? t('webAiSearchTests.engine.today') : fallback);

/**
 * AI test results → Product search tests. The product search scored on the discovery test set:
 * real customer requests (text, photo, voice) with the right answer labelled against the catalog.
 * Scores are plain code (no model grades them). Owner / admin can start a run after seeing its cost.
 */
export default function ProductSearchTests() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [openRun, setOpenRun] = useState<string | null>(null);

  const overview = useQuery({ queryKey: [...DISCOVERY_EVAL_QUERY_KEY, 'overview'], queryFn: DiscoveryEvalService.overview, staleTime: 300_000 });
  const runs = useQuery({
    queryKey: [...DISCOVERY_EVAL_QUERY_KEY, 'runs'],
    queryFn: DiscoveryEvalService.runs,
    refetchInterval: (q) => ((q.state.data as DiscoveryRun[] | undefined)?.some((r) => r.status === 'running') ? 5000 : false),
  });

  if (overview.isLoading || runs.isLoading) {
    return (
      <Group gap="sm" p="md">
        <Loader size="sm" />
        <Text c="dimmed">{t('webAiSearchTests.loading')}</Text>
      </Group>
    );
  }
  if (overview.isError || runs.isError || !overview.data) {
    const err = overview.error || runs.error;
    return (
      <Alert color="danger" variant="light" title={t('webAiSearchTests.loadError')} m="md">
        <Stack gap="xs">
          <Text size="sm">{err ? readableApiErrorMessage(err) : ''}</Text>
          <Button size="xs" variant="light" w="fit-content" onClick={() => { overview.refetch(); runs.refetch(); }}>
            {t('webAiTests.page.retry')}
          </Button>
        </Stack>
      </Alert>
    );
  }

  const ov = overview.data;
  const list = runs.data ?? [];
  const conf = ov.golden.byConfidence;

  return (
    <Stack gap="lg">
      <Text size="sm" c="dimmed" maw={760}>
        {t('webAiSearchTests.intro')}
      </Text>

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
            <div>
              <Group gap={6}>
                <IconSearch size={16} />
                <Text fw={600}>{t('webAiSearchTests.set.title', { version: ov.golden.version })}</Text>
              </Group>
              <Text size="sm" c="dimmed">
                {t('webAiSearchTests.set.summary', {
                  n: ov.golden.cases,
                  photo: ov.golden.byModality.photo ?? 0,
                  voice: ov.golden.byModality.voice ?? 0,
                  lots: ov.golden.catalogLots,
                })}
              </Text>
            </div>
            <Group gap={6} wrap="wrap" maw={640}>
              {DISCOVERY_FAMILIES.filter((f) => ov.golden.byFamily[f]).map((f) => (
                <Badge key={f} variant="light" color="neutral" tt="none">
                  {famLabel(t, f)} · {ov.golden.byFamily[f]}
                </Badge>
              ))}
            </Group>
          </Group>
          <Text size="xs" c="dimmed">
            {t('webAiSearchTests.set.labels', {
              high: conf.high ?? 0,
              medium: conf.medium ?? 0,
              low: conf.low ?? 0,
              checked: ov.golden.verifiedByPerson,
            })}
          </Text>
        </Stack>
      </Card>

      {ov.canRun ? (
        <StartPanel ov={ov} onStarted={() => queryClient.invalidateQueries({ queryKey: DISCOVERY_EVAL_QUERY_KEY })} />
      ) : (
        <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />}>
          {t('webAiSearchTests.readOnly')}
        </Alert>
      )}

      <Stack gap="xs">
        <Text fw={600}>{t('webAiTests.runs.title')}</Text>
        {list.length === 0 ? (
          <Card withBorder radius="md" p="lg">
            <Text c="dimmed" size="sm">
              {t('webAiSearchTests.runs.empty')}
            </Text>
          </Card>
        ) : (
          <Card withBorder radius="md" p={0}>
            <Table.ScrollContainer minWidth={760}>
              <Table highlightOnHover verticalSpacing="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webAiTests.runs.when')}</Table.Th>
                    <Table.Th>{t('webAiSearchTests.runs.engine')}</Table.Th>
                    <Table.Th>{t('webAiTests.runs.status')}</Table.Th>
                    <Table.Th>{t('webAiTests.runs.score')}</Table.Th>
                    <Table.Th>{t('webAiSearchTests.metric.top1')}</Table.Th>
                    <Table.Th>{t('webAiSearchTests.metric.wrongSubstitution')}</Table.Th>
                    <Table.Th>{t('webAiTests.runs.cost')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {list.map((r) => (
                    <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenRun(r.id)}>
                      <Table.Td>
                        <Text size="sm">{new Date(r.createdAt).toLocaleString()}</Text>
                        <Text size="xs" c="dimmed">
                          {t('webAiSearchTests.runs.size', { n: r.caseCount })}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{engineLabel(t, r.engine, r.engineLabel)}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={STATUS_COLOR[r.status] ?? 'neutral'}>
                          {t(`webAiTests.status.${r.status}` as 'webAiTests.status.done')}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text fw={700} c={scoreColor(r.score)}>
                          {r.score == null ? '–' : r.score.toFixed(1)}
                        </Text>
                      </Table.Td>
                      <Table.Td>{pct(r.summary?.overall.top1)}</Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={badColor(r.summary?.overall.wrongSubstitution)}>
                          {pct(r.summary?.overall.wrongSubstitution)}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{usd(r.costUsd)}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Card>
        )}
      </Stack>

      <Drawer opened={!!openRun} onClose={() => setOpenRun(null)} position="right" size="xl" title={t('webAiSearchTests.detail.title')}>
        {openRun && <RunDetail id={openRun} />}
      </Drawer>
    </Stack>
  );
}

function StartPanel({ ov, onStarted }: { ov: DiscoveryOverview; onStarted: () => void }) {
  const { t } = useT();
  const [form, setForm] = useState<StartDiscoveryBody>({ engine: 'today', families: [], budgetUsd: 2 });
  const [estimate, setEstimate] = useState<DiscoveryEstimate | null>(null);
  const [busy, setBusy] = useState<'estimate' | 'start' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const change = (patch: Partial<StartDiscoveryBody>) => {
    setForm((f) => ({ ...f, ...patch }));
    setEstimate(null);
    setStarted(false);
  };
  const act = async (kind: 'estimate' | 'start') => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'estimate') setEstimate(await DiscoveryEvalService.estimate(form));
      else {
        await DiscoveryEvalService.start(form);
        setStarted(true);
        setEstimate(null);
        onStarted();
      }
    } catch (e) {
      setError(readableApiErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Text fw={600}>{t('webAiSearchTests.start.title')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 5 }} spacing="sm">
          <Select
            label={t('webAiSearchTests.start.engine')}
            value={form.engine}
            onChange={(v) => change({ engine: v || 'today' })}
            data={ov.engines.map((e) => ({ value: e.id, label: engineLabel(t, e.id, e.label) }))}
            allowDeselect={false}
          />
          <MultiSelect
            label={t('webAiSearchTests.start.families')}
            placeholder={t('webAiSearchTests.start.allFamilies')}
            value={form.families}
            onChange={(v) => change({ families: v })}
            data={DISCOVERY_FAMILIES.map((f) => ({ value: f, label: famLabel(t, f) }))}
            clearable
          />
          <Select
            label={t('webAiSearchTests.start.modality')}
            placeholder={t('webAiSearchTests.start.allModalities')}
            value={form.modality ?? null}
            onChange={(v) => change({ modality: v || undefined })}
            data={[
              { value: 'text', label: t('webAiSearchTests.modality.text') },
              { value: 'photo', label: t('webAiSearchTests.modality.photo') },
              { value: 'voice', label: t('webAiSearchTests.modality.voice') },
            ]}
            clearable
          />
          <NumberInput
            label={t('webAiTests.start.limit')}
            placeholder={String(ov.golden.cases)}
            min={1}
            max={ov.golden.cases}
            value={form.limit ?? ''}
            onChange={(v) => change({ limit: typeof v === 'number' ? v : undefined })}
          />
          <NumberInput
            label={t('webAiTests.start.budget')}
            min={0.1}
            max={ov.limits.maxRunBudgetUsd}
            step={0.5}
            decimalScale={2}
            prefix="$"
            value={form.budgetUsd}
            onChange={(v) => change({ budgetUsd: typeof v === 'number' ? v : 2 })}
          />
        </SimpleGrid>
        <Text size="xs" c="dimmed">
          {t('webAiSearchTests.start.help', { max: ov.limits.maxRunBudgetUsd })}
        </Text>
        {error && (
          <Alert color="danger" variant="light">
            {error}
          </Alert>
        )}
        {started && (
          <Alert color="success" variant="light">
            {t('webAiTests.start.started')}
          </Alert>
        )}
        {estimate && (
          <Alert color="info" variant="light">
            {t('webAiSearchTests.start.estimate', { n: estimate.cases, photo: estimate.photoCases, cost: usd(estimate.totalUsd) })}
          </Alert>
        )}
        <Group gap="sm">
          <Button variant="light" loading={busy === 'estimate'} onClick={() => act('estimate')}>
            {t('webAiTests.start.estimateButton')}
          </Button>
          <Button disabled={!estimate} loading={busy === 'start'} onClick={() => act('start')}>
            {estimate ? t('webAiTests.start.startButtonCost', { cost: usd(estimate.totalUsd) }) : t('webAiTests.start.startButton')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

const METRICS: Array<{ key: keyof RateBlock; lowerIsBetter?: boolean }> = [
  { key: 'top1' },
  { key: 'top3' },
  { key: 'wrongSubstitution', lowerIsBetter: true },
  { key: 'correctAbstention' },
  { key: 'mustHaveViolation', lowerIsBetter: true },
  { key: 'falseAbstention', lowerIsBetter: true },
];

function RunDetail({ id }: { id: string }) {
  const { t } = useT();
  const [family, setFamily] = useState<string | null>(null);
  const [onlyFailed, setOnlyFailed] = useState(true);
  const run = useQuery({
    queryKey: [...DISCOVERY_EVAL_QUERY_KEY, 'run', id, family, onlyFailed],
    queryFn: () => DiscoveryEvalService.run(id, { family: family || undefined, onlyFailed }),
    refetchInterval: (q) => ((q.state.data as DiscoveryRun | undefined)?.status === 'running' ? 5000 : false),
  });
  if (run.isLoading) return <Loader size="sm" />;
  if (run.isError || !run.data)
    return (
      <Alert color="danger" variant="light" title={t('webAiSearchTests.loadError')}>
        {run.error ? readableApiErrorMessage(run.error) : ''}
      </Alert>
    );
  const r = run.data;
  const s = r.summary;
  const cancel = async () => {
    await DiscoveryEvalService.cancel(id).catch(() => undefined);
    run.refetch();
  };
  const blocks: Array<[string, RateBlock | undefined]> = s
    ? [
        [t('webAiSearchTests.modality.all'), s.overall],
        [t('webAiSearchTests.modality.text'), s.text],
        [t('webAiSearchTests.modality.photo'), s.photo],
        [t('webAiSearchTests.modality.voice'), s.voice],
        [t('webAiSearchTests.detail.highConfidence'), s.highConfidence],
      ]
    : [];

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        <Stat label={t('webAiTests.detail.score')} value={r.score == null ? '–' : r.score.toFixed(1)} color={scoreColor(r.score)} />
        <Stat label={t('webAiSearchTests.metric.top1')} value={pct(s?.overall.top1)} />
        <Stat label={t('webAiSearchTests.metric.wrongSubstitution')} value={pct(s?.overall.wrongSubstitution)} color={badColor(s?.overall.wrongSubstitution)} />
        <Stat label={t('webAiSearchTests.detail.latency')} value={s ? `${(s.latency.p50 / 1000).toFixed(1)} / ${(s.latency.p95 / 1000).toFixed(1)} s` : '–'} />
      </SimpleGrid>
      {r.status === 'running' && (
        <Group justify="space-between">
          <Text size="sm" c="dimmed">
            {t('webAiTests.detail.running')}
          </Text>
          <Button size="xs" variant="light" color="danger" onClick={cancel}>
            {t('webAiTests.detail.cancel')}
          </Button>
        </Group>
      )}
      {r.error && (
        <Alert color="danger" variant="light">
          {r.error}
        </Alert>
      )}
      {s && (
        <Card withBorder radius="md" p={0}>
          <Table.ScrollContainer minWidth={620}>
            <Table verticalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th />
                  <Table.Th>{t('webAiSearchTests.detail.cases')}</Table.Th>
                  {METRICS.map((m) => (
                    <Table.Th key={m.key}>{t(`webAiSearchTests.metric.${m.key}` as 'webAiSearchTests.metric.top1')}</Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {blocks.map(([label, b]) => (
                  <Table.Tr key={label}>
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {label}
                      </Text>
                    </Table.Td>
                    <Table.Td>{b?.cases ?? 0}</Table.Td>
                    {METRICS.map((m) => {
                      const v = b?.[m.key] as number | null | undefined;
                      return (
                        <Table.Td key={m.key}>
                          <Text size="sm" c={m.lowerIsBetter ? badColor(v) : scoreColor(v)}>
                            {pct(v)}
                          </Text>
                        </Table.Td>
                      );
                    })}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}
      {s && (
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <Card withBorder radius="md" p={0}>
            <Table verticalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webAiSearchTests.detail.family')}</Table.Th>
                  <Table.Th>{t('webAiSearchTests.detail.cases')}</Table.Th>
                  <Table.Th>{t('webAiTests.runs.score')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {Object.entries(s.byFamily)
                  .sort((a, b) => (a[1].score ?? 0) - (b[1].score ?? 0))
                  .map(([f, v]) => (
                    <Table.Tr
                      key={f}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setFamily(f === family ? null : f)}
                      bg={f === family ? 'var(--color-surface-2, transparent)' : undefined}
                    >
                      <Table.Td>
                        <Text size="sm">{famLabel(t, f)}</Text>
                      </Table.Td>
                      <Table.Td>{v.cases}</Table.Td>
                      <Table.Td>
                        <Text size="sm" fw={600} c={scoreColor(v.score)}>
                          {v.score == null ? '–' : v.score.toFixed(1)}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
              </Table.Tbody>
            </Table>
          </Card>
          <Card withBorder radius="md" p={0}>
            <Table verticalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webAiSearchTests.detail.photoKind')}</Table.Th>
                  <Table.Th>{t('webAiSearchTests.detail.cases')}</Table.Th>
                  <Table.Th>{t('webAiTests.runs.score')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {Object.entries(s.byPhotoKind).map(([k, v]) => (
                  <Table.Tr key={k}>
                    <Table.Td>
                      <Text size="sm">{kindLabel(t, k)}</Text>
                    </Table.Td>
                    <Table.Td>{v.cases}</Table.Td>
                    <Table.Td>
                      <Text size="sm" fw={600} c={scoreColor(v.score)}>
                        {v.score == null ? '–' : v.score.toFixed(1)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
        </SimpleGrid>
      )}
      <Group justify="space-between" wrap="wrap">
        <Text fw={600} size="sm">
          {family ? t('webAiSearchTests.detail.casesFor', { family: famLabel(t, family) }) : t('webAiSearchTests.detail.allCases')}
        </Text>
        <Group gap="sm">
          <Switch size="xs" checked={onlyFailed} onChange={(e) => setOnlyFailed(e.currentTarget.checked)} label={t('webAiSearchTests.detail.onlyFailed')} />
          {family && (
            <Button size="xs" variant="subtle" onClick={() => setFamily(null)}>
              {t('webAiSearchTests.detail.allFamilies')}
            </Button>
          )}
        </Group>
      </Group>
      {r.results.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webAiSearchTests.detail.noResults')}
        </Text>
      ) : (
        <Stack gap="xs">
          {r.results.slice(0, 250).map((x) => (
            <Card key={x.caseId} withBorder radius="md" p="sm">
              <Group justify="space-between" gap="xs" wrap="nowrap">
                <Group gap={6} wrap="wrap">
                  <Text size="xs" c="dimmed">
                    {x.caseId}
                  </Text>
                  <Badge size="xs" variant="light" color="neutral" tt="none">
                    {famLabel(t, x.family)}
                  </Badge>
                  {x.photoKind && (
                    <Badge size="xs" variant="light" color="neutral" tt="none">
                      {kindLabel(t, x.photoKind)}
                    </Badge>
                  )}
                  {x.confidence && (
                    <Badge size="xs" variant="outline" color="neutral" tt="none">
                      {t(`webAiSearchTests.confidence.${x.confidence}` as 'webAiSearchTests.confidence.high')}
                    </Badge>
                  )}
                </Group>
                <Badge variant="light" color={scoreColor(x.score)}>
                  {x.score == null ? '–' : x.score.toFixed(0)}
                </Badge>
              </Group>
              <Text size="sm" mt={6}>
                <b>{t('webAiTests.detail.customer')}:</b> {x.request || '–'}
              </Text>
              <Text size="xs" c="dimmed" mt={2}>
                {x.summary}
              </Text>
              <Text size="sm" mt={4}>
                <b>{t('webAiSearchTests.detail.expected')}:</b> {x.expected}
              </Text>
              <Text size="sm" mt={4}>
                <b>{t('webAiSearchTests.detail.returned')}:</b>{' '}
                {x.answer ? t(`webAiSearchTests.answer.${x.answer}` as 'webAiSearchTests.answer.match') : '–'}
                {x.returned.length ? ` · ${x.returned.slice(0, 3).join(', ')}` : ''}
              </Text>
              {(x.problems.length > 0 || x.error) && (
                <Group gap={4} mt={6} wrap="wrap">
                  {x.problems.map((p) => (
                    <Badge key={p} size="sm" color="danger" variant="light" tt="none">
                      {t(`webAiSearchTests.problem.${p}` as 'webAiSearchTests.problem.wrong_substitution')}
                    </Badge>
                  ))}
                  {x.error && (
                    <Badge size="sm" color="danger" tt="none">
                      {x.error}
                    </Badge>
                  )}
                </Group>
              )}
            </Card>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="xl" c={color}>
        {value}
      </Text>
    </Card>
  );
}
