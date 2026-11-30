'use client';

/**
 * Settings → Leadhood access (owner / admin): everything the Leadhood team did inside this
 * organization — changes made on the web while viewing it, AI tool calls through Super Admin
 * access, and templates Leadhood pushed. Read-only; written by the server, never by the page.
 */
import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { platformControlApi } from '@/components/platform-control/api';
import { AccessLogTable } from '@/components/platform-control/AuditTab';
import { ErrorState, LoadingRows } from '@/components/platform-control/states';

export default function PlatformAccessPage() {
  const { t } = useT();
  const [channel, setChannel] = useState('all');
  const q = useInfiniteQuery({
    queryKey: ['platform-access-log', channel],
    queryFn: ({ pageParam }) =>
      platformControlApi.myAccessLog({ channel: channel === 'all' ? undefined : channel, before: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  return (
    <Stack gap="md" data-testid="platform-access-page">
      <div>
        <Title order={3}>{t('webPlatform.access.title')}</Title>
        <Text size="sm" c="dimmed" maw={760}>
          {t('webPlatform.access.subtitle')}
        </Text>
      </div>
      <SegmentedControl
        w="fit-content"
        value={channel}
        onChange={setChannel}
        data={[
          { value: 'all', label: t('webPlatform.channel.all') },
          { value: 'web', label: t('webPlatform.channel.web') },
          { value: 'mcp', label: t('webPlatform.channel.mcp') },
          { value: 'template', label: t('webPlatform.channel.template') },
        ]}
      />
      {q.isError ? (
        <ErrorState onRetry={() => void q.refetch()} />
      ) : q.isLoading ? (
        <LoadingRows rows={5} height={36} />
      ) : (
        <AccessLogTable pages={q.data?.pages ?? []} showOrg={false} />
      )}
      {q.hasNextPage ? (
        <Button variant="subtle" w="fit-content" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
          {t('webPlatform.log.more')}
        </Button>
      ) : null}
    </Stack>
  );
}
