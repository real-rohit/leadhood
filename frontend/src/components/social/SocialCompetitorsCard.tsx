'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Button, Card, Group, Stack, TagsInput, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { isSocialApprover } from '@/services/social.service';
import { useAuthStore } from '@/store/auth.store';

type View = {
  usernames: string[];
  fetchedAt: string | null;
  error: string | null;
  competitors: {
    username: string;
    name: string | null;
    followers: number | null;
    error: string | null;
    posts: { caption: string; likes: number; comments: number; permalink: string | null; postedAt: string | null }[];
  }[];
};

/** AI planner: competitors' public Instagram accounts, read weekly for ideas. */
export function SocialCompetitorsCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const approver = isSocialApprover(useAuthStore((s) => s.userProfile?.role));
  const { data } = useQuery({ queryKey: ['social-competitors'], queryFn: () => api.get<View>('/social/competitors') });
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => setNames(data?.usernames ?? []), [data?.usernames]);
  const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
  const save = useMutation({
    mutationFn: (usernames: string[]) => api.post<View>('/social/competitors', { usernames }),
    onSuccess: (v) => qc.setQueryData(['social-competitors'], v),
    onError,
  });
  const refresh = useMutation({
    mutationFn: () => api.post<View>('/social/competitors/refresh', {}),
    onSuccess: (v) => qc.setQueryData(['social-competitors'], v),
    onError,
  });
  const top = (data?.competitors ?? [])
    .flatMap((c) => c.posts.map((p) => ({ c, p })))
    .sort((a, b) => b.p.likes + 3 * b.p.comments - (a.p.likes + 3 * a.p.comments))
    .slice(0, 5);
  return (
    <Card withBorder radius="md" p="md">
      <Text fw={600} mb={4}>{t('webMore.social.compTitle')}</Text>
      <Text size="xs" c="dimmed" mb="sm">{t('webMore.social.compHelp')}</Text>
      <Group align="flex-end" gap="xs" wrap="nowrap">
        <TagsInput
          style={{ flex: 1 }}
          label={t('webMore.social.compUsernames')}
          placeholder="@shop.name"
          value={names}
          onChange={setNames}
          maxTags={8}
          disabled={!approver}
          clearable
        />
        <Button variant="light" disabled={!approver} loading={save.isPending} onClick={() => save.mutate(names)}>
          {t('app.save')}
        </Button>
      </Group>
      {data?.error && <Alert color="warning" mt="sm">{data.error}</Alert>}
      <Stack gap={6} mt="sm">
        <Group justify="space-between">
          <Text size="sm" fw={500}>{t('webMore.social.compTop')}</Text>
          {(data?.usernames.length ?? 0) > 0 && (
            <Button size="compact-xs" variant="subtle" loading={refresh.isPending} onClick={() => refresh.mutate()}>
              {t('webMore.social.compRefresh')}
            </Button>
          )}
        </Group>
        {top.length === 0 ? (
          <Text size="sm" c="dimmed">{t('webMore.social.compNone')}</Text>
        ) : (
          top.map(({ c, p }, i) => (
            <div key={i}>
              <Text size="sm" lineClamp={2}>
                <b>@{c.username}</b> {p.caption}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webMore.social.compStats', { likes: p.likes, comments: p.comments })}
                {p.permalink && (
                  <>
                    {' · '}
                    <Anchor href={p.permalink} target="_blank" rel="noreferrer" size="xs">Instagram</Anchor>
                  </>
                )}
              </Text>
            </div>
          ))
        )}
      </Stack>
    </Card>
  );
}
