'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Box,
  Center,
  Checkbox,
  CloseButton,
  Group,
  Image as MantineImage,
  Loader,
  Paper,
  ScrollArea,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconSearch } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

type ProductOption = {
  id: string;
  name: string;
  slug?: string | null;
  categoryName?: string | null;
  basePrice?: string | number | null;
  currency?: string | null;
  type?: string | null;
  images?: string[] | null;
};

const NO_IMAGE = 'https://placehold.co/88x88?text=No+Image';

const mapProduct = (p: any): ProductOption => ({
  id: String(p.id),
  name: p.name || '',
  slug: p.slug,
  categoryName: p.categoryName,
  basePrice: p.basePrice,
  currency: p.currency || 'INR',
  type: p.type,
  images: Array.isArray(p.images) ? p.images : [],
});

const formatPrice = (p: ProductOption, t: AppT) => {
  const price = parseFloat(String(p.basePrice ?? 0));
  if (!price) return t('webAi.preferred.priceOnRequest');
  return `${p.currency || 'INR'} ${price.toLocaleString()}`;
};

function ProductRow({ p }: { p: ProductOption }) {
  const { t } = useT();
  return (
    <>
      <MantineImage
        src={p.images?.[0] || NO_IMAGE}
        w={52}
        h={52}
        radius="md"
        fit="cover"
        fallbackSrc="https://placehold.co/88x88?text=Error"
      />
      <Box style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={600} lineClamp={1}>
          {p.name || t('webAi.preferred.untitled')}
        </Text>
        <Group gap={6} mt={2}>
          <Badge variant="dot" color="primary" size="xs">
            {p.categoryName || t('webAi.preferred.uncategorized')}
          </Badge>
          {p.type && (
            <Badge variant="outline" color={p.type === 'product' ? 'info' : 'warning'} size="xs">
              {p.type === 'product' ? t('webAi.preferred.physical') : t('webAi.preferred.service')}
            </Badge>
          )}
        </Group>
        <Text size="xs" c="dimmed" mt={4}>
          {formatPrice(p, t)}
          {p.slug ? ` · ${p.slug}` : ''}
        </Text>
      </Box>
    </>
  );
}

/**
 * Catalog picker with product details (image, category, type, price) — same layout as the old
 * goal dialog's "Preferred Products" tab, which the new architecture no longer has.
 */
export function PreferredProductsPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const { t } = useT();
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebouncedValue(search, 300);
  const [cache, setCache] = useState<Record<string, ProductOption>>({});
  const failedLookups = useRef(new Set<string>());

  // Server-side search (same /products API as Products & Services).
  const { data: results = [], isLoading } = useQuery({
    queryKey: ['preferred-products-picker', debouncedSearch],
    queryFn: async () => {
      const params: Record<string, any> = { limit: 50, isActive: true, lite: true };
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
      const res = (await api.get('/products', params)) as any;
      const items = res?.items || res?.data?.items || (Array.isArray(res) ? res : []);
      return (items as any[]).map(mapProduct);
    },
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!results.length) return;
    setCache((prev) => {
      const next = { ...prev };
      for (const p of results) next[p.id] = p;
      return next;
    });
  }, [results]);

  // Resolve already-selected products that aren't on the current search page.
  useEffect(() => {
    const missing = value.filter((id) => !cache[id] && !failedLookups.current.has(id));
    if (!missing.length) return;
    let cancelled = false;
    (async () => {
      const fetched: ProductOption[] = [];
      await Promise.all(
        missing.map(async (id) => {
          try {
            const p = (await api.get(`/products/${id}`)) as any;
            if (p?.id) fetched.push(mapProduct(p));
            else failedLookups.current.add(id);
          } catch {
            failedLookups.current.add(id);
          }
        }),
      );
      if (cancelled || !fetched.length) return;
      setCache((prev) => {
        const next = { ...prev };
        for (const p of fetched) next[p.id] = p;
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [value, cache]);

  const selected = useMemo(
    () => value.map((id) => cache[id] || { id, name: id, images: [] }),
    [value, cache],
  );

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <Stack gap="sm">
      <div>
        <Text size="sm" fw={500}>
          {t('webAi.preferred.title')}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webAi.preferred.intro')}
        </Text>
      </div>

      {selected.length > 0 && (
        <Stack gap="xs">
          <Text size="xs" fw={700} c="dimmed" tt="uppercase">
            {t('webAi.preferred.selected', { n: selected.length })}
          </Text>
          {selected.map((p) => (
            <Paper key={p.id} withBorder p="sm" radius="md">
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Group gap="sm" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                  <ProductRow p={p} />
                </Group>
                <CloseButton aria-label={t('webAi.preferred.removeNamed', { name: p.name })} onClick={() => toggle(p.id)} />
              </Group>
            </Paper>
          ))}
        </Stack>
      )}

      <TextInput
        placeholder={t('webAi.preferred.searchPlaceholder')}
        leftSection={<IconSearch size={16} />}
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />

      {isLoading ? (
        <Center py="xl">
          <Loader color="primary" size="sm" />
        </Center>
      ) : results.length === 0 ? (
        <Text size="sm" c="dimmed" ta="center" py="md">
          {debouncedSearch.trim()
            ? t('webAi.preferred.noneFor', { q: debouncedSearch.trim() })
            : t('webAi.preferred.none')}
        </Text>
      ) : (
        <ScrollArea.Autosize mah={320} type="auto" offsetScrollbars>
          <Stack gap="xs">
            {results.map((p) => {
              const checked = value.includes(p.id);
              return (
                <Paper
                  key={p.id}
                  withBorder
                  p="sm"
                  radius="md"
                  onClick={() => toggle(p.id)}
                  style={{
                    cursor: 'pointer',
                    borderColor: checked ? 'var(--mantine-color-primary-6)' : undefined,
                    background: checked ? 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)' : undefined,
                  }}
                >
                  <Group wrap="nowrap" align="flex-start" gap="sm">
                    <Checkbox checked={checked} readOnly tabIndex={-1} mt={4} aria-hidden />
                    <ProductRow p={p} />
                  </Group>
                </Paper>
              );
            })}
          </Stack>
        </ScrollArea.Autosize>
      )}
    </Stack>
  );
}
