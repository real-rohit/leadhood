'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Group, Progress, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { BlogService } from '@/services/blog.service';
import { WebsiteCheckService } from '@/services/website-check.service';
import { ConnectForm, Connected } from '@/components/website/WebsiteConnection';

/** G11.5: bring the posts already on the website into Leadhood, with live progress. */
function ImportPosts({ site }: { site: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data: run } = useQuery({
    queryKey: ['blog-import'],
    queryFn: () => BlogService.importStatus(),
    refetchInterval: (q) => (q.state.data?.state === 'running' ? 2000 : false),
  });
  // When a run finishes, the post list and blog check pick up the new posts.
  const seen = useRef<string | null>(null);
  const finishedAt = run && run.state !== 'running' ? run.finishedAt : null;
  useEffect(() => {
    if (!finishedAt || seen.current === finishedAt) return;
    seen.current = finishedAt;
    void queryClient.invalidateQueries({ queryKey: ['blog-posts'] });
    void queryClient.invalidateQueries({ queryKey: ['blog-health'] });
  }, [finishedAt, queryClient]);
  const start = useMutation({
    mutationFn: () => BlogService.startImport(),
    onSuccess: (next) => queryClient.setQueryData(['blog-import'], next),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const running = run?.state === 'running';
  const done = run ? run.imported + run.failed : 0;

  return (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        {t('webBlogSite.importTitle')}
      </Text>
      <Text size="xs" c="dimmed">
        {t('webBlogSite.importHelp')}
      </Text>
      {running ? (
        <>
          <Text size="sm">{t('webBlogSite.importRunning', { done, found: run.found || '…' })}</Text>
          <Progress value={run.found ? (100 * (done + run.skipped)) / run.found : 5} animated size="sm" />
        </>
      ) : run?.state === 'done' ? (
        <Alert color="green" variant="light" p="xs">
          <Text size="sm">{t('webBlogSite.importDone', { n: run.imported, skipped: run.skipped })}</Text>
          {run.failed ? <Text size="xs">{t('webBlogSite.importFailedSome', { n: run.failed })}</Text> : null}
          {run.coversMissing ? <Text size="xs">{t('webBlogSite.importCovers', { n: run.coversMissing })}</Text> : null}
        </Alert>
      ) : run?.state === 'failed' ? (
        <Alert color="red" variant="light" p="xs">
          <Text size="sm">{t('webBlogSite.importError', { error: run.error ?? '' })}</Text>
        </Alert>
      ) : null}
      {!running ? (
        <Group>
          <Button
            size="xs"
            variant={run ? 'default' : 'filled'}
            leftSection={<IconDownload size={14} />}
            loading={start.isPending}
            onClick={async () => {
              if (run || (await askConfirm(t('webBlogSite.importConfirm', { site })))) start.mutate();
            }}
          >
            {run ? t('webBlogSite.importAgain') : t('webBlogSite.importStart')}
          </Button>
        </Group>
      ) : null}
    </Stack>
  );
}

/**
 * G11.5: the blog's own website, right where publishing is set up: connect it (with the
 * step-by-step guide), see whether it works, test it, and bring in its existing posts.
 */
export function BlogWebsiteSection() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canConnect = hasPermission(Permission.MANAGE_SETTINGS);
  const queryClient = useQueryClient();
  const [reconnect, setReconnect] = useState(false);
  const { data: connection, isLoading } = useQuery({
    queryKey: ['website-connection'],
    queryFn: () => WebsiteCheckService.connection(),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['website-connection'] });
    void queryClient.invalidateQueries({ queryKey: ['blog-publishing'] });
  };
  if (isLoading) return null;
  const site = connection?.siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '') ?? '';

  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t('webBlogSite.title')}
      </Text>
      {connection && !reconnect ? (
        <>
          <Connected connection={connection} canApprove={canConnect} onReconnect={() => setReconnect(true)} />
          {connection.status === 'connected' ? <ImportPosts site={site} /> : null}
        </>
      ) : canConnect ? (
        <>
          <Text size="xs" c="dimmed">
            {t('webBlogSite.intro')}
          </Text>
          <ConnectForm
            defaultSite={connection?.siteUrl ?? ''}
            onDone={() => {
              setReconnect(false);
              refresh();
            }}
            onCancel={connection ? () => setReconnect(false) : undefined}
            otherHelp={<Text size="sm">{t('webBlogSite.otherHelp')}</Text>}
            blogPlatforms
          />
        </>
      ) : (
        <Text size="sm">{t('webBlogSite.askOwner')}</Text>
      )}
    </Stack>
  );
}
