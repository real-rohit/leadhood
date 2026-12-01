'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Card,
} from '@mantine/core';
import { api } from '@/utils/api';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT, type AppKey } from '@/i18n/app';

export type LeadEnquiry = {
  id: string;
  productId: string | null;
  productName: string | null;
  requestedName: string;
  quantity: string | null;
  unit: string | null;
  timeline: string | null;
  status: 'needs_review' | 'mapped' | 'sourcing' | 'sourced' | 'rejected';
  source: 'ai' | 'agent' | 'form' | 'import';
  reviewDecision: 'map_catalog' | 'request_sourcing' | 'reject' | null;
  rejectionReason: string | null;
  suggestedProductId: string | null;
  matchConfidence: string | null;
  reviewedAt: string | null;
  sourcingTaskId: string | null;
  referencePhotos?: Array<{ url?: string; storageKey?: string }> | null;
  marketQuote: {
    price?: number | string | null;
    currency?: string | null;
    unit?: string | null;
    vendorName?: string | null;
    leadTime?: string | null;
    notes?: string | null;
  } | null;
  createdAt: string;
  updatedAt: string;
};

type ProductOption = { id: string; name: string };

const STATUS_LABEL: Record<LeadEnquiry['status'], AppKey> = {
  needs_review: 'webSales.enquiries.stNeedsReview',
  mapped: 'webSales.enquiries.stMapped',
  sourcing: 'webSales.enquiries.stSourcing',
  sourced: 'webSales.enquiries.stSourced',
  rejected: 'webSales.enquiries.stRejected',
};

const STATUS_COLOR: Record<LeadEnquiry['status'], string> = {
  needs_review: 'caution',
  mapped: 'success',
  sourcing: 'warning',
  sourced: 'primary',
  rejected: 'neutral',
};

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
      alt={t('webSales.leadDetail.reference')}
      w={36}
      h={36}
      radius="sm"
      fit="cover"
    />
    </>
  );
}

export function LeadEnquiriesCard({
  leadId,
  enquiries,
  products: seedProducts = [],
}: {
  leadId: string;
  enquiries: LeadEnquiry[];
  products?: ProductOption[];
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [mapEnquiry, setMapEnquiry] = useState<LeadEnquiry | null>(null);
  const [mapProductId, setMapProductId] = useState<string | null>(null);
  const [mapProductSearch, setMapProductSearch] = useState('');
  const [debouncedMapSearch] = useDebouncedValue(mapProductSearch, 300);
  const [quoteEnquiry, setQuoteEnquiry] = useState<LeadEnquiry | null>(null);
  const [rejectEnquiry, setRejectEnquiry] = useState<LeadEnquiry | null>(null);
  const [rejectReason, setRejectReason] = useState('not_appropriate');
  const [sourceEnquiry, setSourceEnquiry] = useState<LeadEnquiry | null>(null);

  const [newName, setNewName] = useState('');
  const [newQty, setNewQty] = useState<number | string>(1);
  const [newUnit, setNewUnit] = useState('sqft');
  const [newTimeline, setNewTimeline] = useState('');

  const [quotePrice, setQuotePrice] = useState<number | string>('');
  const [quoteVendor, setQuoteVendor] = useState('');
  const [quoteLeadTime, setQuoteLeadTime] = useState('');
  const [quoteNotes, setQuoteNotes] = useState('');

  const { data: catalogData, isFetching: catalogFetching } = useQuery({
    queryKey: ['enquiry-map-products', debouncedMapSearch],
    queryFn: async () => {
      const params: Record<string, unknown> = {
        limit: 40,
        lite: true,
        isActive: true,
      };
      if (debouncedMapSearch.trim()) params.search = debouncedMapSearch.trim();
      return api.get<{ items?: ProductOption[] }>('/products', params);
    },
    enabled: !!mapEnquiry,
    placeholderData: (prev) => prev,
  });

  const productOptions = useMemo(() => {
    const items = catalogData?.items || [];
    const byId = new Map<string, { value: string; label: string }>();
    for (const p of seedProducts) {
      byId.set(p.id, { value: p.id, label: p.name });
    }
    for (const p of items) {
      byId.set(p.id, { value: p.id, label: p.name });
    }
    if (mapProductId && !byId.has(mapProductId)) {
      const seed = seedProducts.find((p) => p.id === mapProductId);
      byId.set(mapProductId, {
        value: mapProductId,
        label: seed?.name || mapEnquiry?.productName || t('webSales.leadDetail.selectedProduct'),
      });
    }
    return Array.from(byId.values());
  }, [catalogData, seedProducts, mapProductId, mapEnquiry, t]);

  useEffect(() => {
    if (!mapEnquiry) {
      setMapProductSearch('');
      setMapProductId(null);
    }
  }, [mapEnquiry]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      api.post(`/leads/${leadId}/enquiries`, {
        requestedName: newName.trim(),
        quantity: typeof newQty === 'number' ? newQty : Number(newQty) || null,
        unit: newUnit || null,
        timeline: newTimeline.trim() || null,
      }),
    onSuccess: () => {
      setAddOpen(false);
      setNewName('');
      setNewQty(1);
      setNewTimeline('');
      invalidate();
    },
    onError: (err: Error) => alert(err.message),
  });

  const reviewMutation = useMutation({
    mutationFn: (payload: {
      enquiryId: string;
      decision: 'map_catalog' | 'request_sourcing' | 'reject';
      productId?: string;
      rejectionReason?: string;
    }) =>
      api.post(`/leads/${leadId}/enquiries/${payload.enquiryId}/review`, {
        decision: payload.decision,
        productId: payload.productId,
        rejectionReason: payload.rejectionReason,
      }),
    onSuccess: () => {
      setMapEnquiry(null);
      setRejectEnquiry(null);
      setSourceEnquiry(null);
      setMapProductId(null);
      invalidate();
    },
    onError: (err: Error) => alert(err.message),
  });

  const quoteMutation = useMutation({
    mutationFn: () =>
      api.post(`/leads/${leadId}/enquiries/${quoteEnquiry!.id}/market-quote`, {
        price: typeof quotePrice === 'number' ? quotePrice : Number(quotePrice) || null,
        currency: 'INR',
        vendorName: quoteVendor.trim() || null,
        leadTime: quoteLeadTime.trim() || null,
        notes: quoteNotes.trim() || null,
      }),
    onSuccess: () => {
      setQuoteEnquiry(null);
      setQuotePrice('');
      setQuoteVendor('');
      setQuoteLeadTime('');
      setQuoteNotes('');
      invalidate();
    },
    onError: (err: Error) => alert(err.message),
  });

  return (
    <>
      <Card
        padding="lg"
        radius="md"
        style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}
      >
        <Stack gap="md">
          <Group justify="space-between" align="center">
            <div>
              <Text size="sm" fw={700} c="primary" tt="uppercase">
                {t('webSales.leadDetail.productEnquiries')}
              </Text>
              {enquiries.length > 0 && (
                <Text size="xs" c="dimmed">
                  {t('webSales.leadDetail.enqHint')}
                </Text>
              )}
            </div>
            <Button size="xs" variant="outline" color="primary" onClick={() => setAddOpen(true)}>
              {t('webSales.leadDetail.addEnquiry')}
            </Button>
          </Group>

          {enquiries.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t('webSales.leadDetail.noEnquiries')}
            </Text>
          ) : (
            <Table verticalSpacing="xs" horizontalSpacing="xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                  <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.photo')}</th>
                  <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.request')}</th>
                  <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.qty')}</th>
                  <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.qTimeline')}</th>
                  <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('app.status')}</th>
                  <th style={{ color: 'var(--color-text-secondary)', fontSize: '12px' }}>{t('webSales.leadDetail.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {enquiries.map((e) => (
                  <tr key={e.id} style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                    <td>
                      <Group gap={4}>
                        {(e.referencePhotos || []).slice(0, 2).map((p, i) => (
                          <EnquiryPhotoThumb
                            key={`${e.id}-${p.storageKey || p.url || i}`}
                            photo={p}
                          />
                        ))}
                        {!(e.referencePhotos || []).length && (
                          <Text size="xs" c="dimmed">
                            —
                          </Text>
                        )}
                      </Group>
                    </td>
                    <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>
                      <Text size="sm" fw={500}>
                        {e.requestedName}
                      </Text>
                      {e.productName && (
                        <Text size="xs" c="dimmed">
                          {t('webSales.leadDetail.mappedTo', { name: e.productName })}
                        </Text>
                      )}
                      {e.source === 'ai' && e.status === 'needs_review' && (
                        <Badge size="xs" color="primary" variant="light" mt={4}>
                          {t('webSales.leadDetail.aiDraft')}
                        </Badge>
                      )}
                      {e.marketQuote?.price != null && (
                        <Text size="xs" c="primary" mt={2}>
                          {t('webSales.leadDetail.market')}: {e.marketQuote.currency || 'INR'} {String(e.marketQuote.price)}
                          {e.marketQuote.vendorName ? ` · ${e.marketQuote.vendorName}` : ''}
                        </Text>
                      )}
                    </td>
                    <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>
                      {e.quantity || '—'}
                      {e.unit ? ` ${e.unit}` : ''}
                    </td>
                    <td style={{ fontSize: '13px', color: 'var(--color-text-primary)' }}>
                      {e.timeline || '—'}
                    </td>
                    <td>
                      <Badge size="sm" color={STATUS_COLOR[e.status]} variant="light">
                        {STATUS_LABEL[e.status] ? t(STATUS_LABEL[e.status]) : e.status.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td>
                      <Group gap={4} wrap="wrap">
                        {(e.status === 'needs_review' || e.status === 'mapped') && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="success"
                            onClick={() => {
                              setMapEnquiry(e);
                              setMapProductId(e.productId || e.suggestedProductId);
                            }}
                          >
                            {t('webSales.leadDetail.map')}
                          </Button>
                        )}
                        {(e.status === 'needs_review' || e.status === 'mapped') && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="warning"
                            loading={reviewMutation.isPending}
                            onClick={() => setSourceEnquiry(e)}
                          >
                            {t('webSales.leadDetail.source')}
                          </Button>
                        )}
                        {e.status === 'needs_review' && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="neutral"
                            onClick={() => {
                              setRejectEnquiry(e);
                              setRejectReason('not_appropriate');
                            }}
                          >
                            {t('webSales.leadDetail.reject')}
                          </Button>
                        )}
                        {(e.status === 'sourcing' || e.status === 'sourced') && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="primary"
                            onClick={() => {
                              setQuoteEnquiry(e);
                              setQuotePrice(e.marketQuote?.price ?? '');
                              setQuoteVendor(e.marketQuote?.vendorName || '');
                              setQuoteLeadTime(e.marketQuote?.leadTime || '');
                              setQuoteNotes(e.marketQuote?.notes || '');
                            }}
                          >
                            {t('webSales.leadDetail.quote')}
                          </Button>
                        )}
                      </Group>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Stack>
      </Card>

      <Modal opened={addOpen} onClose={() => setAddOpen(false)} title={t('webSales.leadDetail.addProductEnquiry')}>
        <Stack gap="sm">
          <TextInput
            label={t('webSales.leadDetail.productMaterial')}
            value={newName}
            onChange={(ev) => setNewName(ev.currentTarget.value)}
            required
          />
          <Group grow>
            <NumberInput label={t('webSales.leadDetail.qQuantity')} value={newQty} onChange={setNewQty} min={0} />
            <TextInput label={t('webSales.leadDetail.unit')} value={newUnit} onChange={(ev) => setNewUnit(ev.currentTarget.value)} />
          </Group>
          <TextInput
            label={t('webSales.leadDetail.qTimeline')}
            placeholder={t('webSales.leadDetail.eg30days')}
            value={newTimeline}
            onChange={(ev) => setNewTimeline(ev.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setAddOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={createMutation.isPending}
              disabled={!newName.trim()}
              onClick={() => createMutation.mutate()}
            >
              {t('app.save')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!mapEnquiry}
        onClose={() => setMapEnquiry(null)}
        title={t('webSales.leadDetail.mapEnquiryTitle', { name: mapEnquiry?.requestedName || '' })}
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
            rightSection={catalogFetching ? <Loader size={14} /> : undefined}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setMapEnquiry(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={reviewMutation.isPending}
              disabled={!mapProductId}
              onClick={() =>
                mapEnquiry &&
                mapProductId &&
                reviewMutation.mutate({
                  enquiryId: mapEnquiry.id,
                  decision: 'map_catalog',
                  productId: mapProductId,
                })
              }
            >
              {t('webSales.leadDetail.mapToProduct')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!rejectEnquiry}
        onClose={() => setRejectEnquiry(null)}
        title={t('webSales.leadDetail.rejectEnquiryTitle', { name: rejectEnquiry?.requestedName || '' })}
      >
        <Stack gap="sm">
          <Select
            label={t('webSales.leadDetail.reason')}
            data={[
              { value: 'not_appropriate', label: t('webSales.leadDetail.rjNotAppropriate') },
              { value: 'duplicate', label: t('webSales.leadDetail.rjDuplicate') },
              { value: 'unclear', label: t('webSales.leadDetail.rjUnclear') },
              { value: 'spam', label: t('webSales.leadDetail.rjSpam') },
            ]}
            value={rejectReason}
            onChange={(v) => setRejectReason(v || 'not_appropriate')}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setRejectEnquiry(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="neutral"
              loading={reviewMutation.isPending}
              onClick={() =>
                rejectEnquiry &&
                reviewMutation.mutate({
                  enquiryId: rejectEnquiry.id,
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
        opened={!!sourceEnquiry}
        onClose={() => setSourceEnquiry(null)}
        title={t('webSales.leadDetail.requestSourcingTitle', { name: sourceEnquiry?.requestedName || '' })}
      >
        <Stack gap="sm">
          <Text size="sm">
            {t('webSales.leadDetail.sourcingHint')}
          </Text>
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setSourceEnquiry(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              color="warning"
              loading={reviewMutation.isPending}
              onClick={() =>
                sourceEnquiry &&
                reviewMutation.mutate({
                  enquiryId: sourceEnquiry.id,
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
        opened={!!quoteEnquiry}
        onClose={() => setQuoteEnquiry(null)}
        title={t('webSales.leadDetail.marketQuoteTitle', { name: quoteEnquiry?.requestedName || '' })}
      >
        <Stack gap="sm">
          <NumberInput label={t('webSales.leadDetail.price')} value={quotePrice} onChange={setQuotePrice} min={0} />
          <TextInput
            label={t('webSales.leadDetail.vendor')}
            value={quoteVendor}
            onChange={(ev) => setQuoteVendor(ev.currentTarget.value)}
          />
          <TextInput
            label={t('webSales.leadDetail.leadTime')}
            value={quoteLeadTime}
            onChange={(ev) => setQuoteLeadTime(ev.currentTarget.value)}
          />
          <Textarea
            label={t('app.notes')}
            value={quoteNotes}
            onChange={(ev) => setQuoteNotes(ev.currentTarget.value)}
            minRows={2}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setQuoteEnquiry(null)}>
              {t('app.cancel')}
            </Button>
            <Button loading={quoteMutation.isPending} onClick={() => quoteMutation.mutate()}>
              {t('webSales.leadDetail.submitQuote')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
