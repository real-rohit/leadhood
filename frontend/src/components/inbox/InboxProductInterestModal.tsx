'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  Box,
  Button,
  Group,
  Loader,
  Modal,
  NumberInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSearch } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

type CatalogProduct = {
  id: string;
  name: string;
  basePrice: string | number;
  currency: string;
  unit: string;
};

type InterestedProduct = {
  productId: string;
  productName: string;
  basePrice: string;
  currency: string;
  unit: string;
  quantity: number;
};

/**
 * Toggle product interest + quantities for a lead (writes lead_products).
 * Distinct from InboxProductPickerModal which SENDS catalog items into chat.
 */
export function InboxProductInterestModal({
  opened,
  onClose,
  leadId,
  onSaved,
}: {
  opened: boolean;
  onClose: () => void;
  leadId: string;
  onSaved?: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [selectedProducts, setSelectedProducts] = useState<Record<string, number>>(
    {},
  );
  const [productSearch, setProductSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(productSearch, 300);
  const [productCache, setProductCache] = useState<Record<string, CatalogProduct>>(
    {},
  );

  const { data: catalogData, isLoading: loadingCatalog, isFetching } = useQuery({
    queryKey: ['products-interest-search', debouncedSearch],
    queryFn: async () => {
      const params: Record<string, unknown> = {
        limit: 40,
        lite: true,
        isActive: true,
      };
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      return api.get<{ items: CatalogProduct[] }>('/products', params);
    },
    enabled: opened,
    placeholderData: (prev) => prev,
  });
  const catalogList = catalogData?.items || [];

  const { data: leadDetail, isLoading: loadingLead } = useQuery({
    queryKey: ['lead', leadId],
    queryFn: () =>
      api.get<{ interestedProducts: InterestedProduct[] }>(`/leads/${leadId}`),
    enabled: opened && !!leadId,
  });

  useEffect(() => {
    if (!opened) {
      setProductSearch('');
      return;
    }
    if (!leadDetail) return;
    const prodMap: Record<string, number> = {};
    const cache: Record<string, CatalogProduct> = {};
    (leadDetail.interestedProducts || []).forEach((p) => {
      prodMap[p.productId] = p.quantity;
      cache[p.productId] = {
        id: p.productId,
        name: p.productName,
        basePrice: p.basePrice,
        currency: p.currency,
        unit: p.unit,
      };
    });
    setSelectedProducts(prodMap);
    setProductCache((prev) => ({ ...cache, ...prev }));
  }, [opened, leadDetail]);

  useEffect(() => {
    if (!catalogList.length) return;
    setProductCache((prev) => {
      const next = { ...prev };
      for (const p of catalogList) next[p.id] = p;
      return next;
    });
  }, [catalogList]);

  const displayList = useMemo(() => {
    const byId = new Map<string, CatalogProduct>();
    for (const id of Object.keys(selectedProducts)) {
      const cached = productCache[id];
      if (cached) byId.set(id, cached);
    }
    for (const p of catalogList) byId.set(p.id, p);
    return Array.from(byId.values());
  }, [catalogList, selectedProducts, productCache]);

  const saveMutation = useMutation({
    mutationFn: (products: { productId: string; quantity: number }[]) =>
      api.put(`/leads/${leadId}/products`, { products }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', leadId] });
      queryClient.invalidateQueries({
        queryKey: ['inbox-lead-products', leadId],
      });
      notifications.show({
        title: t('app.saved'),
        message: t('webWork.inboxUi.interestUpdated'),
        color: 'success',
      });
      onSaved?.();
      onClose();
    },
    onError: (err: any) => {
      notifications.show({
        title: t('app.failed'),
        message: err?.message || t('webWork.inboxUi.interestNotUpdated'),
        color: 'danger',
      });
    },
  });

  const handleToggleProduct = (productId: string) => {
    const updated = { ...selectedProducts };
    if (updated[productId] !== undefined) {
      delete updated[productId];
    } else {
      updated[productId] = 1;
    }
    setSelectedProducts(updated);
  };

  const handleQtyChange = (productId: string, val: number) => {
    if (selectedProducts[productId] === undefined) return;
    setSelectedProducts({
      ...selectedProducts,
      [productId]: Math.max(1, val),
    });
  };

  const handleSave = () => {
    const list = Object.entries(selectedProducts).map(([productId, quantity]) => ({
      productId,
      quantity,
    }));
    saveMutation.mutate(list);
  };

  const isLoading = (loadingCatalog && catalogList.length === 0) || loadingLead;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('webWork.inboxUi.manageInterest')}
      size="lg"
      styles={{
        content: {
          background: 'var(--color-bg-card)',
          color: 'var(--color-text-primary)',
          border: '1px solid var(--color-border-default)',
        },
        header: { background: 'var(--color-bg-card)', color: 'var(--color-text-primary)' },
      }}
    >
      <Stack gap="md">
        <Text size="xs" c="dimmed">
          {t('webWork.inboxUi.interestHint')}
        </Text>

        <TextInput
          placeholder={t('webWork.inboxUi.searchProducts')}
          leftSection={<IconSearch size={16} />}
          value={productSearch}
          onChange={(e) => setProductSearch(e.currentTarget.value)}
          rightSection={isFetching && !isLoading ? <Loader size={14} /> : null}
        />

        {isLoading ? (
          <Group justify="center" py="xl">
            <Loader size="sm" color="primary" />
          </Group>
        ) : (
          <Stack gap="xs" style={{ maxHeight: '400px', overflowY: 'auto' }}>
            {displayList.length === 0 ? (
              <Text size="sm" c="dimmed">
                {debouncedSearch.trim()
                  ? t('webWork.inboxUi.noProductsFor', { q: debouncedSearch.trim() })
                  : t('webWork.inboxUi.noProductsYet')}
              </Text>
            ) : (
              displayList.map((p) => {
                const isSelected = selectedProducts[p.id] !== undefined;
                const quantity = selectedProducts[p.id] || 1;
                const price =
                  typeof p.basePrice === 'string'
                    ? parseFloat(p.basePrice)
                    : Number(p.basePrice);

                return (
                  <Group
                    key={p.id}
                    justify="space-between"
                    align="center"
                    style={{
                      borderBottom: '1px solid var(--color-border-default)',
                      paddingBottom: '8px',
                    }}
                  >
                    <Group gap="sm">
                      <Button
                        size="xs"
                        variant={isSelected ? 'filled' : 'outline'}
                        color={isSelected ? 'success' : 'neutral'}
                        onClick={() => handleToggleProduct(p.id)}
                      >
                        {isSelected ? t('webWork.inboxUi.selectedTick') : t('app.add')}
                      </Button>
                      <Box>
                        <Text size="sm" fw={600}>
                          {p.name}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {p.currency}{' '}
                          {(Number.isFinite(price) ? price : 0).toLocaleString()} /{' '}
                          {p.unit}
                        </Text>
                      </Box>
                    </Group>

                    {isSelected && (
                      <Group gap="xs">
                        <Text size="xs">{t('webWork.inboxUi.qty')}</Text>
                        <NumberInput
                          w={80}
                          size="xs"
                          value={quantity}
                          onChange={(val) => handleQtyChange(p.id, Number(val))}
                          min={1}
                        />
                      </Group>
                    )}
                  </Group>
                );
              })
            )}
          </Stack>
        )}

        <Group justify="flex-end" mt="md">
          <Button variant="outline" color="neutral" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button
            color="success"
            onClick={handleSave}
            loading={saveMutation.isPending}
            disabled={isLoading || !leadId}
          >
            {t('webWork.inboxUi.saveInterest')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
