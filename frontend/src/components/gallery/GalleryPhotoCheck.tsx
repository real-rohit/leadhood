'use client';

import { useState } from 'react';
import { Badge, Button, Card, Group, Select, Stack, Text } from '@mantine/core';
import { IconArrowBackUp, IconCheck, IconEdit, IconCircleCheck, IconX } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { MatchPhotos } from './MatchPhotos';

const P = 'galleryCheck';

export type PhotoCheckLabel = {
  id: string;
  verdict: 'right' | 'wrong_product' | 'not_have' | 'not_product';
  correct: { id: string; name: string; image: string | null } | null;
  labelledBy: string | null;
  labelledByName: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  createdAt: string;
};

export type PhotoCheck = {
  searched: boolean;
  logId: string | null;
  outcome: string | null;
  shown: { id: string; name: string; image: string | null }[];
  label: PhotoCheckLabel | null;
};

const CHUNK = 100;

/** The AI answer and the check of each gallery photo (message ids), in chunks of 100. */
export function usePhotoChecks(messageIds: string[]) {
  return useQuery({
    queryKey: ['photo-checks', messageIds.length, messageIds[0] ?? '', messageIds[messageIds.length - 1] ?? ''],
    enabled: messageIds.length > 0,
    queryFn: async () => {
      const out: Record<string, PhotoCheck> = {};
      for (let i = 0; i < messageIds.length; i += CHUNK) {
        const part = await api.get<Record<string, PhotoCheck>>('/products/discovery/photo-checks', {
          ids: messageIds.slice(i, i + CHUNK).join(','),
        });
        Object.assign(out, part || {});
      }
      return out;
    },
  });
}

/** Small mark on a gallery tile: checked (by whom) or still to check. */
export function PhotoCheckBadge({ check }: { check?: PhotoCheck }) {
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  if (!check) return null;
  if (!check.label) {
    return (
      <Badge size="xs" variant="light" color="warning">
        {t(`${P}.toCheck`)}
      </Badge>
    );
  }
  return (
    <Badge size="xs" variant="light" color={check.label.verdict === 'right' ? 'success' : 'primary'}>
      {t(`${P}.verdict.${check.label.verdict}`)}
    </Badge>
  );
}

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;

/**
 * In the photo popup: what the AI showed for this photo and one-tap checks. The AI learns the photo
 * at once. Reviewers (owner, admin, manager) see who checked it and can approve or change it.
 */
export function PhotoCheckPanel({
  messageId,
  check,
  canReview,
  myUserId,
}: {
  messageId: string;
  check?: PhotoCheck;
  canReview: boolean;
  myUserId: string | null;
}) {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  const t = translate as unknown as (key: string, vars?: Record<string, string | number>) => string;
  const [picking, setPicking] = useState(false);
  const [changing, setChanging] = useState(false);
  const [search, setSearch] = useState('');

  const products = useQuery({
    queryKey: ['gallery-check-products', search],
    enabled: picking,
    queryFn: () =>
      api.get<{ items: { id: string; name: string }[] }>('/products', { search, lite: true, limit: 20, isActive: true }),
  });

  const done = (message: string) => {
    setPicking(false);
    setChanging(false);
    setSearch('');
    queryClient.invalidateQueries({ queryKey: ['photo-checks'] });
    queryClient.invalidateQueries({ queryKey: ['discovery-labels'] });
    queryClient.invalidateQueries({ queryKey: ['discovery-accuracy'] });
    notifications.show({ color: 'primary', message });
  };
  const fail = (err: any) => notifications.show({ color: 'danger', message: errorMessage(err, t('app.tryAgain')) });

  const save = useMutation({
    mutationFn: (v: { verdict: string; correctProductId?: string }) =>
      changing && check?.label
        ? api.post<{ learned: boolean }>(`/products/discovery/labels/${check.label.id}/change`, v)
        : api.post<{ learned: boolean }>(`/products/discovery/photo-checks/${messageId}/label`, v),
    onSuccess: (res) => done(t(res?.learned ? `${P}.learned` : `${P}.saved`)),
    onError: fail,
  });
  const undo = useMutation({
    mutationFn: (id: string) => api.post(`/products/discovery/labels/${id}/undo`, {}),
    onSuccess: () => done(t(`${P}.undone`)),
    onError: fail,
  });
  const approve = useMutation({
    mutationFn: (id: string) => api.post('/products/discovery/labels/approve', { ids: [id] }),
    onSuccess: () => done(t(`${P}.approved`)),
    onError: fail,
  });

  if (!check) {
    return (
      <Text size="xs" c="dimmed">
        {t(`${P}.loading`)}
      </Text>
    );
  }
  const label = check.label;
  const editing = !label || changing;
  const canUndo = !!label && (canReview || (!!myUserId && label.labelledBy === myUserId));

  return (
    <Card withBorder radius="md" padding="sm">
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t(`${P}.title`)}
        </Text>
        {check.searched ? (
          check.shown.length ? (
            <MatchPhotos customer={null} shown={check.shown} size={150} />
          ) : (
            <Text size="xs" c="dimmed">
              {t(`${P}.aiShowedNothing`)}
            </Text>
          )
        ) : (
          <Text size="xs" c="dimmed">
            {t(`${P}.notSearched`)}
          </Text>
        )}

        {label && !changing && (
          <Group gap="xs" wrap="wrap">
            <Badge variant="light" color={label.verdict === 'right' ? 'success' : 'primary'}>
              {t(`${P}.verdict.${label.verdict}`)}
              {label.correct ? `: ${label.correct.name.split(' (')[0]}` : ''}
            </Badge>
            <Text size="xs" c="dimmed">
              {t(`${P}.by`, { name: label.labelledByName || '—' })}
            </Text>
            {label.reviewedAt ? (
              <Badge size="xs" variant="light" color="success" leftSection={<IconCircleCheck size={12} />}>
                {t(`${P}.reviewed`, { name: label.reviewedByName || '—' })}
              </Badge>
            ) : (
              <Badge size="xs" variant="light" color="gray">
                {t(`${P}.notReviewed`)}
              </Badge>
            )}
          </Group>
        )}

        {editing && (
          <Group gap="xs" wrap="wrap">
            {check.searched && (
              <Button
                size="compact-sm"
                color="success"
                variant="light"
                leftSection={<IconCheck size={14} />}
                disabled={check.shown.length === 0}
                loading={save.isPending && save.variables?.verdict === 'right'}
                onClick={() => save.mutate({ verdict: 'right' })}
              >
                {t(`${P}.right`)}
              </Button>
            )}
            <Button size="compact-sm" variant="light" onClick={() => setPicking((x) => !x)}>
              {t(check.searched ? `${P}.correctIs` : `${P}.thisIs`)}
            </Button>
            {check.searched && (
              <Button size="compact-sm" variant="light" color="gray" onClick={() => save.mutate({ verdict: 'not_have' })}>
                {t(`${P}.notHave`)}
              </Button>
            )}
            {check.searched && (
              <Button
                size="compact-sm"
                variant="light"
                color="gray"
                leftSection={<IconX size={14} />}
                onClick={() => save.mutate({ verdict: 'not_product' })}
              >
                {t(`${P}.notProduct`)}
              </Button>
            )}
            {changing && (
              <Button size="compact-sm" variant="subtle" onClick={() => setChanging(false)}>
                {t('app.cancel')}
              </Button>
            )}
          </Group>
        )}
        {editing && picking && (
          <Select
            searchable
            autoFocus
            placeholder={t(`${P}.pickProduct`)}
            searchValue={search}
            onSearchChange={setSearch}
            data={(products.data?.items || []).map((p) => ({ value: p.id, label: p.name }))}
            filter={({ options }) => options}
            nothingFoundMessage={t(`${P}.noProduct`)}
            onChange={(v) => v && save.mutate({ verdict: 'wrong_product', correctProductId: v })}
          />
        )}

        {label && !changing && (
          <Group gap="xs">
            {canReview && !label.reviewedAt && (
              <Button size="compact-xs" variant="light" color="success" loading={approve.isPending} onClick={() => approve.mutate(label.id)}>
                {t(`${P}.approve`)}
              </Button>
            )}
            {canReview && (
              <Button size="compact-xs" variant="light" leftSection={<IconEdit size={12} />} onClick={() => setChanging(true)}>
                {t(`${P}.change`)}
              </Button>
            )}
            {canUndo && (
              <Button
                size="compact-xs"
                variant="subtle"
                leftSection={<IconArrowBackUp size={12} />}
                loading={undo.isPending}
                onClick={() => undo.mutate(label.id)}
              >
                {t(`${P}.undo`)}
              </Button>
            )}
          </Group>
        )}
        <Text size="xs" c="dimmed">
          {t(`${P}.help`)}
        </Text>
      </Stack>
    </Card>
  );
}
