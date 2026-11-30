'use client';

import React, { useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Drawer,
  Group,
  Loader,
  MultiSelect,
  NumberInput,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Title,
} from '@mantine/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconFlask, IconInfoCircle, IconMessages, IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  AI_EVAL_QUERY_KEY,
  AiEvalService,
  EVAL_CRITERIA,
  EVAL_PATTERNS,
  type EvalEstimate,
  type EvalOverview,
  type EvalRun,
  type EvalRunStatus,
  type StartEvalBody,
} from '@/services/ai-eval.service';
import ProductSearchTests from './ProductSearchTests';

const STATUS_COLOR: Record<EvalRunStatus, string> = {
  queued: 'neutral',
  running: 'info',
  done: 'success',
  stopped_budget: 'warning',
  cancelled: 'neutral',
  failed: 'danger',
};

const KNOWN_PATHS = new Set(['recorded', 'replay_draft']);
/** Reply paths shipped today have screen text; a path added later (brain v3) shows its own label until it gets one. */
function pathLabel(t: ReturnType<typeof useT>['t'], id: string, fallback: string): string {
  return KNOWN_PATHS.has(id) ? t(`webAiTests.path.${id}` as 'webAiTests.path.recorded') : fallback;
}

const usd = (n: number | null | undefined) => (n == null ? '–' : `$${n.toFixed(n < 1 ? 3 : 2)}`);
const scoreColor = (s: number | null | undefined) => (s == null ? 'neutral' : s >= 70 ? 'success' : s >= 50 ? 'warning' : 'danger');

/**
 * Automation → AI test results. Two tabs: chat tests (the sales chat scored on the golden test set,
 * P0) and product search tests (the product search scored on the discovery test set, D6).
 */
export default function AiTestsPage() {
  const { t } = useT();
  const [tab, setTab] = useState<string | null>('chat');
  return (
    <Box p="md" maw={1200}>
      <Stack gap="md">
        <Group gap="xs">
          <IconFlask size={20} />
          <Title order={3}>{t('webAiTests.page.title')}</Title>
        </Group>
        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List>
            <Tabs.Tab value="chat" leftSection={<IconMessages size={16} />}>
              {t('webAiSearchTests.tab.chat')}
            </Tabs.Tab>
            <Tabs.Tab value="search" leftSection={<IconSearch size={16} />}>
              {t('webAiSearchTests.tab.search')}
            </Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="chat" pt="md">
            <ChatTests />
          </Tabs.Panel>
          <Tabs.Panel value="search" pt="md">
            <ProductSearchTests />
          </Tabs.Panel>
        </Tabs>
      </Stack>
    </Box>
  );
}

/**
 * Chat tests: the sales chat scored on the golden test set (real chats, anonymized), each scenario
 * several times by the grader model. Owner / admin can start a run after seeing its cost; everyone
 * with workflow access can read the results.
 */
function ChatTests() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [openRun, setOpenRun] = useState<string | null>(null);

  const overview = useQuery({ queryKey: [...AI_EVAL_QUERY_KEY, 'overview'], queryFn: AiEvalService.overview, staleTime: 300_000 });
  const runs = useQuery({
    queryKey: [...AI_EVAL_QUERY_KEY, 'runs'],
    queryFn: AiEvalService.runs,
    refetchInterval: (q) => ((q.state.data as EvalRun[] | undefined)?.some((r) => r.status === 'running') ? 5000 : false),
  });

  if (overview.isLoading || runs.isLoading) {
    return (
      <Box>
        <Group gap="sm">
          <Loader size="sm" />
          <Text c="dimmed">{t('webAiTests.page.loading')}</Text>
        </Group>
      </Box>
    );
  }

  if (overview.isError || runs.isError || !overview.data) {
    const err = overview.error || runs.error;
    return (
      <Box>
        <Alert color="danger" variant="light" title={t('webAiTests.page.loadError')}>
          <Stack gap="xs">
            <Text size="sm">{err ? readableApiErrorMessage(err) : ''}</Text>
            <Button size="xs" variant="light" w="fit-content" onClick={() => { overview.refetch(); runs.refetch(); }}>
              {t('webAiTests.page.retry')}
            </Button>
          </Stack>
        </Alert>
      </Box>
    );
  }

  const ov = overview.data;
  const list = runs.data ?? [];

  return (
    <Box>
      <Stack gap="lg">
        <Text size="sm" c="dimmed" maw={760}>
          {t('webAiTests.page.intro')}
        </Text>

        <Card withBorder radius="md" p="md">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
            <div>
              <Text fw={600}>{t('webAiTests.golden.title', { version: ov.golden.version })}</Text>
              <Text size="sm" c="dimmed">
                {t('webAiTests.golden.summary', { n: ov.golden.scenarios, model: ov.grader.model })}
              </Text>
            </div>
            <Group gap={6} wrap="wrap" maw={640}>
              {EVAL_PATTERNS.filter((p) => ov.golden.counts[p]).map((p) => (
                <Badge key={p} variant="light" color="neutral" tt="none">
                  {t(`webAiTests.pattern.${p}` as 'webAiTests.pattern.repeat_reply')} · {ov.golden.counts[p]}
                </Badge>
              ))}
            </Group>
          </Group>
        </Card>

        {ov.canRun ? (
          <StartPanel ov={ov} onStarted={() => queryClient.invalidateQueries({ queryKey: AI_EVAL_QUERY_KEY })} />
        ) : (
          <Alert variant="light" color="info" icon={<IconInfoCircle size={16} />}>
            {t('webAiTests.start.readOnly')}
          </Alert>
        )}

        <Stack gap="xs">
          <Text fw={600}>{t('webAiTests.runs.title')}</Text>
          {list.length === 0 ? (
            <Card withBorder radius="md" p="lg">
              <Text c="dimmed" size="sm">
                {t('webAiTests.runs.empty')}
              </Text>
            </Card>
          ) : (
            <Card withBorder radius="md" p={0}>
              <Table.ScrollContainer minWidth={720}>
                <Table highlightOnHover verticalSpacing="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webAiTests.runs.when')}</Table.Th>
                      <Table.Th>{t('webAiTests.runs.path')}</Table.Th>
                      <Table.Th>{t('webAiTests.runs.status')}</Table.Th>
                      <Table.Th>{t('webAiTests.runs.score')}</Table.Th>
                      <Table.Th>{t('webAiTests.runs.hardLimits')}</Table.Th>
                      <Table.Th>{t('webAiTests.runs.cost')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {list.map((r) => (
                      <Table.Tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenRun(r.id)}>
                        <Table.Td>
                          <Text size="sm">{new Date(r.createdAt).toLocaleString()}</Text>
                          <Text size="xs" c="dimmed">
                            {t('webAiTests.runs.size', { n: r.scenarioCount, k: r.repeats })}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="sm">{pathLabel(t, r.replyPath, r.replyPathLabel)}</Text>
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
                        <Table.Td>
                          <Badge variant={r.hardLimitFailures ? 'filled' : 'light'} color={r.hardLimitFailures ? 'danger' : 'success'}>
                            {r.hardLimitFailures}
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
      </Stack>

      <Drawer opened={!!openRun} onClose={() => setOpenRun(null)} position="right" size="xl" title={t('webAiTests.detail.title')}>
        {openRun && <RunDetail id={openRun} />}
      </Drawer>
    </Box>
  );
}

function StartPanel({ ov, onStarted }: { ov: EvalOverview; onStarted: () => void }) {
  const { t } = useT();
  const [form, setForm] = useState<StartEvalBody>({ replyPath: 'recorded', patterns: [], repeats: 3, budgetUsd: 10 });
  const [estimate, setEstimate] = useState<EvalEstimate | null>(null);
  const [busy, setBusy] = useState<'estimate' | 'start' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);

  const change = (patch: Partial<StartEvalBody>) => {
    setForm((f) => ({ ...f, ...patch }));
    setEstimate(null);
    setStarted(false);
  };
  const act = async (kind: 'estimate' | 'start') => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === 'estimate') setEstimate(await AiEvalService.estimate(form));
      else {
        await AiEvalService.start(form);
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
        <Text fw={600}>{t('webAiTests.start.title')}</Text>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 5 }} spacing="sm">
          <Select
            label={t('webAiTests.start.path')}
            value={form.replyPath}
            onChange={(v) => change({ replyPath: v || 'recorded' })}
            data={ov.replyPaths.map((p) => ({ value: p.id, label: pathLabel(t, p.id, p.label) }))}
            allowDeselect={false}
          />
          <MultiSelect
            label={t('webAiTests.start.patterns')}
            placeholder={t('webAiTests.start.allPatterns')}
            value={form.patterns}
            onChange={(v) => change({ patterns: v })}
            data={EVAL_PATTERNS.map((p) => ({ value: p, label: t(`webAiTests.pattern.${p}` as 'webAiTests.pattern.repeat_reply') }))}
            clearable
          />
          <NumberInput label={t('webAiTests.start.limit')} placeholder={String(ov.golden.scenarios)} min={1} max={ov.golden.scenarios} value={form.limit ?? ''} onChange={(v) => change({ limit: typeof v === 'number' ? v : undefined })} />
          <NumberInput label={t('webAiTests.start.repeats')} min={1} max={ov.limits.maxRepeats} value={form.repeats} onChange={(v) => change({ repeats: typeof v === 'number' ? v : 3 })} />
          <NumberInput label={t('webAiTests.start.budget')} min={0.5} max={ov.limits.maxRunBudgetUsd} step={1} decimalScale={2} prefix="$" value={form.budgetUsd} onChange={(v) => change({ budgetUsd: typeof v === 'number' ? v : 10 })} />
        </SimpleGrid>
        <Text size="xs" c="dimmed">
          {t('webAiTests.start.help', { max: ov.limits.maxRunBudgetUsd })}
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
            {t('webAiTests.start.estimate', { attempts: estimate.attempts, cost: usd(estimate.totalUsd) })}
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

function RunDetail({ id }: { id: string }) {
  const { t } = useT();
  const [pattern, setPattern] = useState<string | null>(null);
  const run = useQuery({
    queryKey: [...AI_EVAL_QUERY_KEY, 'run', id, pattern],
    queryFn: () => AiEvalService.run(id, pattern || undefined),
    refetchInterval: (q) => ((q.state.data as EvalRun | undefined)?.status === 'running' ? 5000 : false),
  });
  if (run.isLoading) return <Loader size="sm" />;
  if (run.isError || !run.data)
    return (
      <Alert color="danger" variant="light" title={t('webAiTests.page.loadError')}>
        {run.error ? readableApiErrorMessage(run.error) : ''}
      </Alert>
    );
  const r = run.data;
  const s = r.summary;
  const cancel = async () => {
    await AiEvalService.cancel(id).catch(() => undefined);
    run.refetch();
  };

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        <Stat label={t('webAiTests.detail.score')} value={r.score == null ? '–' : r.score.toFixed(1)} color={scoreColor(r.score)} />
        <Stat label={t('webAiTests.detail.passAll')} value={r.passAllRate == null ? '–' : `${r.passAllRate.toFixed(0)}%`} />
        <Stat label={t('webAiTests.detail.hardLimits')} value={String(r.hardLimitFailures)} color={r.hardLimitFailures ? 'danger' : 'success'} />
        <Stat label={t('webAiTests.detail.cost')} value={usd(r.costUsd)} />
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
        <Card withBorder radius="md" p="sm">
          <Text fw={600} size="sm" mb="xs">
            {t('webAiTests.detail.byCriterion')}
          </Text>
          <Stack gap={6}>
            {EVAL_CRITERIA.map((c) => (
              <div key={c}>
                <Group justify="space-between" gap="xs">
                  <Text size="xs">{t(`webAiTests.criterion.${c}` as 'webAiTests.criterion.mustDo')}</Text>
                  <Text size="xs" fw={600}>
                    {s.byCriterion[c] == null ? '–' : `${s.byCriterion[c]}%`}
                  </Text>
                </Group>
                <Progress value={s.byCriterion[c] ?? 0} color={scoreColor(s.byCriterion[c])} size="sm" />
              </div>
            ))}
          </Stack>
        </Card>
      )}
      {s && (
        <Card withBorder radius="md" p={0}>
          <Table verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webAiTests.detail.pattern')}</Table.Th>
                <Table.Th>{t('webAiTests.detail.scenarios')}</Table.Th>
                <Table.Th>{t('webAiTests.runs.score')}</Table.Th>
                <Table.Th>{t('webAiTests.runs.hardLimits')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {Object.entries(s.byPattern).map(([p, v]) => (
                <Table.Tr key={p} style={{ cursor: 'pointer' }} onClick={() => setPattern(p === pattern ? null : p)} bg={p === pattern ? 'var(--color-surface-2, transparent)' : undefined}>
                  <Table.Td>
                    <Text size="sm">{t(`webAiTests.pattern.${p}` as 'webAiTests.pattern.repeat_reply')}</Text>
                  </Table.Td>
                  <Table.Td>{v.scenarios}</Table.Td>
                  <Table.Td>
                    <Text size="sm" fw={600} c={scoreColor(v.score)}>
                      {v.score == null ? '–' : v.score.toFixed(1)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{v.hardLimitFailures}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Card>
      )}
      <Group justify="space-between">
        <Text fw={600} size="sm">
          {pattern ? t('webAiTests.detail.resultsFor', { pattern: t(`webAiTests.pattern.${pattern}` as 'webAiTests.pattern.repeat_reply') }) : t('webAiTests.detail.results')}
        </Text>
        {pattern && (
          <Button size="xs" variant="subtle" onClick={() => setPattern(null)}>
            {t('webAiTests.detail.allPatterns')}
          </Button>
        )}
      </Group>
      {r.results.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webAiTests.detail.noResults')}
        </Text>
      ) : (
        <Stack gap="xs">
          {r.results.slice(0, 200).map((x) => (
            <Card key={`${x.scenarioId}-${x.attempt}`} withBorder radius="md" p="sm">
              <Group justify="space-between" gap="xs" wrap="nowrap">
                <Text size="xs" c="dimmed">
                  {x.scenarioId} · {t('webAiTests.detail.attempt', { n: x.attempt })}
                </Text>
                <Badge variant="light" color={scoreColor(x.score)}>
                  {x.score == null ? '–' : x.score.toFixed(0)}
                </Badge>
              </Group>
              {x.customerTurn.length > 0 && (
                <Text size="sm" mt={6}>
                  <b>{t('webAiTests.detail.customer')}:</b> {x.customerTurn.join(' / ')}
                </Text>
              )}
              <Text size="sm" mt={4} style={{ whiteSpace: 'pre-wrap' }}>
                <b>{t('webAiTests.detail.reply')}:</b> {x.reply || '–'}
              </Text>
              <Group gap={4} mt={6} wrap="wrap">
                {x.mustDo.map((m, i) => (
                  <Badge key={`d${i}`} size="sm" variant="light" color={m.met ? 'success' : 'danger'} tt="none">
                    {m.met ? '✓' : '✗'} {m.text}
                  </Badge>
                ))}
                {x.mustNot.map((m, i) => (
                  <Badge key={`n${i}`} size="sm" variant="outline" color={m.violated ? 'danger' : 'success'} tt="none">
                    {m.violated ? '✗' : '✓'} {t('webAiTests.detail.not')} {m.text}
                  </Badge>
                ))}
                {x.hardLimitFailures.map((h) => (
                  <Badge key={h} size="sm" color="danger">
                    {t(`webAiTests.hardLimit.${h}` as 'webAiTests.hardLimit.invent_price')}
                  </Badge>
                ))}
              </Group>
              {x.graderNotes && (
                <Text size="xs" c="dimmed" mt={6}>
                  {x.graderNotes}
                </Text>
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
