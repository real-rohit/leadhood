'use client';

import { useState } from 'react';
import { Alert, Anchor, Badge, Button, Card, Group, Modal, Stack, Text } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import Link from 'next/link';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { DiscoveryRepair } from './DiscoveryRepair';

const P = 'webDiscovery';

type Health = {
  items: number;
  issues: { key: string; count: number; sample: { id: string; name: string }[] }[];
  spelling: { keep: string; others: { name: string; count: number }[]; count: number }[];
  wrongCategory: { id: string; name: string; categoryName: string | null; suggested: string }[];
  vectors: { model: string; total: number; current: number; unknown: number; other: number };
};

type MergePreview = { changes: { id: string; before: string; after: string }[] };

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;

/** Issues fixed by building vectors from the catalog itself; the rest link to the products list. */
const BUILD_FIX = new Set(['no_text_vector', 'no_profile', 'no_photo_vector']);

/** Catalog health for search, with one-click fixes or links. Owner / admin. */
export function DiscoveryHealth() {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const [preview, setPreview] = useState<{ keep: string; from: string[]; changes: MergePreview['changes'] } | null>(null);

  const health = useQuery({
    queryKey: ['discovery-health'],
    queryFn: () => api.get<Health>('/products/discovery/health'),
  });

  const fix = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.post<any>('/products/discovery/health/fix', body),
    onSuccess: (res, body) => {
      if (res?.preview) {
        setPreview({ keep: String(body.keep), from: body.from as string[], changes: res.changes || [] });
        return;
      }
      setPreview(null);
      queryClient.invalidateQueries({ queryKey: ['discovery-health'] });
      queryClient.invalidateQueries({ queryKey: ['product-discovery-options'] });
      notifications.show({ color: 'primary', message: t(`${P}.health.fixed.${String(body.action)}`, { n: res?.queued ?? res?.products ?? res?.renamed ?? res?.removed ?? 0 }) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });

  const h = health.data;
  const open = (h?.issues || []).filter((i) => i.count > 0);
  const vectors = h?.vectors;
  const offModel = vectors ? vectors.other : 0;

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="sm">
        <div>
          <Text fw={600}>{t(`${P}.health.title`)}</Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.health.help`, { n: h?.items ?? 0 })}
          </Text>
        </div>

        {h && open.length === 0 && h.spelling.length === 0 && h.wrongCategory.length === 0 && (
          <Alert color="success">{t(`${P}.health.allGood`)}</Alert>
        )}

        {open.map((i) => (
          <Group key={i.key} justify="space-between" wrap="nowrap" align="flex-start">
            <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
              <Text size="sm">{t(`${P}.health.issue.${i.key}`, { n: i.count })}</Text>
              <Text size="xs" c="dimmed" lineClamp={1}>
                {i.sample.map((s) => s.name.split(' (')[0]).join(', ')}
              </Text>
            </Stack>
            {BUILD_FIX.has(i.key) ? (
              <Button size="compact-xs" variant="light" loading={fix.isPending} onClick={() => fix.mutate({ action: 'build_vectors' })}>
                {t(`${P}.health.build`)}
              </Button>
            ) : (
              <Anchor component={Link} href="/dashboard/products" size="xs">
                {t(`${P}.health.openProducts`)}
              </Anchor>
            )}
          </Group>
        ))}

        {(h?.spelling || []).length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t(`${P}.health.spellingTitle`)}
            </Text>
            {(h?.spelling || []).slice(0, 10).map((c) => (
              <Group key={c.keep} justify="space-between" wrap="nowrap">
                <Text size="xs" style={{ flex: 1 }}>
                  {c.others.map((o) => `${o.name} (${o.count})`).join(', ')} → <b>{c.keep}</b>
                </Text>
                <Button
                  size="compact-xs"
                  variant="light"
                  loading={fix.isPending}
                  onClick={() => fix.mutate({ action: 'merge_spelling', keep: c.keep, from: c.others.map((o) => o.name) })}
                >
                  {t(`${P}.health.merge`)}
                </Button>
              </Group>
            ))}
          </Stack>
        )}

        {(h?.wrongCategory || []).length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t(`${P}.health.categoryTitle`)}
            </Text>
            {(h?.wrongCategory || []).slice(0, 10).map((w) => (
              <Group key={w.id} justify="space-between" wrap="nowrap">
                <Text size="xs" style={{ flex: 1 }} truncate>
                  {w.name} · {w.categoryName || '—'} → {w.suggested}
                </Text>
                <Button
                  size="compact-xs"
                  variant="light"
                  loading={fix.isPending}
                  onClick={() => fix.mutate({ action: 'set_category', productId: w.id, category: w.suggested })}
                >
                  {t(`${P}.health.move`, { category: w.suggested })}
                </Button>
              </Group>
            ))}
          </Stack>
        )}

        {vectors && (
          <Group justify="space-between" wrap="nowrap">
            <Stack gap={0}>
              <Text size="sm">
                {t(`${P}.health.model`, { model: vectors.model })}{' '}
                <Badge size="xs" variant="light" color={offModel ? 'warning' : 'gray'}>
                  {t(`${P}.health.modelCoverage`, { current: vectors.current, total: vectors.total })}
                </Badge>
              </Text>
              <Text size="xs" c="dimmed">
                {t(`${P}.health.modelHelp`)}
              </Text>
            </Stack>
            <Button size="compact-xs" variant={offModel ? 'filled' : 'light'} loading={fix.isPending} onClick={() => fix.mutate({ action: 'reindex_model' })}>
              {t(`${P}.health.reindex`)}
            </Button>
          </Group>
        )}

        <DiscoveryRepair />
      </Stack>

      <Modal opened={!!preview} onClose={() => setPreview(null)} title={t(`${P}.health.mergeTitle`, { keep: preview?.keep ?? '' })}>
        <Stack gap="xs">
          {(preview?.changes || []).length === 0 ? (
            <Text size="sm">{t(`${P}.health.mergeNothing`)}</Text>
          ) : (
            (preview?.changes || []).slice(0, 30).map((c) => (
              <Text key={c.id} size="xs">
                {c.before} → <b>{c.after}</b>
              </Text>
            ))
          )}
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setPreview(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              disabled={!preview?.changes.length}
              loading={fix.isPending}
              onClick={() => preview && fix.mutate({ action: 'merge_spelling', keep: preview.keep, from: preview.from, confirm: true })}
            >
              {t(`${P}.health.mergeConfirm`, { n: preview?.changes.length ?? 0 })}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
