'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Code,
  Divider,
  Group,
  Image as MantineImage,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Radio,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBolt,
  IconBrandWhatsapp,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { BroadcastSkipSummary } from './BroadcastSkipSummary';
import { UNOFFICIAL_WHATSAPP_API_LABEL, whatsappProviderLabel } from '@/utils/whatsapp-provider-label';
import type { CampaignLeadQuery } from '@/components/followups/FollowupCampaignModal';
import type { AiFilterSpec } from '@/components/leads/LeadIntelligenceFilters';
import { browserTimeZone, timeZoneSelectData } from '@/utils/timezones';
import { reportingTimeZone } from '@/utils/reporting-timezone';
import { useT } from '@/i18n/app';

type EvolutionInstance = {
  id: string;
  name: string;
  providerInstanceId: string;
  status: string;
  followupStartTime?: string | null;
  followupEndTime?: string | null;
  followupMinGapSeconds?: number | null;
  followupTimezone?: string | null;
};

type DoubletickInstance = {
  id: string;
  name: string;
  providerInstanceId: string;
  status: string;
  provider: string;
  hasApiKey: boolean;
};

type DoubleTickTemplateItem = {
  name: string;
  language: string;
  category?: string;
  status?: string;
  bodyText: string | null;
  headerText: string | null;
  headerType?: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | null;
  headerMediaUrl?: string | null;
  footerText?: string | null;
  buttons?: Array<{ type: string; text: string }>;
};

type ChannelDraft = {
  whatsappInstanceId: string;
  startTime: string;
  endTime: string;
  gapMinSeconds: number;
  gapMaxSeconds: number;
  maxPerDay: number;
};

type PreviewResponse = {
  totalMatched: number;
  sendable: number;
  skipped: number;
  skipReasons: Record<string, number>;
  tzHistogram: Record<string, number>;
  overflowRecommended?: boolean;
  truncated?: boolean;
  byInstance: Array<{
    instanceId: string;
    instanceName: string;
    status: string;
    assigned: number;
    preferred?: number;
    roundRobin?: number;
    overQuota: boolean;
    quota: { capacity: number; used: number; remaining: number } | null;
  }>;
};

type ProductRow = {
  id: string;
  name: string;
  images?: unknown;
};

const MAX_MESSAGE_VARIANTS = 30;
const PRODUCT_PAGE_SIZE = 40;

type MessageVariantDraft = {
  body: string;
  productId: string | null;
};

function emptyVariant(body = ''): MessageVariantDraft {
  return { body, productId: null };
}

function productThumbUrl(images: unknown): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const first = images[0];
  if (typeof first === 'string' && first.trim()) return first.trim();
  if (first && typeof first === 'object') {
    const rec = first as Record<string, unknown>;
    for (const key of ['url', 'src', 'key']) {
      const val = rec[key];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
  }
  return null;
}

function sendWindowHours(start: string, end: string): number {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const startMin = (sh || 0) * 60 + (sm || 0);
  const endMin = (eh || 0) * 60 + (em || 0);
  if (startMin === endMin) return 24;
  const mins =
    startMin < endMin ? endMin - startMin : 24 * 60 - startMin + endMin;
  return Math.max(1 / 60, mins / 60);
}

function defaultBroadcastQuota(start: string, end: string, gapMin: number): number {
  const hours = sendWindowHours(start || '09:00', end || '18:00');
  const gap = Math.max(15, gapMin || 20);
  return Math.max(1, Math.floor((hours * 3600) / gap));
}

function ProductAttachGrid({
  products,
  selectedId,
  onSelect,
  height = 180,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: {
  products: ProductRow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  height?: number | string;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void | Promise<unknown>;
}) {
  const { t } = useT();
  const viewportRef = useRef<HTMLDivElement>(null);
  const loadLock = useRef(false);
  const ordered = useMemo(() => {
    if (!selectedId) return products;
    const selected = products.find((p) => p.id === selectedId);
    if (!selected) return products;
    return [selected, ...products.filter((p) => p.id !== selectedId)];
  }, [products, selectedId]);

  const tryLoadMore = () => {
    if (!hasMore || loadingMore || loadLock.current || !onLoadMore) return;
    loadLock.current = true;
    void Promise.resolve(onLoadMore()).finally(() => {
      loadLock.current = false;
    });
  };

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !hasMore || loadingMore) return;
    if (el.scrollHeight <= el.clientHeight + 8) tryLoadMore();
  }, [hasMore, loadingMore, ordered.length]);

  return (
    <ScrollArea
      h={height}
      type="hover"
      viewportRef={viewportRef}
      onScrollPositionChange={() => {
        const el = viewportRef.current;
        if (!el) return;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 96) {
          tryLoadMore();
        }
      }}
    >
      {ordered.length === 0 ? (
        <Text size="xs" c="dimmed" ta="center" py="md">
          {t('webMore.broadcasts.noMatchingProducts')}
        </Text>
      ) : (
        <SimpleGrid cols={{ base: 2, sm: 3, md: 4, lg: 6 }} spacing="xs">
          {ordered.map((p) => {
            const checked = selectedId === p.id;
            const img = productThumbUrl(p.images);
            return (
              <UnstyledButton
                key={p.id}
                onClick={() => onSelect(checked ? null : p.id)}
                style={{
                  border: `1px solid ${checked ? 'var(--mantine-color-primary-5)' : 'var(--color-border-default)'}`,
                  borderRadius: 8,
                  padding: 8,
                  background: checked
                    ? 'var(--mantine-color-primary-light)'
                    : 'var(--color-bg-card)',
                }}
              >
                {img ? (
                  <MantineImage src={img} h={64} radius="sm" fit="cover" alt={p.name} />
                ) : (
                  <Text size="xs" c="dimmed" ta="center" py="md">
                    {t('webMore.products.noPhoto')}
                  </Text>
                )}
                <Text size="xs" lineClamp={2} mt={6}>
                  {p.name}
                </Text>
              </UnstyledButton>
            );
          })}
        </SimpleGrid>
      )}
      {(hasMore || loadingMore) && (
        <Group justify="center" py="xs">
          {loadingMore ? (
            <Loader size="xs" />
          ) : (
            <UnstyledButton onClick={tryLoadMore}>
              <Text size="xs" c="dimmed">
                {t('webMore.broadcasts.scrollOrTap')}
              </Text>
            </UnstyledButton>
          )}
        </Group>
      )}
    </ScrollArea>
  );
}

export function BroadcastWizardModal({
  opened,
  onClose,
  initialLeadQuery,
  initialFilterSpec,
  matchedLeadCount,
}: {
  opened: boolean;
  onClose: () => void;
  initialLeadQuery: CampaignLeadQuery;
  initialFilterSpec: AiFilterSpec | null;
  matchedLeadCount?: number;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [broadcastType, setBroadcastType] = useState<'evolution' | 'doubletick_template'>('evolution');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [channelDrafts, setChannelDrafts] = useState<Record<string, ChannelDraft>>({});
  const [allowOverflow, setAllowOverflow] = useState(false);
  const [timezoneMode, setTimezoneMode] = useState<'strict' | 'customer_phone'>('strict');
  const [strictTimezone, setStrictTimezone] = useState(() => browserTimeZone(reportingTimeZone()));

  // DoubleTick state
  const [selectedDtInstanceId, setSelectedDtInstanceId] = useState<string | null>(null);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string | null>(null);
  const [dtPlaceholders, setDtPlaceholders] = useState<string[]>([]);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateMediaUrl, setTemplateMediaUrl] = useState<string | null>(null);
  const [headerPlaceholder, setHeaderPlaceholder] = useState('');
  const [dtEnableDailyCap, setDtEnableDailyCap] = useState<boolean>(false);
  const [dtMaxPerDay, setDtMaxPerDay] = useState<number>(1000);
  const [dtEnableWindow, setDtEnableWindow] = useState<boolean>(true);
  const [dtStartTime, setDtStartTime] = useState<string>('09:00');
  const [dtEndTime, setDtEndTime] = useState<string>('19:00');

  const [productIds, setProductIds] = useState<string[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [debouncedProductSearch, setDebouncedProductSearch] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [messageMode, setMessageMode] = useState<'same' | 'variants'>('same');
  const [activeVariantIndex, setActiveVariantIndex] = useState(0);
  const [variants, setVariants] = useState<MessageVariantDraft[]>([
    emptyVariant(),
    emptyVariant(),
  ]);
  // Names of products picked earlier, so a selection stays labelled after the
  // search results change.
  const [seenProducts, setSeenProducts] = useState<Map<string, ProductRow>>(
    () => new Map(),
  );

  useEffect(() => {
    if (!opened) return;
    setStep(0);
    setName('');
    setBroadcastType('evolution');
    setSelectedIds([]);
    setChannelDrafts({});
    setAllowOverflow(false);
    setTimezoneMode('customer_phone');
    setStrictTimezone(browserTimeZone(reportingTimeZone()));
    setSelectedDtInstanceId(null);
    setSelectedTemplateKey(null);
    setTemplateSearch('');
    setTemplateMediaUrl(null);
    setHeaderPlaceholder('');
    setDtPlaceholders([]);
    setDtEnableDailyCap(false);
    setDtMaxPerDay(1000);
    setDtEnableWindow(true);
    setDtStartTime('09:00');
    setDtEndTime('19:00');
    setProductIds([]);
    setProductSearch('');
    setDebouncedProductSearch('');
    setMessageBody('');
    setMessageMode('same');
    setActiveVariantIndex(0);
    setVariants([emptyVariant(), emptyVariant()]);
    setSeenProducts(new Map());
  }, [opened]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedProductSearch(productSearch.trim()),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [productSearch]);

  const { data: instances = [], isError: instancesError, error: instancesErr } = useQuery<EvolutionInstance[]>({
    queryKey: ['broadcast-evolution-instances'],
    queryFn: () => api.get('/v1/broadcasts/evolution-instances'),
    enabled: opened && broadcastType === 'evolution',
  });

  const instanceList = Array.isArray(instances) ? instances : [];
  const connected = instanceList.filter((i) => i.status === 'CONNECTED');

  const {
    data: dtInstances = [],
    isLoading: dtInstancesLoading,
    isError: dtInstancesError,
    error: dtInstancesErr,
  } = useQuery<DoubletickInstance[]>({
    queryKey: ['broadcast-doubletick-instances'],
    queryFn: () => api.get('/v1/broadcasts/doubletick-instances'),
    enabled: opened && broadcastType === 'doubletick_template',
  });

  const dtInstanceList = Array.isArray(dtInstances) ? dtInstances : [];

  useEffect(() => {
    if (broadcastType === 'doubletick_template' && !selectedDtInstanceId && dtInstanceList.length > 0) {
      const active = dtInstanceList.find((i) => i.hasApiKey) || dtInstanceList[0];
      if (active) setSelectedDtInstanceId(active.id);
    }
  }, [broadcastType, selectedDtInstanceId, dtInstanceList]);

  const {
    data: templatesData,
    isLoading: templatesLoading,
    isError: templatesError,
    error: templatesErr,
  } = useQuery<{ templates: DoubleTickTemplateItem[] }>({
    queryKey: ['broadcast-doubletick-templates', selectedDtInstanceId],
    queryFn: () =>
      api.get(`/v1/broadcasts/doubletick-instances/${selectedDtInstanceId}/templates`),
    enabled: opened && broadcastType === 'doubletick_template' && Boolean(selectedDtInstanceId),
  });

  const templatesList = useMemo(
    () => templatesData?.templates || [],
    [templatesData],
  );

  const selectedTemplate = useMemo(
    () => templatesList.find((tp) => `${tp.name}::${tp.language}` === selectedTemplateKey) || null,
    [templatesList, selectedTemplateKey],
  );

  const selectedMediaUrl = (templateMediaUrl ?? selectedTemplate?.headerMediaUrl ?? '').trim();
  const mediaHeader = selectedTemplate?.headerType && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(selectedTemplate.headerType);
  const hasHeaderVariable = selectedTemplate?.headerType === 'TEXT' && /\{\{1\}\}/.test(selectedTemplate.headerText || '');
  const validMediaUrl = !selectedMediaUrl || /^https:\/\/[^\s]+$/i.test(selectedMediaUrl);
  const visibleTemplates = templatesList.filter((template) =>
    `${template.name} ${template.language} ${template.bodyText || ''}`.toLowerCase().includes(templateSearch.trim().toLowerCase()),
  );
  useEffect(() => {
    setTemplateMediaUrl(null);
    setHeaderPlaceholder('');
    setDtPlaceholders([]);
  }, [selectedTemplateKey, selectedDtInstanceId]);

  const placeholderCount = useMemo(() => {
    if (!selectedTemplate?.bodyText) return 0;
    const matches = selectedTemplate.bodyText.match(/\{\{\d+\}\}/g);
    if (!matches) return 0;
    const nums = matches
      .map((m) => parseInt(m.replace(/[{}]/g, ''), 10))
      .filter((n) => !isNaN(n));
    return nums.length ? Math.max(...nums) : 0;
  }, [selectedTemplate]);

  useEffect(() => {
    if (placeholderCount > 0) {
      setDtPlaceholders((prev) => {
        const next = [...prev];
        while (next.length < placeholderCount) next.push('');
        return next.slice(0, placeholderCount);
      });
    } else {
      setDtPlaceholders([]);
    }
  }, [placeholderCount, selectedTemplateKey, selectedDtInstanceId]);

  const {
    data: productsPages,
    isLoading: productsLoading,
    isFetching: productsFetching,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery<{
    items: ProductRow[];
    total: number;
    page: number;
    limit: number;
  }>({
    queryKey: ['broadcast-products', debouncedProductSearch],
    queryFn: ({ pageParam }) =>
      api.get('/products', {
        page: pageParam,
        limit: PRODUCT_PAGE_SIZE,
        isActive: true,
        lite: true,
        ...(debouncedProductSearch ? { search: debouncedProductSearch } : {}),
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => {
      const items = lastPage?.items || [];
      const limit = lastPage?.limit || PRODUCT_PAGE_SIZE;
      if (items.length < limit) return undefined;
      return (lastPage.page || 1) + 1;
    },
    enabled: opened && broadcastType === 'evolution',
    placeholderData: keepPreviousData,
  });
  const products = useMemo(() => {
    const seen = new Set<string>();
    const out: ProductRow[] = [];
    for (const page of productsPages?.pages || []) {
      for (const item of page.items || []) {
        if (!item?.id || seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
    }
    return out;
  }, [productsPages]);
  useEffect(() => {
    if (products.length === 0) return;
    setSeenProducts((prev) => {
      const next = new Map(prev);
      for (const p of products) next.set(p.id, p);
      return next;
    });
  }, [products]);
  const productName = (id: string | null) => {
    if (!id) return null;
    return (
      products.find((p) => p.id === id)?.name ||
      seenProducts.get(id)?.name ||
      t('webMore.broadcasts.selectedProduct')
    );
  };
  const catalogHint =
    products.length === 0
      ? productSearch.trim()
        ? t('webMore.broadcasts.noProductsSearch')
        : null
      : `${t('webMore.broadcasts.nProducts', { n: products.length })}${
          hasNextPage ? ` · ${t('webMore.gallery.scrollMore').toLowerCase()}` : ''
        }`;

  const channelsPayload = useMemo(
    () =>
      selectedIds.map((id) => {
        const draft = channelDrafts[id];
        const inst = instanceList.find((i) => i.id === id);
        return {
          whatsappInstanceId: id,
          startTime: draft?.startTime || inst?.followupStartTime || '09:00',
          endTime: draft?.endTime || inst?.followupEndTime || '18:00',
          gapMinSeconds: draft?.gapMinSeconds ?? 20,
          gapMaxSeconds: draft?.gapMaxSeconds ?? 30,
          maxPerDay: draft?.maxPerDay,
        };
      }),
    [selectedIds, channelDrafts, instanceList],
  );

  const dtChannelsPayload = useMemo(() => {
    if (!selectedDtInstanceId) return [];
    return [
      {
        whatsappInstanceId: selectedDtInstanceId,
        startTime: dtEnableWindow ? (dtStartTime || '09:00') : '00:00',
        endTime: dtEnableWindow ? (dtEndTime || '19:00') : '23:59',
        gapMinSeconds: 0,
        gapMaxSeconds: 0,
        maxPerDay: dtEnableDailyCap ? (dtMaxPerDay ?? 1000) : null,
      },
    ];
  }, [selectedDtInstanceId, dtEnableWindow, dtStartTime, dtEndTime, dtEnableDailyCap, dtMaxPerDay]);

  const activeChannelsPayload =
    broadcastType === 'doubletick_template' ? dtChannelsPayload : channelsPayload;

  const previewEnabled = opened && activeChannelsPayload.length > 0;
  const {
    data: preview,
    isFetching: previewLoading,
    isError: previewIsError,
    error: previewErr,
  } = useQuery<PreviewResponse>({
    queryKey: [
      'broadcast-preview',
      broadcastType,
      initialLeadQuery,
      initialFilterSpec,
      activeChannelsPayload,
      timezoneMode,
      strictTimezone,
      allowOverflow,
    ],
    queryFn: () =>
      api.post('/v1/broadcasts/preview', {
        broadcastType,
        leadQuery: initialLeadQuery,
        filterSpec: initialFilterSpec,
        channels: activeChannelsPayload,
        timezoneMode,
        strictTimezone,
        allowOverflow:
          broadcastType === 'evolution' && allowOverflow && selectedIds.length >= 2,
      }),
    enabled: previewEnabled,
    staleTime: 8_000,
  });

  const toggleInstance = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      const inst = instanceList.find((i) => i.id === id);
      setChannelDrafts((drafts) => ({
        ...drafts,
        [id]: drafts[id] || {
          whatsappInstanceId: id,
          startTime: inst?.followupStartTime || '09:00',
          endTime: inst?.followupEndTime || '18:00',
          gapMinSeconds: 20,
          gapMaxSeconds: 30,
          maxPerDay: defaultBroadcastQuota(
            inst?.followupStartTime || '09:00',
            inst?.followupEndTime || '18:00',
            20,
          ),
        },
      }));
      return [...prev, id];
    });
  };

  const patchChannel = (id: string, patch: Partial<ChannelDraft>) => {
    setChannelDrafts((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || {
          whatsappInstanceId: id,
          startTime: '09:00',
          endTime: '18:00',
          gapMinSeconds: 20,
          gapMaxSeconds: 30,
          maxPerDay: defaultBroadcastQuota('09:00', '18:00', 20),
        }),
        ...patch,
      },
    }));
  };

  const filledVariants = useMemo(
    () => variants.filter((v) => v.body.trim()),
    [variants],
  );

  const patchVariant = (index: number, patch: Partial<MessageVariantDraft>) => {
    setVariants((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  };

  const generateMutation = useMutation({
    mutationFn: () =>
      api.post<{ variants: string[] }>('/v1/broadcasts/generate-variants', {
        messageBody:
          messageBody.trim() || filledVariants[0]?.body.trim() || '',
        count: Math.min(
          10,
          Math.max(3, variants.length || 3),
        ),
      }),
    onSuccess: (res) => {
      setMessageMode('variants');
      const texts = (res.variants || []).map((v) => v.trim()).filter(Boolean);
      setVariants((prev) => {
        const next = texts.map((body, i) => ({
          body,
          productId: prev[i]?.productId ?? null,
        }));
        while (next.length < 2) next.push(emptyVariant());
        return next;
      });
      notifications.show({ color: 'primary', message: t('webMore.broadcasts.variantsGenerated') });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        message: err?.message || t('webMore.broadcasts.variantsFailed'),
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (broadcastType === 'doubletick_template') {
        const created = await api.post<{ id: string }>('/v1/broadcasts', {
          name: name.trim(),
          broadcastType: 'doubletick_template',
          templateName: selectedTemplate?.name,
          templateLanguage: selectedTemplate?.language || 'en',
          templatePlaceholders: dtPlaceholders,
          templateHeader: mediaHeader && selectedMediaUrl
            ? { type: selectedTemplate?.headerType, mediaUrl: selectedMediaUrl }
            : hasHeaderVariable && headerPlaceholder.trim()
              ? { type: 'TEXT', placeholder: headerPlaceholder.trim() }
              : undefined,
          messageBody: selectedTemplate?.bodyText || selectedTemplate?.name,
          leadQuery: initialLeadQuery,
          filterSpec: initialFilterSpec,
          channels: dtChannelsPayload,
          timezoneMode: dtEnableWindow ? timezoneMode : 'strict',
          strictTimezone,
          allowOverflow: false,
        });
        return api.post(`/v1/broadcasts/${created.id}/start`);
      }

      const variantPayload =
        messageMode === 'variants'
          ? filledVariants.map((v) => ({
              body: v.body.trim(),
              productId: v.productId || null,
            }))
          : [
              {
                body: messageBody.trim(),
                productId: productIds[0] || null,
              },
            ];
      const created = await api.post<{ id: string }>('/v1/broadcasts', {
        name: name.trim(),
        broadcastType: 'evolution',
        leadQuery: initialLeadQuery,
        filterSpec: initialFilterSpec,
        productIds: [
          ...new Set(
            variantPayload
              .map((v) => v.productId)
              .filter((id): id is string => Boolean(id)),
          ),
        ],
        messageBody:
          messageMode === 'same'
            ? messageBody.trim()
            : filledVariants[0]?.body.trim() || '',
        messageMode,
        variants: variantPayload,
        timezoneMode,
        strictTimezone,
        allowOverflow: allowOverflow && selectedIds.length >= 2,
        channels: channelsPayload,
      });
      return api.post(`/v1/broadcasts/${created.id}/start`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['broadcasts'] });
      notifications.show({ color: 'primary', message: t('webMore.broadcasts.started') });
      onClose();
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        message: err?.message || t('webMore.broadcasts.startFailed'),
      });
    },
  });

  const tzOptions = timeZoneSelectData(strictTimezone, browserTimeZone(reportingTimeZone()));

  const dtTemplateReady = Boolean(selectedDtInstanceId) && Boolean(selectedTemplate) && validMediaUrl &&
    (!mediaHeader || Boolean(selectedMediaUrl)) &&
    (!hasHeaderVariable || Boolean(headerPlaceholder.trim())) &&
    dtPlaceholders.length === placeholderCount &&
    dtPlaceholders.every((value) => value.trim().length > 0);

  const canNext =
    step === 0
      ? name.trim().length > 0
      : step === 1
        ? broadcastType === 'doubletick_template'
          ? Boolean(selectedDtInstanceId)
          : selectedIds.length > 0
        : step === 2
          ? broadcastType === 'doubletick_template'
            ? dtTemplateReady
            : messageMode === 'same'
              ? messageBody.trim().length > 0
              : filledVariants.length >= 2
          : true;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('webMore.broadcasts.create')}
      fullScreen
      closeButtonProps={{ 'aria-label': t('webMore.broadcasts.closeWizard') }}
      radius={0}
      padding="md"
      transitionProps={{ duration: 0 }}
      overlayProps={{ backgroundOpacity: 0.7 }}
      styles={{
        inner: {
          padding: 0,
          alignItems: 'stretch',
        },
        content: {
          width: '100vw',
          maxWidth: '100vw',
          height: '100dvh',
          maxHeight: '100dvh',
          margin: 0,
          borderRadius: 0,
          border: 'none',
          flex: '1 1 auto',
          background: 'var(--color-bg-card)',
          color: 'var(--color-text-primary)',
        },
        header: {
          background: 'var(--color-bg-card)',
          color: 'var(--color-text-primary)',
        },
        body: {
          display: 'flex',
          flexDirection: 'column',
          height: 'calc(100dvh - 68px)',
          maxHeight: 'calc(100dvh - 68px)',
          overflow: 'hidden',
          paddingTop: 8,
        },
      }}
    >
      <Stack gap="md" style={{ flex: 1, minHeight: 0 }}>
        <SegmentedControl
          value={String(step)}
          onChange={(v) => setStep(Number(v))}
          data={[
            { value: '0', label: t('webMore.broadcasts.stepAudience') },
            {
              value: '1',
              label:
                broadcastType === 'doubletick_template'
                  ? 'DoubleTick WABA'
                  : t('webMore.broadcasts.stepChannels'),
            },
            {
              value: '2',
              label:
                broadcastType === 'doubletick_template'
                  ? t('webMore.broadcasts.stepMetaTemplate')
                  : t('webMore.broadcasts.stepMessage'),
            },
            { value: '3', label: t('webMore.broadcasts.stepReview') },
          ]}
        />

        <Box style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        {step === 0 && (
          <Stack gap="sm">
            <TextInput
              label={t('webMore.broadcasts.nameLabel')}
              placeholder={t('webMore.broadcasts.namePh')}
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              required
            />

            <Stack gap="xs">
              <Text size="sm" fw={600}>
                {t('webMore.broadcasts.engineType')}
              </Text>
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <Paper
                  withBorder
                  p="sm"
                  radius="md"
                  onClick={() => setBroadcastType('evolution')}
                  style={{
                    cursor: 'pointer',
                    borderColor:
                      broadcastType === 'evolution'
                        ? 'var(--mantine-color-primary-5)'
                        : 'var(--color-border-default)',
                    background:
                      broadcastType === 'evolution'
                        ? 'var(--mantine-color-primary-light)'
                        : undefined,
                  }}
                >
                  <Group justify="space-between" mb={4}>
                    <Group gap="xs">
                      <IconBrandWhatsapp size={18} color="var(--mantine-color-primary-6)" />
                      <Text size="sm" fw={600}>
                        {UNOFFICIAL_WHATSAPP_API_LABEL}
                      </Text>
                    </Group>
                    <Badge size="xs" variant="light" color="neutral">
                      {t('webMore.broadcasts.unofficial')}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t('webMore.broadcasts.unofficialHelp')}
                  </Text>
                </Paper>

                <Paper
                  withBorder
                  p="sm"
                  radius="md"
                  onClick={() => setBroadcastType('doubletick_template')}
                  style={{
                    cursor: 'pointer',
                    borderColor:
                      broadcastType === 'doubletick_template'
                        ? 'var(--mantine-color-primary-5)'
                        : 'var(--color-border-default)',
                    background:
                      broadcastType === 'doubletick_template'
                        ? 'var(--mantine-color-primary-light)'
                        : undefined,
                  }}
                >
                  <Group justify="space-between" mb={4}>
                    <Group gap="xs">
                      <IconBolt size={18} color="var(--mantine-color-info-6)" />
                      <Text size="sm" fw={600}>
                        DoubleTick (Meta WABA)
                      </Text>
                    </Group>
                    <Badge size="xs" variant="filled" color="info">
                      {t('webMore.broadcasts.officialWaba')}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {t('webMore.broadcasts.officialHelp')}
                  </Text>
                </Paper>
              </SimpleGrid>
            </Stack>

            {(() => {
              // No filter at all means "message every lead": say so plainly before anyone goes further.
              const noFilter =
                !(initialFilterSpec?.filters?.length) &&
                !Object.entries(initialLeadQuery || {}).some(
                  ([k, v]) => k !== 'page' && k !== 'limit' && v != null && String(v).trim() !== '',
                );
              return (
                <Alert color={noFilter ? 'warning' : 'primary'} variant="light">
                  <Text fw={700} size="lg">
                    {t('webMore.broadcasts.nLeads', { n: (matchedLeadCount ?? preview?.totalMatched ?? 0).toLocaleString() })}
                  </Text>
                  <Text size="sm">
                    {noFilter ? t('webMore.broadcasts.noFilterWarn') : t('webMore.broadcasts.matchingHelp')}
                  </Text>
                </Alert>
              );
            })()}

            {broadcastType === 'doubletick_template' ? (
              !selectedDtInstanceId ? (
                <Text size="sm" c="dimmed">
                  {t('webMore.broadcasts.pickDtNext')}
                </Text>
              ) : previewLoading ? (
                <Loader size="sm" />
              ) : previewIsError ? (
                <Alert color="danger">
                  {(previewErr as Error)?.message || t('webMore.broadcasts.previewFailed')}
                </Alert>
              ) : preview ? (
                <Text size="sm">
                  {t('webMore.broadcasts.sendableOf', { n: preview.sendable, total: preview.totalMatched })}
                  {preview.skipped ? ` · ${t('webMore.productParts.nSkipped', { n: preview.skipped })}` : ''}
                </Text>
              ) : null
            ) : selectedIds.length === 0 ? (
              <Text size="sm" c="dimmed">
                {t('webMore.broadcasts.pickUnofficialNext', { api: UNOFFICIAL_WHATSAPP_API_LABEL })}
              </Text>
            ) : previewLoading ? (
              <Loader size="sm" />
            ) : previewIsError ? (
              <Alert color="danger">
                {(previewErr as Error)?.message || t('webMore.broadcasts.previewFailed')}
              </Alert>
            ) : preview ? (
              <Text size="sm">
                {t('webMore.broadcasts.sendableOf', { n: preview.sendable, total: preview.totalMatched })}
                {preview.skipped ? ` · ${t('webMore.productParts.nSkipped', { n: preview.skipped })}` : ''}
              </Text>
            ) : null}
          </Stack>
        )}

        {step === 1 && broadcastType === 'doubletick_template' && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('webWaCloud.bc.stepHelp')}
            </Text>
            {dtInstancesLoading ? (
              <Loader size="sm" />
            ) : dtInstancesError ? (
              <Alert color="danger">
                {(dtInstancesErr as Error)?.message || t('webMore.broadcasts.dtLoadFailed')}
              </Alert>
            ) : dtInstanceList.length === 0 ? (
              <Alert color="caution">
                {t('webWaCloud.bc.none')}
              </Alert>
            ) : (
              dtInstanceList.map((inst) => {
                const checked = selectedDtInstanceId === inst.id;
                return (
                  <Paper
                    key={inst.id}
                    withBorder
                    p="sm"
                    radius="md"
                    onClick={() => setSelectedDtInstanceId(inst.id)}
                    style={{
                      cursor: 'pointer',
                      borderColor: checked
                        ? 'var(--mantine-color-info-6)'
                        : 'var(--color-border-default)',
                      background: checked
                        ? 'var(--mantine-color-info-light)'
                        : undefined,
                    }}
                  >
                    <Group justify="space-between">
                      <Group gap="xs">
                        <Radio
                          checked={checked}
                          onChange={() => setSelectedDtInstanceId(inst.id)}
                          value={inst.id}
                        />
                        <div>
                          <Text fw={600} size="sm">
                            {inst.name}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {t('webWaCloud.bc.officialNumber', {
                              provider: whatsappProviderLabel(inst.provider),
                              id: inst.providerInstanceId || t('webMore.broadcasts.default'),
                            })}
                          </Text>
                        </div>
                      </Group>
                      <Badge
                        size="sm"
                        variant="light"
                        color={inst.hasApiKey ? 'primary' : 'warning'}
                      >
                        {inst.hasApiKey ? t('webMore.broadcasts.ready') : t('webMore.broadcasts.missingKey')}
                      </Badge>
                    </Group>
                  </Paper>
                );
              })
            )}

            <Divider label={t('webMore.broadcasts.hoursTz')} labelPosition="left" my="xs" />
            <Paper
              withBorder
              p="sm"
              radius="md"
              style={{
                borderColor: 'var(--color-border-default)',
                background: 'var(--color-bg-card, transparent)',
              }}
            >
              <Group justify="space-between" align="center">
                <Box>
                  <Text fw={600} size="sm">
                    {t('webMore.broadcasts.restrictHours')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {dtEnableWindow
                      ? t('webMore.broadcasts.restrictOn')
                      : t('webMore.broadcasts.restrictOff')}
                  </Text>
                </Box>
                <Switch
                  checked={dtEnableWindow}
                  onChange={(e) => setDtEnableWindow(e.currentTarget.checked)}
                  size="md"
                  color="info"
                  aria-label={t('webMore.broadcasts.toggleHours')}
                />
              </Group>

              {dtEnableWindow && (
                <Stack gap="xs" mt="sm" pt="xs" style={{ borderTop: '1px solid var(--color-border-default)' }}>
                  <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                    <TextInput
                      type="time"
                      label={t('webMore.broadcasts.startTime')}
                      value={dtStartTime}
                      onChange={(e) => setDtStartTime(e.currentTarget.value)}
                    />
                    <TextInput
                      type="time"
                      label={t('webMore.broadcasts.endTime')}
                      value={dtEndTime}
                      onChange={(e) => setDtEndTime(e.currentTarget.value)}
                    />
                  </SimpleGrid>

                  <Box mt="xs">
                    <Text size="xs" fw={500} mb={4}>
                      {t('webMore.broadcasts.tzMode')}
                    </Text>
                    <SegmentedControl
                      fullWidth
                      value={timezoneMode}
                      onChange={(v) => setTimezoneMode(v as 'strict' | 'customer_phone')}
                      data={[
                        { value: 'customer_phone', label: t('webMore.broadcasts.tzCustomerAuto') },
                        { value: 'strict', label: t('webMore.broadcasts.tzFixed') },
                      ]}
                    />
                  </Box>

                  {timezoneMode === 'customer_phone' ? (
                    <Text size="xs" c="dimmed">
                      {t('webMore.broadcasts.tzCustomerHelp', { start: dtStartTime, end: dtEndTime, tz: strictTimezone })}
                    </Text>
                  ) : (
                    <Select
                      label={t('webMore.broadcasts.tzFixed')}
                      data={tzOptions}
                      value={strictTimezone}
                      onChange={(v) => setStrictTimezone(v || reportingTimeZone())}
                      searchable
                      allowDeselect={false}
                    />
                  )}

                  {preview?.tzHistogram && Object.keys(preview.tzHistogram).length > 0 && (
                    <Box mt="xs">
                      <Text size="xs" fw={600} c="dimmed" mb={2}>
                        {t('webMore.broadcasts.detectedCountries')}
                      </Text>
                      <Group gap={6}>
                        {Object.entries(preview.tzHistogram).map(([code, count]) => (
                          <Badge key={code} size="xs" variant="light" color="info">
                            {code}: {count}
                          </Badge>
                        ))}
                      </Group>
                    </Box>
                  )}
                </Stack>
              )}
            </Paper>

            <Divider label={t('webMore.broadcasts.dailyLimit')} labelPosition="left" my="xs" />
            <Paper
              withBorder
              p="sm"
              radius="md"
              style={{
                borderColor: 'var(--color-border-default)',
                background: 'var(--color-bg-card, transparent)',
              }}
            >
              <Group justify="space-between" align="center">
                <Box>
                  <Text fw={600} size="sm">
                    {t('webMore.broadcasts.dailyCap')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {dtEnableDailyCap
                      ? t('webMore.broadcasts.dailyCapOn')
                      : t('webMore.broadcasts.dailyCapOff')}
                  </Text>
                </Box>
                <Switch
                  checked={dtEnableDailyCap}
                  onChange={(e) => setDtEnableDailyCap(e.currentTarget.checked)}
                  size="md"
                  color="info"
                  aria-label={t('webMore.broadcasts.toggleCap')}
                />
              </Group>

              {dtEnableDailyCap && (
                <Box mt="sm" pt="xs" style={{ borderTop: '1px solid var(--color-border-default)' }}>
                  <NumberInput
                    label={t('webMore.broadcasts.maxPerDay')}
                    description={t('webMore.broadcasts.maxPerDayHelp')}
                    min={1}
                    max={50000}
                    value={dtMaxPerDay}
                    onChange={(v) => setDtMaxPerDay(typeof v === 'number' ? v : 1000)}
                    style={{ maxWidth: 280 }}
                  />
                </Box>
              )}
            </Paper>

            {preview && (
              <Text size="xs" c="dimmed">
                {t('webMore.broadcasts.readyForBlast', { n: preview.sendable })}
              </Text>
            )}
          </Stack>
        )}

        {step === 1 && broadcastType === 'evolution' && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('webMore.broadcasts.channelsHelp', { api: UNOFFICIAL_WHATSAPP_API_LABEL })}
            </Text>
            {instancesError ? (
              <Alert color="danger">
                {(instancesErr as Error)?.message ||
                  t('webMore.broadcasts.numbersLoadFailed', { api: UNOFFICIAL_WHATSAPP_API_LABEL })}
              </Alert>
            ) : connected.length === 0 ? (
              <Alert color="danger">{t('webMore.broadcasts.noConnected', { api: UNOFFICIAL_WHATSAPP_API_LABEL })}</Alert>
            ) : (
              connected.map((inst) => {
                const checked = selectedIds.includes(inst.id);
                const draft = channelDrafts[inst.id];
                const quotaRow = preview?.byInstance.find(
                  (row) => row.instanceId === inst.id,
                );
                return (
                  <Stack
                    key={inst.id}
                    gap={6}
                    p="sm"
                    style={{
                      border: '1px solid var(--color-border-default)',
                      borderRadius: 8,
                    }}
                  >
                    <Checkbox
                      checked={checked}
                      label={inst.name}
                      onChange={() => toggleInstance(inst.id)}
                    />
                    {checked && (
                      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
                        <TextInput
                          type="time"
                          label={t('webMore.broadcasts.startShort')}
                          value={draft?.startTime || '09:00'}
                          onChange={(e) =>
                            patchChannel(inst.id, {
                              startTime: e.currentTarget.value,
                            })
                          }
                        />
                        <TextInput
                          type="time"
                          label={t('webMore.broadcasts.endShort')}
                          value={draft?.endTime || '18:00'}
                          onChange={(e) =>
                            patchChannel(inst.id, {
                              endTime: e.currentTarget.value,
                            })
                          }
                        />
                        <NumberInput
                          label={t('webMore.broadcasts.gapMin')}
                          min={15}
                          max={300}
                          value={draft?.gapMinSeconds ?? 20}
                          onChange={(v) =>
                            patchChannel(inst.id, {
                              gapMinSeconds: typeof v === 'number' ? v : 20,
                            })
                          }
                        />
                        <NumberInput
                          label={t('webMore.broadcasts.gapMax')}
                          min={15}
                          max={300}
                          value={draft?.gapMaxSeconds ?? 30}
                          onChange={(v) =>
                            patchChannel(inst.id, {
                              gapMaxSeconds: typeof v === 'number' ? v : 30,
                            })
                          }
                        />
                        <NumberInput
                          label={t('webMore.broadcasts.dailyQuota')}
                          description={t('webMore.broadcasts.dailyQuotaHelp')}
                          min={1}
                          max={10000}
                          value={
                            draft?.maxPerDay ??
                            defaultBroadcastQuota(
                              draft?.startTime || '09:00',
                              draft?.endTime || '18:00',
                              draft?.gapMinSeconds ?? 20,
                            )
                          }
                          onChange={(v) =>
                            patchChannel(inst.id, {
                              maxPerDay:
                                typeof v === 'number'
                                  ? v
                                  : defaultBroadcastQuota(
                                      draft?.startTime || '09:00',
                                      draft?.endTime || '18:00',
                                      draft?.gapMinSeconds ?? 20,
                                    ),
                            })
                          }
                        />
                      </SimpleGrid>
                    )}
                    {checked && quotaRow && (
                      <Text size="xs" c={quotaRow.overQuota ? 'warning' : 'dimmed'}>
                        {t('webMore.broadcasts.quotaSplit', {
                          pref: quotaRow.preferred ?? 0,
                          rr: quotaRow.roundRobin ?? 0,
                          n: quotaRow.assigned,
                        })}
                        <br />
                        {t('webMore.broadcasts.quotaToday', {
                          used: quotaRow.quota?.used,
                          left: `${quotaRow.quota?.remaining}/${quotaRow.quota?.capacity}`,
                        })}
                      </Text>
                    )}
                  </Stack>
                );
              })
            )}
            <Switch
              checked={allowOverflow}
              onChange={(e) => setAllowOverflow(e.currentTarget.checked)}
              label={t('webMore.broadcasts.overflowLabel')}
              disabled={selectedIds.length < 2}
            />
            <SegmentedControl
              value={timezoneMode}
              onChange={(v) =>
                setTimezoneMode(v as 'strict' | 'customer_phone')
              }
              data={[
                { value: 'strict', label: t('webMore.broadcasts.tzOurs') },
                { value: 'customer_phone', label: t('webMore.broadcasts.tzCustomerCountry') },
              ]}
            />
            {timezoneMode === 'strict' && (
              <Select
                label={t('webMore.broadcasts.timezone')}
                data={tzOptions}
                value={strictTimezone}
                onChange={(v) => setStrictTimezone(v || reportingTimeZone())}
                searchable
                allowDeselect={false}
              />
            )}
            {timezoneMode === 'customer_phone' && (
              <Text size="xs" c="dimmed">
                {t('webMore.broadcasts.tzEvalHelp', { tz: strictTimezone })}
              </Text>
            )}
            {preview?.tzHistogram && (
              <Text size="xs" c="dimmed">
                {Object.entries(preview.tzHistogram)
                  .map(([k, n]) => `${n} ${k}`)
                  .join(' · ')}
              </Text>
            )}
          </Stack>
        )}

        {step === 2 && broadcastType === 'doubletick_template' && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('webMore.broadcasts.chooseTemplateHelp')}
            </Text>

            {templatesLoading ? (
              <Group gap="xs">
                <Loader size="sm" />
                <Text size="sm">{t('webMore.broadcasts.loadingTemplates')}</Text>
              </Group>
            ) : templatesError ? (
              <Alert color="danger">
                {(templatesErr as Error)?.message || t('webMore.broadcasts.templatesFailed')}
              </Alert>
            ) : templatesList.length === 0 ? (
              <Alert color="caution">
                {t('webMore.broadcasts.noTemplates')}
              </Alert>
            ) : (
              <Stack gap="sm">
                <TextInput label={t('webMore.broadcasts.chooseTemplate')} placeholder={t('webMore.broadcasts.searchTemplatePh')} value={templateSearch} onChange={(event) => setTemplateSearch(event.currentTarget.value)} leftSection={<IconSearch size={16} />} />
                <Radio.Group value={selectedTemplateKey || ''} onChange={setSelectedTemplateKey} aria-label={t('webMore.broadcasts.templatesAria')}>
                  <Stack gap="sm">
                    {visibleTemplates.map((template) => {
                      const key = `${template.name}::${template.language}`;
                      return (
                        <Radio.Card key={key} value={key} p="md" radius="md" withBorder>
                          <Group justify="space-between" mb="xs">
                            <Group gap="sm"><Radio.Indicator /><Text fw={700}>{template.name}</Text></Group>
                            <Badge color="success">{template.language} · {template.category || 'TEMPLATE'}</Badge>
                          </Group>
                          {template.headerType === 'IMAGE' && template.headerMediaUrl && <MantineImage src={template.headerMediaUrl} alt={t('webMore.broadcasts.templateImageAlt', { name: template.name })} h={180} fit="contain" loading="lazy" mb="sm" />}
                          {template.headerType && template.headerType !== 'TEXT' && !template.headerMediaUrl && <Text size="xs" c="dimmed" mb="xs">{t('webMore.broadcasts.headerAddUrl', { type: template.headerType })}</Text>}
                          {template.headerType && ['VIDEO', 'DOCUMENT'].includes(template.headerType) && template.headerMediaUrl && <Text size="xs" c="dimmed" mb="xs">{template.headerType} · {template.headerMediaUrl}</Text>}
                          {template.headerText && <Text fw={600} size="sm" mb="xs">{template.headerText}</Text>}
                          <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{template.bodyText || t('webMore.broadcasts.noTextPreview')}</Text>
                          {template.footerText && <Text size="xs" c="dimmed" mt="xs">{template.footerText}</Text>}
                          {template.buttons?.map((button, index) => <Badge key={index} variant="outline" mt="xs" mr="xs">{button.text}</Badge>)}
                        </Radio.Card>
                      );
                    })}
                    {visibleTemplates.length === 0 && <Text c="dimmed">{t('webMore.broadcasts.noTemplatesSearch')}</Text>}
                  </Stack>
                </Radio.Group>
              </Stack>
            )}

            {selectedTemplate && (
              <Paper
                withBorder
                p="md"
                radius="md"
                style={{
                  background: 'var(--color-bg-card)',
                  maxWidth: 520,
                  alignSelf: 'flex-start',
                  width: '100%',
                }}
              >
                <Group justify="space-between" mb="xs">
                  <Badge color="success" variant="light" size="sm">
                    {selectedTemplate.category || 'TEMPLATE'} · {selectedTemplate.language}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    {t('webMore.broadcasts.officialPreview')}
                  </Text>
                </Group>

                {/* WhatsApp Chat Bubble Mockup */}
                <Box
                  p="sm"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)',
                    border: '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 25%, transparent)',
                    borderRadius: 12,
                    fontSize: 14,
                    lineHeight: 1.5,
                  }}
                >
                  {selectedTemplate.headerType === 'IMAGE' && selectedMediaUrl && validMediaUrl && <MantineImage src={selectedMediaUrl} alt={t('webMore.broadcasts.selectedTemplateImage')} fit="contain" mah={300} mb="sm" />}
                  {selectedTemplate.headerType === 'VIDEO' && selectedMediaUrl && validMediaUrl && <video src={selectedMediaUrl} controls preload="metadata" style={{ width: '100%', maxHeight: 300 }} />}
                  {selectedTemplate.headerType === 'DOCUMENT' && selectedMediaUrl && validMediaUrl && <Button component="a" href={selectedMediaUrl} target="_blank" rel="noopener noreferrer" mb="sm">{t('webMore.broadcasts.previewDocument')}</Button>}
                  {selectedTemplate.headerText && (
                    <Text fw={700} size="sm" mb={6}>
                      {selectedTemplate.headerText.replaceAll('{{1}}', headerPlaceholder || '{{1}}')}
                    </Text>
                  )}
                  <Text
                    size="sm"
                    style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                  >
                    {(() => {
                      let text = selectedTemplate.bodyText || '';
                      dtPlaceholders.forEach((val, idx) => {
                        const marker = `{{${idx + 1}}}`;
                        const displayVal = val.trim() ? val : `[${marker}]`;
                        text = text.replaceAll(marker, displayVal);
                      });
                      return text;
                    })()}
                  </Text>
                  {selectedTemplate.footerText && <Text size="xs" c="dimmed" mt="xs">{selectedTemplate.footerText}</Text>}
                  {selectedTemplate.buttons && selectedTemplate.buttons.length > 0 && (
                    <Stack gap={4} mt="sm">
                      {selectedTemplate.buttons.map((btn, bi) => (
                        <Button
                          key={bi}
                          variant="light"
                          color="primary"
                          size="xs"
                          fullWidth
                          disabled
                        >
                          {btn.text}
                        </Button>
                      ))}
                    </Stack>
                  )}
                </Box>
              </Paper>
            )}

            {mediaHeader && <TextInput label={t('webMore.broadcasts.templateMediaUrl', { type: selectedTemplate?.headerType?.toLowerCase() })} description={t('webMore.broadcasts.templateMediaHelp')} placeholder="https://example.com/photo.jpg" value={templateMediaUrl ?? selectedTemplate?.headerMediaUrl ?? ''} onChange={(event) => setTemplateMediaUrl(event.currentTarget.value)} error={!validMediaUrl ? t('webMore.broadcasts.enterHttpsUrl') : !selectedMediaUrl ? t('webMore.broadcasts.mediaUrlRequired') : undefined} required />}
            {hasHeaderVariable && <TextInput label={t('webMore.broadcasts.headerVariable', { v: '{{1}}' })} value={headerPlaceholder} onChange={(event) => setHeaderPlaceholder(event.currentTarget.value)} required />}
            <Text size="xs" c="dimmed">{t('webMore.broadcasts.approvedTextFixed')}</Text>

            {placeholderCount > 0 && (
              <Stack gap="xs" mt="xs">
                <Text size="sm" fw={600}>
                  {t('webMore.broadcasts.templateVars', { n: placeholderCount })}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webMore.broadcasts.varsTipBefore')} <Code>{'{name}'}</Code> {t('webMore.broadcasts.varsTipAfter')}
                </Text>
                {Array.from({ length: placeholderCount }).map((_, idx) => (
                  <TextInput
                    key={idx}
                    label={t('webMore.broadcasts.variableN', { v: `{{${idx + 1}}}` })}
                    placeholder={idx === 0 ? t('webMore.broadcasts.varPh1', { name: '{name}' }) : t('webMore.broadcasts.varPh')}
                    value={dtPlaceholders[idx] || ''}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setDtPlaceholders((prev) => {
                        const next = [...prev];
                        next[idx] = val;
                        return next;
                      });
                    }}
                  />
                ))}
              </Stack>
            )}

            {selectedTemplate && placeholderCount === 0 && (
              <Alert color="info" variant="light">
                {t('webMore.broadcasts.noVars')}
              </Alert>
            )}
          </Stack>
        )}

        {step === 2 && broadcastType === 'evolution' && (
          <Stack gap="sm">
            <Group>
              <SegmentedControl
                value={messageMode}
                onChange={(v) => {
                  const next = v as 'same' | 'variants';
                  setMessageMode(next);
                  setActiveVariantIndex(0);
                  if (
                    next === 'variants' &&
                    !variants.some((row) => row.body.trim())
                  ) {
                    setVariants([
                      {
                        body: messageBody,
                        productId: productIds[0] || null,
                      },
                      emptyVariant(),
                    ]);
                  }
                  if (next === 'same' && !messageBody.trim()) {
                    const first = variants.find((row) => row.body.trim());
                    if (first) {
                      setMessageBody(first.body);
                      if (first.productId) setProductIds([first.productId]);
                    }
                  }
                }}
                data={[
                  { value: 'same', label: t('webMore.broadcasts.sameMessage') },
                  { value: 'variants', label: t('webMore.broadcasts.variants') },
                ]}
              />
              <Button
                variant="light"
                size="xs"
                loading={generateMutation.isPending}
                onClick={() => generateMutation.mutate()}
                disabled={
                  !(messageBody.trim() || filledVariants[0]?.body.trim())
                }
              >
                {t('webMore.broadcasts.generateVariants')}
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webMore.broadcasts.oneProductHelp')}
            </Text>
            <TextInput
              label={t('webMore.broadcasts.searchProducts')}
              placeholder={t('webMore.broadcasts.searchProductsPh')}
              leftSection={<IconSearch size={16} />}
              rightSection={
                productSearch ? (
                  <ActionIcon
                    variant="subtle"
                    color="neutral"
                    aria-label={t('webMore.broadcasts.clearProductSearch')}
                    onClick={() => setProductSearch('')}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                ) : productsFetching && !isFetchingNextPage ? (
                  <Loader size={14} />
                ) : null
              }
              value={productSearch}
              onChange={(e) => setProductSearch(e.currentTarget.value)}
            />
            {catalogHint && (
              <Text size="xs" c="dimmed">
                {catalogHint}
              </Text>
            )}
            {messageMode === 'variants' && (
              <Text size="xs" c="dimmed">
                {t('webMore.broadcasts.clickVariantHelp')}
              </Text>
            )}
            {productsLoading && products.length === 0 ? (
              <Loader size="sm" />
            ) : (
              <ProductAttachGrid
                products={products}
                selectedId={
                  messageMode === 'same'
                    ? productIds[0] || null
                    : variants[activeVariantIndex]?.productId || null
                }
                onSelect={(id) => {
                  if (messageMode === 'same') {
                    setProductIds(id ? [id] : []);
                    return;
                  }
                  patchVariant(activeVariantIndex, { productId: id });
                }}
                height="min(42vh, 460px)"
                hasMore={Boolean(hasNextPage)}
                loadingMore={isFetchingNextPage}
                onLoadMore={() => fetchNextPage()}
              />
            )}
            {messageMode === 'same' ? (
              <Textarea
                label={t('webMore.broadcasts.stepMessage')}
                minRows={5}
                value={messageBody}
                onChange={(e) => setMessageBody(e.currentTarget.value)}
                required
              />
            ) : (
              <>
                {variants.map((row, i) => {
                  const active = i === activeVariantIndex;
                  return (
                    <Paper
                      key={i}
                      withBorder
                      p="sm"
                      radius="md"
                      onClick={() => setActiveVariantIndex(i)}
                      style={{
                        cursor: 'pointer',
                        borderColor: active
                          ? 'var(--mantine-color-primary-5)'
                          : 'var(--color-border-default)',
                        background: active
                          ? 'var(--mantine-color-primary-light)'
                          : undefined,
                      }}
                    >
                      <Group justify="space-between" mb={6}>
                        <Text size="sm" fw={600}>
                          {t('webMore.broadcasts.variantN', { n: i + 1 })}
                          {active ? ` · ${t('webMore.broadcasts.pickingProduct')}` : ''}
                        </Text>
                        {variants.length > 2 && (
                          <ActionIcon
                            variant="subtle"
                            color="danger"
                            aria-label={t('webMore.broadcasts.removeVariant', { n: i + 1 })}
                            onClick={(e) => {
                              e.stopPropagation();
                              setVariants((prev) =>
                                prev.filter((_, idx) => idx !== i),
                              );
                              setActiveVariantIndex((cur) => {
                                if (cur === i) return Math.max(0, i - 1);
                                if (cur > i) return cur - 1;
                                return cur;
                              });
                            }}
                          >
                            <IconTrash size={14} />
                          </ActionIcon>
                        )}
                      </Group>
                      <Textarea
                        minRows={3}
                        value={row.body}
                        onChange={(e) =>
                          patchVariant(i, { body: e.currentTarget.value })
                        }
                        placeholder={t('webMore.broadcasts.variantPh')}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <Group gap="xs" mt="sm">
                        <Text size="sm" c={row.productId ? undefined : 'dimmed'}>
                          {row.productId
                            ? productName(row.productId)
                            : t('webMore.broadcasts.noProductYet')}
                        </Text>
                        {row.productId && (
                          <ActionIcon
                            variant="subtle"
                            color="neutral"
                            aria-label={t('webMore.broadcasts.clearVariantProduct', { n: i + 1 })}
                            onClick={(e) => {
                              e.stopPropagation();
                              patchVariant(i, { productId: null });
                            }}
                          >
                            <IconX size={14} />
                          </ActionIcon>
                        )}
                      </Group>
                    </Paper>
                  );
                })}
                {variants.length < MAX_MESSAGE_VARIANTS && (
                  <Button
                    variant="subtle"
                    size="xs"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => {
                      setVariants((prev) => [...prev, emptyVariant()]);
                      setActiveVariantIndex(variants.length);
                    }}
                  >
                    {t('webMore.broadcasts.addVariant')}
                  </Button>
                )}
              </>
            )}
          </Stack>
        )}

        {step === 3 && broadcastType === 'doubletick_template' && (
          <Stack gap="sm">
            {previewLoading ? (
              <Loader size="sm" />
            ) : previewIsError ? (
              <Alert color="danger">
                {(previewErr as Error)?.message || t('webMore.broadcasts.previewFailed')}
              </Alert>
            ) : (
              <>
                <Paper withBorder p="md" radius="md">
                  <Stack gap="xs">
                    <Group justify="space-between">
                      <Text fw={700} size="md">
                        {name || t('webMore.broadcasts.untitled')}
                      </Text>
                      <Badge color="info" variant="filled">
                        DoubleTick WABA
                      </Badge>
                    </Group>
                    <Divider my={4} />
                    <Group justify="space-between">
                      <Text size="sm" c="dimmed">
                        {t('webMore.broadcasts.targetLeads')}
                      </Text>
                      <Text size="sm" fw={600}>
                        {t('webMore.broadcasts.leadsOfMatched', { n: preview?.sendable ?? 0, total: preview?.totalMatched ?? 0 })}
                      </Text>
                    </Group>
                    <Group justify="space-between">
                      <Text size="sm" c="dimmed">
                        {t('webMore.broadcasts.metaTemplateColon')}
                      </Text>
                      <Text size="sm" fw={600}>
                        {selectedTemplate?.name} ({selectedTemplate?.language || 'en'})
                      </Text>
                    </Group>
                    <Group justify="space-between">
                      <Text size="sm" c="dimmed">
                        {t('webMore.broadcasts.dtInstanceColon')}
                      </Text>
                      <Text size="sm" fw={600}>
                        {dtInstanceList.find((i) => i.id === selectedDtInstanceId)?.name || t('webMore.broadcasts.selectedInstance')}
                      </Text>
                    </Group>
                    {mediaHeader && selectedMediaUrl && (
                      <Stack gap="xs">
                        <Text size="sm">{selectedTemplate?.headerType}: {selectedMediaUrl}</Text>
                        {selectedTemplate?.headerType === 'IMAGE' && <MantineImage src={selectedMediaUrl} alt={t('webMore.broadcasts.imageToSend')} h={180} fit="contain" />}
                      </Stack>
                    )}
                    {hasHeaderVariable && <Text size="sm">{t('webMore.broadcasts.headerVarValue', { v: headerPlaceholder })}</Text>}
                    <Group justify="space-between">
                      <Text size="sm" c="dimmed">
                        {t('webMore.broadcasts.dailyLimitColon')}
                      </Text>
                      <Text size="sm" fw={600}>
                        {dtEnableDailyCap
                          ? t('webMore.broadcasts.leadsPerDay', { n: (dtMaxPerDay ?? 1000).toLocaleString() })
                          : t('webMore.broadcasts.unlimited')}
                      </Text>
                    </Group>
                    <Group justify="space-between">
                      <Text size="sm" c="dimmed">
                        {t('webMore.broadcasts.sendingHoursColon')}
                      </Text>
                      <Text size="sm" fw={600}>
                        {dtEnableWindow
                          ? `${dtStartTime} – ${dtEndTime} (${
                              timezoneMode === 'customer_phone'
                                ? t('webMore.broadcasts.customerCountryTime')
                                : strictTimezone
                            })`
                          : t('webMore.broadcasts.allDay')}
                      </Text>
                    </Group>
                    {preview?.tzHistogram && Object.keys(preview.tzHistogram).length > 0 && (
                      <Box mt="xs">
                        <Text size="sm" fw={600} mb={4}>
                          {t('webMore.broadcasts.countriesBreakdown')}
                        </Text>
                        <Group gap={6}>
                          {Object.entries(preview.tzHistogram).map(([code, count]) => (
                            <Badge key={code} size="xs" variant="light" color="info">
                              {code}: {count}
                            </Badge>
                          ))}
                        </Group>
                      </Box>
                    )}
                    {dtPlaceholders.length > 0 && (
                      <Box mt="xs">
                        <Text size="sm" fw={600} mb={4}>
                          {t('webMore.broadcasts.templatePlaceholders')}
                        </Text>
                        {dtPlaceholders.map((val, idx) => (
                          <Text key={idx} size="xs" c="dimmed">
                            {`{{${idx + 1}}}`}: &ldquo;{val || '{name}'}&rdquo;
                          </Text>
                        ))}
                      </Box>
                    )}
                  </Stack>
                </Paper>

                <Alert color="primary" variant="light">
                  <Text size="sm" fw={600}>
                    {t('webMore.broadcasts.mirrorTitle')}
                  </Text>
                  <Text size="xs">
                    {t('webMore.broadcasts.mirrorHelp')}
                  </Text>
                </Alert>
              </>
            )}
          </Stack>
        )}

        {step === 3 && broadcastType === 'evolution' && (
          <Stack gap="sm">
            {previewLoading ? (
              <Loader size="sm" />
            ) : previewIsError ? (
              <Alert color="danger">
                {(previewErr as Error)?.message || t('webMore.broadcasts.previewFailed')}
              </Alert>
            ) : (
              <>
                <Text size="sm">
                  {t('webMore.broadcasts.reviewLine', {
                    n: preview?.sendable ?? 0,
                    nums: selectedIds.length,
                    api: UNOFFICIAL_WHATSAPP_API_LABEL,
                  })}{' '}
                  ·{' '}
                  {timezoneMode === 'strict'
                    ? t('webMore.broadcasts.windowIn', { tz: strictTimezone })
                    : t('webMore.broadcasts.windowCustomer')}
                </Text>
                <Text size="sm">
                  {messageMode === 'variants'
                    ? t('webMore.broadcasts.variantsSummary', { n: filledVariants.length })
                    : `${t('webMore.broadcasts.sameMessage')}${
                        productIds[0]
                          ? ` · ${productName(productIds[0])}`
                          : ''
                      }`}
                </Text>
                {preview?.byInstance.map((row) => (
                  <Text key={row.instanceId} size="sm">
                    {t('webMore.broadcasts.instReview', {
                      name: row.instanceName,
                      pref: row.preferred ?? 0,
                      rr: row.roundRobin ?? 0,
                      n: row.assigned,
                      left: `${row.quota?.remaining}/${row.quota?.capacity}`,
                    })}
                    {row.overQuota ? ` ${t('webMore.broadcasts.overQuota')}` : ''}
                  </Text>
                ))}
                {preview?.overflowRecommended && !allowOverflow && (
                  <Alert color="warning">
                    {t('webMore.broadcasts.overflowRecommended')}
                  </Alert>
                )}
                {preview?.truncated && (
                  <Alert color="caution">{t('webMore.broadcasts.capped')}</Alert>
                )}
              </>
            )}
          </Stack>
        )}
          {step > 0 && !previewLoading && !previewIsError && preview && (
            <BroadcastSkipSummary
              skipped={preview.skipped}
              skipReasons={preview.skipReasons}
              allSkipped={preview.sendable === 0 && preview.skipped > 0}
            />
          )}
        </Box>

        <Group justify="space-between" pt="sm" style={{ flexShrink: 0 }}>
          <Group>
            <Button variant="default" onClick={onClose}>
              {t('app.cancel')}
            </Button>
            {step > 0 && (
              <Button
                variant="default"
                onClick={() => setStep((s) => Math.max(0, s - 1))}
              >
                {t('app.back')}
              </Button>
            )}
          </Group>
          {step < 3 ? (
            <Button disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
              {t('app.next')}
            </Button>
          ) : (
            <Button
              loading={saveMutation.isPending}
              disabled={
                !canNext || previewLoading || previewIsError || !preview?.sendable ||
                (broadcastType === 'doubletick_template' && !dtTemplateReady)
              }
              onClick={() => saveMutation.mutate()}
            >
              {t('webMore.broadcasts.startBroadcast')}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
