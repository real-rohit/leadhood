'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Tooltip,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
  SimpleGrid,
  Table,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  IconClipboardList,
  IconExternalLink,
  IconMessage,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { VendorsService } from '@/services/vendors.service';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT, type AppKey } from '@/i18n/app';

type EnquiryListItem = {
  id: string;
  leadId: string;
  conversationId: string | null;
  leadName: string | null;
  leadPhone: string | null;
  requestedName: string;
  quantity: string | null;
  unit: string | null;
  timeline: string | null;
  status: 'needs_review' | 'mapped' | 'sourcing' | 'sourced' | 'rejected';
  source: string | null;
  productId: string | null;
  suggestedProductId: string | null;
  sourcingTaskId: string | null;
  marketQuote: {
    price?: number | string | null;
    currency?: string | null;
    unit?: string | null;
    vendorName?: string | null;
    leadTime?: string | null;
    notes?: string | null;
  } | null;
  referencePhotos?: Array<{ url?: string; storageKey?: string }> | null;
  reviewedAt: string | null;
  createdAt: string;
  assignedToId: string | null;
  assigneeName: string | null;
  dueAt: string | null;
  taskStatus: string | null;
  taskPriority: string | null;
};

type StatusFilter =
  | 'all'
  | 'needs_review'
  | 'mapped'
  | 'sourcing'
  | 'sourced'
  | 'rejected';

const STATUS_LABEL: Record<EnquiryListItem['status'], AppKey> = {
  needs_review: 'webSales.enquiries.stNeedsReview',
  mapped: 'webSales.enquiries.stMapped',
  sourcing: 'webSales.enquiries.stSourcing',
  sourced: 'webSales.enquiries.stSourced',
  rejected: 'webSales.enquiries.stRejected',
};

const STATUS_COLOR: Record<EnquiryListItem['status'], string> = {
  needs_review: 'caution',
  mapped: 'success',
  sourcing: 'warning',
  sourced: 'primary',
  rejected: 'neutral',
};

function isOverdue(dueAt: string | null, status: string) {
  if (!dueAt || status !== 'sourcing') return false;
  return new Date(dueAt).getTime() < Date.now();
}

function EnquiryPhotoThumb({
  photo,
}: {
  photo: { url?: string; storageKey?: string };
}) {
  const { t } = useT();
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  const { url, loading, failed } = useResolvedMediaUrl(
    photo.url || null,
    photo.storageKey || null,
  );
  if (loading) return <Loader size="xs" />;
  if (failed || !url) return null;
  return (
    <>
    {photoViewer}
    <ZoomableImage
      onZoom={() => openPhoto([{ url, type: 'image', storageKey: photo.storageKey }])}
      src={url}
      alt={t('webSales.enquiries.photoAlt')}
      w={40}
      h={40}
      radius="sm"
      fit="cover"
      wrapperStyle={{ border: '1px solid var(--mantine-color-neutral-3)' }}
    />
    </>
  );
}

/** "Who can supply this?" — vendors (Vendors page) whose recorded offerings match the asked-for name. */
function SupplierHint({ name }: { name: string }) {
  const { t } = useT();
  const { data } = useQuery({
    queryKey: ['vendor-suppliers', name],
    queryFn: () => VendorsService.suppliers(name),
    enabled: !!name?.trim(),
    staleTime: 5 * 60 * 1000,
  });
  if (!data || data.length === 0) return null;
  const vendors = Array.from(new Map(data.map((m) => [m.vendorId, m])).values());
  const label = vendors
    .slice(0, 3)
    .map((v) => v.company || v.contactName || v.phone || t('webSales.enquiries.vendorWord'))
    .join(', ');
  return (
    <Tooltip
      label={`${label}${vendors.length > 3 ? ` +${vendors.length - 3}` : ''} — ${t('webSales.enquiries.openVendors')}`}
      withinPortal
    >
      <Badge
        component="a"
        href={`/dashboard/vendors?product=${encodeURIComponent(name)}`}
        size="xs"
        color="primary"
        variant="light"
        mt={4}
        ml={4}
        style={{ cursor: 'pointer' }}
      >
        {t('webSales.enquiries.nVendorsCanSupply', { n: vendors.length })}
      </Badge>
    </Tooltip>
  );
}

export default function EnquiriesPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<StatusFilter>('all');

  const [mapItem, setMapItem] = useState<EnquiryListItem | null>(null);
  const [mapProductId, setMapProductId] = useState<string | null>(null);
  const [mapProductSearch, setMapProductSearch] = useState('');
  const [debouncedMapSearch] = useDebouncedValue(mapProductSearch, 300);
  const [sourceItem, setSourceItem] = useState<EnquiryListItem | null>(null);
  const [rejectItem, setRejectItem] = useState<EnquiryListItem | null>(null);
  const [rejectReason, setRejectReason] = useState('not_appropriate');
  const [quoteItem, setQuoteItem] = useState<EnquiryListItem | null>(null);
  const [quotePrice, setQuotePrice] = useState<number | string>('');
  const [quoteVendor, setQuoteVendor] = useState('');
  const [quoteLeadTime, setQuoteLeadTime] = useState('');
  const [quoteNotes, setQuoteNotes] = useState('');

  const { data: rows = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['enquiries-board'],
    queryFn: () => api.get<EnquiryListItem[]>('/enquiries'),
    refetchInterval: 30_000,
  });

  const { data: productsData, isFetching: productsFetching } = useQuery({
    queryKey: ['products-for-enquiry-map', debouncedMapSearch],
    queryFn: () => {
      const params: Record<string, unknown> = {
        limit: 40,
        lite: true,
        isActive: true,
      };
      if (debouncedMapSearch.trim()) params.search = debouncedMapSearch.trim();
      return api.get('/products', params);
    },
    enabled: !!mapItem,
    placeholderData: (prev) => prev,
  });

  const productOptions = useMemo(() => {
    const items =
      (productsData as { items?: Array<{ id: string; name: string }> })?.items ||
      (Array.isArray(productsData) ? productsData : []);
    const opts = (items as Array<{ id: string; name: string }>).map((p) => ({
      value: p.id,
      label: p.name,
    }));
    if (mapProductId && !opts.some((o) => o.value === mapProductId)) {
      opts.unshift({
        value: mapProductId,
        label: mapItem?.requestedName || t('webSales.leadDetail.selectedProduct'),
      });
    }
    return opts;
  }, [productsData, mapProductId, mapItem, t]);

  useEffect(() => {
    if (!mapItem) {
      setMapProductSearch('');
      setMapProductId(null);
    }
  }, [mapItem]);

  const filtered = useMemo(() => {
    if (filter === 'all') return rows;
    return rows.filter((r) => r.status === filter);
  }, [rows, filter]);

  const stats = useMemo(() => {
    const count = (s: EnquiryListItem['status']) =>
      rows.filter((r) => r.status === s).length;
    return {
      needs_review: count('needs_review'),
      mapped: count('mapped'),
      sourcing: count('sourcing'),
      sourced: count('sourced'),
      rejected: count('rejected'),
      overdue: rows.filter((r) => isOverdue(r.dueAt, r.status)).length,
      total: rows.length,
    };
  }, [rows]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['enquiries-board'] });
  };

  const reviewMutation = useMutation({
    mutationFn: (payload: {
      leadId: string;
      enquiryId: string;
      decision: 'map_catalog' | 'request_sourcing' | 'reject';
      productId?: string;
      rejectionReason?: string;
    }) =>
      api.post(`/leads/${payload.leadId}/enquiries/${payload.enquiryId}/review`, {
        decision: payload.decision,
        productId: payload.productId,
        rejectionReason: payload.rejectionReason,
      }),
    onSuccess: () => {
      setMapItem(null);
      setSourceItem(null);
      setRejectItem(null);
      setMapProductId(null);
      invalidate();
      notifications.show({ title: t('webSales.enquiries.updated'), message: t('webSales.enquiries.reviewed'), color: 'success' });
    },
    onError: (err: Error) => {
      notifications.show({
        title: t('webSales.enquiries.reviewFailed'),
        message: err.message || t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  const quoteMutation = useMutation({
    mutationFn: () =>
      api.post(`/leads/${quoteItem!.leadId}/enquiries/${quoteItem!.id}/market-quote`, {
        price: typeof quotePrice === 'number' ? quotePrice : Number(quotePrice) || null,
        currency: 'INR',
        vendorName: quoteVendor.trim() || null,
        leadTime: quoteLeadTime.trim() || null,
        notes: quoteNotes.trim() || null,
      }),
    onSuccess: () => {
      notifications.show({
        title: t('webSales.enquiries.quoteSubmitted'),
        message: t('webSales.enquiries.quoteSubmittedMsg'),
        color: 'primary',
      });
      setQuoteItem(null);
      setQuotePrice('');
      setQuoteVendor('');
      setQuoteLeadTime('');
      setQuoteNotes('');
      invalidate();
    },
    onError: (err: Error) => {
      notifications.show({
        title: t('webSales.enquiries.quoteFailed'),
        message: err.message || t('app.tryAgain'),
        color: 'danger',
      });
    },
  });

  const openQuote = (item: EnquiryListItem) => {
    setQuoteItem(item);
    setQuotePrice(item.marketQuote?.price ?? '');
    setQuoteVendor(item.marketQuote?.vendorName || '');
    setQuoteLeadTime(item.marketQuote?.leadTime || '');
    setQuoteNotes(item.marketQuote?.notes || '');
  };

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={2}>{t('webSales.enquiries.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webSales.enquiries.intro')}
          </Text>
        </div>
        <Button variant="light" onClick={() => refetch()}>
          {t('app.refresh')}
        </Button>
      </Group>

      <SimpleGrid cols={{ base: 2, sm: 3, md: 6 }} spacing="md">
        {(
          [
            ['webSales.enquiries.cNeedsReview', stats.needs_review],
            ['webSales.enquiries.cMapped', stats.mapped],
            ['webSales.enquiries.cSourcing', stats.sourcing],
            ['webSales.enquiries.cSourced', stats.sourced],
            ['webSales.enquiries.cOverdue', stats.overdue],
            ['webSales.enquiries.cTotal', stats.total],
          ] as const
        ).map(([label, value]) => (
          <Card key={label} withBorder padding="md" radius="md">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              {t(label)}
            </Text>
            <Text
              fw={700}
              size="xl"
              c={label === 'webSales.enquiries.cOverdue' && value > 0 ? 'danger' : undefined}
            >
              {value}
            </Text>
          </Card>
        ))}
      </SimpleGrid>

      <SegmentedControl
        value={filter}
        onChange={(v) => setFilter(v as StatusFilter)}
        data={[
          { label: `${t('app.all')} (${stats.total})`, value: 'all' },
          { label: `${t('webSales.enquiries.fReview')} (${stats.needs_review})`, value: 'needs_review' },
          { label: `${t('webSales.enquiries.cMapped')} (${stats.mapped})`, value: 'mapped' },
          { label: `${t('webSales.enquiries.cSourcing')} (${stats.sourcing})`, value: 'sourcing' },
          { label: `${t('webSales.enquiries.cSourced')} (${stats.sourced})`, value: 'sourced' },
          { label: `${t('webSales.enquiries.fRejected')} (${stats.rejected})`, value: 'rejected' },
        ]}
        w="100%"
      />

      {isLoading ? (
        <Group justify="center" py="xl">
          <Loader />
        </Group>
      ) : isError ? (
        <Card withBorder padding="lg" radius="md">
          <Stack gap="sm">
            <Text fw={600}>{t('webSales.enquiries.loadFailed')}</Text>
            <Text size="sm" c="dimmed">
              {(error as Error)?.message || t('webSales.enquiries.tryRefreshing')}
            </Text>
          </Stack>
        </Card>
      ) : filtered.length === 0 ? (
        <Card withBorder padding="lg" radius="md">
          <Group gap="sm">
            <IconClipboardList size={18} />
            <div>
              <Text fw={600}>{t('webSales.enquiries.empty')}</Text>
              <Text size="sm" c="dimmed">
                {t('webSales.enquiries.emptyHint')}
              </Text>
            </div>
          </Group>
        </Card>
      ) : (
        <Card withBorder padding={0} radius="md" style={{ overflow: 'auto' }}>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSales.leadDetail.photo')}</Table.Th>
                <Table.Th>{t('webSales.enquiries.product')}</Table.Th>
                <Table.Th>{t('webSales.leadDetail.qty')}</Table.Th>
                <Table.Th>{t('webSales.leadDetail.qTimeline')}</Table.Th>
                <Table.Th>{t('webSales.enquiries.lead')}</Table.Th>
                <Table.Th>{t('app.status')}</Table.Th>
                <Table.Th>{t('webSales.leadDetail.actions')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {filtered.map((item) => {
                const photos = item.referencePhotos || [];
                const overdue = isOverdue(item.dueAt, item.status);
                return (
                  <Table.Tr key={item.id}>
                    <Table.Td>
                      <Group gap={4}>
                        {photos.slice(0, 2).map((p, i) => (
                          <EnquiryPhotoThumb
                            key={`${item.id}-${p.storageKey || p.url || i}`}
                            photo={p}
                          />
                        ))}
                        {photos.length === 0 && (
                          <Text size="xs" c="dimmed">
                            —
                          </Text>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text fw={600} size="sm">
                        {item.requestedName}
                      </Text>
                      <SupplierHint name={item.requestedName} />
                      {item.source === 'ai' && (
                        <Badge size="xs" color="primary" variant="light" mt={4}>
                          {t('webSales.leadDetail.aiDraft')}
                        </Badge>
                      )}
                      {item.marketQuote?.price != null && (
                        <Text size="xs" c="primary" mt={2}>
                          {t('webSales.leadDetail.quote')}: {item.marketQuote.currency || 'INR'}{' '}
                          {String(item.marketQuote.price)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {item.quantity || '—'}
                        {item.unit ? ` ${item.unit}` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{item.timeline || '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{item.leadName || '—'}</Text>
                      {item.leadPhone && (
                        <Text size="xs" c="dimmed">
                          {item.leadPhone}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <Badge
                          size="sm"
                          color={STATUS_COLOR[item.status]}
                          variant="light"
                        >
                          {STATUS_LABEL[item.status] ? t(STATUS_LABEL[item.status]) : item.status.replace(/_/g, ' ')}
                        </Badge>
                        {overdue && (
                          <Badge size="sm" color="danger">
                            {t('webSales.enquiries.cOverdue')}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="wrap">
                        <Button
                          size="compact-xs"
                          variant="light"
                          leftSection={<IconExternalLink size={12} />}
                          onClick={() =>
                            router.push(`/dashboard/leads/${item.leadId}`)
                          }
                        >
                          {t('webSales.enquiries.lead')}
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="light"
                          color="info"
                          leftSection={<IconMessage size={12} />}
                          disabled={!item.conversationId}
                          onClick={() =>
                            router.push(
                              `/dashboard/inbox?conversationId=${item.conversationId}`,
                            )
                          }
                        >
                          {t('webSales.enquiries.chat')}
                        </Button>
                        {(item.status === 'needs_review' ||
                          item.status === 'mapped') && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="success"
                            onClick={() => {
                              setMapItem(item);
                              setMapProductId(
                                item.productId || item.suggestedProductId,
                              );
                            }}
                          >
                            {t('webSales.leadDetail.map')}
                          </Button>
                        )}
                        {(item.status === 'needs_review' ||
                          item.status === 'mapped') && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="warning"
                            onClick={() => setSourceItem(item)}
                          >
                            {t('webSales.leadDetail.source')}
                          </Button>
                        )}
                        {item.status === 'needs_review' && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="neutral"
                            onClick={() => {
                              setRejectItem(item);
                              setRejectReason('not_appropriate');
                            }}
                          >
                            {t('webSales.leadDetail.reject')}
                          </Button>
                        )}
                        {(item.status === 'sourcing' ||
                          item.status === 'sourced') && (
                          <Button
                            size="compact-xs"
                            color="primary"
                            onClick={() => openQuote(item)}
                          >
                            {item.status === 'sourced' ? t('webSales.enquiries.updateQuote') : t('webSales.leadDetail.quote')}
                          </Button>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Card>
      )}

      <Modal
        opened={!!mapItem}
        onClose={() => setMapItem(null)}
        title={t('webSales.enquiries.mapTitle', { name: mapItem?.requestedName || '' })}
      >
        <Stack gap="sm">
          <Select
            label={t('webSales.leadDetail.catalogProduct')}
            searchable
            searchValue={mapProductSearch}
            onSearchChange={setMapProductSearch}
            data={productOptions}
            value={mapProductId}
            onChange={setMapProductId}
            placeholder={t('webSales.leadDetail.searchProducts')}
            rightSection={productsFetching ? <Loader size={14} /> : undefined}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setMapItem(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="success"
              disabled={!mapProductId}
              loading={reviewMutation.isPending}
              onClick={() =>
                mapItem &&
                mapProductId &&
                reviewMutation.mutate({
                  leadId: mapItem.leadId,
                  enquiryId: mapItem.id,
                  decision: 'map_catalog',
                  productId: mapProductId,
                })
              }
            >
              {t('webSales.leadDetail.map')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!sourceItem}
        onClose={() => setSourceItem(null)}
        title={t('webSales.enquiries.requestSourcingQ')}
      >
        <Stack gap="sm">
          <Text size="sm">
            {t('webSales.enquiries.sourcingFor')}{' '}
            <Text span fw={600}>
              {sourceItem?.requestedName}
            </Text>
            . {t('webSales.enquiries.sourcingHint')}
          </Text>
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setSourceItem(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="warning"
              loading={reviewMutation.isPending}
              onClick={() =>
                sourceItem &&
                reviewMutation.mutate({
                  leadId: sourceItem.leadId,
                  enquiryId: sourceItem.id,
                  decision: 'request_sourcing',
                })
              }
            >
              {t('webSales.leadDetail.requestSourcing')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!rejectItem}
        onClose={() => setRejectItem(null)}
        title={t('webSales.enquiries.rejectTitle')}
      >
        <Stack gap="sm">
          <Select
            label={t('webSales.leadDetail.reason')}
            data={[
              { value: 'not_appropriate', label: t('webSales.leadDetail.rjNotAppropriate') },
              { value: 'duplicate', label: t('webSales.leadDetail.rjDuplicate') },
              { value: 'customer_changed_mind', label: t('webSales.enquiries.rjChangedMind') },
              { value: 'other', label: t('webSales.enquiries.rjOther') },
            ]}
            value={rejectReason}
            onChange={(v) => setRejectReason(v || 'not_appropriate')}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setRejectItem(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="neutral"
              loading={reviewMutation.isPending}
              onClick={() =>
                rejectItem &&
                reviewMutation.mutate({
                  leadId: rejectItem.leadId,
                  enquiryId: rejectItem.id,
                  decision: 'reject',
                  rejectionReason: rejectReason,
                })
              }
            >
              {t('webSales.leadDetail.reject')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!quoteItem}
        onClose={() => setQuoteItem(null)}
        title={t('webSales.leadDetail.marketQuoteTitle', { name: quoteItem?.requestedName || '' })}
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {t('webSales.enquiries.lead')}: {quoteItem?.leadName || '—'}
            {quoteItem?.quantity
              ? ` · ${quoteItem.quantity}${quoteItem.unit ? ` ${quoteItem.unit}` : ''}`
              : ''}
          </Text>
          <NumberInput label={t('webSales.leadDetail.price')} value={quotePrice} onChange={setQuotePrice} min={0} />
          <TextInput
            label={t('webSales.leadDetail.vendor')}
            value={quoteVendor}
            onChange={(e) => setQuoteVendor(e.currentTarget.value)}
          />
          <TextInput
            label={t('webSales.leadDetail.leadTime')}
            placeholder={t('webSales.enquiries.eg7days')}
            value={quoteLeadTime}
            onChange={(e) => setQuoteLeadTime(e.currentTarget.value)}
          />
          <Textarea
            label={t('app.notes')}
            value={quoteNotes}
            onChange={(e) => setQuoteNotes(e.currentTarget.value)}
            minRows={2}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setQuoteItem(null)}>
              {t('app.cancel')}
            </Button>
            <Button loading={quoteMutation.isPending} onClick={() => quoteMutation.mutate()}>
              {t('webSales.enquiries.submitToAgent')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
