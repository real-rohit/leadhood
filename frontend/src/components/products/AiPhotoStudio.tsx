'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Paper,
  Progress,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { IconPlayerStop, IconRefresh, IconTrash, IconWand, IconPhotoSearch } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import Link from 'next/link';
import api from '@/utils/api';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import {
  DEFAULT_WATERMARK,
  resolvePublicMediaUrl,
  type ProductMediaKind,
  type WatermarkSettings,
} from '@/utils/product-media';
import { WatermarkEditor } from './WatermarkEditor';
import { useProductMediaSettings } from './ProductTypedPhotos';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT, type AppT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';

type PlanRow = { checked: boolean; scenes: string[]; count: number };

type DryRun = {
  photos: number;
  products: number;
  estimatedCostUsd: number;
  skippedNoPhoto: string[];
  skippedSynced: string[];
};

export type GenerationRun = {
  id: string;
  status: 'queued' | 'running' | 'done' | 'cancelled';
  source: string;
  total: number;
  done: number;
  failed: number;
  skipped: number;
  remaining: number;
  createdAt: string;
  finishedAt: string | null;
};

type RunItem = {
  id: string;
  productId: string;
  productName: string;
  kind: string;
  scene: string | null;
  status: 'queued' | 'running' | 'done' | 'failed' | 'skipped';
  error: string | null;
  url: string | null;
};

export const GENERATION_RUNS_KEY = ['product-media-generation-runs'] as const;

/** Owner / admin, and the org has AI photos switched on. */
export function useCanGeneratePhotos() {
  const { data: settings } = useProductMediaSettings();
  const isOwnerOrAdmin = usePermissions().hasPermission(Permission.MANAGE_SETTINGS);
  return !!settings?.aiGenerationEnabled && isOwnerOrAdmin && (settings?.kinds.length ?? 0) > 0;
}

/**
 * Choose products (given, or those missing photos), any number of photo types and scenes per type,
 * see the photo count + cost (dry run) and start one background run.
 */
export function AiPhotoGenerateModal({
  productIds,
  categoryId,
  onClose,
  onStarted,
}: {
  /** Make photos for these products; omit to pick products missing photos of each type. */
  productIds?: string[];
  categoryId?: string;
  onClose: () => void;
  onStarted?: (runId: string) => void;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const { data: settings } = useProductMediaSettings();
  const queryClient = useQueryClient();
  const kinds = useMemo(() => settings?.kinds ?? [], [settings]);
  const [rows, setRows] = useState<Record<string, PlanRow>>({});
  const [onlyMissing, setOnlyMissing] = useState(!productIds?.length);
  const [categoryIds, setCategoryIds] = useState<string[]>(categoryId ? [categoryId] : []);
  const [useLimit, setUseLimit] = useState(false);
  const [limit, setLimit] = useState<number>(25);
  const { data: categories = [] } = useQuery<Array<{ id: string; name: string }>>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories'),
    enabled: !productIds?.length,
  });
  const [instructions, setInstructions] = useState('');
  // Company logo on the photos: starts from the org's watermark settings.
  const [useWatermark, setUseWatermark] = useState(false);
  const [watermark, setWatermark] = useState<WatermarkSettings>(DEFAULT_WATERMARK);
  const settingsLoaded = !!settings;
  useEffect(() => {
    if (!settings?.watermark) return;
    setWatermark(settings.watermark);
    setUseWatermark(settings.watermark.enabled && !!settings.companyLogoUrl);
    // Only when the settings first arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsLoaded]);

  const plan = useMemo(
    () =>
      kinds
        .filter((k) => rows[k.key]?.checked)
        .map((k) => ({
          kind: k.key,
          ...(rows[k.key].scenes.length ? { scenes: rows[k.key].scenes } : { count: rows[k.key].count }),
        })),
    [kinds, rows],
  );
  const body = {
    plan,
    ...(productIds?.length
      ? { productIds, onlyMissing }
      : { categoryIds: categoryIds.length ? categoryIds : undefined, limit: useLimit ? limit : undefined }),
    instructions: instructions.trim() || undefined,
    watermark: useWatermark ? { position: watermark.position, sizePct: watermark.sizePct, opacity: watermark.opacity, margin: watermark.margin } : false,
  };
  const bodyKey = JSON.stringify(body);

  // Live estimate (dry run) whenever the choice changes.
  const [estimate, setEstimate] = useState<DryRun | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [estimating, setEstimating] = useState(false);
  useEffect(() => {
    if (!plan.length) {
      setEstimate(null);
      setEstimateError(null);
      return;
    }
    let cancelled = false;
    setEstimating(true);
    const timer = setTimeout(() => {
      api
        .post<DryRun>('/media/generate', { ...JSON.parse(bodyKey), dryRun: true })
        .then((r) => !cancelled && (setEstimate(r), setEstimateError(null)))
        .catch((e: Error) => !cancelled && (setEstimate(null), setEstimateError(e.message)))
        .finally(() => !cancelled && setEstimating(false));
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bodyKey, plan.length]);

  const start = useMutation({
    mutationFn: () => api.post<{ runId: string; photos: number }>('/media/generate', body),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: GENERATION_RUNS_KEY });
      notifications.show({
        title: t('webMore.productParts.makingNPhotos', { n: r.photos }),
        message: t('webMore.productParts.runsInBackground'),
        color: 'green',
      });
      onStarted?.(r.runId);
      onClose();
    },
    onError: (e: Error) => notifications.show({ title: t('webMore.productParts.couldNotStart'), message: e.message, color: 'red' }),
  });

  const setRow = (key: string, patch: Partial<PlanRow>) =>
    setRows((all) => ({ ...all, [key]: { ...(all[key] ?? { checked: false, scenes: [], count: 1 }), ...patch } }));

  return (
    <Modal opened onClose={onClose} title={t('webMore.productParts.makePhotosWithAi')} size="lg" centered>
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {productIds?.length
            ? productIds.length === 1
              ? t('webMore.productParts.forThisProduct')
              : t('webMore.productParts.forNProducts', { n: productIds.length })
            : t('webMore.productParts.forActiveMissing')}{' '}
          {t('webMore.productParts.usesCoverNoPrompt')}
        </Text>

        <Text fw={600} size="sm">{t('webMore.productParts.photoTypes')}</Text>
        {kinds.map((k: ProductMediaKind) => {
          const row = rows[k.key] ?? { checked: false, scenes: [], count: 1 };
          return (
            <Paper key={k.key} withBorder p="sm" radius="md">
              <Checkbox
                label={<Text fw={600} size="sm">{k.label}</Text>}
                description={k.description || undefined}
                checked={row.checked}
                onChange={(e) => setRow(k.key, { checked: e.currentTarget.checked })}
              />
              {row.checked && (
                <Group align="flex-end" gap="sm" mt="xs" ml={32} wrap="wrap">
                  <TagsInput
                    label={t('webMore.productParts.scenesOptional')}
                    description={t('webMore.productParts.onePhotoPerScene')}
                    placeholder={
                      k.scenes.length
                        ? t('webMore.productParts.egList', { list: k.scenes.slice(0, 2).join(', ') })
                        : t('webMore.productParts.typePlaceEnter')
                    }
                    data={k.scenes}
                    value={row.scenes}
                    onChange={(v) => setRow(k.key, { scenes: v.slice(0, 6) })}
                    clearable
                    comboboxProps={{ withinPortal: true }}
                    style={{ flex: 1, minWidth: 220 }}
                  />
                  {row.scenes.length === 0 && (
                    <NumberInput
                      label={t('webMore.productParts.photos')}
                      description={t('webMore.productParts.aiPicksSetting')}
                      min={1}
                      max={4}
                      value={row.count}
                      onChange={(v) => setRow(k.key, { count: Math.min(4, Math.max(1, Number(v) || 1)) })}
                      w={130}
                    />
                  )}
                </Group>
              )}
            </Paper>
          );
        })}

        {productIds?.length ? (
          <Switch
            label={t('webMore.productParts.skipTypeHas')}
            checked={onlyMissing}
            onChange={(e) => setOnlyMissing(e.currentTarget.checked)}
          />
        ) : (
          <>
            <MultiSelect
              label={t('webMore.productParts.categories')}
              description={t('webMore.productParts.emptyAllCategories')}
              placeholder={categoryIds.length ? undefined : t('webMore.products.allCategories')}
              data={(Array.isArray(categories) ? categories : []).map((c) => ({ value: c.id, label: c.name }))}
              value={categoryIds}
              onChange={setCategoryIds}
              searchable
              clearable
              comboboxProps={{ withinPortal: true }}
            />
            <Group align="flex-end" gap="sm">
              <Switch
                label={t('webMore.productParts.limitProducts')}
                description={useLimit ? undefined : t('webMore.productParts.limitOff')}
                checked={useLimit}
                onChange={(e) => setUseLimit(e.currentTarget.checked)}
              />
              {useLimit && (
                <NumberInput
                  label={t('webMore.productParts.atMostPerType')}
                  min={1}
                  max={1000}
                  value={limit}
                  onChange={(v) => setLimit(Math.min(1000, Math.max(1, Number(v) || 1)))}
                  w={160}
                />
              )}
            </Group>
          </>
        )}
        <Textarea
          label={t('webMore.productParts.extraInstructions')}
          placeholder={t('webMore.productParts.extraInstructionsPh')}
          value={instructions}
          onChange={(e) => setInstructions(e.currentTarget.value)}
          autosize
          minRows={1}
          maxLength={500}
        />

        <Paper withBorder p="sm" radius="md">
          <Checkbox
            label={<Text fw={600} size="sm">{t('webMore.productParts.addLogoWatermark')}</Text>}
            description={t('webMore.productParts.addLogoWatermarkHelp')}
            checked={useWatermark}
            disabled={!settings?.companyLogoUrl}
            onChange={(e) => setUseWatermark(e.currentTarget.checked)}
          />
          {(useWatermark || !settings?.companyLogoUrl) && (
            <Box mt="sm" ml={settings?.companyLogoUrl ? 32 : 0}>
              <WatermarkEditor value={watermark} onChange={setWatermark} logoUrl={settings?.companyLogoUrl} />
            </Box>
          )}
        </Paper>

        <Paper withBorder p="md" radius="md" bg="var(--subcard-bg)">
          <Text size="xs" c="dimmed" tt="uppercase" fw={600} mb={4}>{t('webMore.productParts.estimateFirst')}</Text>
          {!plan.length ? (
            <Text size="sm" c="dimmed">{t('webMore.productParts.pickTypeForEstimate')}</Text>
          ) : estimating ? (
            <Group gap="xs"><Loader size="xs" /><Text size="sm">{t('webMore.productParts.counting')}</Text></Group>
          ) : estimateError ? (
            <Text size="sm" c="red">{estimateError}</Text>
          ) : estimate ? (
            <Stack gap={4}>
              <SimpleGrid cols={3} spacing="sm">
                <div>
                  <Text size="xl" fw={700}>{estimate.photos}</Text>
                  <Text size="xs" c="dimmed">{t('webMore.productParts.photosLower')}</Text>
                </div>
                <div>
                  <Text size="xl" fw={700}>{estimate.products}</Text>
                  <Text size="xs" c="dimmed">{t('webMore.productParts.productsLower')}</Text>
                </div>
                <div>
                  <Text size="xl" fw={700} c="orange">{creditCost(estimate.estimatedCostUsd)}</Text>
                  <Text size="xs" c="dimmed">{t('webMore.productParts.estimatedCost')}</Text>
                </div>
              </SimpleGrid>
              {estimate.skippedNoPhoto.length > 0 && (
                <Text size="xs" c="dimmed">
                  {t('webMore.productParts.skippedNoPhoto', {
                    list: `${estimate.skippedNoPhoto.slice(0, 5).join(', ')}${estimate.skippedNoPhoto.length > 5 ? '…' : ''}`,
                  })}
                </Text>
              )}
              {estimate.skippedSynced.length > 0 && (
                <Text size="xs" c="dimmed">{t('webMore.productParts.skippedSynced', { n: estimate.skippedSynced.length })}</Text>
              )}
            </Stack>
          ) : null}
        </Paper>

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('app.cancel')}</Button>
          <Button
            leftSection={<IconWand size={14} />}
            disabled={!estimate || estimate.photos === 0 || estimating}
            loading={start.isPending}
            onClick={() => start.mutate()}
          >
            {estimate?.photos ? t('webMore.productParts.makeNPhotos', { n: estimate.photos }) : t('webMore.productParts.makePhotos')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

const STATUS_COLOR: Record<string, string> = {
  queued: 'gray',
  running: 'blue',
  done: 'green',
  cancelled: 'orange',
  failed: 'red',
  skipped: 'gray',
};

/** Shown name of a run / photo status (the value stays the API's). */
function statusLabel(t: AppT, s: string): string {
  switch (s) {
    case 'queued':
      return t('webMore.productParts.stQueued');
    case 'running':
      return t('webMore.productParts.stRunning');
    case 'done':
      return t('webMore.productParts.stDone');
    case 'cancelled':
      return t('webMore.productParts.stCancelled');
    case 'failed':
      return t('webMore.productParts.stFailed');
    case 'skipped':
      return t('webMore.productParts.stSkipped');
    default:
      return s;
  }
}

/** Every photo of a run: product, type, scene, status and the photo itself — to check the results. */
function RunResultsModal({ runId, onClose }: { runId: string; onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: settings } = useProductMediaSettings();
  const label = (key: string) => settings?.kinds.find((k) => k.key === key)?.label ?? key;
  const [filter, setFilter] = useState('all');
  const { data, isLoading } = useQuery<GenerationRun & { items: RunItem[] }>({
    queryKey: [...GENERATION_RUNS_KEY, runId],
    queryFn: () => api.get(`/media/generation-runs/${runId}`),
    refetchInterval: (q) => (q.state.data && ['queued', 'running'].includes(q.state.data.status) ? 4000 : false),
  });
  const remove = useMutation({
    mutationFn: (item: RunItem) => api.post('/media/remove', { productId: item.productId, url: item.url }),
    onSuccess: (_r, item) => {
      queryClient.invalidateQueries({ queryKey: [...GENERATION_RUNS_KEY, runId] });
      queryClient.invalidateQueries({ queryKey: ['product-media', item.productId] });
    },
    onError: (e: Error) => notifications.show({ title: t('webMore.productParts.couldNotDelete'), message: e.message, color: 'red' }),
  });
  const items = (data?.items ?? []).filter((i) => filter === 'all' || i.status === filter);
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  return (
    <Modal opened onClose={onClose} title={t('webMore.productParts.aiPhotoRun')} size="xl" centered>
      {photoViewer}
      {isLoading || !data ? (
        <Loader size="sm" />
      ) : (
        <Stack gap="sm">
          <RunProgress run={data} />
          <SegmentedControl
            size="xs"
            value={filter}
            onChange={setFilter}
            data={[
              { value: 'all', label: t('webMore.productParts.allN', { n: data.items.length }) },
              { value: 'done', label: t('webMore.productParts.madeN', { n: data.done }) },
              { value: 'failed', label: t('webMore.productParts.failedN', { n: data.failed }) },
              {
                value: 'queued',
                label: t('webMore.productParts.waitingN', {
                  n: data.items.filter((i) => i.status === 'queued' || i.status === 'running').length,
                }),
              },
            ]}
          />
          <ScrollArea.Autosize mah={520}>
            <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }} spacing="sm">
              {items.map((i) => (
                <Paper key={i.id} withBorder p="xs" radius="md">
                  {i.url ? (
                    <ZoomableImage
                      src={resolvePublicMediaUrl(i.url)}
                      h={130}
                      radius="sm"
                      fit="cover"
                      onZoom={() => {
                        const shown = items.filter((x) => x.url);
                        openPhoto(
                          shown.map((x) => ({ url: resolvePublicMediaUrl(x.url) || x.url!, type: 'image' as const, caption: `${x.productName} · ${label(x.kind)}${x.scene ? ` · ${x.scene}` : ''}` })),
                          shown.indexOf(i),
                        );
                      }}
                    />
                  ) : (
                    <Group h={130} justify="center" bg="var(--subcard-bg)" style={{ borderRadius: 6 }}>
                      {i.status === 'running' ? <Loader size="sm" /> : <Text size="xs" c="dimmed">{i.status === 'done' ? t('webMore.productParts.deleted') : statusLabel(t, i.status)}</Text>}
                    </Group>
                  )}
                  <Group justify="space-between" mt={6} wrap="nowrap" gap={4}>
                    <Badge size="xs" color={STATUS_COLOR[i.status]}>{statusLabel(t, i.status)}</Badge>
                    {i.url && (
                      <Tooltip label={t('webMore.productParts.deleteThisPhoto')}>
                        <ActionIcon size="sm" variant="subtle" color="red" aria-label={t('webMore.productParts.deleteThisPhoto')} loading={remove.isPending && remove.variables?.id === i.id} onClick={() => void askConfirm(t('webMore.productParts.deletePhotoConfirm'), { danger: true }).then((ok) => ok && remove.mutate(i))}>
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                  </Group>
                  <Anchor component={Link} href={`/dashboard/products/${i.productId}`} size="xs" lineClamp={2}>{i.productName}</Anchor>
                  <Text size="xs" c="dimmed">{label(i.kind)}{i.scene ? ` · ${i.scene}` : ''}</Text>
                  {i.error && <Text size="xs" c="red" lineClamp={3}>{i.error}</Text>}
                </Paper>
              ))}
            </SimpleGrid>
          </ScrollArea.Autosize>
        </Stack>
      )}
    </Modal>
  );
}

function RunProgress({ run }: { run: GenerationRun }) {
  const { t } = useT();
  const pct = (n: number) => (run.total ? (n / run.total) * 100 : 0);
  return (
    <Stack gap={4}>
      <Group justify="space-between">
        <Group gap="xs">
          <Badge color={STATUS_COLOR[run.status]}>{statusLabel(t, run.status)}</Badge>
          <Text size="sm">
            {t('webMore.productParts.runCounts', { done: run.done, failed: run.failed })}
            {run.skipped ? ` · ${t('webMore.productParts.nSkipped', { n: run.skipped })}` : ''} ·{' '}
            {t('webMore.productParts.leftOf', { left: run.remaining, total: run.total })}
          </Text>
        </Group>
        <Text size="xs" c="dimmed">{new Date(run.createdAt).toLocaleString()} · {run.source}</Text>
      </Group>
      <Progress.Root size="md">
        <Progress.Section value={pct(run.done)} color="green" />
        <Progress.Section value={pct(run.failed)} color="red" />
        <Progress.Section value={pct(run.skipped)} color="gray" />
      </Progress.Root>
    </Stack>
  );
}

/** Recent AI photo runs with live progress, results, cancel and retry. */
export function GenerationRunsPanel({ productId, limit = 10 }: { productId?: string; limit?: number }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const isOwnerOrAdmin = usePermissions().hasPermission(Permission.MANAGE_SETTINGS);
  const [open, setOpen] = useState<string | null>(null);
  const { data: runs = [] } = useQuery<GenerationRun[]>({
    queryKey: [...GENERATION_RUNS_KEY, 'list', productId ?? 'all', limit],
    queryFn: () => api.get(`/media/generation-runs?limit=${limit}${productId ? `&productId=${productId}` : ''}`),
    refetchInterval: (q) => ((q.state.data ?? []).some((r) => r.status === 'queued' || r.status === 'running') ? 4000 : false),
  });
  // Photos appear on the product page as a run makes them.
  const active = runs.some((r) => r.status === 'queued' || r.status === 'running');
  const doneTotal = runs.reduce((n, r) => n + r.done, 0);
  useEffect(() => {
    if (productId) queryClient.invalidateQueries({ queryKey: ['product-media', productId] });
  }, [doneTotal, productId, queryClient]);
  const act = useMutation({
    mutationFn: ({ id, what }: { id: string; what: 'cancel' | 'retry-failed' }) => api.post(`/media/generation-runs/${id}/${what}`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: GENERATION_RUNS_KEY }),
    onError: (e: Error) => notifications.show({ title: t('webMore.productParts.couldNotUpdateRun'), message: e.message, color: 'red' }),
  });
  if (!runs.length) return null;
  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" mb="xs">
        <Text fw={600}>{t('webMore.productParts.aiPhotoRuns')}</Text>
        {active && <Group gap={6}><Loader size="xs" /><Text size="xs" c="dimmed">{t('webMore.productParts.updating')}</Text></Group>}
      </Group>
      <Stack gap="sm">
        {runs.map((r) => (
          <Paper key={r.id} withBorder p="sm" radius="md">
            <RunProgress run={r} />
            <Group gap="xs" mt="xs">
              <Button size="xs" variant="light" leftSection={<IconPhotoSearch size={14} />} onClick={() => setOpen(r.id)}>
                {t('webMore.productParts.seePhotos')}
              </Button>
              {isOwnerOrAdmin && (r.status === 'queued' || r.status === 'running') && (
                <Button size="xs" variant="subtle" color="orange" leftSection={<IconPlayerStop size={14} />} onClick={() => act.mutate({ id: r.id, what: 'cancel' })}>
                  {t('webMore.productParts.stop')}
                </Button>
              )}
              {isOwnerOrAdmin && r.failed > 0 && r.remaining === 0 && (
                <Button size="xs" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={() => act.mutate({ id: r.id, what: 'retry-failed' })}>
                  {t('webMore.productParts.retryNFailed', { n: r.failed })}
                </Button>
              )}
            </Group>
          </Paper>
        ))}
      </Stack>
      {open && <RunResultsModal runId={open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** Shown when AI photos are switched off for the org. */
export function AiPhotosOffNote() {
  const { t } = useT();
  return (
    <Alert variant="light" color="gray">
      {t('webMore.productParts.aiPhotosOff')}
    </Alert>
  );
}
