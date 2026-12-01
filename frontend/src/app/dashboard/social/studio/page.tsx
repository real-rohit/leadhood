'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Center, Group, Loader, Paper, Stack, Tabs, Text, Title, Tooltip } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconBolt, IconBook2, IconListNumbers, IconMicrophone, IconUserCircle, IconMovie, IconSettings, IconSunrise, IconVideo } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { getSocket } from '@/utils/socket';
import {
  STUDIO_SOCKET_EVENT,
  type StudioConfig,
  type StudioProject,
  type StudioProjectUpdatedEvent,
  videoStudioService,
} from '@/services/video-studio.service';
import { NewProjectDialog } from '@/components/social/studio/NewProjectDialog';
import { StudioNotEnabled } from '@/components/social/studio/StudioNotEnabled';
import { StudioProjectList } from '@/components/social/studio/StudioProjectList';
import { StudioSettingsCard } from '@/components/social/studio/StudioSettingsCard';
import { StudioFlowCard } from '@/components/social/studio/StudioFlowCard';
import { MyVoicePanel } from '@/components/social/studio/voice/MyVoicePanel';
import { MyAvatarsPanel } from '@/components/social/studio/avatar/MyAvatarsPanel';
import { STUDIO_CONFIG_KEY, STUDIO_PROJECTS_KEY } from '@/components/social/studio/StudioShell';
import { BriefPlansPanel } from '@/components/social/studio/briefs/BriefPlansPanel';
import { MorningBriefPanel } from '@/components/social/studio/briefs/MorningBriefPanel';
import { EditMyVideoCard } from '@/components/social/studio/translate/EditMyVideoCard';
import { useAuthStore } from '@/store/auth.store';
import { StudioStartBox } from '@/components/social/studio/start/StudioStartBox';
import { SkillsPanel } from '@/components/social/studio/library/SkillsPanel';
import { ReferencesPanel } from '@/components/social/studio/library/ReferencesPanel';
import { LibraryLimitsCard } from '@/components/social/studio/library/LibraryLimitsCard';
import { BrandWordsCard } from '@/components/social/studio/trust/BrandWordsCard';
import { recreateInNewStudio } from '@/components/social/studio/agent/recreate';
import { useStudioAgentProjectIds } from '@/components/social/studio/agent/usePersona';

type StudioTab = 'videos' | 'skills' | 'references' | 'briefs' | 'voice' | 'avatars' | 'settings';
const TABS: StudioTab[] = ['videos', 'skills', 'references', 'briefs', 'voice', 'avatars', 'settings'];

/**
 * Social Media → AI + Human Video Studio: the org's Studio videos, "New video", "My voices" (the
 * member's cloned narration voices for faceless videos), "My avatars" (saved presenters for avatar
 * videos) and the Studio settings. Off for every org until a Leadhood Super Admin turns the module on.
 */
export default function StudioListPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<StudioTab>('videos');
  const [newOpen, setNewOpen] = useState(false);
  const [newBriefPlan, setNewBriefPlan] = useState(false);
  const userId = useAuthStore((s) => s.userProfile?.id ?? null);
  const agentIds = useStudioAgentProjectIds();

  const configQuery = useQuery({
    queryKey: STUDIO_CONFIG_KEY,
    queryFn: () => videoStudioService.config(),
    retry: false,
    staleTime: 60_000,
  });
  const config = configQuery.data;
  const enabled = config?.enabled === true;

  const projectsQuery = useQuery({
    queryKey: STUDIO_PROJECTS_KEY,
    queryFn: () => videoStudioService.listProjects(),
    enabled,
    retry: false,
  });

  // Deep links: ?new=1 opens "New video" (the Videos tab's "Record yourself" card), ?tab=settings, ?tab=voice, ?tab=avatars.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('tab') as StudioTab | null;
    if (wanted && TABS.includes(wanted)) setTab(wanted);
    if (params.get('new') === '1') setNewOpen(true);
  }, []);

  // The tab row scrolls sideways on a phone: keep the open tab in view.
  useEffect(() => {
    document.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  // Live status chips while the AI edits or renders.
  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (event: StudioProjectUpdatedEvent) => {
      if (!event?.projectId) return;
      queryClient.setQueryData<StudioProject[]>(STUDIO_PROJECTS_KEY, (old) =>
        old?.map((p) =>
          p.id === event.projectId
            ? {
                ...p,
                status: event.status ?? p.status,
                step: event.step ?? null,
                progress: typeof event.progress === 'number' ? event.progress : p.progress,
                error: event.error ?? null,
              }
            : p,
        ),
      );
      if (event.status !== 'processing' && event.status !== 'rendering') {
        void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      }
    };
    socket.on(STUDIO_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_SOCKET_EVENT, onUpdated);
    };
  }, [enabled, queryClient]);

  const remove = useMutation({
    mutationFn: (project: StudioProject) => videoStudioService.deleteProject(project.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      notifications.show({ color: 'success', message: t('webStudio.list.deleted') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const recreate = useMutation({
    mutationFn: (project: StudioProject) => recreateInNewStudio(project),
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      router.push(`/dashboard/social/studio/${id}`);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  if (configQuery.isLoading) {
    return (
      <Center mih={320}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (configQuery.isError) {
    return (
      <Box p="md">
        <Alert color="danger" title={t('webStudio.error.loadTitle')}>
          <Stack gap="xs" align="flex-start">
            <Text size="sm">{(configQuery.error as Error)?.message || t('webStudio.error.loadBody')}</Text>
            <Button size="xs" variant="light" onClick={() => configQuery.refetch()}>{t('webStudio.action.retry')}</Button>
          </Stack>
        </Alert>
      </Box>
    );
  }
  if (!config || !enabled) return <StudioNotEnabled />;

  const open = (project: Pick<StudioProject, 'id'>) => router.push(`/dashboard/social/studio/${project.id}`);

  return (
    <Box p="md">
      <Stack gap="md">
        <Stack gap={6}>
          <Group>
            <Button
              component={Link}
              href="/dashboard/social?tab=videos"
              variant="subtle"
              color="neutral"
              size="xs"
              leftSection={<IconArrowLeft size={14} />}
            >
              {t('webStudio.page.back')}
            </Button>
          </Group>
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Box style={{ minWidth: 0, flex: 1 }} miw={240}>
              <Group gap="xs" wrap="wrap">
                <Title order={3}>{t('webStudio.page.title')}</Title>
                {config.dryRun && (
                  <Tooltip label={t('webStudio.dryRun.note')} multiline w={260} withArrow>
                    <Badge color="warning" variant="light">{t('webStudio.dryRun.badge')}</Badge>
                  </Tooltip>
                )}
              </Group>
              <Text size="sm" c="dimmed" maw={720}>{t('webStudio.page.subtitle')}</Text>
            </Box>
          </Group>
        </Stack>

        <Tabs value={tab} onChange={(v) => setTab((v as StudioTab) || 'videos')} keepMounted={false}>
          <Tabs.List style={{ flexWrap: 'nowrap', overflowX: 'auto', overflowY: 'hidden', scrollbarWidth: 'none' }}>
            <Tabs.Tab value="videos" leftSection={<IconMovie size={15} />}>{t('webStudio.page.tabVideos')}</Tabs.Tab>
            <Tabs.Tab value="skills" leftSection={<IconBook2 size={15} />}>{t('webStudioSkills.tab.skills')}</Tabs.Tab>
            <Tabs.Tab value="references" leftSection={<IconVideo size={15} />}>{t('webStudioSkills.tab.references')}</Tabs.Tab>
            <Tabs.Tab value="briefs" leftSection={<IconSunrise size={15} />}>{t('webStudioBriefs.tab')}</Tabs.Tab>
            <Tabs.Tab value="voice" leftSection={<IconMicrophone size={15} />}>{t('webStudio.page.tabVoice')}</Tabs.Tab>
            <Tabs.Tab value="avatars" leftSection={<IconUserCircle size={15} />}>{t('webStudio.page.tabAvatars')}</Tabs.Tab>
            <Tabs.Tab value="settings" leftSection={<IconSettings size={15} />}>{t('webStudio.page.tabSettings')}</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="videos" pt="md">
            <Paper withBorder radius="md" p="md" mb="md" maw={1080} data-testid="studio-wizard-entry">
              <Group justify="space-between" wrap="wrap" gap="sm">
                <Box style={{ flex: 1, minWidth: 220 }}>
                  <Text fw={700}>{t('webStudioWizard.startWizard')}</Text>
                  <Text size="sm" c="dimmed">{t('webStudioWizard.startWizardHelp')}</Text>
                </Box>
                <Group gap="xs">
                  <Button component={Link} href="/dashboard/social/studio/auto" variant="light" leftSection={<IconBolt size={16} />} data-testid="studio-auto-edit-start">
                    {t('webStudioAutoEdit.listButton')}
                  </Button>
                  <Button component={Link} href="/dashboard/social/studio/new" leftSection={<IconListNumbers size={16} />} data-testid="studio-wizard-start">
                    {t('webStudioWizard.startWizard')}
                  </Button>
                </Group>
              </Group>
            </Paper>
            <Box mb="lg" maw={1080}>
              <StudioStartBox
                config={config}
                onCreated={(project) => {
                  void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
                  open(project);
                }}
                onAllOptions={() => setNewOpen(true)}
                showStarters={!projectsQuery.isLoading && !(projectsQuery.data ?? []).length}
              />
            </Box>
            <Box mb="md">
              <EditMyVideoCard
                onOpen={(projectId) => {
                  void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
                  router.push(`/dashboard/social/studio/${projectId}`);
                }}
              />
            </Box>
            <Box mb="md">
              <MorningBriefPanel
                onOpen={(projectId) => router.push(`/dashboard/social/studio/${projectId}`)}
                onSetup={() => {
                  setNewBriefPlan(true);
                  setTab('briefs');
                }}
              />
            </Box>
            {projectsQuery.isError ? (
              <Alert color="danger" title={t('webStudio.error.loadTitle')}>
                <Stack gap="xs" align="flex-start">
                  <Text size="sm">{(projectsQuery.error as Error)?.message || t('webStudio.error.loadBody')}</Text>
                  <Button size="xs" variant="light" onClick={() => projectsQuery.refetch()}>{t('webStudio.action.retry')}</Button>
                </Stack>
              </Alert>
            ) : !projectsQuery.isLoading && !(projectsQuery.data ?? []).length ? null : (
              <StudioProjectList
                projects={projectsQuery.data ?? []}
                loading={projectsQuery.isLoading}
                onOpen={open}
                onNew={() => router.push('/dashboard/social/studio/new')}
                deletingId={remove.isPending ? remove.variables?.id : null}
                onRecreate={(project) => recreate.mutate(project)}
                recreatingId={recreate.isPending ? recreate.variables?.id : null}
                agentIds={agentIds}
                onDelete={(project) => {
                  void askConfirm(t('webStudio.list.deleteConfirm', { title: project.title || t('webStudio.list.untitled') }), { danger: true }).then(
                    (ok) => ok && remove.mutate(project),
                  );
                }}
              />
            )}
          </Tabs.Panel>

          <Tabs.Panel value="skills" pt="md">
            <SkillsPanel />
          </Tabs.Panel>

          <Tabs.Panel value="references" pt="md">
            <ReferencesPanel />
          </Tabs.Panel>

          <Tabs.Panel value="briefs" pt="md">
            <BriefPlansPanel
              config={config}
              userId={userId}
              startNew={newBriefPlan}
              onStartNewHandled={() => setNewBriefPlan(false)}
            />
          </Tabs.Panel>

          <Tabs.Panel value="voice" pt="md">
            <MyVoicePanel config={config} />
          </Tabs.Panel>

          <Tabs.Panel value="avatars" pt="md">
            <MyAvatarsPanel />
          </Tabs.Panel>

          <Tabs.Panel value="settings" pt="md">
            <Box maw={920}>
              <StudioFlowCard
                config={config}
                onSaved={(settings) =>
                  queryClient.setQueryData<StudioConfig>(STUDIO_CONFIG_KEY, (old) => (old ? { ...old, settings } : old))
                }
              />
              <Box h="md" />
              <LibraryLimitsCard canEdit={config.canEditSettings} />
              <Box h="md" />
              {config.studioV2 && (
                <>
                  <BrandWordsCard />
                  <Box h="md" />
                </>
              )}
              <StudioSettingsCard
                config={config}
                onSaved={(settings) =>
                  queryClient.setQueryData<StudioConfig>(STUDIO_CONFIG_KEY, (old) => (old ? { ...old, settings } : old))
                }
              />
            </Box>
          </Tabs.Panel>
        </Tabs>
      </Stack>

      <NewProjectDialog
        opened={newOpen}
        onClose={() => setNewOpen(false)}
        config={config}
        onCreated={(project) => {
          setNewOpen(false);
          void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
          open(project);
        }}
      />
    </Box>
  );
}
