'use client';

import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import {
  Title,
  Text,
  Button,
  Group,
  Stack,
  TextInput,
  Textarea,
  Switch,
  Card,
  SimpleGrid,
  Box,
  Badge,
  Loader,
  Table,
  NumberInput,
  Center,
  ColorInput,
  Drawer,
  ScrollArea,
  UnstyledButton,
  SegmentedControl,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCopy, IconEye, IconPlus } from '@tabler/icons-react';
import api from '@/utils/api';
import { CatalogAnalytics } from '@/components/catalogs/CatalogAnalytics';
import { PublicCatalogView } from '@/components/catalogs/PublicCatalogView';
import { CatalogProductPickerModal } from '@/components/catalogs/CatalogProductPickerModal';
import {
  CATALOG_THEME_PRESETS,
  catalogChipStyle,
  catalogShareUrl,
  mergeCatalogTheme,
  type CatalogTheme,
  type PublicCatalog,
} from '@/components/catalogs/catalog-theme';
import {
  productThumbnailUrl,
  resolvePublicMediaUrl,
} from '@/utils/product-media';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';

export default function CatalogDetailPage() {
  const { t } = useT();
  const params = useParams();
  const router = useRouter();
  const queryClient = useQueryClient();
  const catalogId = params.id as string;

  const [previewOpen, setPreviewOpen] = useState(false);
  const [view, setView] = useState<'products' | 'analytics'>('products');
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  const [pickerOpen, setPickerOpen] = useState(false);

  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formIsPublic, setFormIsPublic] = useState(true);
  const [formIsActive, setFormIsActive] = useState(true);
  const [formShowPrices, setFormShowPrices] = useState(true);
  const [formTheme, setFormTheme] = useState<CatalogTheme>(
    mergeCatalogTheme(),
  );
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(false);
  }, [catalogId]);

  const { data: catalog, isLoading } = useQuery<PublicCatalog & {
    products?: any[];
    isPublic?: boolean;
    isActive?: boolean;
  }>({
    queryKey: ['catalog', catalogId],
    queryFn: () => api.get(`/catalogs/${catalogId}`),
  });

  useEffect(() => {
    if (!catalog || hydrated) return;
    setFormName(catalog.name || '');
    setFormDesc(catalog.description || '');
    setFormIsPublic(catalog.isPublic !== false);
    setFormIsActive(catalog.isActive !== false);
    setFormShowPrices(catalog.settings?.showPrices !== false);
    setFormTheme(mergeCatalogTheme(catalog.settings?.theme));
    setHydrated(true);
  }, [catalog, hydrated]);

  const updateSettingsMutation = useMutation({
    mutationFn: (updated: Record<string, unknown>) =>
      api.put(`/catalogs/${catalogId}`, updated),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog', catalogId] });
      queryClient.invalidateQueries({ queryKey: ['catalogs'] });
      notifications.show({
        color: 'primary',
        title: t('webMore.catalogs.saved'),
        message: t('webMore.catalogs.savedMsg'),
      });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('app.notSaved'),
        message: err?.message || t('webMore.catalogs.updateFailed'),
      });
    },
  });

  const addProductMutation = useMutation({
    mutationFn: (payload: any[]) =>
      api.post(`/catalogs/${catalogId}/products`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog', catalogId] });
      queryClient.invalidateQueries({ queryKey: ['catalogs'] });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('webMore.catalogs.productUpdateFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    },
  });

  const removeProductMutation = useMutation({
    mutationFn: (prodId: string) =>
      api.delete(`/catalogs/${catalogId}/products/${prodId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog', catalogId] });
      queryClient.invalidateQueries({ queryKey: ['catalogs'] });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('webMore.catalogs.productRemoveFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    },
  });

  const handleUpdateSettings = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettingsMutation.mutate({
      name: formName,
      description: formDesc,
      isPublic: formIsPublic,
      isActive: formIsActive,
      settings: {
        showPrices: formShowPrices,
        theme: formTheme,
      },
    });
  };

  const handleUpdateProductProperties = (
    productId: string,
    position: number,
    isFeatured: boolean,
  ) => {
    addProductMutation.mutate([
      {
        productId,
        position,
        isFeatured,
      },
    ]);
  };

  const handleCopyLink = async () => {
    if (!catalog?.slug) return;
    const link = catalogShareUrl(catalog.slug);
    try {
      await navigator.clipboard.writeText(link);
      notifications.show({ color: 'primary', title: t('webMore.catalogs.linkCopied'), message: link });
    } catch {
      notifications.show({ color: 'danger', title: t('webMore.catalogs.copyFailed'), message: link });
    }
  };

  if (isLoading) {
    return (
      <Center style={{ height: '300px' }}>
        <Loader color="primary" />
      </Center>
    );
  }

  if (!catalog) {
    return <Text>{t('webMore.catalogs.notFound')}</Text>;
  }

  const linkedProductIds = new Set(
    (catalog.products || []).map((p: any) => p.id),
  );

  const previewCatalog: PublicCatalog = {
    ...catalog,
    name: formName || catalog.name,
    description: formDesc,
    settings: {
      ...(catalog.settings || {}),
      showPrices: formShowPrices,
      theme: formTheme,
    },
  };

  return (
    <Stack gap="lg">
      {photoViewer}
      <Group>
        <Button
          variant="subtle"
          color="neutral"
          onClick={() => router.push('/dashboard/catalogs')}
        >
          {t('webMore.catalogs.back')}
        </Button>
      </Group>

      <SegmentedControl
        w="fit-content"
        value={view}
        onChange={(v) => setView(v as 'products' | 'analytics')}
        data={[
          { value: 'products', label: t('webCatalogAnalytics.tabProducts') },
          { value: 'analytics', label: t('webCatalogAnalytics.tab') },
        ]}
      />

      {view === 'analytics' ? (
        <CatalogAnalytics catalogId={catalogId} />
      ) : (
        <>
      <Group justify="space-between" align="flex-start">
        <Stack gap={3}>
          <Group gap="sm">
            <Title order={2}>
              {catalog.name}
            </Title>
            <Badge color={catalog.isActive ? 'success' : 'danger'}>
              {catalog.isActive ? t('webMore.products.active') : t('webMore.products.inactive')}
            </Badge>
          </Group>
          <Text size="sm" c="dimmed">
            {catalogShareUrl(catalog.slug)}
          </Text>
        </Stack>
        <Group gap="xs">
          <Button
            color="primary"
            leftSection={<IconPlus size={14} />}
            onClick={() => setPickerOpen(true)}
          >
            {t('webMore.catalogs.addProducts')}
          </Button>
          <Button
            variant="light"
            color="primary"
            leftSection={<IconCopy size={14} />}
            onClick={handleCopyLink}
          >
            {t('webMore.catalogs.copyLink')}
          </Button>
          <Button
            variant="light"
            color="primary"
            leftSection={<IconEye size={14} />}
            onClick={() => setPreviewOpen(true)}
          >
            {t('webMore.productParts.preview')}
          </Button>
        </Group>
      </Group>

      <Card
            padding="lg"
            radius="md"
            style={{
              background: 'var(--color-bg-tooltip)',
              border: '1px solid var(--color-border-default)',
            }}
          >
            <form onSubmit={handleUpdateSettings}>
              <Stack gap="md">
                <Title order={4}>{t('webMore.catalogs.lookSharing')}</Title>
                <TextInput
                  label={t('webMore.catalogs.nameLabel')}
                  value={formName}
                  onChange={(e) => setFormName(e.currentTarget.value)}
                  required
                />
                <Textarea
                  label={t('webMore.products.description')}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.currentTarget.value)}
                  rows={3}
                />
                <Group grow>
                  <Switch
                    label={t('webMore.catalogs.publicShareable')}
                    checked={formIsPublic}
                    onChange={(e) => setFormIsPublic(e.currentTarget.checked)}
                  />
                  <Switch
                    label={t('webMore.catalogs.isActive')}
                    checked={formIsActive}
                    onChange={(e) => setFormIsActive(e.currentTarget.checked)}
                  />
                </Group>
                <Group grow>
                  <Switch
                    label={t('webMore.catalogs.showPrices')}
                    checked={formShowPrices}
                    onChange={(e) => setFormShowPrices(e.currentTarget.checked)}
                  />
                </Group>
                <Text size="sm" fw={600} mt="xs">
                  {t('webMore.catalogs.theme')}
                </Text>
                <Group gap="xs">
                  {CATALOG_THEME_PRESETS.map((preset) => {
                    const selected =
                      formTheme.backgroundColor ===
                        preset.theme.backgroundColor &&
                      formTheme.accentColor === preset.theme.accentColor;
                    return (
                      <UnstyledButton
                        key={preset.id}
                        onClick={() => setFormTheme(preset.theme)}
                        style={{
                          borderRadius: 999,
                          minHeight: 32,
                          padding: '6px 12px',
                          fontSize: 12,
                          fontWeight: 600,
                          ...catalogChipStyle(preset.theme, selected),
                          background: selected
                            ? preset.theme.accentColor
                            : preset.theme.surfaceColor,
                        }}
                      >
                        {preset.label}
                      </UnstyledButton>
                    );
                  })}
                </Group>
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <ColorInput
                    label={t('webMore.catalogs.cBackground')}
                    value={formTheme.backgroundColor}
                    onChange={(val) =>
                      setFormTheme((th) => ({ ...th, backgroundColor: val }))
                    }
                    format="hex"
                    swatches={CATALOG_THEME_PRESETS.map((p) => p.theme.backgroundColor)}
                  />
                  <ColorInput
                    label={t('webMore.catalogs.cHeader')}
                    value={formTheme.headerBackground}
                    onChange={(val) =>
                      setFormTheme((th) => ({ ...th, headerBackground: val }))
                    }
                    format="hex"
                  />
                  <ColorInput
                    label={t('webMore.catalogs.cCard')}
                    value={formTheme.surfaceColor}
                    onChange={(val) =>
                      setFormTheme((th) => ({ ...th, surfaceColor: val }))
                    }
                    format="hex"
                  />
                  <ColorInput
                    label={t('webMore.catalogs.cAccent')}
                    value={formTheme.accentColor}
                    onChange={(val) =>
                      setFormTheme((th) => ({ ...th, accentColor: val }))
                    }
                    format="hex"
                  />
                  <ColorInput
                    label={t('webMore.catalogs.cText')}
                    value={formTheme.textColor}
                    onChange={(val) =>
                      setFormTheme((th) => ({ ...th, textColor: val }))
                    }
                    format="hex"
                  />
                  <ColorInput
                    label={t('webMore.catalogs.cMuted')}
                    value={formTheme.mutedTextColor}
                    onChange={(val) =>
                      setFormTheme((th) => ({ ...th, mutedTextColor: val }))
                    }
                    format="hex"
                  />
                </SimpleGrid>

                <Group justify="flex-end" mt="md">
                  <Button
                    variant="light"
                    color="neutral"
                    onClick={() => setPreviewOpen(true)}
                  >
                    {t('webMore.catalogs.previewChanges')}
                  </Button>
                  <Button
                    type="submit"
                    color="primary"
                    loading={updateSettingsMutation.isPending}
                  >
                    {t('webMore.catalogs.saveSettings')}
                  </Button>
                </Group>
              </Stack>
            </form>
          </Card>

          <Card
            padding="md"
            radius="md"
            style={{
              background: 'var(--color-bg-card)',
              border: '1px solid var(--color-border-default)',
            }}
          >
            <Group justify="space-between" mb="md">
              <Title order={4}>
                {t('webMore.catalogs.linkedProducts', { n: catalog.products?.length || 0 })}
              </Title>
              <Button
                size="sm"
                color="primary"
                leftSection={<IconPlus size={14} />}
                onClick={() => setPickerOpen(true)}
              >
                {t('webMore.catalogs.addProducts')}
              </Button>
            </Group>

            {(catalog.products || []).length === 0 ? (
              <Box p="xl" style={{ textAlign: 'center' }}>
                <Text size="sm" c="dimmed" mb="md">
                  {t('webMore.catalogs.noProducts')}
                </Text>
                <Button
                  color="primary"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => setPickerOpen(true)}
                >
                  {t('webMore.catalogs.chooseProducts')}
                </Button>
              </Box>
            ) : (
              <Table verticalSpacing="xs" horizontalSpacing="xs">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--color-border-default)' }}>
                    <th style={{ color: 'var(--color-text-secondary)' }}>{t('webMore.products.product')}</th>
                    <th style={{ color: 'var(--color-text-secondary)' }}>{t('webMore.products.price')}</th>
                    <th
                      style={{
                        color: 'var(--color-text-secondary)',
                        width: '100px',
                      }}
                    >
                      {t('webMore.catalogs.order')}
                    </th>
                    <th
                      style={{
                        color: 'var(--color-text-secondary)',
                        width: '100px',
                      }}
                    >
                      {t('webMore.catalogs.featured')}
                    </th>
                    <th
                      style={{
                        color: 'var(--color-text-secondary)',
                        width: '120px',
                      }}
                    >
                      {t('webMore.products.actions')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {catalog.products!.map((item: any) => (
                    <tr
                      key={item.id}
                      style={{ borderBottom: '1px solid var(--color-border-default)' }}
                    >
                      <td>
                        <Group gap="sm" wrap="nowrap">
                          <ZoomableImage
                            src={resolvePublicMediaUrl(productThumbnailUrl(item.images)) || undefined}
                            w={44}
                            h={44}
                            radius="md"
                            onZoom={item.images?.length ? () => openPhoto(item.images) : undefined}
                          />
                          <Box>
                            <Text size="sm" fw={600}>
                              {item.name}
                            </Text>
                            <Text size="xs" c="dimmed">
                              {item.categoryName || t('webMore.products.uncategorized')}
                            </Text>
                          </Box>
                        </Group>
                      </td>
                      <td>
                        <Text size="xs" fw={700}>
                          {item.currency}{' '}
                          {parseFloat(item.basePrice).toLocaleString()}
                        </Text>
                      </td>
                      <td>
                        <NumberInput
                          value={item.position}
                          onChange={(val) =>
                            handleUpdateProductProperties(
                              item.id,
                              Number(val),
                              item.isFeatured,
                            )
                          }
                          min={0}
                          size="xs"
                        />
                      </td>
                      <td>
                        <Switch
                          checked={item.isFeatured}
                          onChange={(e) =>
                            handleUpdateProductProperties(
                              item.id,
                              item.position,
                              e.currentTarget.checked,
                            )
                          }
                          size="xs"
                        />
                      </td>
                      <td>
                        <Button
                          size="xs"
                          variant="outline"
                          color="danger"
                          onClick={() =>
                            removeProductMutation.mutate(item.id)
                          }
                        >
                          {t('app.remove')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

      <CatalogProductPickerModal
        opened={pickerOpen}
        onClose={() => setPickerOpen(false)}
        catalogId={catalogId}
        linkedProductIds={linkedProductIds}
        currentCount={catalog.products?.length || 0}
      />

      <Drawer
        opened={previewOpen}
        onClose={() => setPreviewOpen(false)}
        position="right"
        size="xl"
        title={t('webMore.catalogs.customerPreview')}
        padding={0}
      >
        <ScrollArea h="calc(100vh - 60px)">
          <PublicCatalogView catalog={previewCatalog} embedded />
        </ScrollArea>
      </Drawer>
        </>
      )}
    </Stack>
  );
}
