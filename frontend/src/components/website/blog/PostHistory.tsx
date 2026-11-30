'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, Grid, Group, Loader, Modal, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { BlogService, type PostRevisionFull } from '@/services/blog.service';
import classes from './post-editor.module.css';

/**
 * G10.3: the post's earlier versions. Restoring puts a version in the editor as unsaved
 * changes; nothing changes on the site until it is saved.
 */
export function PostHistory({
  postId,
  opened,
  onClose,
  onRestore,
}: {
  postId: string;
  opened: boolean;
  onClose: () => void;
  onRestore: (revision: PostRevisionFull) => void;
}) {
  const { t } = useT();
  const [picked, setPicked] = useState<string | null>(null);
  const { data: list, isLoading } = useQuery({
    queryKey: ['blog-revisions', postId],
    queryFn: () => BlogService.revisions(postId),
    enabled: opened,
  });
  const chosen = picked ?? list?.[0]?.id ?? null;
  const { data: full, isFetching } = useQuery({
    queryKey: ['blog-revision', postId, chosen],
    queryFn: () => BlogService.revision(postId, chosen!),
    enabled: opened && !!chosen,
  });
  const reason = (r: string) => t(`webBlogEditor.reason.${r}` as 'webBlogEditor.reason.save');

  return (
    <Modal opened={opened} onClose={onClose} title={t('webBlogEditor.history')} size="80rem">
      <Text size="xs" c="dimmed" mb="sm">
        {t('webBlogEditor.historyHelp')}
      </Text>
      {isLoading ? <Loader size="sm" /> : null}
      {list && !list.length ? <Text size="sm">{t('webBlogEditor.historyNone')}</Text> : null}
      {list?.length ? (
        <Grid gap="md">
          <Grid.Col span={{ base: 12, sm: 4 }}>
            <ScrollArea.Autosize mah="60vh">
              <Stack gap={4}>
                {list.map((r, i) => (
                  <UnstyledButton
                    key={r.id}
                    onClick={() => setPicked(r.id)}
                    p="xs"
                    style={{
                      borderRadius: 6,
                      border: '1px solid var(--mantine-color-default-border)',
                      background: r.id === chosen ? 'var(--mantine-color-default-hover)' : undefined,
                    }}
                  >
                    <Group justify="space-between" gap={4} wrap="nowrap">
                      <Text size="sm" fw={600}>
                        {dayjs(r.updatedAt).format('D MMM, HH:mm')}
                      </Text>
                      <Badge size="xs" variant="light" color={r.reason === 'publish' ? 'green' : r.reason === 'restore' ? 'orange' : 'gray'}>
                        {i === 0 ? t('webBlogEditor.latest') : reason(r.reason)}
                      </Badge>
                    </Group>
                    <Text size="xs" c="dimmed" lineClamp={1}>
                      {r.title}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t('webBlogEditor.revisionMeta', { n: r.words, who: r.createdBy ?? '—' })}
                    </Text>
                  </UnstyledButton>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          </Grid.Col>
          <Grid.Col span={{ base: 12, sm: 8 }}>
            <Card withBorder radius="sm" p="md">
              {isFetching && !full ? <Loader size="sm" /> : null}
              {full ? (
                <ScrollArea.Autosize mah="55vh">
                  <Text fw={700} size="lg" mb="xs">
                    {full.title}
                  </Text>
                  {/* Cleaned by the server before it was saved. */}
                  <div className={classes.content} dangerouslySetInnerHTML={{ __html: full.bodyHtml }} />
                </ScrollArea.Autosize>
              ) : null}
            </Card>
            <Group justify="flex-end" mt="sm">
              <Button variant="default" onClick={onClose}>
                {t('webBlogEditor.close')}
              </Button>
              <Button
                disabled={!full}
                onClick={() => {
                  if (full) onRestore(full);
                  onClose();
                }}
              >
                {t('webBlogEditor.restore')}
              </Button>
            </Group>
          </Grid.Col>
        </Grid>
      ) : null}
    </Modal>
  );
}
