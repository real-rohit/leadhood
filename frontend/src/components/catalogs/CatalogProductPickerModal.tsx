'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  Image as MantineImage,
  Loader,
  Modal,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconPlus, IconSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import {
  productThumbnailUrl,
  resolvePublicMediaUrl,
} from '@/utils/product-media';
import { Z } from '@/theme/layers';
import { useT } from '@/i18n/app';

type CategoryOption = { id: string; name: string };

function unwrapCategories(raw: unknown): CategoryOption[] {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { items?: unknown[] })?.items)
      ? (raw as { items: unknown[] }).items
      : Array.isArray((raw as { data?: unknown[] })?.data)
        ? (raw as { data: unknown[] }).data
        : [];
  const seen = new Set<string>();
  const out: CategoryOption[] = [];
  for (const row of arr) {
    if (typeof row === 'string' && row.trim()) {
      const id = row.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: id });
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const name = String(rec.name || rec.category_name || rec.slug || '').trim();
    const id = String(rec.id || name).trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

type ProductRow = {
  id: string;
  name: string;
  basePrice?: string | number | null;
  currency?: string | null;
  images?: string[] | null;
  videos?: string[] | null;
  categoryId?: string | null;
  categoryName?: string | null;
};

type ProductsPage = {
  items?: ProductRow[];
  total?: number;
  page?: number;
  limit?: number;
};

const PAGE_SIZE = 80;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function CatalogProductPickerModal({
  opened,
  onClose,
  catalogId,
  linkedProductIds,
  currentCount,
}: {
  opened: boolean;
  onClose: () => void;
  catalogId: string;
  linkedProductIds: Set<string>;
  currentCount: number;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const viewportRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const loadLock = useRef(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!opened) return;
    setSearch('');
    setCategoryId(null);
    setSelected(new Set());
  }, [opened]);

  const { data: categoryRows = [], isError: categoriesFailed } = useQuery({
    queryKey: ['catalog-picker-categories'],
    queryFn: () => api.get('/categories').then(unwrapCategories),
    enabled: opened,
  });

  const {
    data: productsPages,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery({
    queryKey: [
      'catalog-picker-products',
      { search: debouncedSearch, categoryId },
    ],
    queryFn: ({ pageParam }) => {
      const queryParams: Record<string, unknown> = {
        isActive: true,
        page: pageParam,
        limit: PAGE_SIZE,
        lite: true,
      };
      if (debouncedSearch.trim()) queryParams.search = debouncedSearch.trim();
      if (categoryId) queryParams.categoryId = categoryId;
      return api.get<ProductsPage>('/products', queryParams);
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce(
        (sum, page) => sum + (page.items?.length || 0),
        0,
      );
      const total = Number(lastPage.total) || 0;
      if (loaded < total && (lastPage.items?.length || 0) > 0) {
        return allPages.length + 1;
      }
      return undefined;
    },
    enabled: opened,
  });

  const loadedItems = useMemo(
    () => productsPages?.pages.flatMap((page) => page.items || []) || [],
    [productsPages],
  );
  const available = loadedItems.filter((p) => !linkedProductIds.has(p.id));
  const catalogTotal =
    Number(productsPages?.pages[0]?.total) || loadedItems.length;
  const canAddEntireCategory = !!categoryId && UUID_RE.test(categoryId);
  const categories = useMemo(() => {
    const byKey = new Map<string, CategoryOption>();
    const add = (id: string, name: string) => {
      const label = name.trim();
      const value = id.trim();
      if (!label || !value) return;
      const key = value.toLowerCase();
      if (byKey.has(key)) return;
      byKey.set(key, { id: value, name: label });
    };
    for (const row of categoryRows) add(row.id, row.name);
    for (const p of loadedItems) {
      const name = (p.categoryName || '').trim();
      if (!name) continue;
      add(p.categoryId || name, name);
    }
    return Array.from(byKey.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }, [categoryRows, loadedItems]);

  const tryLoadMore = useCallback(() => {
    if (!hasNextPage || isLoading || isFetchingNextPage || loadLock.current) {
      return;
    }
    loadLock.current = true;
    void fetchNextPage().finally(() => {
      loadLock.current = false;
    });
  }, [hasNextPage, isLoading, isFetchingNextPage, fetchNextPage]);

  useEffect(() => {
    if (!opened) return;
    const root = viewportRef.current;
    const node = loadMoreRef.current;
    if (!root || !node) return;
    if (!hasNextPage || isLoading || isFetchingNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) tryLoadMore();
      },
      { root, rootMargin: '320px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [
    opened,
    hasNextPage,
    isLoading,
    isFetchingNextPage,
    fetchNextPage,
    available.length,
    tryLoadMore,
  ]);

  useEffect(() => {
    if (!opened || !hasNextPage || isLoading || isFetchingNextPage) return;
    const el = viewportRef.current;
    if (!el) return;
    if (el.scrollHeight <= el.clientHeight + 8) tryLoadMore();
  }, [
    opened,
    hasNextPage,
    isLoading,
    isFetchingNextPage,
    available.length,
    tryLoadMore,
  ]);
  const selectedCount = selected.size;
  const allVisibleSelected =
    available.length > 0 && available.every((p) => selected.has(p.id));

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['catalog', catalogId] });
    queryClient.invalidateQueries({ queryKey: ['catalogs'] });
  };

  const addProductMutation = useMutation({
    mutationFn: (
      payload: Array<{
        productId: string;
        position: number;
        isFeatured: boolean;
      }>,
    ) => api.post(`/catalogs/${catalogId}/products`, payload),
    onSuccess: (_data, payload) => {
      invalidate();
      setSelected(new Set());
      notifications.show({
        color: 'primary',
        title: t('webMore.catalogs.productsAdded'),
        message: t('webMore.catalogs.nItemsAdded', { n: payload.length }),
      });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('webMore.catalogs.addProductsFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    },
  });

  const addFromCategoryMutation = useMutation({
    mutationFn: (catId: string) =>
      api.post<{ added?: number }>(
        `/catalogs/${catalogId}/products/from-category`,
        { categoryId: catId },
      ),
    onSuccess: (res) => {
      invalidate();
      setSelected(new Set());
      notifications.show({
        color: 'primary',
        title: t('webMore.catalogs.categoryAdded'),
        message: t('webMore.catalogs.nAddedFromCategory', { n: res?.added ?? 0 }),
      });
    },
    onError: (err: any) => {
      notifications.show({
        color: 'danger',
        title: t('webMore.catalogs.addCategoryFailed'),
        message: err?.message || t('app.tryAgain'),
      });
    },
  });

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected(() => {
      if (allVisibleSelected) return new Set();
      return new Set(available.map((p) => p.id));
    });
  };

  const handleAddSelected = () => {
    const ids = available.filter((p) => selected.has(p.id)).map((p) => p.id);
    if (ids.length === 0) return;
    addProductMutation.mutate(
      ids.map((productId, i) => ({
        productId,
        position: currentCount + i + 1,
        isFeatured: false,
      })),
    );
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen
      // Opens from other modals (proforma, catalog): one step above the modal layer.
      zIndex={Z.modal + 5}
      title={
        <Group gap="sm">
          <IconPlus size={18} />
          <Text fw={700}>{t('webMore.catalogs.addToCatalogue')}</Text>
          {selectedCount > 0 && (
            <Badge color="primary" variant="light">
              {t('webMore.catalogs.nSelected', { n: selectedCount })}
            </Badge>
          )}
        </Group>
      }
      styles={{
        content: { background: 'var(--color-bg-input)' },
        header: {
          background: 'var(--color-bg-card)',
          borderBottom: '1px solid var(--color-border-default)',
        },
        body: {
          height: 'calc(100dvh - 70px)',
          display: 'flex',
          flexDirection: 'column',
          paddingBottom: 0,
        },
      }}
    >
      <Stack gap="md" style={{ flex: 1, minHeight: 0 }}>
        <Group align="flex-end" wrap="wrap">
          <TextInput
            placeholder={t('webMore.catalogs.searchProducts')}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            leftSection={<IconSearch size={16} />}
            style={{ flex: 1, minWidth: 220 }}
          />
          <Select
            placeholder={
              categories.length === 0
                ? t('webMore.catalogs.noCategoriesYet')
                : t('webMore.products.allCategories')
            }
            data={categories.map((c) => ({ value: c.id, label: c.name }))}
            value={categoryId}
            onChange={setCategoryId}
            clearable
            searchable
            nothingFoundMessage={
              categoriesFailed
                ? t('webMore.catalogs.categoriesLoadFailed')
                : t('webMore.catalogs.noMatchingCategory')
            }
            comboboxProps={{
              withinPortal: true,
              shadow: 'md',
            }}
            style={{ minWidth: 220 }}
          />
          <Button
            variant="light"
            color="neutral"
            disabled={available.length === 0}
            onClick={toggleAllVisible}
          >
            {allVisibleSelected ? t('webMore.catalogs.clearVisible') : t('webMore.catalogs.selectVisible')}
          </Button>
          <Button
            variant="light"
            color="primary"
            disabled={!canAddEntireCategory}
            loading={addFromCategoryMutation.isPending}
            onClick={() =>
              canAddEntireCategory &&
              addFromCategoryMutation.mutate(categoryId)
            }
          >
            {t('webMore.catalogs.addEntireCategory')}
          </Button>
        </Group>

        <ScrollArea
          style={{ flex: 1 }}
          offsetScrollbars
          viewportRef={viewportRef}
          onScrollPositionChange={() => {
            const el = viewportRef.current;
            if (!el) return;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 240) {
              tryLoadMore();
            }
          }}
        >
          {isLoading ? (
            <Box py={80} style={{ textAlign: 'center' }}>
              <Loader color="primary" />
            </Box>
          ) : available.length === 0 && !hasNextPage && !isFetchingNextPage ? (
            <Box py={80} style={{ textAlign: 'center' }}>
              <Text size="sm" c="dimmed">
                {t('webMore.catalogs.noneLeft')}
              </Text>
            </Box>
          ) : (
            <>
            {available.length === 0 ? (
              <Box py={40} style={{ textAlign: 'center' }}>
                <Loader size="sm" color="primary" />
              </Box>
            ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, md: 3, lg: 4 }} spacing="md">
              {available.map((prod) => {
                const checked = selected.has(prod.id);
                const thumb =
                  resolvePublicMediaUrl(
                    productThumbnailUrl(prod.images, prod.videos),
                  ) || 'https://placehold.co/400x250?text=No+Image';
                const price = Number(prod.basePrice ?? 0);
                return (
                  <UnstyledButton
                    key={prod.id}
                    onClick={() => toggle(prod.id)}
                    style={{ display: 'block', height: '100%' }}
                  >
                    <Card
                      padding={0}
                      radius="md"
                      h="100%"
                      style={{
                        background: 'var(--color-bg-card)',
                        border: checked
                          ? '2px solid var(--mantine-color-primary-5)'
                          : '1px solid var(--color-border-default)',
                        overflow: 'hidden',
                      }}
                    >
                      <Box pos="relative">
                        <MantineImage
                          src={thumb}
                          h={160}
                          alt={prod.name}
                          fallbackSrc="https://placehold.co/400x250?text=No+Image"
                        />
                        <Checkbox
                          checked={checked}
                          onChange={() => toggle(prod.id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={t('webMore.catalogs.selectName', { name: prod.name })}
                          style={{
                            position: 'absolute',
                            top: 10,
                            left: 10,
                          }}
                          styles={{
                            input: { background: 'var(--color-bg-input)' },
                          }}
                        />
                      </Box>
                      <Stack gap={4} p="sm">
                        <Text size="sm" fw={700} lineClamp={2}>
                          {prod.name}
                        </Text>
                        <Group justify="space-between" gap="xs" wrap="nowrap">
                          <Badge variant="light" color="neutral" size="xs">
                            {prod.categoryName || t('webMore.products.uncategorized')}
                          </Badge>
                          <Text size="xs" fw={700} c="primary.4">
                            {prod.currency || 'INR'}{' '}
                            {Number.isFinite(price)
                              ? price.toLocaleString()
                              : '—'}
                          </Text>
                        </Group>
                      </Stack>
                    </Card>
                  </UnstyledButton>
                );
              })}
            </SimpleGrid>
            )}
            <Box ref={loadMoreRef} py="md" style={{ textAlign: 'center' }}>
              {isFetchingNextPage ? (
                <Loader size="sm" color="primary" />
              ) : hasNextPage ? (
                <Text size="xs" c="dimmed">
                  {t('webMore.catalogs.scrollMore')}
                </Text>
              ) : null}
            </Box>
            </>
          )}
        </ScrollArea>

        <Group
          justify="space-between"
          py="md"
          style={{
            borderTop: '1px solid var(--color-border-default)',
            background: 'var(--color-bg-card)',
          }}
        >
          <Text size="sm" c="dimmed">
            {t('webMore.catalogs.nOfAvailable', { n: available.length, total: catalogTotal })}
            {hasNextPage ? ` · ${t('webMore.catalogs.scrollMore').toLowerCase()}` : ''} ·{' '}
            {t('webMore.catalogs.clickToSelect')}
          </Text>
          <Group>
            <Button variant="default" onClick={onClose}>
              {t('app.done')}
            </Button>
            <Button
              color="primary"
              disabled={selectedCount === 0}
              loading={addProductMutation.isPending}
              onClick={handleAddSelected}
            >
              {t('webMore.catalogs.addSelectedN', { n: selectedCount })}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
