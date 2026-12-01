'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Image as MantineImage,
  Loader,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBox, IconPhoto, IconSearch, IconSend } from '@tabler/icons-react';
import api from '@/utils/api';
import {
  InboxSendService,
  buildProductCaption,
  productPhotoUrls,
  type ProductSendItem,
} from '@/services/inbox-send.service';
import { isProductVideoUrl } from '@/utils/product-media';
import { useT } from '@/i18n/app';

type ProductRow = ProductSendItem & {
  slug?: string;
  categoryName?: string | null;
  videos?: string[] | null;
  isActive?: boolean;
};

/**
 * Inbox chat product picker — mirrors mobile ProductPickerSheet:
 * - Multi-select → first photo each
 * - Open one product → choose photos
 * - Sends into the current conversation only
 */
export function InboxProductPickerModal({
  opened,
  onClose,
  onSent,
  conversationId,
  providerInstanceId,
  preselectedIds,
}: {
  opened: boolean;
  onClose: () => void;
  /** Called after a send with the ids of the products that went out. */
  onSent?: (sentProductIds?: string[]) => void;
  conversationId: string;
  providerInstanceId?: string | null;
  /** Products ticked when the picker opens (e.g. the AI Agent's suggestion). */
  preselectedIds?: string[];
}) {
  const { t } = useT();
  // The box updates per key; the list only searches once typing pauses.
  const [searchInput, setSearch] = useState('');
  const [search] = useDebouncedValue(searchInput, 300);
  const [selected, setSelected] = useState<Record<string, ProductRow>>({});
  const [imagePickProduct, setImagePickProduct] = useState<ProductRow | null>(
    null,
  );
  const [selectedImages, setSelectedImages] = useState<string[]>([]);
  const [includeDetails, setIncludeDetails] = useState(false);
  const [includeName, setIncludeName] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setSearch('');
    setSelected({});
    setImagePickProduct(null);
    setSelectedImages([]);
    setIncludeDetails(false);
    setIncludeName(false);
    setSending(false);
  }, [opened, conversationId]);

  // Products to tick on open: loaded by id, since they may not be in the first page.
  const preselectKey = (preselectedIds ?? []).filter(Boolean).join(',');
  const { data: preselectedRows } = useQuery({
    queryKey: ['products-for-inbox-picker-preselected', preselectKey],
    queryFn: async () => {
      const ids = preselectKey.split(',').filter(Boolean).slice(0, 20);
      const rows = await Promise.all(
        ids.map((id) => api.get<ProductRow>(`/products/${id}`).catch(() => null)),
      );
      return rows.filter((r): r is ProductRow => Boolean(r?.id));
    },
    enabled: opened && preselectKey.length > 0,
  });

  useEffect(() => {
    if (!opened || !preselectedRows?.length) return;
    setSelected((prev) => {
      const next = { ...prev };
      for (const row of preselectedRows) next[row.id] = row;
      return next;
    });
  }, [opened, preselectedRows]);

  const { data, isLoading } = useQuery({
    queryKey: ['products-for-inbox-picker', search],
    queryFn: () => {
      const params: Record<string, unknown> = {
        page: 1,
        limit: 50,
        isActive: true,
        lite: false,
      };
      if (search.trim()) params.search = search.trim();
      return api.get<{ items: ProductRow[]; total: number }>(
        '/products',
        params,
      );
    },
    enabled: opened,
  });

  const listed = data?.items || [];
  // Ticked suggestions stay on top of an unfiltered list even when not on its first page.
  const products =
    !search.trim() && preselectedRows?.length
      ? [
          ...preselectedRows,
          ...listed.filter((p) => !preselectedRows.some((r) => r.id === p.id)),
        ]
      : listed;
  const selectedList = Object.values(selected);
  const selectedCount = selectedList.length;

  const imagePickPhotos = useMemo(
    () => (imagePickProduct ? productPhotoUrls(imagePickProduct) : []),
    [imagePickProduct],
  );

  const toggleProduct = (product: ProductRow) => {
    setSelected((prev) => {
      const next = { ...prev };
      if (next[product.id]) delete next[product.id];
      else next[product.id] = product;
      return next;
    });
  };

  const openImagePicker = (product: ProductRow) => {
    const photos = productPhotoUrls(product);
    setImagePickProduct(product);
    setSelectedImages(photos.slice(0, 1));
  };

  const toggleImage = (url: string) => {
    setSelectedImages((prev) =>
      prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url],
    );
  };

  const sendOne = async (product: ProductRow, imageRefs: string[]) => {
    await InboxSendService.sendProductMessage(conversationId, {
      caption: buildProductCaption(product, includeDetails, includeName),
      imageRefs,
      providerInstanceId: providerInstanceId || undefined,
      productId: product.id,
    });
  };

  const handleSendMulti = async () => {
    if (selectedCount === 0 || sending) return;
    setSending(true);
    let ok = 0;
    let fail = 0;
    const sentIds: string[] = [];
    try {
      for (const product of selectedList) {
        try {
          const refs = productPhotoUrls(product).slice(0, 1);
          await sendOne(product, refs);
          sentIds.push(product.id);
          ok++;
        } catch {
          fail++;
        }
      }
      if (ok > 0) {
        notifications.show({
          color: 'primary',
          title: t('webWork.inboxUi.productsSent'),
          message: fail
            ? t('webWork.inboxUi.sentNProductsFailed', { n: ok, failed: fail })
            : t('webWork.inboxUi.sentNProducts', { n: ok }),
        });
        onSent?.(sentIds);
        onClose();
      } else {
        notifications.show({
          color: 'danger',
          title: t('webWork.inboxUi.sendFailed'),
          message: t('webWork.inboxUi.productsNotSent'),
        });
      }
    } finally {
      setSending(false);
    }
  };

  const handleSendImagePick = async () => {
    if (!imagePickProduct || sending) return;
    setSending(true);
    try {
      await sendOne(imagePickProduct, selectedImages);
      notifications.show({
        color: 'primary',
        title: t('webWork.inboxUi.productSent'),
        message: imagePickProduct.name,
      });
      onSent?.([imagePickProduct.id]);
      onClose();
    } catch (err: any) {
      notifications.show({
        color: 'danger',
        title: t('webWork.inboxUi.sendFailed'),
        message: err?.message || t('webWork.inboxUi.productNotSent'),
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <IconBox size={18} />
          <Text fw={600}>
            {imagePickProduct
              ? t('webWork.inboxUi.photosOf', { name: imagePickProduct.name })
              : selectedCount > 0
                ? t('webWork.inboxUi.nSelected', { n: selectedCount })
                : t('webWork.inboxUi.sendProducts')}
          </Text>
        </Group>
      }
      size="lg"
      centered
      radius="md"
    >
      <Stack gap="md">
        {imagePickProduct ? (
          <>
            <Text size="sm" c="dimmed">
              {t('webWork.inboxUi.choosePhotosHint')}
            </Text>
            <Checkbox
              label={t('webWork.inboxUi.includeName')}
              checked={includeName}
              onChange={(e) => setIncludeName(e.currentTarget.checked)}
            />
            <Checkbox
              label={t('webWork.inboxUi.includeDetails')}
              checked={includeDetails}
              onChange={(e) => setIncludeDetails(e.currentTarget.checked)}
            />
            {imagePickPhotos.length === 0 ? (
              <Text size="sm" c="dimmed">
                {includeName && includeDetails
                  ? t('webWork.inboxUi.noPhotosNameDetails')
                  : includeName
                    ? t('webWork.inboxUi.noPhotosName')
                    : includeDetails
                      ? t('webWork.inboxUi.noPhotosDetails')
                      : t('webWork.inboxUi.noPhotosNoText')}
              </Text>
            ) : (
              <Group gap="sm">
                {imagePickPhotos.map((url) => {
                  const checked = selectedImages.includes(url);
                  return (
                    <UnstyledButton
                      key={url}
                      onClick={() => toggleImage(url)}
                      style={{
                        borderRadius: 8,
                        overflow: 'hidden',
                        border: checked
                          ? '2px solid var(--color-action-primary)'
                          : '2px solid transparent',
                        position: 'relative',
                      }}
                    >
                      {isProductVideoUrl(url) ? (
                        <video
                          src={url}
                          muted
                          playsInline
                          preload="metadata"
                          style={{ width: 88, height: 88, objectFit: 'cover', display: 'block', background: 'var(--color-overlay-media)' }}
                        />
                      ) : (
                        <MantineImage
                          src={url}
                          w={88}
                          h={88}
                          fit="cover"
                          fallbackSrc="https://placehold.co/88x88?text=Err"
                        />
                      )}
                      <Checkbox
                        checked={checked}
                        readOnly
                        style={{
                          position: 'absolute',
                          top: 4,
                          right: 4,
                          pointerEvents: 'none',
                        }}
                      />
                    </UnstyledButton>
                  );
                })}
              </Group>
            )}
            <Group justify="space-between">
              <Button
                variant="default"
                onClick={() => {
                  setImagePickProduct(null);
                  setSelectedImages([]);
                }}
                disabled={sending}
              >
                {t('app.back')}
              </Button>
              <Button
                leftSection={<IconSend size={16} />}
                loading={sending}
                onClick={() => void handleSendImagePick()}
              >
                {t('webWork.inboxUi.sendProduct')}
              </Button>
            </Group>
          </>
        ) : (
          <>
            <Text size="sm" c="dimmed">
              {t('webWork.inboxUi.selectProductsHint')}
            </Text>

            <TextInput
              placeholder={t('webWork.inboxUi.searchProducts')}
              leftSection={<IconSearch size={16} />}
              value={searchInput}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />

            <Checkbox
              label={t('webWork.inboxUi.includeName')}
              checked={includeName}
              onChange={(e) => setIncludeName(e.currentTarget.checked)}
            />
            <Checkbox
              label={t('webWork.inboxUi.includeDetails')}
              checked={includeDetails}
              onChange={(e) => setIncludeDetails(e.currentTarget.checked)}
            />

            <ScrollArea h={360} type="auto">
              {isLoading ? (
                <Group justify="center" py="xl">
                  <Loader size="sm" />
                </Group>
              ) : products.length === 0 ? (
                <Text size="sm" c="dimmed" ta="center" py="xl">
                  {t('webWork.inboxUi.noProductsFound')}
                </Text>
              ) : (
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  {products.map((product) => {
                    const photos = productPhotoUrls(product);
                    const checked = !!selected[product.id];
                    return (
                      <Box
                        key={product.id}
                        style={{
                          borderRadius: 10,
                          border: checked
                            ? '1px solid var(--color-action-primary)'
                            : '1px solid var(--color-border-default)',
                          background: checked
                            ? 'color-mix(in srgb, var(--mantine-color-primary-6) 10%, transparent)'
                            : 'var(--color-bg-subtle)',
                          padding: 10,
                        }}
                      >
                        <Group
                          wrap="nowrap"
                          align="flex-start"
                          gap="sm"
                          style={{ cursor: 'pointer' }}
                          onClick={() => toggleProduct(product)}
                        >
                          <MantineImage
                            src={
                              photos[0] ||
                              'https://placehold.co/64x64?text=No+Image'
                            }
                            w={52}
                            h={52}
                            radius="md"
                            fallbackSrc="https://placehold.co/64x64?text=Err"
                          />
                          <Box style={{ flex: 1, minWidth: 0 }}>
                            <Text size="sm" fw={600} lineClamp={2}>
                              {product.name}
                            </Text>
                            <Text size="xs" c="dimmed" lineClamp={1}>
                              {product.categoryName || t('webWork.inboxUi.uncategorized')}
                              {photos.length
                                ? ` · ${t('webWork.inboxUi.nPhotos', { n: photos.length })}`
                                : ''}
                            </Text>
                          </Box>
                          <Checkbox
                            checked={checked}
                            onChange={() => toggleProduct(product)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </Group>
                        <Group justify="flex-end" mt={8}>
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            leftSection={<IconPhoto size={12} />}
                            onClick={(e) => {
                              e.stopPropagation();
                              openImagePicker(product);
                            }}
                          >
                            {t('webWork.inboxUi.choosePhotos')}
                          </Button>
                        </Group>
                      </Box>
                    );
                  })}
                </SimpleGrid>
              )}
            </ScrollArea>

            <Group justify="space-between">
              <Badge variant="light" color="neutral">
                {t('webWork.inboxUi.nSelected', { n: selectedCount })}
                {selectedCount > 1 ? ` · ${t('webWork.inboxUi.firstPhotoEach')}` : ''}
              </Badge>
              <Group>
                <Button variant="default" onClick={onClose} disabled={sending}>
                  {t('app.cancel')}
                </Button>
                <Button
                  leftSection={<IconSend size={16} />}
                  loading={sending}
                  disabled={selectedCount === 0}
                  onClick={() => void handleSendMulti()}
                >
                  {t('webWork.inboxUi.sendToChat')}
                </Button>
              </Group>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
