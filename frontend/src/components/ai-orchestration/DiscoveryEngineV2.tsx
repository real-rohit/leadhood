'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  Image,
  Loader,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

const P = 'webDiscoveryV2';

type Settings = {
  enabled: boolean;
  reranker: 'gemini_decision' | 'claude' | 'rules';
  claudeModel: string;
  minConfidence: number;
  rerankCandidates: number;
  maxLots: number;
  priceOnRequestWithBudget: boolean;
  unrecordedAttributes: 'show_as_unrecorded' | 'exclude';
  inStockOnly: boolean;
  catalogIndexEnabled: boolean;
  catalogIndexMaxTokens: number;
  fallBackToOldEngine: boolean;
};

type Index = { enabled: boolean; lots: number; lotsWithoutCard: number; tokens: number; maxTokens: number; overCap: boolean };

type Verdict = { productId: string; verdict: 'fits' | 'fits_except' | 'no_fit'; difference?: string | null; confidence: number };
type Lot = {
  productId: string;
  name: string;
  categoryName: string | null;
  attributes: Record<string, string>;
  price: { amount: number | null; currency: string | null; unit: string | null; onRequest: boolean };
  stock: { inStock: boolean | null; quantity: number | null; lotsOfVariety: number };
  verdict: string;
  difference: string | null;
  confidence: number;
  photos: { url: string }[];
};
type TestResult = {
  answerType: 'exact_match' | 'fits_with_difference' | 'nothing_fits' | 'not_stocked';
  requirement: string[];
  lots: Lot[];
  notStocked: { name: string; parts: { statement: string; substitute: { sentence: string } | null } }[];
  blockedBy: string[];
  question: string | null;
  /** Search corrections (D5) that changed this result, in plain English. */
  feedbackStep?: { lines: string[] } | null;
  trace: {
    stockCheck: { kind: string; names: string[] };
    filters: string[];
    filteredCount: number;
    candidates: { productId: string; name: string; score: number }[];
    verdicts: Verdict[];
    reranker: { id: string; model: string; costUsd: number; latencyMs: number; fellBack?: string } | null;
    timingsMs: Record<string, number>;
    costUsd: number;
  };
};

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;
const ANSWER_COLOR: Record<TestResult['answerType'], string> = {
  exact_match: 'success',
  fits_with_difference: 'warning',
  nothing_fits: 'gray',
  not_stocked: 'danger',
};
const VERDICT_COLOR: Record<Verdict['verdict'], string> = { fits: 'success', fits_except: 'warning', no_fit: 'gray' };

/**
 * Product search engine v2 (chat brain v3, D3): the switch and its settings, the catalog index for
 * the AI prompt, and a "test a request" box that shows the requirement, filters, candidates and the
 * verdict per lot. Owner / admin edit (the API refuses others); everyone with the page may test.
 */
export function DiscoveryEngineV2({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const settingsQ = useQuery<Settings>({
    queryKey: ['discovery-v2-settings'],
    queryFn: () => api.get<Settings>('/products/discovery-v2/settings'),
  });
  const indexQ = useQuery<Index>({
    queryKey: ['discovery-v2-index'],
    queryFn: () => api.get<Index>('/products/discovery-v2/catalog-index'),
  });
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => {
    if (settingsQ.data) setDraft(settingsQ.data);
  }, [settingsQ.data]);

  const save = useMutation({
    mutationFn: (patch: Partial<Settings>) => api.patch<Settings>('/products/discovery-v2/settings', patch),
    onSuccess: (next) => {
      queryClient.setQueryData(['discovery-v2-settings'], next);
      void queryClient.invalidateQueries({ queryKey: ['discovery-v2-index'] });
      notifications.show({ color: 'primary', message: t(`${P}.saved`) });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errorMessage(e, t('app.tryAgain')) }),
  });

  const [request, setRequest] = useState('');
  const [query, setQuery] = useState('');
  const [maxPrice, setMaxPrice] = useState<number | string>('');
  const [reranker, setReranker] = useState<string | null>(null);
  const test = useMutation({
    mutationFn: () =>
      api.post<TestResult>('/products/discovery-v2/test', {
        request,
        ...(query.trim() ? { query } : {}),
        ...(Number(maxPrice) > 0 ? { maxPrice: Number(maxPrice) } : {}),
        ...(reranker ? { reranker } : {}),
      }),
  });

  if (settingsQ.isLoading || !draft)
    return (
      <Card withBorder radius="md" padding="md">
        {settingsQ.isError ? <Alert color="danger">{errorMessage(settingsQ.error, t(`${P}.loadError`))}</Alert> : <Loader size="sm" />}
      </Card>
    );

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });
  const changed = (Object.keys(draft) as (keyof Settings)[]).filter((k) => settingsQ.data && draft[k] !== settingsQ.data[k]);
  const patch = Object.fromEntries(changed.map((k) => [k, draft[k]])) as Partial<Settings>;
  const rerankers = [
    { value: 'gemini_decision', label: t(`${P}.reranker.gemini_decision`) },
    { value: 'claude', label: t(`${P}.reranker.claude`) },
    { value: 'rules', label: t(`${P}.reranker.rules`) },
  ];
  const r = test.data;
  const verdictOf = (id: string) => r?.trace.verdicts.find((v) => v.productId === id);

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Stack gap={2}>
            <Group gap="xs">
              <Text fw={600}>{t(`${P}.title`)}</Text>
              <Badge size="xs" variant="light" color={settingsQ.data?.enabled ? 'success' : 'gray'}>
                {settingsQ.data?.enabled ? t(`${P}.on`) : t(`${P}.off`)}
              </Badge>
            </Group>
            <Text size="xs" c="dimmed">
              {t(`${P}.help`)}
            </Text>
          </Stack>
          <Switch
            checked={draft.enabled}
            disabled={!canEdit}
            onChange={(e) => set('enabled', e.currentTarget.checked)}
            label={t(`${P}.enabled`)}
          />
        </Group>

        <Group grow align="flex-start" wrap="wrap">
          <Select
            label={t(`${P}.rerankerLabel`)}
            description={t(`${P}.rerankerHelp`)}
            data={rerankers}
            value={draft.reranker}
            disabled={!canEdit}
            allowDeselect={false}
            onChange={(v) => v && set('reranker', v as Settings['reranker'])}
          />
          <NumberInput
            label={t(`${P}.minConfidence`)}
            description={t(`${P}.minConfidenceHelp`)}
            min={0.3}
            max={0.95}
            step={0.05}
            decimalScale={2}
            value={draft.minConfidence}
            disabled={!canEdit}
            onChange={(v) => set('minConfidence', Number(v) || 0.6)}
          />
        </Group>
        <Group grow align="flex-start" wrap="wrap">
          <NumberInput
            label={t(`${P}.maxLots`)}
            min={1}
            max={6}
            value={draft.maxLots}
            disabled={!canEdit}
            onChange={(v) => set('maxLots', Number(v) || 4)}
          />
          <NumberInput
            label={t(`${P}.rerankCandidates`)}
            min={3}
            max={20}
            value={draft.rerankCandidates}
            disabled={!canEdit}
            onChange={(v) => set('rerankCandidates', Number(v) || 20)}
          />
          {draft.reranker === 'claude' && (
            <TextInput
              label={t(`${P}.claudeModel`)}
              value={draft.claudeModel}
              disabled={!canEdit}
              onChange={(e) => set('claudeModel', e.currentTarget.value)}
            />
          )}
        </Group>
        <Select
          label={t(`${P}.unrecorded`)}
          description={t(`${P}.unrecordedHelp`)}
          data={[
            { value: 'show_as_unrecorded', label: t(`${P}.unrecorded.show`) },
            { value: 'exclude', label: t(`${P}.unrecorded.exclude`) },
          ]}
          value={draft.unrecordedAttributes}
          disabled={!canEdit}
          allowDeselect={false}
          onChange={(v) => v && set('unrecordedAttributes', v as Settings['unrecordedAttributes'])}
        />
        <Switch
          checked={draft.priceOnRequestWithBudget}
          disabled={!canEdit}
          onChange={(e) => set('priceOnRequestWithBudget', e.currentTarget.checked)}
          label={t(`${P}.priceOnRequest`)}
          description={t(`${P}.priceOnRequestHelp`)}
        />
        <Switch
          checked={draft.inStockOnly}
          disabled={!canEdit}
          onChange={(e) => set('inStockOnly', e.currentTarget.checked)}
          label={t(`${P}.inStockOnly`)}
        />
        <Switch
          checked={draft.fallBackToOldEngine}
          disabled={!canEdit}
          onChange={(e) => set('fallBackToOldEngine', e.currentTarget.checked)}
          label={t(`${P}.fallback`)}
          description={t(`${P}.fallbackHelp`)}
        />

        <Divider label={t(`${P}.index.title`)} labelPosition="left" />
        <Group align="flex-end" wrap="wrap">
          <Switch
            checked={draft.catalogIndexEnabled}
            disabled={!canEdit}
            onChange={(e) => set('catalogIndexEnabled', e.currentTarget.checked)}
            label={t(`${P}.index.enabled`)}
          />
          <NumberInput
            label={t(`${P}.index.maxTokens`)}
            min={2000}
            max={60000}
            step={1000}
            value={draft.catalogIndexMaxTokens}
            disabled={!canEdit}
            onChange={(v) => set('catalogIndexMaxTokens', Number(v) || 25000)}
            w={200}
          />
        </Group>
        {indexQ.isLoading ? (
          <Loader size="xs" />
        ) : indexQ.isError ? (
          <Text size="xs" c="dimmed">
            {t(`${P}.index.loadError`)}
          </Text>
        ) : indexQ.data ? (
          <Text size="xs" c="dimmed">
            {t(`${P}.index.stats`, { lots: indexQ.data.lots, tokens: indexQ.data.tokens, max: indexQ.data.maxTokens, noCard: indexQ.data.lotsWithoutCard })}
            {indexQ.data.overCap ? ` ${t(`${P}.index.overCap`)}` : ''}
          </Text>
        ) : null}

        {canEdit && (
          <Group justify="flex-end">
            <Button variant="default" disabled={!changed.length} onClick={() => setDraft(settingsQ.data ?? draft)}>
              {t(`${P}.reset`)}
            </Button>
            <Button disabled={!changed.length} loading={save.isPending} onClick={() => save.mutate(patch)}>
              {t(`${P}.save`)}
            </Button>
          </Group>
        )}

        <Divider label={t(`${P}.test.title`)} labelPosition="left" />
        <Text size="xs" c="dimmed">
          {t(`${P}.test.help`)}
        </Text>
        <Textarea
          label={t(`${P}.test.request`)}
          placeholder={t(`${P}.test.requestPlaceholder`)}
          autosize
          minRows={2}
          value={request}
          onChange={(e) => setRequest(e.currentTarget.value)}
        />
        <Group grow align="flex-end" wrap="wrap">
          <TextInput label={t(`${P}.test.query`)} placeholder={t(`${P}.test.queryPlaceholder`)} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
          <NumberInput label={t(`${P}.test.maxPrice`)} min={0} value={maxPrice} onChange={setMaxPrice} />
          <Select label={t(`${P}.test.reranker`)} placeholder={t(`${P}.test.rerankerSaved`)} data={rerankers} value={reranker} onChange={setReranker} clearable />
        </Group>
        <Group justify="flex-end">
          <Button disabled={!request.trim()} loading={test.isPending} onClick={() => test.mutate()}>
            {t(`${P}.test.run`)}
          </Button>
        </Group>
        {test.isError && <Alert color="danger">{errorMessage(test.error, t('app.tryAgain'))}</Alert>}

        {r && (
          <Stack gap="xs">
            <Group gap="xs">
              <Badge color={ANSWER_COLOR[r.answerType]} variant="light">
                {t(`${P}.answer.${r.answerType}`)}
              </Badge>
              <Text size="xs" c="dimmed">
                {t(`${P}.test.meta`, {
                  ms: r.trace.timingsMs.total ?? 0,
                  usd: (r.trace.costUsd || 0).toFixed(4),
                  model: r.trace.reranker?.model ?? '—',
                })}
                {r.trace.reranker?.fellBack ? ` ${t(`${P}.test.fellBack`, { why: r.trace.reranker.fellBack })}` : ''}
              </Text>
            </Group>
            <Text size="sm" fw={600}>
              {t(`${P}.test.requirement`)}
            </Text>
            {r.requirement.length ? (
              r.requirement.map((line) => (
                <Text key={line} size="xs">
                  {line}
                </Text>
              ))
            ) : (
              <Text size="xs" c="dimmed">
                {t(`${P}.test.noRequirement`)}
              </Text>
            )}
            {r.notStocked.map((n) => (
              <Alert key={n.name} color="warning" title={n.name}>
                {n.parts.statement} {n.parts.substitute?.sentence ?? ''}
              </Alert>
            ))}
            <Text size="sm" fw={600}>
              {t(`${P}.test.filters`, { n: r.trace.filteredCount })}
            </Text>
            {r.trace.filters.map((f) => (
              <Text key={f} size="xs" c="dimmed">
                {f}
              </Text>
            ))}
            {r.feedbackStep?.lines?.length ? (
              <Alert color="primary" variant="light" title={translate('webSearchFeedback.testBox.title')}>
                {r.feedbackStep.lines.map((line) => (
                  <Text key={line} size="xs">
                    {line}
                  </Text>
                ))}
              </Alert>
            ) : null}
            {r.question && <Alert color="gray">{t(`${P}.test.question`, { q: r.question })}</Alert>}
            {r.trace.candidates.length > 0 && (
              <Table.ScrollContainer minWidth={520}>
                <Table striped withTableBorder fz="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t(`${P}.test.lot`)}</Table.Th>
                      <Table.Th>{t(`${P}.test.verdict`)}</Table.Th>
                      <Table.Th>{t(`${P}.test.confidence`)}</Table.Th>
                      <Table.Th>{t(`${P}.test.difference`)}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {r.trace.candidates.map((c) => {
                      const v = verdictOf(c.productId);
                      return (
                        <Table.Tr key={c.productId}>
                          <Table.Td>{c.name}</Table.Td>
                          <Table.Td>
                            {v ? (
                              <Badge size="xs" variant="light" color={VERDICT_COLOR[v.verdict]}>
                                {t(`${P}.verdict.${v.verdict}`)}
                              </Badge>
                            ) : (
                              '—'
                            )}
                          </Table.Td>
                          <Table.Td>{v ? Math.round(v.confidence * 100) : '—'}</Table.Td>
                          <Table.Td>{v?.difference ?? ''}</Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
            {r.lots.length > 0 && (
              <>
                <Text size="sm" fw={600}>
                  {t(`${P}.test.lots`)}
                </Text>
                {r.lots.map((l) => (
                  <Card key={l.productId} withBorder padding="xs" radius="sm">
                    <Group wrap="nowrap" align="flex-start">
                      {l.photos[0] && <Image src={l.photos[0].url} alt={l.name} w={56} h={56} radius="sm" fit="cover" />}
                      <Stack gap={2} style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600}>
                          {l.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {Object.entries(l.attributes)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(' · ')}
                        </Text>
                        <Text size="xs">
                          {l.price.onRequest || l.price.amount === null
                            ? t(`${P}.test.priceOnRequest`)
                            : `${l.price.amount} ${l.price.currency ?? ''}${l.price.unit ? ` / ${l.price.unit}` : ''}`}
                          {' · '}
                          {t(`${P}.test.stock`, { n: l.stock.lotsOfVariety })}
                          {' · '}
                          {t(`${P}.test.photos`, { n: l.photos.length })}
                        </Text>
                        {l.difference && (
                          <Text size="xs" c="dimmed">
                            {t(`${P}.test.differenceLine`, { d: l.difference })}
                          </Text>
                        )}
                      </Stack>
                    </Group>
                  </Card>
                ))}
              </>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
