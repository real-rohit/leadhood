'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { ProductCatalogInterestCard } from '@/components/catalogs/CatalogInterestCards';
import { ProductTaxFields, taxPayload } from '@/components/products/ProductTaxFields';
import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Select,
  Switch,
  Card,
  SimpleGrid,
  Box,
  Textarea,
  NumberInput,
  CloseButton,
  Badge,
  Loader,
  Tabs,
  Paper,
  FileInput,
  Center,
  ActionIcon,
  Tooltip,
  Progress,
  Alert,
  Menu,
} from '@mantine/core';
import { IconArrowsExchange, IconStar, IconStarFilled, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { VarietyProfileCard } from '@/components/products/VarietyProfileCard';
import { TruthCardPanel } from '@/components/products/truth-card/TruthCardPanel';
import { ProductHistoryCard, ProductNeedsBadges, PRODUCT_NEEDS_KEY } from '@/components/products/ProductManage';
import { EasyStoneLotActions } from '@/components/products/EasyStoneLotActions';
import {
  MoveMediaMenuItems,
  ProductTypedPhotos,
  useProductMediaList,
  useProductMediaSettings,
} from '@/components/products/ProductTypedPhotos';
import { OrganizationsService } from '@/services/organizations.service';
import {
  ProductDetailsFields,
  joinProductMetadata,
  splitProductMetadata,
  useProductFields,
} from '@/components/products/ProductDetailsFields';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import {
  isProductVideoUrl,
  PRODUCT_MEDIA_ACCEPT,
  MAX_PRODUCT_IMAGE_MB,
  MAX_PRODUCT_VIDEO_MB,
  resolvePublicMediaUrl,
  productUploadProgressLabel,
  uploadProductFiles,
  productMediaListKey,
  type ProductUploadProgress,
} from '@/utils/product-media';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

export default function ProductDetailPage() {
  const { t } = useT();
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const productId = params.id as string;
  const { hasPermission } = usePermissions();
  const canManageProducts = hasPermission(Permission.MANAGE_PRODUCTS);
  const { data: orgSettings } = useQuery<any>({ queryKey: ['org-settings'], queryFn: OrganizationsService.getSettings });

  const [isEditing, setIsEditing] = useState(false);
  const [activeTab, setActiveTab] = useState<string | null>('details');
  useMcpHintsTab(activeTab);
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();

  // Form States
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formCategory, setFormCategory] = useState<string | null>(null);
  const [formPrice, setFormPrice] = useState<number>(0);
  const [formPricingType, setFormPricingType] = useState<'fixed' | 'recurring' | 'unit'>('fixed');
  const [formUnit, setFormUnit] = useState('pcs');
  const [formCurrency, setFormCurrency] = useState('INR');
  const [formTax, setFormTax] = useState<{ hsnCode: string; taxRatePct: number | '' }>({ hsnCode: '', taxRatePct: '' });
  const [formIsActive, setFormIsActive] = useState(true);
  const [formMetadata, setFormMetadata] = useState<Array<{ key: string; value: string }>>([]);
  // Product details (Settings → Product fields) and internal metadata kept as is on save.
  const productFields = useProductFields();
  const [formDetails, setFormDetails] = useState<Record<string, string>>({});
  const [keepMeta, setKeepMeta] = useState<Record<string, unknown>>({});

  // File Upload State
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<ProductUploadProgress | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [mediaBusyUrl, setMediaBusyUrl] = useState<string | null>(null);

  // AI Extraction State
  const [aiText, setAiText] = useState('Can you quote me 500 sqft of this stone?');
  const [aiResult, setAiResult] = useState<any>(null);
  const [aiLoading, setAiLoading] = useState(false);

  // Fetch Product
  const { data: product, isLoading } = useQuery<any>({
    queryKey: ['product', productId],
    queryFn: async () => {
      const res = await api.get<any>(`/products/${productId}`);
      // Initialize form states
      setFormName(res.name);
      setFormDesc(res.description);
      setFormCategory(res.categoryId);
      setFormPrice(parseFloat(res.basePrice));
      setFormPricingType(res.pricingType);
      setFormUnit(res.unit);
      setFormCurrency(res.currency);
      setFormTax({
        hsnCode: res.hsnCode || '',
        taxRatePct: res.taxRatePct === null || res.taxRatePct === undefined ? '' : Number(res.taxRatePct),
      });
      setFormIsActive(res.isActive);
      

      return res;
    },
  });

  // Fetch Categories
  const { data: categories = [] } = useQuery<any[]>({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories'),
  });

  // Photo ids (for "Move to …") and the org's photo types.
  const { data: mediaList } = useProductMediaList(productId);
  const { data: mediaSettings } = useProductMediaSettings();
  const mediaIdByUrl = new Map((mediaList?.items || []).map((m) => [m.url, m.id]));

  // Update Mutation
  const updateMutation = useMutation({
    mutationFn: (updated: any) => api.put(`/products/${productId}`, updated),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['product', productId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: PRODUCT_NEEDS_KEY });
      setIsEditing(false);
    },
    onError: (err: any) => {
      alert(t('webMore.products.updateFailed', { reason: err.message }));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/products/${productId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: PRODUCT_NEEDS_KEY });
      router.push('/dashboard/products');
    },
    onError: (err: any) => alert(t('webMore.products.deleteFailed', { reason: err?.message || String(err) })),
  });

  // Handle Meta Rows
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

  // Photo/video upload — one request per file, with progress.
  const handleFileUpload = async (files: File | File[] | null) => {
    const list = !files ? [] : Array.isArray(files) ? files : [files];
    if (list.length === 0) return;
    setUploading(true);
    setUploadErrors([]);
    try {
      const { failed } = await uploadProductFiles(productId, list, setUploadProgress);
      setUploadErrors(failed);
    } finally {
      setUploading(false);
      setUploadProgress(null);
      queryClient.invalidateQueries({ queryKey: productMediaListKey(productId) });
      queryClient.invalidateQueries({ queryKey: ['product', productId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: PRODUCT_NEEDS_KEY });
    }
  };

  const changeMedia = async (action: 'remove' | 'cover', url: string) => {
    if (action === 'remove' && !(await askConfirm(t('webMore.products.deleteMediaConfirm'), { danger: true }))) return;
    setMediaBusyUrl(url);
    try {
      await api.post(`/media/${action}`, { productId, url });
      queryClient.invalidateQueries({ queryKey: productMediaListKey(productId) });
      queryClient.invalidateQueries({ queryKey: ['product', productId] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: PRODUCT_NEEDS_KEY });
    } catch (err: any) {
      const reason = err?.message || String(err);
      alert(
        action === 'remove'
          ? t('webMore.products.deleteFailed', { reason })
          : t('webMore.products.setCoverFailed', { reason }),
      );
    } finally {
      setMediaBusyUrl(null);
    }
  };

  const handleUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    const metaObj = joinProductMetadata(keepMeta, formMetadata, formDetails);

    updateMutation.mutate({
      name: formName,
      description: formDesc,
      categoryId: formCategory || null,
      basePrice: formPrice,
      pricingType: formPricingType,
      unit: formUnit,
      currency: formCurrency,
      ...taxPayload(formTax.hsnCode, formTax.taxRatePct),
      isActive: formIsActive,
      metadata: metaObj,
    });
  };

  // Run AI Test Extraction
  const handleAiExtract = async () => {
    setAiLoading(true);
    setAiResult(null);
    try {
      const res = await api.post('/products/ai-extract', { text: aiText });
      setAiResult(res);
    } catch (err: any) {
      alert(t('webMore.products.aiExtractFailed', { reason: err.message }));
    } finally {
      setAiLoading(false);
    }
  };

  if (isLoading) {
    return (
      <Center style={{ height: '300px' }}>
        <Loader color="primary" />
      </Center>
    );
  }

  if (!product) {
    return <Text>{t('webMore.products.notFound')}</Text>;
  }

  const isSyncedProduct = product.source === 'external_mirror';
  // Synced EasyStone lots are changed on EasyStone itself (the sync brings the change back).
  const easyStoneConnected = !!orgSettings?.externalIntegrations?.blockBot?.enabled;
  const canManageEditableMedia = canManageProducts && !isSyncedProduct;

  return (
    <Stack gap="lg">
      {/* Breadcrumb back */}
      <Group>
        <Button variant="subtle" color="neutral" onClick={() => router.push('/dashboard/products')}>
          {t('webMore.products.backToProducts')}
        </Button>
      </Group>

      <Group justify="space-between" align="flex-start">
        <Stack gap={3}>
          <Group gap="sm">
            <Title order={2}>
              {product.name}
            </Title>
            <Badge color={product.isActive ? 'success' : 'danger'}>
              {product.isActive ? t('webMore.products.active') : t('webMore.products.inactive')}
            </Badge>
            <Badge variant="outline" color={product.type === 'product' ? 'info' : 'warning'}>
              {product.type === 'product' ? t('webMore.products.physical') : t('webMore.products.service')}
            </Badge>
          </Group>
          <Text size="sm" c="dimmed">
            {t('webMore.products.slugIs', { slug: product.slug })}
          </Text>
          {canManageProducts && <ProductNeedsBadges productId={productId} />}
        </Stack>

        <Group gap="sm">
          {!isEditing && canManageProducts && isSyncedProduct && easyStoneConnected && (
            <EasyStoneLotActions product={product} />
          )}
          {!isEditing && canManageProducts && !(isSyncedProduct && easyStoneConnected) && (
            <Button
              color="primary"
              onClick={() => {
                // Split metadata when editing starts (product fields are loaded by then).
                const split = splitProductMetadata(product?.metadata, productFields.allKeys);
                setFormDetails(split.details);
                setKeepMeta(split.keep);
                setFormMetadata(split.extra.length ? split.extra : [{ key: '', value: '' }]);
                setIsEditing(true);
              }}
            >
              {t('webMore.products.editDetails')}
            </Button>
          )}
          {!isEditing && canManageProducts && !isSyncedProduct && (
            <Button
              variant="outline"
              color="danger"
              loading={deleteMutation.isPending}
              onClick={async () => {
                if (await askConfirm(t('webMore.products.deleteRestoreLater'), { danger: true })) deleteMutation.mutate();
              }}
            >
              {t('app.delete')}
            </Button>
          )}
        </Group>
      </Group>

      {photoViewer}

      <Tabs value={activeTab} onChange={setActiveTab} color="primary" variant="outline">
        <Tabs.List style={{ borderBottom: '1px solid var(--color-border-default)' }}>
          <Tabs.Tab value="details">{t('webMore.products.tabInfo')}</Tabs.Tab>
          <Tabs.Tab value="media">{t('webMore.products.tabPhotos')}</Tabs.Tab>
          <Tabs.Tab value="truth_card">{t('truthCards.title')}</Tabs.Tab>
          {canManageProducts && <Tabs.Tab value="history">{t('webMore.products.tabHistory')}</Tabs.Tab>}
          {canManageProducts && <Tabs.Tab value="ai_sandbox">{t('webMore.products.tabAiSandbox')}</Tabs.Tab>}
        </Tabs.List>

        {canManageProducts && (
          <Tabs.Panel value="history" pt="md">
            {activeTab === 'history' && <ProductHistoryCard productId={productId} />}
          </Tabs.Panel>
        )}

        <Tabs.Panel value="truth_card" pt="md">
          {activeTab === 'truth_card' && <TruthCardPanel productId={productId} />}
        </Tabs.Panel>

        <Tabs.Panel value="details" pt="md">
          {isEditing ? (
            <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
              <form onSubmit={handleUpdate}>
                <Stack gap="md">
                  <TextInput
                    label={t('app.name')}
                    value={formName}
                    onChange={(e) => setFormName(e.currentTarget.value)}
                    required
                  />

                  <Textarea
                    label={t('webMore.products.description')}
                    value={formDesc}
                    onChange={(e) => setFormDesc(e.currentTarget.value)}
                    rows={4}
                  />

                  <Group grow>
                    <Select
                      label={t('webMore.products.category')}
                      data={categories.map((c: any) => ({ value: c.id, label: c.name }))}
                      value={formCategory}
                      onChange={setFormCategory}
                      clearable
                    />

                    <Switch
                      label={t('webMore.products.activeStatus')}
                      checked={formIsActive}
                      onChange={(e) => setFormIsActive(e.currentTarget.checked)}
                      mt="xl"
                    />
                  </Group>

                  <Group grow>
                    <NumberInput
                      label={t('webMore.products.basePrice')}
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
                      label={t('webMore.products.unitShort')}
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

                  <ProductDetailsFields
                    fields={productFields.listFor(formCategory)}
                    values={formDetails}
                    onChange={setFormDetails}
                    enforceRequired={false}
                  />

                  {/* Other details */}
                  <Stack gap="xs">
                    <Text size="sm" fw={600}>{t('webMore.products.otherDetailsShort')}</Text>
                    {formMetadata.map((meta, idx) => (
                      <Group key={idx} gap="xs">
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

                  <Group justify="flex-end" mt="md">
                    <Button variant="outline" color="neutral" onClick={() => setIsEditing(false)}>
                      {t('app.cancel')}
                    </Button>
                    <Button type="submit" color="primary" loading={updateMutation.isPending}>
                      {t('webMore.categories.saveChanges')}
                    </Button>
                  </Group>
                </Stack>
              </form>
            </Card>
          ) : (
            <SimpleGrid cols={{ base: 1, md: 3 }} spacing="lg">
              <Box style={{ gridColumn: 'span 2' }}>
                <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="md">
                    <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webMore.products.description')}</Text>
                    <Text style={{ whiteSpace: 'pre-wrap' }}>{product.description || t('webMore.products.noDescription')}</Text>

                    <Text size="sm" fw={700} c="primary" mt="md" tt="uppercase">{t('webMore.products.pricing')}</Text>
                    <Group>
                      <Text size="xl" fw={700}>
                        {product.currency} {parseFloat(product.basePrice).toLocaleString()}
                      </Text>
                      <Badge variant="light" color="primary" size="md">
                        {(product.pricingType === 'fixed'
                          ? t('webMore.products.fixedPrice')
                          : product.pricingType === 'unit'
                            ? t('webMore.products.unitPrice')
                            : product.pricingType === 'recurring'
                              ? t('webMore.products.recurring')
                              : String(product.pricingType || '')
                        ).toUpperCase()}{' '}
                        / {product.unit}
                      </Badge>
                    </Group>

                    <Text size="sm" fw={700} c="primary" mt="md" tt="uppercase">{t('webMore.products.category')}</Text>
                    <Text>{product.categoryName || t('webMore.products.uncategorized')}</Text>

                    <Text size="sm" fw={700} c="primary" mt="md" tt="uppercase">{t('webMore.products.taxTitle')}</Text>
                    <Text>
                      {t('webMore.products.taxLine', {
                        hsn: product.hsnCode || product.categoryHsnCode || '—',
                        gst:
                          product.taxRatePct ?? product.categoryTaxRatePct ?? null
                            ? `${Number(product.taxRatePct ?? product.categoryTaxRatePct)}%`
                            : t('webMore.products.gstAuto'),
                      })}
                      {!product.hsnCode && product.categoryHsnCode ? ` ${t('webMore.products.fromCategory')}` : ''}
                    </Text>
                  </Stack>
                </Card>
                <VarietyProfileCard productId={productId} canEdit={canManageProducts} />
              </Box>

              <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
                <Stack gap="md">
                  <Text size="sm" fw={700} c="primary" tt="uppercase">{t('webMore.products.specifications')}</Text>
                  {(() => {
                    // Product fields first (with their labels), then other simple details; internal data hidden.
                    const list = productFields.listFor(product.categoryId);
                    const split = splitProductMetadata(product.metadata, productFields.allKeys);
                    const rows = [
                      ...list
                        .filter((f) => split.details[f.key])
                        .map((f) => ({ key: f.key, label: f.label, value: `${split.details[f.key]}${f.unit && f.type === 'number' ? ` ${f.unit}` : ''}` })),
                      ...split.extra.map((r) => ({ key: r.key, label: r.key, value: r.value })),
                    ];
                    if (!rows.length) return <Text size="xs" c="dimmed">{t('webMore.products.noDetailsYet')}</Text>;
                    return (
                      <Stack gap="xs">
                        {rows.map((r) => (
                          <Group justify="space-between" key={r.key} wrap="nowrap" style={{ borderBottom: '1px solid var(--color-border-default)', paddingBottom: '4px' }}>
                            <Text size="sm" fw={600} c="dimmed">{r.label}</Text>
                            <Text size="sm" fw={500} ta="right">{r.value}</Text>
                          </Group>
                        ))}
                      </Stack>
                    );
                  })()}
                </Stack>
              </Card>
            </SimpleGrid>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="media" pt="md">
          <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
            <Stack gap="md">
              <Group justify="space-between">
                <Group gap="sm">
                  <Text fw={700}>{t('webMore.products.photosAndVideos')}</Text>
                  {product.embedStatus && (
                    <Badge
                      size="sm"
                      color={
                        product.embedStatus === 'ready'
                          ? 'success'
                          : product.embedStatus === 'failed'
                            ? 'danger'
                            : product.embedStatus === 'pending'
                              ? 'caution'
                              : 'neutral'
                      }
                    >
                      {t('webMore.products.embedStatus', { status: product.embedStatus })}
                    </Badge>
                  )}
                </Group>
                {canManageEditableMedia && (
                  <FileInput
                    placeholder={t('webMore.products.uploadPhotosVideos')}
                    accept={PRODUCT_MEDIA_ACCEPT}
                    multiple
                    value={[]}
                    onChange={handleFileUpload}
                    disabled={uploading}
                    style={{ width: '260px' }}
                  />
                )}
              </Group>

              {isSyncedProduct ? (
                <Text size="xs" c="dimmed">
                  {t('webMore.products.syncedMediaNote')}
                </Text>
              ) : (
                canManageProducts && (
                  <Text size="xs" c="dimmed">
                    {t('webMore.products.uploadLimitsCover', { img: MAX_PRODUCT_IMAGE_MB, vid: MAX_PRODUCT_VIDEO_MB })}
                  </Text>
                )
              )}

              {uploadProgress && (
                <Stack gap={4}>
                  <Text size="xs">{productUploadProgressLabel(uploadProgress)}</Text>
                  <Progress value={uploadProgress.percent} size="sm" color="primary" animated />
                </Stack>
              )}

              {uploadErrors.length > 0 && (
                <Alert color="danger" variant="light" withCloseButton onClose={() => setUploadErrors([])} title={t('webMore.products.someFilesNotUploaded')}>
                  <Stack gap={2}>
                    {uploadErrors.map((e) => (
                      <Text key={e} size="xs">{e}</Text>
                    ))}
                  </Stack>
                </Alert>
              )}

              {(!product.images || product.images.length === 0) &&
              (!product.videos || product.videos.length === 0) ? (
                <Text size="sm" c="dimmed">{t('webMore.products.noMediaYet')}</Text>
              ) : (
                <Stack gap="lg">
                  {(product.images?.length ?? 0) > 0 && (
                    <Stack gap="xs">
                      <Text size="sm" fw={600} c="dimmed">
                        {t('webMore.products.photosN', { n: product.images.length })}
                      </Text>
                      <SimpleGrid cols={{ base: 2, sm: 3, md: 5 }} spacing="md">
                        {product.images.map((url: string, index: number) => (
                          <Paper key={`img-${url}`} shadow="xs" p="xs" style={{ background: 'var(--color-bg-subtle)', position: 'relative', opacity: mediaBusyUrl === url ? 0.5 : 1 }}>
                            {isProductVideoUrl(url) ? (
                              <video
                                src={resolvePublicMediaUrl(url)}
                                controls
                                playsInline
                                style={{ width: '100%', height: 120, objectFit: 'cover', borderRadius: 8 }}
                              />
                            ) : (
                              <ZoomableImage
                                src={resolvePublicMediaUrl(url)}
                                h={120}
                                radius="md"
                                onZoom={() => openPhoto(product.images, index)}
                              />
                            )}
                            {index === 0 && (
                              <Badge size="xs" color="primary" style={{ position: 'absolute', top: 12, left: 12 }}>
                                {t('webMore.products.cover')}
                              </Badge>
                            )}
                            {canManageEditableMedia && (
                              <Group gap={4} style={{ position: 'absolute', top: 10, right: 10 }}>
                                {index > 0 && (
                                  <Tooltip label={t('webMore.products.setAsCover')}>
                                    <ActionIcon size="sm" variant="filled" color="ink" disabled={!!mediaBusyUrl} onClick={() => changeMedia('cover', url)} aria-label={t('webMore.products.setAsCover')}>
                                      <IconStar size={14} />
                                    </ActionIcon>
                                  </Tooltip>
                                )}
                                {index === 0 && (
                                  <ActionIcon size="sm" variant="filled" color="primary" aria-label={t('webMore.products.coverPhoto')} style={{ pointerEvents: 'none' }}>
                                    <IconStarFilled size={14} />
                                  </ActionIcon>
                                )}
                                {mediaIdByUrl.get(url) && (mediaSettings?.kinds.length ?? 0) > 0 && (
                                  <Menu position="bottom-end" withinPortal>
                                    <Menu.Target>
                                      <Tooltip label={t('webMore.products.moveToType')}>
                                        <ActionIcon size="sm" variant="filled" color="dark" disabled={!!mediaBusyUrl} aria-label={t('webMore.products.movePhoto')}>
                                          <IconArrowsExchange size={14} />
                                        </ActionIcon>
                                      </Tooltip>
                                    </Menu.Target>
                                    <Menu.Dropdown>
                                      <MoveMediaMenuItems
                                        productId={productId}
                                        media={{ id: mediaIdByUrl.get(url) ?? null, kind: 'product' }}
                                        kinds={mediaSettings?.kinds || []}
                                      />
                                    </Menu.Dropdown>
                                  </Menu>
                                )}
                                <Tooltip label={t('app.delete')}>
                                  <ActionIcon size="sm" variant="filled" color="danger" disabled={!!mediaBusyUrl} onClick={() => changeMedia('remove', url)} aria-label={t('webMore.products.deletePhoto')}>
                                    <IconTrash size={14} />
                                  </ActionIcon>
                                </Tooltip>
                              </Group>
                            )}
                          </Paper>
                        ))}
                      </SimpleGrid>
                    </Stack>
                  )}

                  {(product.videos?.length ?? 0) > 0 && (
                    <Stack gap="xs">
                      <Text size="sm" fw={600} c="dimmed">
                        {t('webMore.products.videosN', { n: product.videos.length })}
                      </Text>
                      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
                        {product.videos.map((url: string) => (
                          <Paper key={`vid-${url}`} shadow="xs" p="xs" style={{ background: 'var(--color-bg-subtle)', position: 'relative', opacity: mediaBusyUrl === url ? 0.5 : 1 }}>
                            <video
                              src={resolvePublicMediaUrl(url)}
                              controls
                              playsInline
                              preload="metadata"
                              style={{ width: '100%', maxHeight: 240, borderRadius: 8, background: 'var(--color-overlay-media)' }}
                            />
                            {canManageEditableMedia && (
                              <Tooltip label={t('app.delete')}>
                                <ActionIcon size="sm" variant="filled" color="danger" disabled={!!mediaBusyUrl} onClick={() => changeMedia('remove', url)} aria-label={t('webMore.products.deleteVideo')} style={{ position: 'absolute', top: 10, right: 10 }}>
                                  <IconTrash size={14} />
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </Paper>
                        ))}
                      </SimpleGrid>
                    </Stack>
                  )}
                </Stack>
              )}
            </Stack>
          </Card>
          <Box mt="md">
            <ProductTypedPhotos productId={productId} editable={canManageEditableMedia} canManage={canManageProducts} />
          </Box>
        </Tabs.Panel>

        {canManageProducts && (
        <Tabs.Panel value="ai_sandbox" pt="md">
          <Card padding="lg" radius="md" style={{ background: 'var(--color-bg-tooltip)', border: '1px solid var(--color-border-default)' }}>
            <Stack gap="md">
              <Stack gap={4}>
                <Text fw={700}>{t('webMore.products.sandboxTitle')}</Text>
                <Text size="xs" c="dimmed">
                  {t('webMore.products.sandboxHelp')}
                </Text>
              </Stack>

              <Textarea
                placeholder={t('webMore.products.sandboxPlaceholder')}
                value={aiText}
                onChange={(e) => setAiText(e.currentTarget.value)}
                rows={4}
              />

              <Button onClick={handleAiExtract} loading={aiLoading} color="primary" style={{ width: 'fit-content' }}>
                {t('webMore.products.analyzeText')}
              </Button>

              {aiResult && (
                <Paper p="md" radius="md" style={{ background: 'color-mix(in srgb, var(--color-overlay-media) 30%, transparent)', border: '1px solid var(--color-border-default)' }}>
                  <Stack gap="sm">
                    <Text size="sm" fw={700} c="success">{t('webMore.products.matchesFound')}</Text>
                    {aiResult.extracted?.length === 0 ? (
                      <Text size="sm" c="dimmed">{t('webMore.products.noMatches', { name: product.name })}</Text>
                    ) : (
                      aiResult.extracted.map((match: any, index: number) => (
                        <Card key={index} p="xs" style={{ background: 'var(--color-bg-subtle)' }}>
                          <Group justify="space-between">
                            <Box>
                              <Text size="sm" fw={600}>{match.product.name}</Text>
                              <Text size="xs" c="dimmed">{t('webMore.products.matchedOn', { keyword: match.matchedKeyword })}</Text>
                            </Box>
                            <Badge size="lg" color="primary">{t('webMore.products.qty', { n: match.quantity })}</Badge>
                          </Group>
                        </Card>
                      ))
                    )}
                  </Stack>
                </Paper>
              )}
            </Stack>
          </Card>
        </Tabs.Panel>
        )}
      </Tabs>

      {/* Who looked at it in shared catalogues: useful, but after the product itself. */}
      <ProductCatalogInterestCard productId={productId} />
    </Stack>
  );
}
