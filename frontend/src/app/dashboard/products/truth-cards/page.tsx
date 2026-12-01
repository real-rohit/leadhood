'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Modal,
  NumberInput,
  Progress,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  TagsInput,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { askConfirm } from '@/components/common/ConfirmHost';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { attrLabel, reviewWords, showValue, valueWord, type TruthValue } from '@/components/products/truth-card/truthCardText';

type Attr = {
  id: string;
  key: string;
  label: string;
  type: 'select' | 'multi' | 'text' | 'list' | 'number' | 'boolean';
  allowedValues: string[];
  synonyms: Record<string, string>;
  unit: string | null;
  groupKey: string;
  fill: 'feed' | 'vision' | 'feed_vision' | 'person';
  visionHint: string | null;
  useAsFilter: boolean;
  useInSearchText: boolean;
  useInIndex: boolean;
  isActive: boolean;
};
type Settings = {
  enabled: boolean;
  extractionModel: string;
  maxPhotosPerLot: number;
  reviewBelow: number;
  useInSearchText: boolean;
  defaultBudgetUsd: number;
};
type Run = {
  id: string;
  status: 'queued' | 'running' | 'paused' | 'done' | 'cancelled' | 'failed';
  dryRun: boolean;
  model: string | null;
  total: number;
  processed: number;
  failed: number;
  remaining: number;
  estimatedUsd: number | null;
  spentUsd: number;
  budgetUsd: number;
  summary: Record<string, any>;
  pauseReason: string | null;
  error: string | null;
  createdAt: string;
};
type Overview = {
  settings: Settings;
  counts: Record<string, number>;
  attributes: Attr[];
  presets: Array<{ id: string; label: string }>;
  jobs: Run[];
  canManage: boolean;
};
type ReviewItem = {
  productId: string;
  productName: string;
  productImage: string | null;
  key: string;
  label: string;
  type: Attr['type'];
  allowedValues: string[];
  value: TruthValue;
  confidence: number;
  aiValue: TruthValue;
  aiConfidence: number | null;
  suggestedValue: TruthValue;
  suggestedBy: string | null;
  suggestionNote: string | null;
  reason: 'low_confidence' | 'conflict' | 'staff_suggestion';
};
type Estimate = { lots: number; photos: number; model: string; estimatedUsd: number; enabled: boolean; hasAttributes: boolean };

const OVERVIEW = ['truth-cards-overview'];
const usd = (n: number) => `$${n.toFixed(n < 1 ? 3 : 2)}`;

function useFail() {
  const { t } = useT();
  return (e: any) => notifications.show({ color: 'danger', title: t('truthCards.toast.failed'), message: e?.message || '' });
}

function ReviewTab({ canManage }: { canManage: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [reason, setReason] = useState<string | null>(null);
  const [limit, setLimit] = useState(50);
  const [minPct, setMinPct] = useState<number>(60);
  const key = ['truth-cards-review', reason, limit];
  const { data, isLoading, isError, refetch } = useQuery<{ total: number; items: ReviewItem[] }>({
    queryKey: key,
    queryFn: () => api.get(`/products/truth-cards/review?limit=${limit}${reason ? `&reason=${reason}` : ''}`),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['truth-cards-review'] });
    qc.invalidateQueries({ queryKey: OVERVIEW });
  };
  const confirm = useMutation({
    mutationFn: (it: { productId: string; key: string; useSuggestion: boolean }) => api.post('/products/truth-cards/confirm', { items: [it] }),
    onSuccess: refresh,
    onError: fail,
  });
  const keep = useMutation({
    mutationFn: (it: { productId: string; key: string }) => api.post('/products/truth-cards/dismiss', it),
    onSuccess: refresh,
    onError: fail,
  });
  const bulk = useMutation({
    mutationFn: () => api.post<{ confirmed: number }>('/products/truth-cards/bulk-confirm', { minConfidence: minPct / 100 }),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('webTruthCards.review.bulkDone', { n: r.confirmed }) });
      refresh();
    },
    onError: fail,
  });

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-end">
        <Select
          w={260}
          size="xs"
          value={reason}
          onChange={setReason}
          clearable
          placeholder={t('webTruthCards.review.allReasons')}
          data={(['low_confidence', 'conflict', 'staff_suggestion'] as const).map((r) => ({ value: r, label: reviewWords(t, r) }))}
        />
        {canManage && (
          <Group gap="xs" align="flex-end">
            <NumberInput size="xs" w={220} label={t('webTruthCards.review.bulkLabel')} value={minPct} onChange={(v) => setMinPct(typeof v === 'number' ? v : 60)} min={0} max={100} />
            <Button
              size="xs"
              variant="light"
              loading={bulk.isPending}
              onClick={async () => {
                if (await askConfirm(t('webTruthCards.review.bulkConfirm', { pct: minPct }))) bulk.mutate();
              }}
            >
              {t('webTruthCards.review.bulkButton')}
            </Button>
          </Group>
        )}
      </Group>
      {isLoading ? (
        <Loader size="sm" />
      ) : isError || !data ? (
        <Alert color="danger" variant="light" title={t('webTruthCards.page.loadError')}>
          <Button size="xs" variant="light" onClick={() => refetch()}>{t('truthCards.retry')}</Button>
        </Alert>
      ) : !data.items.length ? (
        <Text size="sm" c="dimmed">{t('webTruthCards.review.empty')}</Text>
      ) : (
        <>
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="xs" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webTruthCards.review.col.product')}</Table.Th>
                  <Table.Th>{t('webTruthCards.review.col.attribute')}</Table.Th>
                  <Table.Th>{t('webTruthCards.review.col.current')}</Table.Th>
                  <Table.Th>{t('webTruthCards.review.col.ai')}</Table.Th>
                  <Table.Th>{t('webTruthCards.review.col.suggestion')}</Table.Th>
                  {canManage && <Table.Th>{t('webTruthCards.review.col.actions')}</Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.items.map((it) => {
                  const f = { type: it.type, unit: null };
                  const id = { productId: it.productId, key: it.key };
                  return (
                    <Table.Tr key={`${it.productId}-${it.key}`}>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          {it.productImage && (
                            <img src={it.productImage} alt="" width={36} height={36} style={{ objectFit: 'cover', borderRadius: 4 }} />
                          )}
                          <Anchor component={Link} href={`/dashboard/products/${it.productId}`} size="sm">{it.productName}</Anchor>
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{attrLabel(t, it.key, it.label)}</Text>
                        <Badge size="xs" variant="outline" color="warning" tt="none">{reviewWords(t, it.reason, it.suggestedBy)}</Badge>
                      </Table.Td>
                      <Table.Td><Text size="sm">{showValue(t, f, it.value) || '—'}</Text></Table.Td>
                      <Table.Td>
                        <Text size="sm">
                          {showValue(t, f, it.aiValue) || '—'}
                          {it.aiConfidence !== null ? ` (${Math.round(it.aiConfidence * 100)}%)` : ''}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{showValue(t, f, it.suggestedValue) || '—'}</Text>
                        {it.suggestionNote && <Text size="xs" c="dimmed">{it.suggestionNote}</Text>}
                      </Table.Td>
                      {canManage && (
                        <Table.Td>
                          <Group gap={4} wrap="nowrap">
                            {it.suggestedValue !== null && it.suggestedValue !== undefined && (
                              <Button size="compact-xs" variant="light" onClick={() => confirm.mutate({ ...id, useSuggestion: true })}>
                                {t('truthCards.action.useSuggestion')}
                              </Button>
                            )}
                            {it.value !== null && (
                              <Button size="compact-xs" variant="light" color="success" onClick={() => confirm.mutate({ ...id, useSuggestion: false })}>
                                {t('truthCards.action.confirm')}
                              </Button>
                            )}
                            <Button size="compact-xs" variant="subtle" color="neutral" onClick={() => keep.mutate(id)}>
                              {t('truthCards.action.keep')}
                            </Button>
                          </Group>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {data.total > data.items.length && (
            <Button variant="subtle" size="xs" onClick={() => setLimit((l) => Math.min(200, l + 50))} w="fit-content">
              {t('webTruthCards.review.more')}
            </Button>
          )}
        </>
      )}
    </Stack>
  );
}

function RunsTab({ overview }: { overview: Overview }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [feedOnly, setFeedOnly] = useState(false);
  const [limit, setLimit] = useState<number | ''>('');
  const [budget, setBudget] = useState<number>(overview.settings.defaultBudgetUsd);
  const [est, setEst] = useState<Estimate | null>(null);
  const body = () => ({ onlyMissing, feedOnly, limit: typeof limit === 'number' ? limit : undefined, budgetUsd: budget });
  const runs = useQuery<Run[]>({
    queryKey: ['truth-cards-runs'],
    queryFn: () => api.get('/products/truth-cards/runs'),
    refetchInterval: (q) => ((q.state.data as Run[] | undefined)?.some((r) => r.status === 'running') ? 4000 : false),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['truth-cards-runs'] });
    qc.invalidateQueries({ queryKey: OVERVIEW });
  };
  const estimate = useMutation({ mutationFn: () => api.post<Estimate>('/products/truth-cards/runs/estimate', body()), onSuccess: setEst, onError: fail });
  const start = useMutation({ mutationFn: (dryRun: boolean) => api.post('/products/truth-cards/runs', { ...body(), dryRun }), onSuccess: refresh, onError: fail });
  const control = useMutation({ mutationFn: (x: { id: string; action: string }) => api.post(`/products/truth-cards/runs/${x.id}/${x.action}`, {}), onSuccess: refresh, onError: fail });
  const blocked = !overview.attributes.length;

  return (
    <Stack gap="md">
      <Card withBorder padding="md" radius="md">
        <Stack gap="sm">
          <Text fw={600}>{t('webTruthCards.runs.title')}</Text>
          <Text size="sm" c="dimmed">{t('webTruthCards.runs.help')}</Text>
          {blocked && <Alert color="info" variant="light">{t('webTruthCards.runs.needAttributes')}</Alert>}
          {!overview.settings.enabled && <Alert color="warning" variant="light">{t('webTruthCards.page.off')}</Alert>}
          <Group gap="lg">
            <Checkbox label={t('webTruthCards.runs.onlyMissing')} checked={onlyMissing} onChange={(e) => setOnlyMissing(e.currentTarget.checked)} />
            <Checkbox label={t('webTruthCards.runs.feedOnly')} checked={feedOnly} onChange={(e) => setFeedOnly(e.currentTarget.checked)} />
          </Group>
          <Group gap="sm" align="flex-end">
            <NumberInput size="xs" w={140} label={t('webTruthCards.runs.limit')} value={limit} onChange={(v) => setLimit(typeof v === 'number' ? v : '')} min={1} max={2000} />
            <NumberInput size="xs" w={140} label={t('webTruthCards.runs.budget')} value={budget} onChange={(v) => setBudget(typeof v === 'number' ? v : 5)} min={0.1} max={15} step={0.5} decimalScale={2} />
            <Button size="xs" variant="default" onClick={() => estimate.mutate()} loading={estimate.isPending} disabled={blocked}>
              {t('webTruthCards.runs.estimateButton')}
            </Button>
            <Button size="xs" variant="light" onClick={() => start.mutate(true)} loading={start.isPending} disabled={blocked}>
              {t('webTruthCards.runs.dryRun')}
            </Button>
            <Button
              size="xs"
              disabled={blocked || !overview.settings.enabled}
              loading={start.isPending}
              onClick={async () => {
                if (await askConfirm(t('webTruthCards.runs.startConfirm', { budget: usd(budget) }))) start.mutate(false);
              }}
            >
              {est ? t('webTruthCards.runs.startCost', { cost: usd(est.estimatedUsd) }) : t('webTruthCards.runs.start')}
            </Button>
          </Group>
          {est && <Text size="sm">{t('webTruthCards.runs.estimate', { lots: est.lots, photos: est.photos, model: est.model, cost: usd(est.estimatedUsd) })}</Text>}
        </Stack>
      </Card>

      <Text fw={600}>{t('webTruthCards.runs.list')}</Text>
      {runs.isLoading ? (
        <Loader size="sm" />
      ) : !runs.data?.length ? (
        <Text size="sm" c="dimmed">{t('webTruthCards.runs.none')}</Text>
      ) : (
        runs.data.map((r) => (
          <Card key={r.id} withBorder padding="sm" radius="md">
            <Group justify="space-between" align="flex-start">
              <Stack gap={4} style={{ flex: 1 }}>
                <Group gap="xs">
                  <Badge variant="light" color={r.status === 'done' ? 'success' : r.status === 'failed' ? 'danger' : r.status === 'running' ? 'info' : 'neutral'} tt="none">
                    {t(`webTruthCards.runs.status.${r.status}` as AppKey)}
                  </Badge>
                  {r.dryRun && <Badge variant="outline" color="neutral" tt="none">{t('webTruthCards.runs.dryRunTag')}</Badge>}
                  <Text size="xs" c="dimmed">{new Date(r.createdAt).toLocaleString(locale)} · {r.model}</Text>
                </Group>
                {r.dryRun ? (
                  <Text size="sm">
                    {t('webTruthCards.runs.plan', { lots: r.summary?.plan?.lots ?? r.total, photos: r.summary?.plan?.photos ?? 0, cost: usd(Number(r.estimatedUsd || 0)) })}
                  </Text>
                ) : (
                  <>
                    <Progress value={r.total ? (r.processed / r.total) * 100 : 0} size="sm" />
                    <Text size="sm">
                      {t('webTruthCards.runs.progress', { done: r.processed, total: r.total })} · {t('webTruthCards.runs.spent', { spent: usd(r.spentUsd), budget: usd(r.budgetUsd) })}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t('webTruthCards.runs.summary', { set: r.summary?.valuesSet ?? 0, review: r.summary?.sentToReview ?? 0, dropped: r.summary?.dropped ?? 0 })}
                    </Text>
                  </>
                )}
                {r.pauseReason && <Text size="xs" c="warning">{t(`webTruthCards.runs.pauseReason.${r.pauseReason}` as AppKey)}</Text>}
              </Stack>
              {overview.canManage && !r.dryRun && (
                <Group gap={4}>
                  {r.status === 'running' && <Button size="compact-xs" variant="light" onClick={() => control.mutate({ id: r.id, action: 'pause' })}>{t('webTruthCards.runs.pause')}</Button>}
                  {r.status === 'paused' && <Button size="compact-xs" variant="light" onClick={() => control.mutate({ id: r.id, action: 'resume' })}>{t('webTruthCards.runs.resume')}</Button>}
                  {(r.status === 'running' || r.status === 'paused') && (
                    <Button size="compact-xs" variant="subtle" color="danger" onClick={() => control.mutate({ id: r.id, action: 'cancel' })}>{t('webTruthCards.runs.cancel')}</Button>
                  )}
                </Group>
              )}
            </Group>
          </Card>
        ))
      )}
    </Stack>
  );
}

function AttributeEditor({ attr, onClose }: { attr: Attr; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [label, setLabel] = useState(attr.label);
  const [allowed, setAllowed] = useState<string[]>(attr.allowedValues);
  const [syn, setSyn] = useState(Object.entries(attr.synonyms).map(([k, v]) => `${k} = ${v}`).join('\n'));
  const [hint, setHint] = useState(attr.visionHint || '');
  const [flags, setFlags] = useState({ useAsFilter: attr.useAsFilter, useInSearchText: attr.useInSearchText, useInIndex: attr.useInIndex, isActive: attr.isActive });
  const save = useMutation({
    mutationFn: () => {
      const synonyms: Record<string, string> = {};
      for (const line of syn.split('\n')) {
        const [k, v] = line.split('=').map((x) => x?.trim());
        if (k && v) synonyms[k] = v;
      }
      return api.patch(`/products/truth-cards/attributes/${attr.id}`, { label, allowedValues: allowed, synonyms, visionHint: hint, ...flags });
    },
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webTruthCards.attr.saved') });
      qc.invalidateQueries({ queryKey: OVERVIEW });
      onClose();
    },
    onError: fail,
  });
  return (
    <Stack gap="sm">
      <TextInput label={t('webTruthCards.attr.label')} value={label} onChange={(e) => setLabel(e.currentTarget.value)} maxLength={120} />
      {(attr.type === 'select' || attr.type === 'multi') && (
        <>
          <TagsInput label={t('webTruthCards.attr.allowed')} value={allowed} onChange={setAllowed} splitChars={[',']} />
          <Textarea label={t('webTruthCards.attr.synonyms')} value={syn} onChange={(e) => setSyn(e.currentTarget.value)} autosize minRows={2} />
        </>
      )}
      {(attr.fill === 'vision' || attr.fill === 'feed_vision') && (
        <Textarea label={t('webTruthCards.attr.visionHint')} value={hint} onChange={(e) => setHint(e.currentTarget.value)} maxLength={600} autosize minRows={2} />
      )}
      <SimpleGrid cols={2}>
        {(['useAsFilter', 'useInSearchText', 'useInIndex', 'isActive'] as const).map((k) => (
          <Switch key={k} label={t(`webTruthCards.attr.${k}` as AppKey)} checked={flags[k]} onChange={(e) => setFlags({ ...flags, [k]: e.currentTarget.checked })} />
        ))}
      </SimpleGrid>
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>{t('truthCards.action.cancel')}</Button>
        <Button onClick={() => save.mutate()} loading={save.isPending}>{t('truthCards.action.save')}</Button>
      </Group>
    </Stack>
  );
}

function AttributesTab({ overview }: { overview: Overview }) {
  const { t } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [editing, setEditing] = useState<Attr | null>(null);
  const preset = useMutation({
    mutationFn: (id: string) => api.post<{ added: number }>('/products/truth-cards/attributes/preset', { preset: id }),
    onSuccess: (r) => {
      notifications.show({ color: 'success', message: t('webTruthCards.attr.presetAdded', { n: r.added }) });
      qc.invalidateQueries({ queryKey: OVERVIEW });
    },
    onError: fail,
  });
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">{t('webTruthCards.attr.intro')}</Text>
      {overview.canManage && (
        <Group gap="xs">
          <Text size="sm">{t('webTruthCards.attr.addPreset')}:</Text>
          {overview.presets.map((p) => (
            <Button key={p.id} size="xs" variant="light" onClick={() => preset.mutate(p.id)} loading={preset.isPending}>
              {t(`webTruthCards.attr.preset.${p.id}` as AppKey)}
            </Button>
          ))}
        </Group>
      )}
      {!overview.attributes.length ? (
        <Text size="sm" c="dimmed">{t('webTruthCards.attr.empty')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={700}>
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webTruthCards.attr.col.label')}</Table.Th>
                <Table.Th>{t('webTruthCards.attr.col.fill')}</Table.Th>
                <Table.Th>{t('webTruthCards.attr.col.values')}</Table.Th>
                <Table.Th>{t('webTruthCards.attr.col.flags')}</Table.Th>
                {overview.canManage && <Table.Th />}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {overview.attributes.map((a) => (
                <Table.Tr key={a.id} style={{ opacity: a.isActive ? 1 : 0.5 }}>
                  <Table.Td><Text size="sm" fw={500}>{attrLabel(t, a.key, a.label)}</Text></Table.Td>
                  <Table.Td><Text size="sm">{t(`webTruthCards.attr.fill.${a.fill}` as AppKey)}</Text></Table.Td>
                  <Table.Td style={{ maxWidth: 360 }}>
                    <Text size="xs" c="dimmed" lineClamp={2}>
                      {a.allowedValues.length ? a.allowedValues.map((v) => valueWord(t, v)).join(', ') : t('webTruthCards.attr.anyValue')}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      {a.useAsFilter && <Badge size="xs" variant="light" tt="none">{t('webTruthCards.attr.useAsFilter')}</Badge>}
                      {a.useInSearchText && <Badge size="xs" variant="light" color="info" tt="none">{t('webTruthCards.attr.useInSearchText')}</Badge>}
                      {a.useInIndex && <Badge size="xs" variant="light" color="neutral" tt="none">{t('webTruthCards.attr.useInIndex')}</Badge>}
                    </Group>
                  </Table.Td>
                  {overview.canManage && (
                    <Table.Td>
                      <Button size="compact-xs" variant="subtle" onClick={() => setEditing(a)}>{t('webTruthCards.attr.edit')}</Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Modal opened={!!editing} onClose={() => setEditing(null)} title={t('webTruthCards.attr.editTitle')} size="lg">
        {editing && <AttributeEditor attr={editing} onClose={() => setEditing(null)} />}
      </Modal>
    </Stack>
  );
}

function SettingsTab({ overview }: { overview: Overview }) {
  const { t } = useT();
  const qc = useQueryClient();
  const fail = useFail();
  const [s, setS] = useState<Settings>(overview.settings);
  useEffect(() => setS(overview.settings), [overview.settings]);
  const save = useMutation({
    mutationFn: () => api.patch('/products/truth-cards/settings', s),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webTruthCards.settings.saved') });
      qc.invalidateQueries({ queryKey: OVERVIEW });
    },
    onError: fail,
  });
  const off = !overview.canManage;
  return (
    <Card withBorder padding="md" radius="md" maw={640}>
      <Stack gap="md">
        <Switch label={t('webTruthCards.settings.enabled')} description={t('webTruthCards.settings.enabledHelp')} checked={s.enabled} disabled={off} onChange={(e) => setS({ ...s, enabled: e.currentTarget.checked })} />
        <TextInput label={t('webTruthCards.settings.model')} description={t('webTruthCards.settings.modelHelp')} value={s.extractionModel} disabled={off} placeholder="gemini-3.5-flash" onChange={(e) => setS({ ...s, extractionModel: e.currentTarget.value.trim() })} />
        <NumberInput label={t('webTruthCards.settings.maxPhotos')} value={s.maxPhotosPerLot} min={1} max={10} disabled={off} onChange={(v) => setS({ ...s, maxPhotosPerLot: typeof v === 'number' ? v : 6 })} />
        <NumberInput label={t('webTruthCards.settings.reviewBelow')} value={Math.round(s.reviewBelow * 100)} min={30} max={95} disabled={off} onChange={(v) => setS({ ...s, reviewBelow: (typeof v === 'number' ? v : 70) / 100 })} />
        <Switch label={t('webTruthCards.settings.useInSearchText')} description={t('webTruthCards.settings.useInSearchHelp')} checked={s.useInSearchText} disabled={off} onChange={(e) => setS({ ...s, useInSearchText: e.currentTarget.checked })} />
        <NumberInput label={t('webTruthCards.settings.defaultBudget')} value={s.defaultBudgetUsd} min={0.5} max={15} step={0.5} decimalScale={2} disabled={off} onChange={(v) => setS({ ...s, defaultBudgetUsd: typeof v === 'number' ? v : 5 })} />
        {!off && (
          <Group justify="flex-end">
            <Button onClick={() => save.mutate()} loading={save.isPending}>{t('webTruthCards.settings.save')}</Button>
          </Group>
        )}
      </Stack>
    </Card>
  );
}

/** Products → Truth cards (D1): review queue, filling runs, attributes and settings. */
export default function TruthCardsPage() {
  const { t } = useT();
  const [tab, setTab] = useState<string | null>('review');
  useMcpHintsTab(tab || 'review');
  const { data, isLoading, isError, refetch } = useQuery<Overview>({
    queryKey: OVERVIEW,
    queryFn: () => api.get('/products/truth-cards/overview'),
  });

  if (isLoading)
    return (
      <Group gap="xs" p="md">
        <Loader size="sm" />
        <Text size="sm" c="dimmed">{t('webTruthCards.page.loading')}</Text>
      </Group>
    );
  if (isError || !data)
    return (
      <Alert color="danger" variant="light" title={t('webTruthCards.page.loadError')} m="md">
        <Button size="xs" variant="light" onClick={() => refetch()}>{t('truthCards.retry')}</Button>
      </Alert>
    );

  const c = data.counts;
  const tiles: Array<[AppKey, number]> = [
    ['webTruthCards.count.filled', (c.filled ?? 0) + (c.needs_review ?? 0) + (c.confirmed ?? 0)],
    ['webTruthCards.count.needsReview', c.needs_review ?? 0],
    ['webTruthCards.count.confirmed', c.confirmed ?? 0],
    ['webTruthCards.count.pending', c.pendingValues ?? 0],
  ];

  return (
    <Stack gap="lg" p={{ base: 'sm', md: 'md' }}>
      <div>
        <Title order={2}>{t('webTruthCards.page.title')}</Title>
        <Text size="sm" c="dimmed" maw={760}>{t('webTruthCards.page.intro')}</Text>
      </div>
      {!data.canManage && <Alert color="info" variant="light">{t('webTruthCards.page.ownerOnly')}</Alert>}
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        {tiles.map(([k, n]) => (
          <Card key={k} withBorder padding="sm" radius="md">
            <Text size="xs" c="dimmed">{t(k)}</Text>
            <Text fw={700} size="xl">{n}</Text>
          </Card>
        ))}
      </SimpleGrid>
      <Tabs value={tab} onChange={setTab} variant="outline">
        <Tabs.List>
          <Tabs.Tab value="review">{t('webTruthCards.tab.review')}</Tabs.Tab>
          <Tabs.Tab value="runs">{t('webTruthCards.tab.runs')}</Tabs.Tab>
          <Tabs.Tab value="attributes">{t('webTruthCards.tab.attributes')}</Tabs.Tab>
          <Tabs.Tab value="settings">{t('webTruthCards.tab.settings')}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="review" pt="md">{tab === 'review' && <ReviewTab canManage={data.canManage} />}</Tabs.Panel>
        <Tabs.Panel value="runs" pt="md">{tab === 'runs' && <RunsTab overview={data} />}</Tabs.Panel>
        <Tabs.Panel value="attributes" pt="md">{tab === 'attributes' && <AttributesTab overview={data} />}</Tabs.Panel>
        <Tabs.Panel value="settings" pt="md">{tab === 'settings' && <SettingsTab overview={data} />}</Tabs.Panel>
      </Tabs>
    </Stack>
  );
}
