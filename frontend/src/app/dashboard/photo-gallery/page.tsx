'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  Title,
  Text,
  Group,
  Stack,
  TextInput,
  Card,
  SimpleGrid,
  Box,
  Loader,
  Badge,
  Modal,
  Button,
  Center,
  UnstyledButton,
  Select,
  Drawer,
  ActionIcon,
  SegmentedControl,
} from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import {
  IconPhoto,
  IconSearch,
  IconExternalLink,
  IconUser,
  IconPhone,
  IconMessage,
  IconFilter,
  IconX,
} from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import {
  PhotoGalleryService,
  type GalleryPhoto,
} from '@/services/photo-gallery.service';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { useLeadSources } from '@/hooks/useLeadSources';
import api from '@/utils/api';
import { nativeDateProps } from '@/utils/native-date-input';
import { useAuthStore } from '@/store/auth.store';
import {
  DATE_RANGE_PRESET_OPTIONS,
  resolveDateRangePreset,
  type DateRangePreset,
} from '@/utils/date-range-presets';
import {
  AiSmartFilterCard,
  LeadIntelligenceFilters,
  serializeAiFilters,
  useFilterChipLabel,
  type AiFilterSpec,
} from '@/components/leads/LeadIntelligenceFilters';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import {
  PhotoCheckBadge,
  PhotoCheckPanel,
  usePhotoChecks,
  type PhotoCheck,
} from '@/components/gallery/GalleryPhotoCheck';

const PAGE_SIZE = 48;

function GalleryThumb({
  photo,
  onOpen,
  check,
}: {
  photo: GalleryPhoto;
  onOpen: () => void;
  check?: PhotoCheck;
}) {
  const { t } = useT();
  const { url, loading, failed } = useResolvedMediaUrl(
    photo.mediaUrl,
    photo.storageKey,
  );

  return (
    <UnstyledButton
      onClick={onOpen}
      style={{
        display: 'block',
        width: '100%',
        borderRadius: 12,
        overflow: 'hidden',
        border: '1px solid var(--color-border-default)',
        background: 'var(--color-bg-card)',
        transition: 'transform 120ms ease, box-shadow 120ms ease',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.boxShadow = 'var(--shadow-lg)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.boxShadow = 'none';
      }}
    >
      <Box
        style={{
          position: 'relative',
          aspectRatio: '1',
          background: 'var(--color-bg-subtle)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {loading && <Loader size="sm" color="neutral" />}
        {!loading && failed && (
          <IconPhoto size={32} stroke={1.2} color="var(--color-text-secondary)" />
        )}
        {!loading && !failed && url && (
          <img
            src={url}
            alt={photo.leadName || t('webMore.gallery.customerPhoto')}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
        )}
      </Box>
      <Box p="sm">
        <Text size="sm" fw={600} lineClamp={1} c="var(--color-text-primary)">
          {photo.leadName || t('webMore.gallery.unknownLead')}
        </Text>
        <Group gap={6} mt={4} wrap="nowrap">
          <IconPhone size={12} color="var(--color-text-secondary)" />
          <Text size="xs" c="dimmed" lineClamp={1}>
            {photo.leadPhone || photo.customerPhone || '—'}
          </Text>
        </Group>
        {photo.stageName && (
          <Badge size="xs" variant="dot" color="primary" mt={6}>
            {photo.stageName}
          </Badge>
        )}
        <Text size="10px" c="dimmed" mt={6}>
          {new Date(photo.createdAt).toLocaleString()}
        </Text>
        <Box mt={6}>
          <PhotoCheckBadge check={check} />
        </Box>
      </Box>
    </UnstyledButton>
  );
}

function LightboxImage({ photo }: { photo: GalleryPhoto }) {
  const { t } = useT();
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  const { url, loading, failed } = useResolvedMediaUrl(
    photo.mediaUrl,
    photo.storageKey,
  );

  if (loading) {
    return (
      <Center h={360}>
        <Loader color="primary" />
      </Center>
    );
  }

  if (failed || !url) {
    return (
      <Center h={360}>
        <Stack align="center" gap="xs">
          <IconPhoto size={40} stroke={1.2} color="var(--color-text-secondary)" />
          <Text size="sm" c="dimmed">
            {t('webMore.gallery.photoLoadFailed')}
          </Text>
        </Stack>
      </Center>
    );
  }

  return (
    <>
    {photoViewer}
    <ZoomableImage
      onZoom={() => openPhoto([{ url, type: 'image', storageKey: photo.storageKey }])}
      src={url}
      alt={photo.leadName || t('webMore.gallery.customerPhoto')}
      mah="70vh"
      fit="contain"
      radius={8}
      style={{ background: 'var(--color-bg-subtle)' }}
    />
    </>
  );
}

export default function PhotoGalleryPage() {
  const { t } = useT();
  const router = useRouter();
  const { userProfile } = useAuthStore();
  const isAgent = userProfile?.role === 'agent';

  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<string | null>(null);
  const [assigneeFilter, setAssigneeFilter] = useState<string | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<string | null>(null);
  const [nurtureSegmentFilter, setNurtureSegmentFilter] = useState<
    string | null
  >(null);
  const [nurtureStatusFilter, setNurtureStatusFilter] = useState<string | null>(
    null,
  );
  const [nurtureIntentFilter, setNurtureIntentFilter] = useState<string | null>(
    null,
  );
  const [nurtureDeliveryFilter, setNurtureDeliveryFilter] = useState<
    string | null
  >(null);
  const [instanceFilter, setInstanceFilter] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [aiFilterSpec, setAiFilterSpec] = useState<AiFilterSpec | null>(null);
  const [selected, setSelected] = useState<GalleryPhoto | null>(null);
  // Check AI matches: every member checks photos from their own chats; reviewers see everyone's.
  const { hasPermission } = usePermissions();
  const canReview = hasPermission(Permission.READ_ANALYTICS);
  const [checkFilter, setCheckFilter] = useState<'all' | 'todo' | 'done'>('all');
  const [filtersOpened, { open: openFilters, close: closeFilters }] =
    useDisclosure(false);
  const isMobile = useMediaQuery('(max-width: 48em)');

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const loadingMoreRef = useRef(false);
  const aiFiltersJson = serializeAiFilters(aiFilterSpec);
  const filterChipLabel = useFilterChipLabel();

  const applyDatePreset = (preset: DateRangePreset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = resolveDateRangePreset(preset);
    setStartDate(range?.startDate || '');
    setEndDate(range?.endDate || '');
  };

  const { data: usersList = [] } = useQuery<any[]>({
    queryKey: ['usersList'],
    queryFn: () => api.get('/auth/users'),
  });

  const { data: leadStagesRaw = [] } = useQuery<
    { id: string; name: string; color?: string }[]
  >({
    queryKey: ['leadStages'],
    queryFn: () => api.get('/lead-stages').then((r: any) => r),
  });

  const { data: vocabSegments = [] } = useQuery<any[]>({
    queryKey: ['nurture-segments'],
    queryFn: () => api.get('/v1/nurture/vocab/segments'),
  });

  const { data: vocabStatuses = [] } = useQuery<any[]>({
    queryKey: ['nurture-statuses'],
    queryFn: () => api.get('/v1/nurture/vocab/engagement-statuses'),
  });

  const { data: vocabIntents = [] } = useQuery<any[]>({
    queryKey: ['nurture-intents'],
    queryFn: () => api.get('/v1/nurture/vocab/intents'),
  });

  const { data: leadTags = [] } = useQuery<string[]>({
    queryKey: ['lead-tags'],
    queryFn: () => api.get('/leads/tags'),
  });

  // Lead Source options come from data (GET /leads/sources) — never hardcoded.
  const { items: leadSourceItems } = useLeadSources();
  const instanceOptions = useMemo(
    () => [
      { value: 'all_placeholder', label: t('webMore.gallery.allSources') },
      ...leadSourceItems.map((item) => ({ value: item.id, label: item.label })),
    ],
    [leadSourceItems, t],
  );

  const filterKey = {
    search,
    stageFilter,
    assigneeFilter,
    priorityFilter,
    nurtureSegmentFilter,
    nurtureStatusFilter,
    nurtureIntentFilter,
    nurtureDeliveryFilter,
    instanceFilter,
    tagFilter,
    startDate,
    endDate,
    aiFiltersJson,
  };

  const { data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ['photo-gallery', filterKey],
      queryFn: ({ pageParam = 0 }) => {
        const params: Record<string, any> = {
          limit: PAGE_SIZE,
          offset: pageParam,
        };
        if (search) params.search = search;
        if (stageFilter) params.stageId = stageFilter;
        if (assigneeFilter) params.assignedUserId = assigneeFilter;
        if (priorityFilter) params.priority = priorityFilter;
        if (nurtureSegmentFilter) params.segmentId = nurtureSegmentFilter;
        if (nurtureStatusFilter)
          params.engagementStatusId = nurtureStatusFilter;
        if (nurtureIntentFilter) params.intentId = nurtureIntentFilter;
        if (nurtureDeliveryFilter)
          params.nurtureDeliveryState = nurtureDeliveryFilter;
        if (instanceFilter) params.instanceId = instanceFilter;
        if (tagFilter) params.tag = tagFilter;
        if (aiFiltersJson) params.filters = aiFiltersJson;
        if (startDate && !Number.isNaN(Date.parse(startDate))) {
          params.startDate = new Date(startDate).toISOString();
        }
        if (endDate && !Number.isNaN(Date.parse(endDate))) {
          params.endDate = new Date(endDate).toISOString();
        }
        return PhotoGalleryService.list(params);
      },
      initialPageParam: 0,
      getNextPageParam: (lastPage, allPages) => {
        const loaded = allPages.reduce((sum, p) => sum + p.items.length, 0);
        if (loaded < lastPage.total) return loaded;
        return undefined;
      },
    });

  const allItems = data?.pages.flatMap((p) => p.items) || [];
  const photoChecks = usePhotoChecks(allItems.map((p) => p.messageId));
  const checks = photoChecks.data || {};
  const items =
    checkFilter === 'all'
      ? allItems
      : allItems.filter((p) => (checkFilter === 'todo' ? !checks[p.messageId]?.label : !!checks[p.messageId]?.label));
  const total = data?.pages[0]?.total || 0;

  useEffect(() => {
    const node = loadMoreRef.current;
    if (!node) return;
    if (!hasNextPage || isLoading || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loadingMoreRef.current) {
          loadingMoreRef.current = true;
          void fetchNextPage().finally(() => {
            loadingMoreRef.current = false;
          });
        }
      },
      { rootMargin: '240px' },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isLoading, isFetchingNextPage, fetchNextPage, items.length]);

  const openLead = (photo: GalleryPhoto) => {
    if (!photo.leadId) return;
    setSelected(null);
    router.push(`/dashboard/leads/${photo.leadId}`);
  };

  const openConversation = (photo: GalleryPhoto) => {
    if (!photo.conversationId) return;
    setSelected(null);
    router.push(
      `/dashboard/inbox?conversationId=${encodeURIComponent(photo.conversationId)}`,
    );
  };

  const clearFilters = () => {
    setSearch('');
    setStageFilter(null);
    setAssigneeFilter(null);
    setPriorityFilter(null);
    setNurtureSegmentFilter(null);
    setNurtureStatusFilter(null);
    setNurtureIntentFilter(null);
    setNurtureDeliveryFilter(null);
    setInstanceFilter(null);
    setTagFilter(null);
    setAiFilterSpec(null);
    applyDatePreset('all');
  };

  const comboProps = {
    clickOutsideEvents: ['mouseup', 'touchend'],
  } as any;

  const stageLabel =
    leadStagesRaw.find((s) => s.id === stageFilter)?.name || stageFilter;
  const assigneeLabel =
    assigneeFilter === 'unassigned'
      ? t('webMore.gallery.unassigned')
      : usersList.find((u: any) => u.id === assigneeFilter)?.name ||
        usersList.find((u: any) => u.id === assigneeFilter)?.email ||
        assigneeFilter;
  const instanceLabel =
    instanceOptions.find((o) => o.value === instanceFilter)?.label ||
    instanceFilter;
  const dateLabel =
    DATE_RANGE_PRESET_OPTIONS.find((o) => o.value === datePreset)?.label ||
    datePreset;
  const segmentLabel =
    vocabSegments.find((s: any) => s.id === nurtureSegmentFilter)?.label ||
    nurtureSegmentFilter;
  const statusLabel =
    vocabStatuses.find((s: any) => s.id === nurtureStatusFilter)?.label ||
    nurtureStatusFilter;
  const intentLabel =
    vocabIntents.find((s: any) => s.id === nurtureIntentFilter)?.label ||
    nurtureIntentFilter;

  const filterChips: { key: string; label: string; onClear: () => void }[] = [];
  if (stageFilter) {
    filterChips.push({
      key: 'stage',
      label: t('webMore.gallery.chipStage', { v: stageLabel }),
      onClear: () => setStageFilter(null),
    });
  }
  if (assigneeFilter) {
    filterChips.push({
      key: 'assignee',
      label: t('webMore.gallery.chipAgent', { v: assigneeLabel }),
      onClear: () => setAssigneeFilter(null),
    });
  }
  if (priorityFilter) {
    filterChips.push({
      key: 'priority',
      label: t('webMore.gallery.chipPriority', {
        v:
          (
            {
              low: t('webMore.gallery.pLow'),
              medium: t('webMore.gallery.pMedium'),
              high: t('webMore.gallery.pHigh'),
              urgent: t('webMore.gallery.pUrgent'),
            } as Record<string, string>
          )[priorityFilter] || priorityFilter,
      }),
      onClear: () => setPriorityFilter(null),
    });
  }
  if (nurtureSegmentFilter) {
    filterChips.push({
      key: 'segment',
      label: t('webMore.gallery.chipSegment', { v: segmentLabel }),
      onClear: () => setNurtureSegmentFilter(null),
    });
  }
  if (nurtureStatusFilter) {
    filterChips.push({
      key: 'status',
      label: t('webMore.gallery.chipStatus', { v: statusLabel }),
      onClear: () => setNurtureStatusFilter(null),
    });
  }
  if (nurtureIntentFilter) {
    filterChips.push({
      key: 'intent',
      label: t('webMore.gallery.chipIntent', { v: intentLabel }),
      onClear: () => setNurtureIntentFilter(null),
    });
  }
  if (nurtureDeliveryFilter) {
    const deliveryLabels: Record<string, string> = {
      ok: t('webMore.gallery.dOk'),
      window_blocked: t('webMore.gallery.dWindow'),
      human_required: t('webMore.gallery.dHuman'),
    };
    filterChips.push({
      key: 'delivery',
      label: t('webMore.gallery.chipDelivery', { v: deliveryLabels[nurtureDeliveryFilter] || nurtureDeliveryFilter }),
      onClear: () => setNurtureDeliveryFilter(null),
    });
  }
  if (instanceFilter) {
    filterChips.push({
      key: 'source',
      label: t('webMore.gallery.chipSource', { v: instanceLabel }),
      onClear: () => setInstanceFilter(null),
    });
  }
  if (tagFilter) {
    filterChips.push({
      key: 'tag',
      label: t('webMore.gallery.chipTag', { v: tagFilter }),
      onClear: () => setTagFilter(null),
    });
  }
  if (datePreset !== 'all' || startDate || endDate) {
    filterChips.push({
      key: 'date',
      label: t('webMore.gallery.chipDate', { v: dateLabel }),
      onClear: () => applyDatePreset('all'),
    });
  }
  (aiFilterSpec?.filters || []).forEach((f, idx) => {
    filterChips.push({
      key: `ai-${f.field}-${idx}`,
      label: filterChipLabel(f),
      onClear: () => {
        const next = (aiFilterSpec?.filters || []).filter((_, i) => i !== idx);
        setAiFilterSpec(
          next.length && aiFilterSpec
            ? { ...aiFilterSpec, filters: next }
            : null,
        );
      },
    });
  });

  const advancedFilterCount = filterChips.length;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <Stack gap={4}>
          <Group gap="sm">
            <IconPhoto size={28} stroke={1.5} />
            <Title order={2}>
              {t('webMore.gallery.title')}
            </Title>
          </Group>
          <Text size="sm" c="dimmed" maw={560} visibleFrom="sm">
            {t('webMore.gallery.subtitle')}
          </Text>
        </Stack>
        <Badge variant="light" color="neutral" size="lg">
          {t('webMore.gallery.nPhotos', { n: total })}
        </Badge>
      </Group>

      <Card
        padding="sm"
        radius="md"
        style={{
          background: 'var(--color-bg-card)',
          border: '1px solid var(--color-border-default)',
          position: 'sticky',
          top: 0,
          zIndex: 20,
        }}
      >
        <Group gap="sm" wrap="nowrap" align="flex-end">
          <TextInput
            style={{ flex: 1, minWidth: 0 }}
            placeholder={t('webMore.gallery.searchPh')}
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <Button
            variant={advancedFilterCount ? 'light' : 'default'}
            color={advancedFilterCount ? 'primary' : 'neutral'}
            leftSection={<IconFilter size={16} />}
            onClick={openFilters}
            style={{ flexShrink: 0 }}
          >
            {t('app.filters')}
            {advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ''}
          </Button>
        </Group>

        {filterChips.length > 0 && (
          <Group gap={6} mt="sm">
            {filterChips.map((chip) => (
              <Badge
                key={chip.key}
                variant="light"
                color="primary"
                size="sm"
                rightSection={
                  <ActionIcon
                    size="xs"
                    variant="transparent"
                    color="primary"
                    onClick={chip.onClear}
                    aria-label={t('webMore.gallery.removeChip', { v: chip.label })}
                  >
                    <IconX size={10} />
                  </ActionIcon>
                }
              >
                {chip.label}
              </Badge>
            ))}
            <Button variant="subtle" size="compact-xs" onClick={clearFilters}>
              {t('webMore.gallery.clearAll')}
            </Button>
          </Group>
        )}
      </Card>

      <Drawer
        opened={filtersOpened}
        onClose={closeFilters}
        title={
          <Group gap="xs">
            <IconFilter size={18} />
            <Text fw={600}>{t('app.filters')}</Text>
            {advancedFilterCount > 0 && (
              <Badge size="sm" variant="light" color="primary">
                {advancedFilterCount}
              </Badge>
            )}
          </Group>
        }
        position={isMobile ? 'bottom' : 'right'}
        size={isMobile ? '90%' : 440}
        padding="md"
        styles={{
          content: {
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
          },
          header: {
            background: 'var(--color-bg-card)',
            color: 'var(--color-text-primary)',
          },
        }}
      >
        <Stack gap="md" pb="xl">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <Select
              label={t('webMore.gallery.pipelineStage')}
              placeholder={t('webMore.gallery.allStages')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allStages') },
                ...leadStagesRaw.map((s) => ({ value: s.id, label: s.name })),
              ]}
              value={stageFilter}
              onChange={(val) =>
                setStageFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.assignedAgent')}
              placeholder={t('webMore.gallery.allAgents')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allAgents') },
                { value: 'unassigned', label: t('webMore.gallery.unassigned') },
                ...usersList.map((u: any) => ({
                  value: u.id,
                  label: u.name || u.email,
                })),
              ]}
              value={assigneeFilter}
              onChange={(val) =>
                setAssigneeFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.leadPriority')}
              placeholder={t('webMore.gallery.allPriorities')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allPriorities') },
                { value: 'low', label: t('webMore.gallery.pLow') },
                { value: 'medium', label: t('webMore.gallery.pMedium') },
                { value: 'high', label: t('webMore.gallery.pHigh') },
                { value: 'urgent', label: t('webMore.gallery.pUrgent') },
              ]}
              value={priorityFilter}
              onChange={(val) =>
                setPriorityFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.nurtureSegment')}
              placeholder={t('webMore.gallery.allSegments')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allSegments') },
                ...vocabSegments.map((s: any) => ({
                  value: s.id,
                  label: s.label,
                })),
              ]}
              value={nurtureSegmentFilter}
              onChange={(val) =>
                setNurtureSegmentFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.nurtureStatus')}
              placeholder={t('webMore.gallery.allStatuses')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allStatuses') },
                ...vocabStatuses.map((s: any) => ({
                  value: s.id,
                  label: s.label,
                })),
              ]}
              value={nurtureStatusFilter}
              onChange={(val) =>
                setNurtureStatusFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.nurtureIntent')}
              placeholder={t('webMore.gallery.allIntents')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allIntents') },
                ...vocabIntents.map((s: any) => ({
                  value: s.id,
                  label: s.label,
                })),
              ]}
              value={nurtureIntentFilter}
              onChange={(val) =>
                setNurtureIntentFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.deliveryState')}
              placeholder={t('webMore.gallery.allStates')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allStates') },
                { value: 'ok', label: t('webMore.gallery.dOk') },
                { value: 'window_blocked', label: t('webMore.gallery.dWindow') },
                { value: 'human_required', label: t('webMore.gallery.dHuman') },
              ]}
              value={nurtureDeliveryFilter}
              onChange={(val) =>
                setNurtureDeliveryFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.leadSource')}
              placeholder={t('webMore.gallery.allSources')}
              data={instanceOptions}
              value={instanceFilter}
              onChange={(val) =>
                setInstanceFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.filterByTag')}
              placeholder={t('webMore.gallery.allTags')}
              data={[
                { value: 'all_placeholder', label: t('webMore.gallery.allTags') },
                ...(Array.isArray(leadTags) ? leadTags : []).map((tag) => ({
                  value: tag,
                  label: tag,
                })),
              ]}
              value={tagFilter}
              onChange={(val) =>
                setTagFilter(val === 'all_placeholder' ? null : val)
              }
              clearable
              searchable
              comboboxProps={comboProps}
            />

            <Select
              label={t('webMore.gallery.dateRange')}
              placeholder={t('webMore.gallery.allTime')}
              data={DATE_RANGE_PRESET_OPTIONS}
              value={datePreset}
              onChange={(val) =>
                applyDatePreset((val as DateRangePreset) || 'all')
              }
              comboboxProps={comboProps}
            />

            {datePreset === 'custom' && (
              <>
                <TextInput
                  {...nativeDateProps('datetime-local')}
                  label={t('webMore.gallery.from')}
                  value={startDate}
                  onChange={(e) => {
                    setDatePreset('custom');
                    setStartDate(e.currentTarget.value);
                  }}
                />
                <TextInput
                  {...nativeDateProps('datetime-local')}
                  label={t('webMore.gallery.to')}
                  value={endDate}
                  onChange={(e) => {
                    setDatePreset('custom');
                    setEndDate(e.currentTarget.value);
                  }}
                />
              </>
            )}
          </SimpleGrid>

          <AiSmartFilterCard
            aiFilterSpec={aiFilterSpec}
            onChange={setAiFilterSpec}
          />

          <Group justify="space-between" mt="xs">
            <Button
              variant="subtle"
              color="neutral"
              onClick={clearFilters}
              disabled={!advancedFilterCount && !search}
            >
              {t('webMore.gallery.clearAll')}
            </Button>
            <Button color="primary" onClick={closeFilters}>
              {t('webMore.gallery.showPhotos')}
            </Button>
          </Group>
        </Stack>
      </Drawer>

      <LeadIntelligenceFilters
        aiFilterSpec={aiFilterSpec}
        onChange={setAiFilterSpec}
        subjectLabel="photos"
        countMode="photos"
        showAiCard={false}
        matchedResultTotal={
          aiFilterSpec?.filters?.length && !isLoading ? total : undefined
        }
      />

      <Group justify="space-between" wrap="wrap">
        <SegmentedControl
          size="xs"
          value={checkFilter}
          onChange={(v) => setCheckFilter(v as typeof checkFilter)}
          data={[
            { value: 'all', label: t('galleryCheck.filter.all') },
            { value: 'todo', label: t('galleryCheck.filter.todo') },
            { value: 'done', label: t('galleryCheck.filter.done') },
          ]}
        />
        <Text size="xs" c="dimmed">
          {t('galleryCheck.filterHelp')}
        </Text>
      </Group>

      {isLoading ? (
        <Center py={80}>
          <Loader color="primary" />
        </Center>
      ) : items.length === 0 ? (
        <Card
          padding="xl"
          radius="md"
          style={{
            background: 'var(--color-bg-card)',
            border: '1px solid var(--color-border-default)',
          }}
        >
          <Stack align="center" gap="sm" py="xl">
            <IconPhoto size={48} stroke={1.2} color="var(--color-text-secondary)" />
            <Text fw={600}>{t('webMore.gallery.emptyTitle')}</Text>
            <Text size="sm" c="dimmed" ta="center" maw={360}>
              {t('webMore.gallery.emptyHelp')}
            </Text>
          </Stack>
        </Card>
      ) : (
        <>
          <SimpleGrid
            cols={{ base: 2, sm: 3, md: 4, lg: 5, xl: 6 }}
            spacing="md"
          >
            {items.map((photo) => (
              <GalleryThumb
                key={photo.messageId}
                photo={photo}
                check={checks[photo.messageId]}
                onOpen={() => setSelected(photo)}
              />
            ))}
          </SimpleGrid>

          <Box ref={loadMoreRef} py="md">
            {isFetchingNextPage ? (
              <Center>
                <Loader size="sm" color="primary" />
              </Center>
            ) : hasNextPage ? (
              <Text size="xs" c="dimmed" ta="center">
                {t('webMore.gallery.scrollMore')}
              </Text>
            ) : items.length > 0 ? (
              <Text size="xs" c="dimmed" ta="center">
                {t('webMore.gallery.showingAll', { n: total })}
              </Text>
            ) : null}
          </Box>
        </>
      )}

      <Modal
        opened={!!selected}
        onClose={() => setSelected(null)}
        title={
          <Group gap="xs">
            <IconUser size={16} />
            <Text fw={600}>{selected?.leadName || t('webMore.gallery.customerPhoto')}</Text>
          </Group>
        }
        size="lg"
        centered
        radius="md"
      >
        {selected && (
          <Stack gap="md">
            <LightboxImage photo={selected} />

            <Group gap="lg" wrap="wrap">
              <Stack gap={2}>
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('app.phone')}
                </Text>
                <Text size="sm">
                  {selected.leadPhone || selected.customerPhone || '—'}
                </Text>
              </Stack>
              {selected.leadCompany && (
                <Stack gap={2}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                    {t('webMore.vendors.company')}
                  </Text>
                  <Text size="sm">{selected.leadCompany}</Text>
                </Stack>
              )}
              {selected.stageName && (
                <Stack gap={2}>
                  <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                    {t('webMore.gallery.stage')}
                  </Text>
                  <Badge size="sm" variant="dot" color="primary">
                    {selected.stageName}
                  </Badge>
                </Stack>
              )}
              <Stack gap={2}>
                <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
                  {t('webMore.gallery.received')}
                </Text>
                <Text size="sm">
                  {new Date(selected.createdAt).toLocaleString()}
                </Text>
              </Stack>
            </Group>

            <PhotoCheckPanel
              messageId={selected.messageId}
              check={checks[selected.messageId]}
              canReview={canReview}
              myUserId={userProfile?.id ?? null}
            />

            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={() => setSelected(null)}>
                {t('app.close')}
              </Button>
              <Button
                variant="light"
                leftSection={<IconMessage size={16} />}
                disabled={!selected.conversationId}
                onClick={() => openConversation(selected)}
              >
                {t('webMore.gallery.openConversation')}
              </Button>
              <Button
                leftSection={<IconExternalLink size={16} />}
                disabled={!selected.leadId}
                onClick={() => openLead(selected)}
              >
                {t('webMore.gallery.openLead')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
