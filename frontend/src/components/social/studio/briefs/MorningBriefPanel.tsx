'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, Loader, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconExternalLink, IconPlayerSkipForward, IconRefresh, IconSunrise } from '@tabler/icons-react';
import dayjs from 'dayjs';
import { useT } from '@/i18n/app';
import { videoStudioService } from '@/services/video-studio.service';
import {
  STUDIO_MORNING_BRIEF_KEY,
  type StudioMorningBriefItem,
  videoStudioBriefsService,
} from '@/services/video-studio-briefs.service';
import { STUDIO_PROJECTS_KEY } from '@/components/social/studio/StudioShell';
import { StudioStatusBadge } from '@/components/social/studio/StudioProjectList';

type BriefAction = 'approve' | 'rewrite' | 'skip';

/**
 * "My morning brief" on the Studio list page: today's drafts from all the member's plans, each
 * with its plan name, hook and length, and Open / Approve / Rewrite / Skip (the normal Studio
 * project calls; a skipped draft is deleted and the plan does not make it again today).
 */
export function MorningBriefPanel({ onOpen, onSetup }: { onOpen: (projectId: string) => void; onSetup: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const briefQuery = useQuery({
    queryKey: STUDIO_MORNING_BRIEF_KEY,
    queryFn: () => videoStudioBriefsService.morningBrief(),
    retry: false,
    staleTime: 30_000,
  });

  const act = useMutation({
    mutationFn: async ({ item, action }: { item: StudioMorningBriefItem; action: BriefAction }) => {
      if (action === 'approve') await videoStudioService.approveScript(item.id);
      else if (action === 'rewrite') await videoStudioService.generateScript(item.id);
      else await videoStudioService.deleteProject(item.id);
      return action;
    },
    onSuccess: (action) => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_MORNING_BRIEF_KEY });
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      const message =
        action === 'approve'
          ? t('webStudioBriefs.my.approved')
          : action === 'rewrite'
            ? t('webStudioBriefs.my.rewritten')
            : t('webStudioBriefs.my.skipped');
      notifications.show({ color: 'success', message });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const data = briefQuery.data;
  const items = data?.items ?? [];
  const hasPlans = (data?.plans?.length ?? 0) > 0;
  const busyId = act.isPending ? act.variables?.item.id : null;

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <Stack gap={0} style={{ flex: 1 }} miw={220}>
            <Group gap={6}>
              <IconSunrise size={18} />
              <Title order={5}>{t('webStudioBriefs.my.title')}</Title>
            </Group>
            <Text size="sm" c="dimmed">{t('webStudioBriefs.my.subtitle')}</Text>
          </Stack>
          {!briefQuery.isLoading && !briefQuery.isError && !hasPlans && (
            <Button size="xs" variant="light" onClick={onSetup}>{t('webStudioBriefs.my.setup')}</Button>
          )}
        </Group>

        {briefQuery.isLoading ? (
          <Loader size="sm" />
        ) : briefQuery.isError ? (
          <Alert color="danger" p="xs" title={t('webStudioBriefs.my.loadError')}>
            <Group gap="xs">
              <Text size="sm">{(briefQuery.error as Error)?.message || t('webStudio.error.loadBody')}</Text>
              <Button size="xs" variant="light" onClick={() => briefQuery.refetch()}>{t('webStudio.action.retry')}</Button>
            </Group>
          </Alert>
        ) : items.length === 0 ? (
          <Stack gap={2}>
            <Text size="sm" c="dimmed">{t('webStudioBriefs.my.empty')}</Text>
            {data?.nextRunAt && (
              <Text size="xs" c="dimmed">{t('webStudioBriefs.my.next', { when: dayjs(data.nextRunAt).format('ddd D MMM, HH:mm') })}</Text>
            )}
          </Stack>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
            {items.map((item) => {
              const busy = busyId === item.id;
              const canApprove = item.status === 'draft' && item.lines > 0;
              return (
                <Card key={item.id} withBorder radius="md" p="sm">
                  <Stack gap={6} h="100%" justify="space-between">
                    <Stack gap={4}>
                      <Group gap={6} wrap="wrap">
                        <Badge size="sm" variant="light" color="primary">
                          {item.planName || t('webStudioBriefs.my.planUnknown')}
                        </Badge>
                        <StudioStatusBadge status={item.status} />
                      </Group>
                      <Text fw={600} size="sm" lineClamp={1}>{item.title || t('webStudio.list.untitled')}</Text>
                      <Text size="sm" lineClamp={3} c={item.hook ? undefined : 'dimmed'}>
                        {item.hook || item.error || t('webStudioBriefs.my.noHook')}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {[
                          item.estSeconds ? t('webStudioBriefs.my.length', { n: Math.round(item.estSeconds) }) : null,
                          t(`webStudio.mode.${item.mode}`),
                          dayjs(item.createdAt).format('HH:mm'),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                    </Stack>
                    <Group gap={6} wrap="wrap">
                      <Button size="xs" leftSection={<IconExternalLink size={14} />} onClick={() => onOpen(item.id)} disabled={busy}>
                        {t('webStudioBriefs.my.open')}
                      </Button>
                      <Button
                        size="xs"
                        variant="light"
                        color="success"
                        leftSection={<IconCheck size={14} />}
                        disabled={!canApprove || (act.isPending && !busy)}
                        loading={busy && act.variables?.action === 'approve'}
                        onClick={() => act.mutate({ item, action: 'approve' })}
                      >
                        {t('webStudioBriefs.my.approve')}
                      </Button>
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconRefresh size={14} />}
                        disabled={item.status !== 'draft' || (act.isPending && !busy)}
                        loading={busy && act.variables?.action === 'rewrite'}
                        onClick={() => {
                          void askConfirm(t('webStudioBriefs.my.rewriteConfirm')).then((ok) => ok && act.mutate({ item, action: 'rewrite' }));
                        }}
                      >
                        {t('webStudioBriefs.my.rewrite')}
                      </Button>
                      <Button
                        size="xs"
                        variant="subtle"
                        color="neutral"
                        leftSection={<IconPlayerSkipForward size={14} />}
                        disabled={act.isPending && !busy}
                        loading={busy && act.variables?.action === 'skip'}
                        onClick={() => {
                          void askConfirm(t('webStudioBriefs.my.skipConfirm')).then((ok) => ok && act.mutate({ item, action: 'skip' }));
                        }}
                      >
                        {t('webStudioBriefs.my.skip')}
                      </Button>
                    </Group>
                  </Stack>
                </Card>
              );
            })}
          </SimpleGrid>
        )}
      </Stack>
    </Card>
  );
}
