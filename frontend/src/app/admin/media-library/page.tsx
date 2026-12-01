'use client';

import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  Pagination,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCoins, IconEye, IconEyeOff, IconMovie, IconRecycle, IconTrash, IconPigMoney } from '@tabler/icons-react';
import api from '@/utils/api';
import { ConfirmModal, EmptyState, ErrorBlock, KpiTile, LoadingBlock, PageHeader } from '../components/ui';

interface LibraryItem {
  id: string;
  status: 'active' | 'hidden';
  prompt: string;
  provider: string;
  model: string;
  aspect: string;
  seconds: number;
  costUsd: number;
  credits: number;
  useCount: number;
  creditsEarned: number;
  sourceOrgId: string | null;
  sourceOrgName: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  sizeBytes: number | null;
  url: string | null;
}

interface LibrarySettings {
  saveEnabled: boolean;
  reuseEnabled: boolean;
  threshold: number;
}

interface LibraryStats {
  items: number;
  active: number;
  reuses: number;
  creditsEarned: number;
  vendorUsdSaved: number;
  vendorUsdSpent: number;
  settings: LibrarySettings;
}

const PAGE = 24;
const usd = (v: number) => `$${(Number(v) || 0).toFixed(2)}`;
const credits = (v: number) => (Number(v) || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });
const errorText = (err: unknown) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data?.message || (err as Error)?.message || 'Something went wrong';

/** Super Admin → Media library: AI clips made once and reused across orgs (same credits). */
export default function MediaLibraryPage() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<'all' | 'active' | 'hidden'>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [deleting, setDeleting] = useState<LibraryItem | null>(null);

  const stats = useQuery({
    queryKey: ['admin-media-library-stats'],
    queryFn: () => api.get<LibraryStats>('/admin/media-library/stats'),
  });
  const list = useQuery({
    queryKey: ['admin-media-library', status, q, page],
    queryFn: () =>
      api.get<{ items: LibraryItem[]; total: number }>('/admin/media-library', {
        status: status === 'all' ? undefined : status,
        q: q.trim() || undefined,
        limit: PAGE,
        offset: (page - 1) * PAGE,
      }),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-media-library'] });
    void queryClient.invalidateQueries({ queryKey: ['admin-media-library-stats'] });
  };

  const saveSettings = useMutation({
    mutationFn: (patch: Partial<LibrarySettings>) => api.put('/admin/media-library/settings', patch),
    onSuccess: () => {
      notifications.show({ color: 'success', message: 'Library settings saved' });
      refresh();
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorText(err) }),
  });
  const setItemStatus = useMutation({
    mutationFn: (input: { id: string; status: 'active' | 'hidden' }) =>
      api.patch(`/admin/media-library/${input.id}`, { status: input.status }),
    onSuccess: refresh,
    onError: (err) => notifications.show({ color: 'danger', message: errorText(err) }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/media-library/${id}`),
    onSuccess: () => {
      setDeleting(null);
      notifications.show({ color: 'success', message: 'Clip deleted' });
      refresh();
    },
    onError: (err) => notifications.show({ color: 'danger', message: errorText(err) }),
  });

  const s = stats.data;
  const settings = s?.settings;
  const total = list.data?.total ?? 0;

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconMovie size={22} />}
        title="Media library"
        description="Every AI clip Video Studio makes from a text prompt is kept here once (platform-wide, only Super Admin sees it). When a later video needs a clip the library already has, Studio reuses it and the org pays the credits the clip cost when it was first made, never less than making it again. Clips made from a customer's photo, avatar clips and own-key clips are never added."
      />

      <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }}>
        <KpiTile label="Clips" value={s ? `${s.active} / ${s.items}` : '–'} icon={<IconMovie size={18} />}>
          <Text size="xs" c="dimmed">active / all</Text>
        </KpiTile>
        <KpiTile label="Reuses" value={s ? s.reuses : '–'} icon={<IconRecycle size={18} />} />
        <KpiTile label="Credits from reuse" value={s ? credits(s.creditsEarned) : '–'} icon={<IconCoins size={18} />} color="success" />
        <KpiTile label="Vendor cost saved" value={s ? usd(s.vendorUsdSaved) : '–'} icon={<IconPigMoney size={18} />} color="success">
          <Text size="xs" c="dimmed">{s ? `${usd(s.vendorUsdSpent)} spent making them` : ''}</Text>
        </KpiTile>
      </SimpleGrid>

      <Card withBorder radius="md" p="md">
        <Group gap="xl" wrap="wrap" align="flex-end">
          <Switch
            label="Save new AI clips"
            checked={settings?.saveEnabled ?? true}
            disabled={!settings || saveSettings.isPending}
            onChange={(e) => saveSettings.mutate({ saveEnabled: e.currentTarget.checked })}
          />
          <Switch
            label="Reuse clips in Video Studio"
            checked={settings?.reuseEnabled ?? true}
            disabled={!settings || saveSettings.isPending}
            onChange={(e) => saveSettings.mutate({ reuseEnabled: e.currentTarget.checked })}
          />
          <NumberInput
            label="Similarity needed"
            description="0.85 – 0.99 (higher = stricter)"
            w={200}
            min={0.85}
            max={0.99}
            step={0.01}
            decimalScale={2}
            key={settings?.threshold ?? 'none'}
            defaultValue={settings?.threshold ?? 0.9}
            disabled={!settings || saveSettings.isPending}
            onBlur={(e) => {
              const v = Number(e.currentTarget.value);
              if (Number.isFinite(v) && v !== settings?.threshold) saveSettings.mutate({ threshold: v });
            }}
          />
        </Group>
      </Card>

      <Card withBorder radius="md" p="sm">
        <Group gap="sm" wrap="wrap">
          <SegmentedControl
            value={status}
            onChange={(v) => {
              setStatus(v as typeof status);
              setPage(1);
            }}
            data={[
              { value: 'all', label: 'All' },
              { value: 'active', label: 'Active' },
              { value: 'hidden', label: 'Hidden' },
            ]}
          />
          <TextInput
            placeholder="Search prompt, model or provider"
            value={q}
            onChange={(e) => {
              setQ(e.currentTarget.value);
              setPage(1);
            }}
            style={{ flex: 1, minWidth: 200 }}
          />
        </Group>
      </Card>

      {list.isLoading ? (
        <LoadingBlock />
      ) : list.error ? (
        <ErrorBlock error={list.error} onRetry={() => list.refetch()} />
      ) : !list.data?.items.length ? (
        <EmptyState
          icon={<IconMovie size={28} />}
          title="No clips yet"
          hint="AI clips land here when Video Studio makes them from a text prompt."
        />
      ) : (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3, xl: 4 }}>
            {list.data.items.map((item) => (
              <Card key={item.id} withBorder radius="md" p="sm" style={{ opacity: item.status === 'hidden' ? 0.6 : 1 }}>
                <Card.Section>
                  {item.url ? (
                    <video
                      src={item.url}
                      controls
                      muted
                      preload="metadata"
                      style={{ width: '100%', display: 'block', background: 'var(--color-bg-inverse)',aspectRatio: item.aspect.replace(':', ' / '), maxHeight: 320 }}
                    />
                  ) : (
                    <Text size="xs" c="dimmed" p="sm">Preview not available</Text>
                  )}
                </Card.Section>
                <Stack gap={6} mt="sm">
                  <Text size="sm" lineClamp={3} title={item.prompt}>{item.prompt}</Text>
                  <Group gap={4} wrap="wrap">
                    <Badge size="xs" variant="light">{item.provider}</Badge>
                    <Badge size="xs" variant="outline">{item.model}</Badge>
                    <Badge size="xs" variant="outline">{item.aspect}</Badge>
                    <Badge size="xs" variant="outline">{item.seconds}s</Badge>
                    {item.status === 'hidden' ? <Badge size="xs" color="gray">Hidden</Badge> : null}
                  </Group>
                  <Text size="xs" c="dimmed">
                    Cost {usd(item.costUsd)} · charged {credits(item.credits)} credits
                  </Text>
                  <Text size="xs" c="dimmed">
                    Used {item.useCount}× · earned {credits(item.creditsEarned)} credits
                  </Text>
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    From {item.sourceOrgName || item.sourceOrgId || '—'} · {new Date(item.createdAt).toLocaleDateString()}
                  </Text>
                  <Group gap="xs" mt={4}>
                    <Button
                      size="xs"
                      variant="default"
                      leftSection={item.status === 'hidden' ? <IconEye size={14} /> : <IconEyeOff size={14} />}
                      loading={setItemStatus.isPending && setItemStatus.variables?.id === item.id}
                      onClick={() => setItemStatus.mutate({ id: item.id, status: item.status === 'hidden' ? 'active' : 'hidden' })}
                    >
                      {item.status === 'hidden' ? 'Show' : 'Hide'}
                    </Button>
                    <Button size="xs" variant="subtle" color="danger" leftSection={<IconTrash size={14} />} onClick={() => setDeleting(item)}>
                      Delete
                    </Button>
                  </Group>
                </Stack>
              </Card>
            ))}
          </SimpleGrid>
          {total > PAGE ? (
            <Group justify="center">
              <Pagination total={Math.ceil(total / PAGE)} value={page} onChange={setPage} />
            </Group>
          ) : null}
        </>
      )}

      <ConfirmModal
        opened={!!deleting}
        title="Delete this clip?"
        confirmLabel="Delete"
        loading={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      >
        The clip and its file are removed from the library for good. Videos that already used it keep their own copy. To only stop reusing it, hide it instead.
      </ConfirmModal>
    </Stack>
  );
}
