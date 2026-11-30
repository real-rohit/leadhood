'use client';

import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from '@mantine/core';
import { IconArrowBackUp, IconCheck, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { MatchPhotos } from '@/components/gallery/MatchPhotos';

const P = 'webDiscovery';

type Accuracy = {
  photo: { labelled: number; top1: number; top3: number; top1Pct: number | null; top3Pct: number | null };
  text: { labelled: number; right: number; wrong: number; rightPct: number | null };
  overall: { labelled: number; right: number; rightPct: number | null };
};

type QueueItem = {
  id: string;
  createdAt: string;
  kind: 'photo' | 'text';
  query: string;
  outcome: string;
  customerImage: string | null;
  customerImageKey: string | null;
  customerImageSrc: string | null;
  canLearn: boolean;
  shown: { id: string; name: string; image: string | null; visual: number | null }[];
};

type LabelRow = {
  id: string;
  kind: 'photo' | 'text';
  verdict: string;
  query: string;
  createdAt: string;
  customerImage: string | null;
  customerImageKey: string | null;
  customerImageSrc: string | null;
  correct: { name: string } | null;
  source: string;
  logId: string | null;
  labelledByName: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
};

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;

/** One number with its count, e.g. "82% (41 of 50)". */
function Stat({
  label,
  pct,
  right,
  total,
  searches,
  goal,
}: {
  label: string;
  pct: number | null;
  right: number;
  total: number;
  /** Every AI search of this kind in the window (checked or not). */
  searches: number;
  goal?: number;
}) {
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  return (
    <Stack gap={4}>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="xl">
        {pct === null ? '—' : `${pct}%`}
      </Text>
      {pct !== null && <Progress value={pct} color={goal && pct >= goal ? 'success' : 'primary'} size="sm" />}
      <Text size="xs" c="dimmed">
        {t(`${P}.checks.countOf`, { checked: total, searches: Math.max(searches, total), right })}
      </Text>
    </Stack>
  );
}

/**
 * "Check AI matches": the accuracy of product search, proven by people. A queue of real searches
 * (photo searches first) where an owner, admin or manager says Right / Correct product is… / We don't
 * have it / Not a product. A labelled photo teaches the engine. Undo on every verdict.
 */
export function DiscoveryChecks() {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const [kind, setKind] = useState<'all' | 'photo' | 'text'>('all');
  // "Show more" grows the list 10 at a time (the server sends up to 50).
  const [shownCount, setShownCount] = useState(10);
  const [picking, setPicking] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const accuracy = useQuery({
    queryKey: ['discovery-accuracy'],
    queryFn: () =>
      api.get<{
        accuracy: Accuracy;
        waiting: number;
        goalPct: number;
        days: number;
        searches?: { photo: number; text: number; all: number };
      }>('/products/discovery/accuracy'),
  });
  const queue = useQuery({
    queryKey: ['discovery-checks', kind, shownCount],
    queryFn: () => api.get<{ waiting: number; items: QueueItem[] }>('/products/discovery/checks', { kind, limit: shownCount }),
    // Keep the list on screen while more load.
    placeholderData: (prev) => prev,
  });
  // Review: checks by everyone (agents label in the Photo Gallery), the unreviewed first when asked.
  const [onlyUnreviewed, setOnlyUnreviewed] = useState(true);
  const [changingId, setChangingId] = useState<string | null>(null);
  const labels = useQuery({
    queryKey: ['discovery-labels', onlyUnreviewed],
    queryFn: () =>
      api.get<LabelRow[]>('/products/discovery/labels', onlyUnreviewed ? { unreviewed: true, limit: 50 } : { limit: 50 }),
  });
  const products = useQuery({
    queryKey: ['discovery-pick-product', search],
    enabled: !!picking || !!changingId,
    queryFn: () =>
      api.get<{ items: { id: string; name: string }[] }>('/products', { search, lite: true, limit: 20, isActive: true }),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['discovery-accuracy'] });
    queryClient.invalidateQueries({ queryKey: ['discovery-checks'] });
    queryClient.invalidateQueries({ queryKey: ['discovery-labels'] });
  };

  const label = useMutation({
    mutationFn: (v: { logId: string; verdict: string; correctProductId?: string }) =>
      api.post<{ learned: boolean }>(`/products/discovery/checks/${v.logId}/label`, {
        verdict: v.verdict,
        correctProductId: v.correctProductId,
      }),
    onSuccess: (res) => {
      setPicking(null);
      setSearch('');
      refresh();
      notifications.show({ color: 'primary', message: t(res.learned ? `${P}.checks.learned` : `${P}.checks.saved`) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });

  const approve = useMutation({
    mutationFn: (ids: string[]) => api.post<{ approved: number }>('/products/discovery/labels/approve', { ids }),
    onSuccess: (res) => {
      refresh();
      notifications.show({ color: 'primary', message: t(`${P}.review.approved`, { n: res.approved }) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });
  const change = useMutation({
    mutationFn: (v: { id: string; verdict: string; correctProductId?: string }) =>
      api.post(`/products/discovery/labels/${v.id}/change`, { verdict: v.verdict, correctProductId: v.correctProductId }),
    onSuccess: () => {
      setChangingId(null);
      setSearch('');
      refresh();
      notifications.show({ color: 'primary', message: t(`${P}.review.changed`) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });

  const undo = useMutation({
    mutationFn: (id: string) => api.post(`/products/discovery/labels/${id}/undo`, {}),
    onSuccess: () => {
      refresh();
      notifications.show({ color: 'primary', message: t(`${P}.checks.undone`) });
    },
    onError: (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) }),
  });

  const acc = accuracy.data?.accuracy;
  const searches = accuracy.data?.searches;
  const goal = accuracy.data?.goalPct ?? 90;

  return (
    <Card withBorder radius="md" padding="md">
      <Stack gap="md">
        <div>
          <Text fw={600}>{t(`${P}.checks.title`)}</Text>
          <Text size="xs" c="dimmed">
            {t(`${P}.checks.help`, { goal })}
          </Text>
        </div>

        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
          <Stat label={t(`${P}.checks.overall`)} pct={acc?.overall.rightPct ?? null} right={acc?.overall.right ?? 0} total={acc?.overall.labelled ?? 0} searches={searches?.all ?? 0} goal={goal} />
          <Stat label={t(`${P}.checks.photoTop1`)} pct={acc?.photo.top1Pct ?? null} right={acc?.photo.top1 ?? 0} total={acc?.photo.labelled ?? 0} searches={searches?.photo ?? 0} goal={goal} />
          <Stat label={t(`${P}.checks.photoTop3`)} pct={acc?.photo.top3Pct ?? null} right={acc?.photo.top3 ?? 0} total={acc?.photo.labelled ?? 0} searches={searches?.photo ?? 0} goal={goal} />
          <Stat label={t(`${P}.checks.textRight`)} pct={acc?.text.rightPct ?? null} right={acc?.text.right ?? 0} total={acc?.text.labelled ?? 0} searches={searches?.text ?? 0} goal={goal} />
        </SimpleGrid>
        {(acc?.overall.labelled ?? 0) === 0 && (
          <Alert color="primary" p="xs">
            {t(`${P}.checks.noneYet`)}
          </Alert>
        )}
        <Text size="xs" c="dimmed">
          {t(`${P}.checks.window`, { days: accuracy.data?.days ?? 30, waiting: accuracy.data?.waiting ?? 0 })}
        </Text>

        <Group justify="space-between" wrap="wrap">
          <SegmentedControl
            size="xs"
            value={kind}
            onChange={(v) => {
              setKind(v as typeof kind);
              setShownCount(10);
            }}
            data={[
              { value: 'all', label: t(`${P}.checks.kind.all`) },
              { value: 'photo', label: t(`${P}.checks.kind.photo`) },
              { value: 'text', label: t(`${P}.checks.kind.text`) },
            ]}
          />
          <Text size="xs" c="dimmed">
            {t(`${P}.checks.waiting`, { n: queue.data?.waiting ?? 0 })}
          </Text>
        </Group>

        {(queue.data?.items || []).length === 0 && (
          <Text size="sm" c="dimmed">
            {t(`${P}.checks.empty`)}
          </Text>
        )}

        {(queue.data?.items || []).map((item) => (
          <Card key={item.id} withBorder radius="sm" padding="sm">
            <Stack gap="xs">
              <Group gap="sm" wrap="nowrap" align="flex-start">
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" fw={500}>
                    {item.query || (item.kind === 'photo' ? t(`${P}.recent.photo`) : '—')}
                  </Text>
                  <Group gap={6}>
                    <Badge size="xs" variant="light">
                      {t(`${P}.outcome.${item.outcome}`)}
                    </Badge>
                    {item.kind === 'photo' && !item.canLearn && (
                      <Badge size="xs" variant="light" color="gray">
                        {t(`${P}.checks.noStoredPhoto`)}
                      </Badge>
                    )}
                    <Text size="xs" c="dimmed">
                      {new Date(item.createdAt).toLocaleString()}
                    </Text>
                  </Group>
                </Stack>
              </Group>
              {/* Customer photo next to what the AI showed; every photo opens big with zoom. */}
              <MatchPhotos
                customer={
                  item.kind === 'photo' && (item.customerImageKey || item.customerImageSrc)
                    ? { storageKey: item.customerImageKey, src: item.customerImageSrc }
                    : null
                }
                shown={item.shown.slice(0, 3)}
              />
              {item.shown.length === 0 && (
                <Text size="xs" c="dimmed">
                  {t(`${P}.checks.nothingShown`)}
                </Text>
              )}
              <Group gap="xs" wrap="wrap">
                <Button
                  size="compact-sm"
                  color="success"
                  variant="light"
                  leftSection={<IconCheck size={14} />}
                  disabled={item.shown.length === 0}
                  loading={label.isPending && label.variables?.logId === item.id && label.variables?.verdict === 'right'}
                  onClick={() => label.mutate({ logId: item.id, verdict: 'right' })}
                >
                  {t(`${P}.checks.right`)}
                </Button>
                <Button size="compact-sm" variant="light" onClick={() => setPicking(picking === item.id ? null : item.id)}>
                  {t(`${P}.checks.correctIs`)}
                </Button>
                <Button
                  size="compact-sm"
                  variant="light"
                  color="gray"
                  onClick={() => label.mutate({ logId: item.id, verdict: 'not_have' })}
                >
                  {t(`${P}.checks.notHave`)}
                </Button>
                {item.kind === 'photo' && (
                  <Button
                    size="compact-sm"
                    variant="light"
                    color="gray"
                    leftSection={<IconX size={14} />}
                    onClick={() => label.mutate({ logId: item.id, verdict: 'not_product' })}
                  >
                    {t(`${P}.checks.notProduct`)}
                  </Button>
                )}
              </Group>
              {picking === item.id && (
                <Select
                  searchable
                  autoFocus
                  placeholder={t(`${P}.checks.pickProduct`)}
                  searchValue={search}
                  onSearchChange={setSearch}
                  data={(products.data?.items || []).map((p) => ({ value: p.id, label: p.name }))}
                  filter={({ options }) => options}
                  nothingFoundMessage={t(`${P}.checks.noProduct`)}
                  onChange={(v) => v && label.mutate({ logId: item.id, verdict: 'wrong_product', correctProductId: v })}
                />
              )}
            </Stack>
          </Card>
        ))}
        {(queue.data?.items || []).length > 0 && (queue.data?.items || []).length < (queue.data?.waiting ?? 0) && shownCount < 50 && (
          <Group justify="center">
            <Button variant="light" size="xs" loading={queue.isFetching} onClick={() => setShownCount((n) => Math.min(50, n + 10))}>
              {t(`${P}.checks.showMore`, { shown: (queue.data?.items || []).length, total: queue.data?.waiting ?? 0 })}
            </Button>
          </Group>
        )}

        <Stack gap={6}>
          <Group justify="space-between" wrap="wrap">
            <Text size="sm" fw={500}>
              {t(`${P}.review.title`)}
            </Text>
            <Group gap="xs">
              <SegmentedControl
                size="xs"
                value={onlyUnreviewed ? 'todo' : 'all'}
                onChange={(v) => setOnlyUnreviewed(v === 'todo')}
                data={[
                  { value: 'todo', label: t(`${P}.review.todo`) },
                  { value: 'all', label: t(`${P}.review.all`) },
                ]}
              />
              {onlyUnreviewed && (labels.data || []).length > 0 && (
                <Button
                  size="compact-xs"
                  variant="light"
                  color="success"
                  loading={approve.isPending}
                  onClick={() => approve.mutate((labels.data || []).map((l) => l.id))}
                >
                  {t(`${P}.review.approveAll`, { n: (labels.data || []).length })}
                </Button>
              )}
            </Group>
          </Group>
          <Text size="xs" c="dimmed">
            {t(`${P}.review.help`)}
          </Text>
          {(labels.data || []).length === 0 && (
            <Text size="xs" c="dimmed">
              {t(onlyUnreviewed ? `${P}.review.emptyTodo` : `${P}.review.empty`)}
            </Text>
          )}
          {(labels.data || []).slice(0, 30).map((l) => (
            <Stack key={l.id} gap={4}>
              <Group justify="space-between" wrap="nowrap" align="flex-start">
                <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                  {l.customerImageKey || l.customerImageSrc ? (
                    <MatchPhotos customer={{ storageKey: l.customerImageKey, src: l.customerImageSrc }} shown={[]} size={56} />
                  ) : null}
                  <Stack gap={0} style={{ minWidth: 0 }}>
                    <Text size="xs" truncate>
                      {(l.query || t(`${P}.recent.photo`)) +
                        ' → ' +
                        t(`${P}.verdict.${l.verdict}`) +
                        (l.correct ? `: ${l.correct.name.split(' (')[0]}` : '')}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t(`${P}.review.by`, { name: l.labelledByName || '—', when: new Date(l.createdAt).toLocaleDateString() })}
                      {l.reviewedAt ? ` · ${t(`${P}.review.reviewedBy`, { name: l.reviewedByName || '—' })}` : ''}
                    </Text>
                  </Stack>
                </Group>
                <Group gap={4} wrap="nowrap">
                  {!l.reviewedAt && (
                    <Button size="compact-xs" variant="subtle" color="success" onClick={() => approve.mutate([l.id])}>
                      {t(`${P}.review.approve`)}
                    </Button>
                  )}
                  <Button size="compact-xs" variant="subtle" onClick={() => setChangingId(changingId === l.id ? null : l.id)}>
                    {t(`${P}.review.change`)}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    leftSection={<IconArrowBackUp size={12} />}
                    loading={undo.isPending && undo.variables === l.id}
                    onClick={() => undo.mutate(l.id)}
                  >
                    {t(`${P}.checks.undo`)}
                  </Button>
                </Group>
              </Group>
              {changingId === l.id && (
                <Group gap="xs" wrap="wrap">
                  <Select
                    style={{ flex: 1, minWidth: 220 }}
                    size="xs"
                    searchable
                    placeholder={t(`${P}.checks.pickProduct`)}
                    searchValue={search}
                    onSearchChange={setSearch}
                    data={(products.data?.items || []).map((p) => ({ value: p.id, label: p.name }))}
                    filter={({ options }) => options}
                    nothingFoundMessage={t(`${P}.checks.noProduct`)}
                    onChange={(v) => v && change.mutate({ id: l.id, verdict: 'wrong_product', correctProductId: v })}
                  />
                  {l.logId ? (
                    <>
                      <Button size="compact-xs" variant="light" onClick={() => change.mutate({ id: l.id, verdict: 'right' })}>
                        {t(`${P}.checks.right`)}
                      </Button>
                      <Button size="compact-xs" variant="light" color="gray" onClick={() => change.mutate({ id: l.id, verdict: 'not_have' })}>
                        {t(`${P}.checks.notHave`)}
                      </Button>
                    </>
                  ) : null}
                </Group>
              )}
            </Stack>
          ))}
        </Stack>
      </Stack>
    </Card>
  );
}
