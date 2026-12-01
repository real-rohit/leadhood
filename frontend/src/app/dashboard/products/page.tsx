'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { ProductTaxFields, taxPayload } from '@/components/products/ProductTaxFields';
import Link from 'next/link';
import React, { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Select,
  SegmentedControl,
  Table,
  Badge,
  ActionIcon,
  Modal,
  NumberInput,
  Textarea,
  Image as MantineImage,
  Card,
  SimpleGrid,
  Box,
  CloseButton,
  Loader,
  Pagination,
  FileInput,
  Progress,
  Checkbox,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue, useDisclosure } from '@mantine/hooks';
import { useRouter } from 'next/navigation';
import { IconSend, IconTrash, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import {
  productThumbnailUrl,
  productFileError,
  productFileKind,
  productUploadProgressLabel,
  uploadProductFiles,
  PRODUCT_MEDIA_ACCEPT,
  MAX_PRODUCT_IMAGE_MB,
  MAX_PRODUCT_VIDEO_MB,
  type ProductUploadProgress,
} from '@/utils/product-media';
import { OrganizationsService } from '@/services/organizations.service';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useAuthStore } from '@/store/auth.store';
import { SendProductsToInboxModal } from '@/components/products/SendProductsToInboxModal';
import {
  ProductDetailsFields,
  joinProductMetadata,
  missingDetails,
  useProductFields,
} from '@/components/products/ProductDetailsFields';
import type { ProductSendItem } from '@/services/inbox-send.service';
import { ProductNeedsChips, PRODUCT_NEEDS_KEY } from '@/components/products/ProductManage';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';

const PRODUCT_TH: React.CSSProperties = {
  color: 'var(--color-text-secondary)',
  fontSize: 'var(--mantine-font-size-xs)',
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
};

type SkippedProductInfo = {
  id: string;
  name: string;
  reason: string;
  imageCount: number;
  videoCount: number;
  externalId?: string | null;
};

type EmbeddingProgress = {
  ready: number;
  pending: number;
  failed: number;
  skipped: number;
  total: number;
  embeddable: number;
  percent: number;
  inProgress: boolean;
  skippedProducts?: SkippedProductInfo[];
};

type CatalogSyncStatus = {
  enabled?: boolean;
  lastCatalogSyncedAt?: string | null;
  lastCatalogSyncStatus?: string | null;
  lastCatalogSyncError?: string | null;
  mirrorCount?: number;
  syncIntervalMinutes?: number;
  embedding?: EmbeddingProgress;
};

export default function ProductsPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { hasPermission } = usePermissions();
  const { userProfile } = useAuthStore();
  const isOwnerView = ['owner', 'admin'].includes(userProfile?.role || '');
  const canManageProducts = hasPermission(Permission.MANAGE_PRODUCTS);
  const [createModalOpened, { open: openCreateModal, close: closeCreateModal }] = useDisclosure(false);
  const [sendModalOpened, { open: openSendModal, close: closeSendModal }] = useDisclosure(false);
  const canWriteInbox = hasPermission(Permission.WRITE_INBOX);
  const [selecting, setSelecting] = useState(false);
  const [selectedProducts, setSelectedProducts] = useState<Record<string, ProductSendItem>>({});

  // Filter States
  // The box updates per key; the list only searches once typing pauses.
  const [searchInput, setSearch] = useState('');
  const [search] = useDebouncedValue(searchInput, 400);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [type, setType] = useState<string>('all');
  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [page, setPage] = useState(1);
  // "What is missing" filter, or 'trash' for deleted products (Upload access → Products only).
  const [need, setNeed] = useState<string | null>(null);
  const inTrash = need === 'trash';

  const selectedList = Object.values(selectedProducts);
  const selectedCount = selectedList.length;

  const exitSelection = () => {
    setSelecting(false);
    setSelectedProducts({});
  };

  const toggleSelectProduct = (item: any) => {
    setSelectedProducts((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = {
          id: item.id,
          name: item.name,
          description: item.description,
          basePrice: item.basePrice,
          currency: item.currency,
          images: item.images,
          imageUrl: item.imageUrl,
        };
      }
      if (Object.keys(next).length === 0) {
        setSelecting(false);
      } else {
        setSelecting(true);
      }
      return next;
    });
  };

  // Reset page to 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [search, categoryId, type, activeFilter, need]);

  // Form States
  const [formType, setFormType] = useState<'product' | 'service'>('product');
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formCategory, setFormCategory] = useState<string | null>(null);
  const [formPrice, setFormPrice] = useState<number>(0);
  const [formPricingType, setFormPricingType] = useState<'fixed' | 'recurring' | 'unit'>('fixed');
  const [formUnit, setFormUnit] = useState('pcs');
  const [formCurrency, setFormCurrency] = useState('INR');
  const [formTax, setFormTax] = useState<{ hsnCode: string; taxRatePct: number | '' }>({ hsnCode: '', taxRatePct: '' });
  // Product details from Settings → Product fields (per category).
  const productFields = useProductFields();
  const [formDetails, setFormDetails] = useState<Record<string, string>>({});
  const [formMetadata, setFormMetadata] = useState<Array<{ key: string; value: string }>>([
    { key: '', value: '' }
  ]);
  const [formImageFiles, setFormImageFiles] = useState<File[]>([]);
  const [creatingWithUploads, setCreatingWithUploads] = useState(false);
  const [createUploadProgress, setCreateUploadProgress] = useState<ProductUploadProgress | null>(null);

  // Fetch Org Settings to check for external integrations
  const { data: settings } = useQuery({
    queryKey: ['org-settings'],
    queryFn: OrganizationsService.getSettings,
  });
  const isExternalApiEnabled = settings?.externalIntegrations?.productApi?.enabled;

  const { data: catalogStatus } = useQuery<CatalogSyncStatus>({
    queryKey: ['catalog-sync-status'],
    queryFn: () => api.get('/products/catalog-sync/status'),
    enabled: isOwnerView,
    refetchInterval: (query) =>
      query.state.data?.embedding?.inProgress ? 3000 : 15000,
  });

  // Fetch Categories
  const { data: categories = [] } = useQuery<any[]>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories'),
  });

  // Fetch Products
  const { data: productsData, isLoading } = useQuery<any>({
    queryKey: ['products', { search, categoryId, type, activeFilter, page, need }],
    queryFn: () => {
      const params: any = { page, limit: 12, lite: true };
      if (search) params.search = search;
      if (categoryId) params.categoryId = categoryId;
      if (type !== 'all') params.type = type;
      if (activeFilter === 'active') params.isActive = true;
      if (activeFilter === 'inactive') params.isActive = false;
      if (activeFilter === 'all') params.includeInactive = true;
      if (canManageProducts && need) {
        if (need === 'trash') params.trash = true;
        else params.needs = need;
      }
      return api.get('/products', params);
    },
  });

  // Create Product Mutation
  const createMutation = useMutation({
    mutationFn: (newProduct: any) => api.post('/products', newProduct),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      resetForm();
      closeCreateModal();
    },
    onError: (err: any) => {
      alert(t('webMore.products.createFailed', { reason: err.message }));
    },
  });

  // Delete Product Mutation
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/products/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: PRODUCT_NEEDS_KEY });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: string) => api.post(`/products/${id}/restore`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: PRODUCT_NEEDS_KEY });
    },
    onError: (err: any) => alert(t('webMore.products.restoreFailed', { reason: err?.message || String(err) })),
  });

  const resetForm = () => {
    setFormType('product');
    setFormName('');
    setFormDesc('');
    setFormCategory(null);
    setFormPrice(0);
    setFormPricingType('fixed');
    setFormUnit('pcs');
    setFormCurrency('INR');
    setFormTax({ hsnCode: '', taxRatePct: '' });
    setFormImageFiles([]);
    setFormMetadata([{ key: '', value: '' }]);
    setFormDetails({});
  };

  const handleAddMetaRow = () => {
    setFormMetadata([...formMetadata, { key: '', value: '' }]);
  };

  const handleRemoveMetaRow = (index: number) => {
    setFormMetadata(formMetadata.filter((_, i) => i !== index));
  };

  const handleMetaChange = (index: number, field: 'key' | 'value', val: string) => {
    const updated = [...formMetadata];
    updated[index][field] = val;
    setFormMetadata(updated);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName) return;

    const fieldList = productFields.listFor(formCategory);
    const missing = missingDetails(fieldList, formDetails);
    if (missing.length) {
      alert(t('webMore.products.pleaseFill', { fields: missing.join(', ') }));
      return;
    }
    // Only the details of this category's fields are saved.
    const details = Object.fromEntries(fieldList.map((f) => [f.key, formDetails[f.key] || '']));
    const metaObj = joinProductMetadata({}, formMetadata, details);

    const payload = {
      type: formType,
      name: formName,
      description: formDesc,
      categoryId: formCategory || undefined,
      basePrice: formPrice,
      pricingType: formPricingType,
      unit: formUnit,
      currency: formCurrency,
      ...taxPayload(formTax.hsnCode, formTax.taxRatePct),
      images: [],
      metadata: metaObj,
    };

    setCreatingWithUploads(true);
    try {
      const created: any = await api.post('/products', payload);
      let failed: string[] = [];
      if (formImageFiles.length > 0 && created?.id) {
        ({ failed } = await uploadProductFiles(created.id, formImageFiles, setCreateUploadProgress));
      }
      queryClient.invalidateQueries({ queryKey: ['products'] });
      resetForm();
      closeCreateModal();
      if (failed.length > 0) {
        alert(t('webMore.products.createdSomeFilesFailed', { files: failed.join('\n') }));
      }
    } catch (err: any) {
      alert(t('webMore.products.createFailed', { reason: err?.message || String(err) }));
    } finally {
      setCreatingWithUploads(false);
      setCreateUploadProgress(null);
    }
  };

  const productItems = productsData?.items || [];
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  const totalCount = productsData?.total || 0;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center">
        <Stack gap={0}>
          <Title order={2}>
            {t('webMore.products.title')}
          </Title>
          <Text size="sm" c="dimmed">
            {t('webMore.products.subtitle')}
            {canWriteInbox ? ` ${t('webMore.products.subtitleSend')}` : ''}
          </Text>
        </Stack>
        <Group gap="sm">
          {canWriteInbox &&
            (selecting ? (
              <>
                <Button
                  variant="light"
                  color="primary"
                  leftSection={<IconSend size={16} />}
                  disabled={selectedCount === 0}
                  onClick={openSendModal}
                >
                  {t('webMore.products.sendToInboxN', { n: selectedCount })}
                </Button>
                <Button
                  variant="default"
                  leftSection={<IconX size={16} />}
                  onClick={exitSelection}
                >
                  {t('app.cancel')}
                </Button>
              </>
            ) : (
              <Button
                variant="light"
                color="primary"
                onClick={() => setSelecting(true)}
              >
                {t('webMore.products.selectToSend')}
              </Button>
            ))}
          <Button component={Link} href="/dashboard/products/truth-cards" variant="default">
            {t('webTruthCards.nav')}
          </Button>
          <Button component={Link} href="/dashboard/products/missing-demand" variant="default">
            {t('webMore.products.askedNotInCatalog')}
          </Button>
          {canManageProducts && (
            <Button
              color="primary"
              onClick={openCreateModal}
              style={{ fontFamily: 'inherit' }}
            >
              {t('webMore.products.addProduct')}
            </Button>
          )}
        </Group>
      </Group>

      {isExternalApiEnabled && (
        <Card padding="md" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
          <Group justify="space-between" align="center">
            <Stack gap={2}>
              <Text size="sm" fw={600}>
                {t('webMore.products.syncedFromEasyStoneMeili')}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webMore.products.syncedHelp')}
              </Text>
            </Stack>
            <Badge variant="light" color="primary">
              {t('webMore.products.externalMirror')}
            </Badge>
          </Group>
        </Card>
      )}

      {isOwnerView && isExternalApiEnabled && (
        <Card padding="md" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
          <Stack gap="sm">
            <Group justify="space-between" align="flex-start">
              <Stack gap={2}>
                <Group gap="xs">
                  <Text size="sm" fw={600}>
                    {t('webMore.products.embeddingsTitle')}
                  </Text>
                  {!catalogStatus?.lastCatalogSyncedAt ? (
                    <Badge size="sm" color="neutral" variant="light">
                      {t('webMore.products.waitingFirstSync')}
                    </Badge>
                  ) : catalogStatus.embedding?.inProgress ? (
                    <Badge size="sm" color="caution" variant="light">
                      {t('webMore.products.embedding')}
                    </Badge>
                  ) : (catalogStatus.embedding?.failed || 0) > 0 ? (
                    <Badge size="sm" color="danger" variant="light">
                      {t('webMore.products.nFailed', { n: catalogStatus.embedding?.failed })}
                    </Badge>
                  ) : (catalogStatus.embedding?.embeddable || 0) > 0 &&
                    (catalogStatus.embedding?.percent || 0) >= 100 ? (
                    <Badge size="sm" color="primary" variant="light">
                      {t('webMore.products.allEmbedded')}
                    </Badge>
                  ) : (catalogStatus.embedding?.embeddable || 0) > 0 ? (
                    <Badge size="sm" color="success" variant="light">
                      {t('webMore.products.inProgress')}
                    </Badge>
                  ) : (
                    <Badge size="sm" color="neutral" variant="light">
                      {t('webMore.products.noMirroredYet')}
                    </Badge>
                  )}
                </Group>
                <Text size="xs" c="dimmed">
                  {(catalogStatus?.embedding?.percent || 0) >= 100 &&
                  (catalogStatus?.embedding?.embeddable || 0) > 0
                    ? t('webMore.products.allReadyForSearch', { n: catalogStatus?.embedding?.ready ?? 0 })
                    : t('webMore.products.readyOfTotal', {
                        ready: catalogStatus?.embedding?.ready ?? 0,
                        total: catalogStatus?.embedding?.embeddable ?? 0,
                      })}
                  {(catalogStatus?.embedding?.pending || 0) > 0
                    ? ` · ${t('webMore.products.nPending', { n: catalogStatus?.embedding?.pending })}`
                    : ''}
                  {(catalogStatus?.embedding?.failed || 0) > 0
                    ? ` · ${t('webMore.products.nFailed', { n: catalogStatus?.embedding?.failed })}`
                    : ''}
                  {(catalogStatus?.embedding?.skipped || 0) > 0
                    ? ` · ${t('webMore.products.nSkippedNoPhoto', { n: catalogStatus?.embedding?.skipped })}`
                    : ''}
                  {catalogStatus?.mirrorCount != null
                    ? ` · ${t('webMore.products.mirrorN', { n: catalogStatus.mirrorCount })}`
                    : ''}
                  {catalogStatus?.lastCatalogSyncedAt
                    ? ` · ${t('webMore.products.lastSync', { when: new Date(catalogStatus.lastCatalogSyncedAt).toLocaleString() })}`
                    : ` · ${t('webMore.products.runSyncHint')}`}
                </Text>
              </Stack>
              <Text
                size="sm"
                fw={700}
                c={
                  (catalogStatus?.embedding?.percent || 0) >= 100
                    ? 'primary'
                    : 'primary'
                }
              >
                {catalogStatus?.embedding?.percent ?? 0}%
              </Text>
            </Group>
            <Progress
              value={catalogStatus?.embedding?.percent ?? 0}
              size="lg"
              radius="sm"
              animated={!!catalogStatus?.embedding?.inProgress}
              striped={!!catalogStatus?.embedding?.inProgress}
              color={
                (catalogStatus?.embedding?.failed || 0) > 0 &&
                !catalogStatus?.embedding?.inProgress
                  ? 'danger'
                  : (catalogStatus?.embedding?.percent || 0) >= 100
                    ? 'primary'
                    : 'primary'
              }
            />
            {(catalogStatus?.embedding?.skipped || 0) > 0 && (
              <Stack gap={6}>
                <Text size="xs" fw={600} c="warning">
                  {t('webMore.products.skippedNoPhotoEmbedding', { n: catalogStatus?.embedding?.skipped })}
                </Text>
                <Stack gap={4}>
                  {(catalogStatus?.embedding?.skippedProducts || []).map(
                    (p) => (
                      <Group key={p.id} gap="xs" wrap="nowrap" align="flex-start">
                        <Badge size="xs" color="warning" variant="light" mt={2}>
                          {t('webMore.products.skipped')}
                        </Badge>
                        <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                          <Text size="xs" fw={500} lineClamp={1}>
                            {p.name}
                          </Text>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {p.reason}
                            {p.videoCount > 0 ? ` · ${t('webMore.products.nVideo', { n: p.videoCount })}` : ''}
                            {p.externalId ? ` · id ${p.externalId}` : ''}
                          </Text>
                        </Stack>
                      </Group>
                    ),
                  )}
                </Stack>
              </Stack>
            )}
            {catalogStatus?.lastCatalogSyncError && (
              <Text size="xs" c="danger">
                {t('webMore.products.syncError', { reason: catalogStatus.lastCatalogSyncError })}
              </Text>
            )}
          </Stack>
        </Card>
      )}

      {/* Filter Toolbar */}
      <Card padding="md" radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' }}>
        {/* Every control has a label on top and the same 36px height, so the row lines up. */}
        <Group gap="md" align="flex-end" wrap="wrap">
          <TextInput
            label={t('app.search')}
            placeholder={t('webMore.products.searchPlaceholder')}
            value={searchInput}
            onChange={(e) => setSearch(e.currentTarget.value)}
            style={{ flex: '2 1 240px', minWidth: 0 }}
          />
          <Select
            label={t('webMore.products.category')}
            placeholder={t('webMore.products.allCategories')}
            data={[{ value: 'all_placeholder', label: t('webMore.products.allCategories') }, ...categories.map((c: any) => ({ value: c.id, label: c.name }))]}
            value={categoryId}
            onChange={(val) => setCategoryId(val === 'all_placeholder' ? null : val)}
            clearable
            searchable
            style={{ flex: '1 1 200px', minWidth: 0 }}
          />
          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('webMore.products.type')}</Text>
            <SegmentedControl
              value={type}
              onChange={setType}
              data={[
                { label: t('app.all'), value: 'all' },
                { label: t('webMore.products.physical'), value: 'product' },
                { label: t('webMore.products.service'), value: 'service' },
              ]}
            />
          </Stack>
          <Stack gap={4}>
            <Text size="sm" fw={500}>{t('app.status')}</Text>
            <SegmentedControl
              value={activeFilter}
              onChange={setActiveFilter}
              data={[
                { label: t('app.all'), value: 'all' },
                { label: t('webMore.products.active'), value: 'active' },
                { label: t('webMore.products.inactive'), value: 'inactive' },
              ]}
            />
          </Stack>
        </Group>
        {canManageProducts && (
          <Box mt="md" pt="md" style={{ borderTop: '1px solid var(--color-border-default)' }}>
            <ProductNeedsChips value={need} onChange={setNeed} />
          </Box>
        )}
      </Card>

      {/* Products Table */}
      <Card padding={0} radius="md" style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)', overflow: 'hidden' }}>
        {isLoading ? (
          <Box p="xl" style={{ textAlign: 'center' }}><Loader color="primary" /></Box>
        ) : productItems.length === 0 ? (
          <Box p="xl" style={{ textAlign: 'center' }}>
            <Text size="sm" c="dimmed">
              {inTrash
                ? t('webMore.products.noDeleted')
                : need
                  ? t('webMore.products.noneMatchFilter')
                  : t('webMore.products.emptyAddFirst')}
            </Text>
          </Box>
        ) : (
          <Table.ScrollContainer minWidth={960}>
          <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover style={{ tableLayout: 'fixed' }}>
            <Table.Thead style={{ background: 'var(--color-bg-subtle)' }}>
              <Table.Tr>
                {selecting && <Table.Th w={44} />}
                <Table.Th style={PRODUCT_TH}>{t('webMore.products.product')}</Table.Th>
                <Table.Th w={180} style={PRODUCT_TH}>{t('webMore.products.category')}</Table.Th>
                <Table.Th w={140} style={PRODUCT_TH}>{t('webMore.products.price')}</Table.Th>
                <Table.Th w={120} style={PRODUCT_TH}>{t('webMore.products.type')}</Table.Th>
                <Table.Th w={130} style={PRODUCT_TH}>{t('app.status')}</Table.Th>
                <Table.Th w={inTrash ? 120 : 210} style={{ ...PRODUCT_TH, textAlign: 'right' }}>{t('webMore.products.actions')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {productItems.map((item: any) => (
                <Table.Tr
                  key={item.id}
                  style={{
                    background: selectedProducts[item.id]
                      ? 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)'
                      : undefined,
                    cursor: selecting ? 'pointer' : undefined,
                  }}
                  onClick={() => {
                    if (selecting) toggleSelectProduct(item);
                  }}
                >
                  {selecting && (
                    <Table.Td onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={!!selectedProducts[item.id]}
                        onChange={() => toggleSelectProduct(item)}
                      />
                    </Table.Td>
                  )}
                  <Table.Td>
                    <Group gap="sm" wrap="nowrap" align="center">
                      <ZoomableImage
                        src={productThumbnailUrl(item.images, item.videos) || undefined}
                        onZoom={
                          selecting || !(item.images?.length || item.videos?.length)
                            ? undefined
                            : () => openPhoto([...(item.images || []), ...(item.videos || [])])
                        }
                        w={48}
                        h={48}
                        radius="md"
                        fit="cover"
                        wrapperStyle={{ flexShrink: 0 }}
                      />
                      <Box style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600} lineClamp={2} title={item.name}>
                          {item.name}
                        </Text>
                        <Text size="xs" c="dimmed" truncate="end" title={item.slug}>
                          {item.slug}
                        </Text>
                        {item.source === 'external_mirror' && (
                          <Badge size="xs" variant="outline" color="primary" mt={4} tt="none">
                            {t('webMore.products.syncedFromEasyStone')}
                          </Badge>
                        )}
                        {(item as { metadata?: Record<string, unknown> | null }).metadata?.source === 'vendor_offering' && (
                          <Badge size="xs" variant="outline" color="warning" mt={4} ml={4} tt="none" title={t('webMore.vendors.sourceTitle')}>
                            {t('webMore.vendors.vendorProductBadge')}
                          </Badge>
                        )}
                        {isExternalApiEnabled && item.description && (
                          <Text size="xs" c="dimmed" mt={4} lineClamp={2} style={{ whiteSpace: 'pre-line' }}>
                            {item.description}
                          </Text>
                        )}
                      </Box>
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="light" color="neutral" tt="none" maw="100%" title={item.categoryName || t('webMore.products.uncategorized')}>
                      {item.categoryName || t('webMore.products.uncategorized')}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    {parseFloat(item.basePrice) === 0 ? (
                      <Text size="sm" c="dimmed">{t('webMore.products.onRequest')}</Text>
                    ) : (
                      <Text size="sm" fw={600} style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        {item.currency} {parseFloat(item.basePrice).toLocaleString()}
                        {item.unit && (
                          <Text span size="xs" c="dimmed" fw={400}> / {item.unit}</Text>
                        )}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Badge variant="outline" color={item.type === 'product' ? 'info' : 'warning'} size="sm" tt="none">
                      {item.type === 'product' ? t('webMore.products.physical') : t('webMore.products.service')}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={4} align="flex-start">
                      <Badge color={item.isActive ? 'success' : 'danger'} variant="light" size="sm" tt="none">
                        {item.isActive ? t('webMore.products.active') : t('webMore.products.inactive')}
                      </Badge>
                      {item.embedStatus && (
                        <Badge
                          size="xs"
                          variant="dot"
                          tt="none"
                          title={t('webMore.products.photoSearchIndex')}
                          color={
                            item.embedStatus === 'ready'
                              ? 'success'
                              : item.embedStatus === 'failed'
                                ? 'danger'
                                : item.embedStatus === 'skipped'
                                  ? 'warning'
                                  : 'caution'
                          }
                        >
                          {item.embedStatus === 'ready'
                            ? t('webMore.products.searchReady')
                            : item.embedStatus === 'skipped'
                              ? t('webMore.products.noPhoto')
                              : item.embedStatus === 'failed'
                                ? t('webMore.products.searchFailed')
                                : t('webMore.products.indexing')}
                        </Badge>
                      )}
                    </Stack>
                  </Table.Td>
                  <Table.Td onClick={(e) => e.stopPropagation()}>
                    <Group gap={6} wrap="nowrap" justify="flex-end">
                      {canWriteInbox && !selecting && !inTrash && (
                        <Button
                          size="xs"
                          variant="light"
                          color="primary"
                          leftSection={<IconSend size={14} />}
                          onClick={() => {
                            setSelectedProducts({
                              [item.id]: {
                                id: item.id,
                                name: item.name,
                                description: item.description,
                                basePrice: item.basePrice,
                                currency: item.currency,
                                images: item.images,
                                imageUrl: item.imageUrl,
                              },
                            });
                            openSendModal();
                          }}
                        >
                          {t('app.send')}
                        </Button>
                      )}
                      {inTrash ? (
                        <Button size="xs" variant="light" color="success" loading={restoreMutation.isPending && restoreMutation.variables === item.id} onClick={() => restoreMutation.mutate(item.id)}>
                          {t('webMore.products.restore')}
                        </Button>
                      ) : (
                        <Button size="xs" variant="default" onClick={() => router.push(`/dashboard/products/${item.id}`)}>
                          {t('app.view')}
                        </Button>
                      )}
                      {!inTrash && !isExternalApiEnabled && canManageProducts && (
                        <Tooltip label={t('webMore.products.deleteProduct')}>
                          <ActionIcon
                            variant="subtle"
                            color="danger"
                            aria-label={t('webMore.products.deleteProduct')}
                            onClick={async () => { if (await askConfirm(t('webMore.products.deleteConfirm'), { danger: true })) deleteMutation.mutate(item.id); }}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          </Table.ScrollContainer>
        )}
      </Card>

      {totalCount > 0 ? (
        <Group justify="space-between" align="center" style={{ width: '100%', padding: '0 8px' }}>
          <Text size="sm" c="dimmed">
            {t('webMore.products.showingRange', {
              from: (page - 1) * 12 + 1,
              to: Math.min(page * 12, totalCount),
              total: totalCount,
            })}
          </Text>
          {totalCount > 12 && (
            <Pagination
              total={Math.ceil(totalCount / 12)}
              value={page}
              onChange={setPage}
              color="primary"
              radius="md"
              withEdges
            />
          )}
        </Group>
      ) : null}

      {photoViewer}

      {/* CREATE PRODUCT MODAL */}
      <Modal
        opened={createModalOpened}
        onClose={closeCreateModal}
        title={t('webMore.products.addNewTitle')}
        size="lg"
        styles={{
          content: { background: 'var(--color-bg-tooltip)', color: 'var(--color-text-primary)', border: '1px solid var(--color-border-default)' },
          header: { background: 'var(--color-bg-tooltip)', color: 'var(--color-text-primary)' }
        }}
      >
        <form onSubmit={handleSubmit}>
          <Stack gap="md">
            <Group grow>
              <Stack gap={4}>
                <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webMore.products.type')}</Text>
                <SegmentedControl
                  value={formType}
                  onChange={(val: any) => setFormType(val)}
                  data={[
                    { label: t('webMore.products.physicalProduct'), value: 'product' },
                    { label: t('webMore.products.servicePackage'), value: 'service' },
                  ]}
                />
              </Stack>
            </Group>

            <TextInput
              label={productFields.listFor(formCategory).find((f) => f.role === 'name')?.label || t('app.name')}
              placeholder={t('webMore.products.namePlaceholder')}
              value={formName}
              onChange={(e) => setFormName(e.currentTarget.value)}
              required
            />

            <Textarea
              label={t('webMore.products.description')}
              placeholder={t('webMore.products.descriptionPlaceholder')}
              value={formDesc}
              onChange={(e) => setFormDesc(e.currentTarget.value)}
              rows={3}
            />

            <Select
              label={t('webMore.products.category')}
              placeholder={t('webMore.products.chooseCategory')}
              data={categories.map((c: any) => ({ value: c.id, label: c.name }))}
              value={formCategory}
              onChange={setFormCategory}
              clearable
            />

            <ProductDetailsFields
              fields={productFields.listFor(formCategory)}
              values={formDetails}
              onChange={setFormDetails}
            />

            <FileInput
              label={t('webMore.products.uploadPhotosVideos')}
              description={t('webMore.products.uploadLimits', { img: MAX_PRODUCT_IMAGE_MB, vid: MAX_PRODUCT_VIDEO_MB })}
              placeholder={t('webMore.products.uploadPlaceholder')}
              accept={PRODUCT_MEDIA_ACCEPT}
              multiple
              value={formImageFiles}
              onChange={(files) => setFormImageFiles(files || [])}
              clearable
              error={
                formImageFiles.map(productFileError).filter(Boolean).join(' · ') || undefined
              }
            />

            {formImageFiles.length > 0 && (
              <SimpleGrid cols={{ base: 3, sm: 4 }} spacing="sm">
                {formImageFiles.map((file, index) => (
                  <Box key={`${file.name}-${index}`} style={{ position: 'relative' }}>
                    {productFileKind(file) === 'video' ? (
                      <video
                        src={URL.createObjectURL(file)}
                        muted
                        playsInline
                        preload="metadata"
                        style={{ width: '100%', height: 72, objectFit: 'cover', borderRadius: 8, background: 'var(--color-overlay-media)' }}
                      />
                    ) : (
                      <MantineImage
                        src={URL.createObjectURL(file)}
                        h={72}
                        radius="md"
                        fit="cover"
                        alt={file.name}
                      />
                    )}
                    <CloseButton
                      size="sm"
                      style={{ position: 'absolute', top: 4, right: 4 }}
                      onClick={() =>
                        setFormImageFiles((prev) =>
                          prev.filter((_, i) => i !== index),
                        )
                      }
                    />
                  </Box>
                ))}
              </SimpleGrid>
            )}

            <Group grow>
              <NumberInput
                label={(() => {
                  const p = productFields.listFor(formCategory).find((f) => f.role === 'price');
                  return p ? `${p.label}${p.unit ? ` (${p.unit})` : ''}` : t('webMore.products.basePrice');
                })()}
                placeholder="0"
                value={formPrice}
                onChange={(val) => setFormPrice(Number(val))}
                min={0}
                required
              />

              <Select
                label={t('webMore.products.pricingType')}
                data={[
                  { label: t('webMore.products.fixedPrice'), value: 'fixed' },
                  { label: t('webMore.products.unitBased'), value: 'unit' },
                  { label: t('webMore.products.recurring'), value: 'recurring' },
                ]}
                value={formPricingType}
                onChange={(val: any) => setFormPricingType(val)}
              />
            </Group>

            <Group grow>
              <TextInput
                label={t('webMore.products.unit')}
                placeholder={t('webMore.products.unitPlaceholder')}
                value={formUnit}
                onChange={(e) => setFormUnit(e.currentTarget.value)}
              />

              <Select
                label={t('webMore.products.currency')}
                data={[
                  { label: 'INR (₹)', value: 'INR' },
                  { label: 'USD ($)', value: 'USD' },
                ]}
                value={formCurrency}
                onChange={(val: any) => setFormCurrency(val)}
              />
            </Group>

            <ProductTaxFields hsnCode={formTax.hsnCode} taxRatePct={formTax.taxRatePct} onChange={setFormTax} />

            {/* Custom Metadata JSONB Section */}
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                {t('webMore.products.otherDetails')}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webMore.products.otherDetailsHelp')}
              </Text>

              {formMetadata.map((meta, idx) => (
                <Group key={idx} gap="xs" align="flex-end">
                  <TextInput
                    placeholder={t('webMore.products.keyPlaceholder')}
                    value={meta.key}
                    onChange={(e) => handleMetaChange(idx, 'key', e.currentTarget.value)}
                    style={{ flex: 1 }}
                  />
                  <TextInput
                    placeholder={t('webMore.products.valuePlaceholder')}
                    value={meta.value}
                    onChange={(e) => handleMetaChange(idx, 'value', e.currentTarget.value)}
                    style={{ flex: 1 }}
                  />
                  <CloseButton onClick={() => handleRemoveMetaRow(idx)} />
                </Group>
              ))}

              <Button size="xs" variant="outline" color="neutral" onClick={handleAddMetaRow} style={{ width: 'fit-content' }}>
                {t('webMore.products.addDetail')}
              </Button>
            </Stack>

            {createUploadProgress && (
              <Stack gap={4}>
                <Text size="xs">{productUploadProgressLabel(createUploadProgress)}</Text>
                <Progress value={createUploadProgress.percent} size="sm" color="primary" animated />
              </Stack>
            )}

            {isExternalApiEnabled && (
              <Text size="xs" c="dimmed">
                {t('webMore.products.savedOnlyHere')}
              </Text>
            )}

            <Group justify="flex-end" mt="lg">
              <Button variant="outline" color="neutral" onClick={closeCreateModal} disabled={creatingWithUploads}>
                {t('app.cancel')}
              </Button>
              <Button
                type="submit"
                color="primary"
                loading={creatingWithUploads || createMutation.isPending}
                disabled={formImageFiles.some((f) => productFileError(f) !== null)}
              >
                {t('webMore.products.createProduct')}
              </Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <SendProductsToInboxModal
        opened={sendModalOpened}
        onClose={() => {
          closeSendModal();
          if (!selecting) setSelectedProducts({});
        }}
        onSent={exitSelection}
        products={selectedList}
      />
    </Stack>
  );
}
