'use client';

import React from 'react';
import { Badge, Card, Chip, Group, Loader, ScrollArea, Stack, Text, Title } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppT } from '@/i18n/app';

/** "What is missing" filters for product management (needs Upload access → Products). */
export type ProductNeed = { need: string; label: string; count: number };
export type NeedsCounts = { activeProducts: number; needs: ProductNeed[]; deleted: number };

export const PRODUCT_NEEDS_KEY = ['product-needs'] as const;

/** Chips with counts; picking one filters the list ('trash' = deleted products). */
export function ProductNeedsChips({ value, onChange }: { value: string | null; onChange: (need: string | null) => void }) {
  const { t } = useT();
  const { data } = useQuery<NeedsCounts>({
    queryKey: [...PRODUCT_NEEDS_KEY, 'counts'],
    queryFn: () => api.get('/products/needs-counts'),
  });
  if (!data) return null;
  const chips = [
    ...data.needs.filter((n) => n.count > 0 || n.need === value),
    ...(data.deleted > 0 || value === 'trash' ? [{ need: 'trash', label: t('webMore.productParts.deleted'), count: data.deleted }] : []),
  ];
  if (!chips.length) return null;
  return (
    <Stack gap={4}>
      <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('webMore.productParts.whatIsMissing')}</Text>
      <Chip.Group value={value ?? ''} onChange={(v) => onChange(typeof v === 'string' && v ? v : null)}>
        <Group gap={6}>
          {chips.map((n) => (
            <Chip
              key={n.need}
              value={n.need}
              size="xs"
              color={n.need === 'trash' ? 'red' : 'orange'}
              onClick={() => n.need === value && onChange(null)}
            >
              {n.label} · {n.count}
            </Chip>
          ))}
        </Group>
      </Chip.Group>
    </Stack>
  );
}

/** What one product is missing. */
export function ProductNeedsBadges({ productId }: { productId: string }) {
  const { t } = useT();
  const { data = [] } = useQuery<Array<{ need: string; label: string }>>({
    queryKey: [...PRODUCT_NEEDS_KEY, 'product', productId],
    queryFn: () => api.get(`/products/${productId}/needs`),
  });
  if (!data.length) return null;
  return (
    <Group gap={6}>
      <Text size="xs" c="dimmed">{t('webMore.productParts.missingColon')}</Text>
      {data.map((n) => (
        <Badge key={n.need} size="sm" variant="light" color="orange">{n.label}</Badge>
      ))}
    </Group>
  );
}

type HistoryRow = {
  id: string;
  action: string;
  details: { changes?: Record<string, { from?: unknown; to?: unknown }>; kind?: string } | null;
  via: string;
  createdAt: string;
  userName: string | null;
};

const ACTION_LABELS = (t: AppT): Record<string, string> => ({
  created: t('webMore.productParts.hCreated'),
  updated: t('webMore.productParts.hEdited'),
  deleted: t('webMore.productParts.deleted'),
  restored: t('webMore.productParts.hRestored'),
  photo_added: t('webMore.productParts.hPhotoAdded'),
  photo_removed: t('webMore.productParts.hPhotoRemoved'),
  photo_changed: t('webMore.productParts.hPhotoChanged'),
  cover_changed: t('webMore.productParts.hCoverChanged'),
});

const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function historyLine(h: HistoryRow, t: AppT) {
  const action = ACTION_LABELS(t)[h.action] ?? h.action;
  const changes = h.details?.changes;
  if (changes && Object.keys(changes).length) {
    const parts = Object.entries(changes).map(
      ([field, c]) => `${field.replace(/^details\./, '')}: ${show(c?.from)} → ${show(c?.to)}`,
    );
    return `${action} — ${parts.join(', ')}`;
  }
  if (h.details?.kind && h.details.kind !== 'product') return `${action} (${h.details.kind})`;
  return action;
}

/** Who changed what on a product, newest first. */
export function ProductHistoryCard({ productId }: { productId: string }) {
  const { t } = useT();
  const { data = [], isLoading } = useQuery<HistoryRow[]>({
    queryKey: [...PRODUCT_NEEDS_KEY, 'history', productId],
    queryFn: () => api.get(`/products/${productId}/history`),
  });
  return (
    <Card withBorder radius="md" padding="md">
      <Title order={5} mb="xs">{t('webMore.productParts.changeHistory')}</Title>
      {isLoading ? (
        <Loader size="sm" />
      ) : !data.length ? (
        <Text size="sm" c="dimmed">{t('webMore.productParts.noChangesYet')}</Text>
      ) : (
        <ScrollArea.Autosize mah={320}>
          <Stack gap="xs">
            {data.map((h) => (
              <div key={h.id}>
                <Text size="sm">{historyLine(h, t)}</Text>
                <Text size="xs" c="dimmed">
                  {h.userName ?? t('webMore.productParts.system')} · {h.via} · {new Date(h.createdAt).toLocaleString()}
                </Text>
              </div>
            ))}
          </Stack>
        </ScrollArea.Autosize>
      )}
    </Card>
  );
}
