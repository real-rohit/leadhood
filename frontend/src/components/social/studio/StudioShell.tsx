'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Progress,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCheck, IconPencil, IconSparkles, IconX } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useT } from '@/i18n/app';
import { getSocket } from '@/utils/socket';
import {
  STUDIO_SOCKET_EVENT,
  studioBuildOf,
  studioProjectPipeline,
  type StudioProjectDetail,
  type StudioProjectUpdatedEvent,
  videoStudioService,
} from '@/services/video-studio.service';
import { RecordStep } from '@/components/social/studio/steps/RecordStep';
import { VoiceStep } from '@/components/social/studio/steps/VoiceStep';
import { AvatarStep } from '@/components/social/studio/steps/AvatarStep';
import { EditStep } from '@/components/social/studio/steps/EditStep';
import { AiEditPanel } from '@/components/social/studio/process/AiEditPanel';
import { PublishPanel } from '@/components/social/studio/process/PublishPanel';
import { StudioScriptStep } from './storyboard/StudioScriptStep';
import { StudioBuildCard, StudioSoundStep } from './build/StudioBuildCard';
import { StudioNotEnabled } from './StudioNotEnabled';
import { KeepEditStart } from './translate/KeepEditStart';
import { TranslatePanel } from './translate/TranslatePanel';
import { StudioModeBadge, StudioStatusBadge, studioStepLabel } from './StudioProjectList';
import { StudioAgentWorkspace } from './agent/StudioAgentWorkspace';
import { DirectorFace } from './agent/DirectorFace';
import { useStudioAgentPersona, useStudioAgentProjectIds } from './agent/usePersona';
import { AskAgentButton } from './agent/AskAgent';
import { FieldAgentAssist } from './agent/FieldAgentAssist';
import { isLegacyStudioProject, recreateInNewStudio, takeStudioStartPrompt } from './agent/recreate';
import agentClasses from './agent/studio-agent.module.css';
import { AiBadge } from './agent/AiBadge';
import { StudioWizard } from './wizard/StudioWizard';
import { StudioCreditsMeter } from './credits/StudioCreditsMeter';
import { loose } from './wizard/StudioErrorCard';
import { savedView, saveView } from './wizard/wizard.util';
import {
  StudioStepper,
  studioWorkspaceStepLabel,
  type StudioWorkspaceStep,
  studioCurrentStep,
  studioReachableSteps,
} from './StudioStepper';

export const STUDIO_CONFIG_KEY = ['video-studio', 'config'] as const;
export const STUDIO_PROJECTS_KEY = ['video-studio', 'projects'] as const;
export const studioProjectKey = (id: string) => ['video-studio', 'project', id] as const;

/**
 * A 403 on a project route while `/config` said enabled: the module was just turned off for this
 * org (`/config` itself never 403s for the flag; it answers `{ enabled: false }`).
 */
export function isStudioOffError(error: unknown): boolean {
  const e = error as { status?: number; response?: { status?: number } } | null;
  return (e?.status ?? e?.response?.status) === 403;
}

/**
 * One Studio video, chat-first: a compact header (title, status, live progress, "Recreate" for old
 * projects) over StudioAgentWorkspace: the director agent's chat is the main column; the side panel shows the
 * script, scenes, preview and the manual steps (the stepper Script → Record / Voice / Avatar → AI
 * edit → Edit → Publish). This shell loads the project, keeps it fresh from the
 * `studio:project:updated` socket event and picks the manual step.
 */
export function StudioShell({ projectId }: { projectId: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const projectKey = useMemo(() => studioProjectKey(projectId), [projectId]);
  const persona = useStudioAgentPersona();
  const agentIds = useStudioAgentProjectIds();

  const configQuery = useQuery({
    queryKey: STUDIO_CONFIG_KEY,
    queryFn: () => videoStudioService.config(),
    retry: false,
    staleTime: 60_000,
  });
  const enabled = configQuery.data?.enabled === true;
  const detailQuery = useQuery({
    queryKey: projectKey,
    queryFn: () => videoStudioService.getProject(projectId),
    enabled,
    retry: false,
    // The socket is the fast path; this slow poll covers a dropped connection while the AI works.
    refetchInterval: (q) => {
      const status = q.state.data?.project.status;
      return status === 'processing' || status === 'rendering' ? 15_000 : false;
    },
  });
  const detail = detailQuery.data;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: projectKey });
    void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
  };

  // Live status: patch the header at once, then reload the full project (takes, assets, timeline).
  useEffect(() => {
    if (!enabled) return;
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (event: StudioProjectUpdatedEvent) => {
      if (!event || event.projectId !== projectId) return;
      queryClient.setQueryData<StudioProjectDetail>(projectKey, (old) =>
        old
          ? {
              ...old,
              project: {
                ...old.project,
                status: event.status ?? old.project.status,
                step: event.step ?? null,
                progress: typeof event.progress === 'number' ? event.progress : old.project.progress,
                error: event.error ?? null,
              },
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: projectKey });
    };
    socket.on(STUDIO_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_SOCKET_EVENT, onUpdated);
    };
  }, [enabled, projectId, projectKey, queryClient]);

  // Open on the step the project is waiting on, and follow it when the project moves forward
  // (script approved → Record, AI edit done → Edit, render started → Publish).
  const current = detail ? studioCurrentStep(detail) : 'script';
  const [active, setActive] = useState<StudioWorkspaceStep | null>(null);
  const lastCurrent = useRef<StudioWorkspaceStep | null>(null);
  useEffect(() => {
    if (!detail) return;
    if (lastCurrent.current !== current) {
      lastCurrent.current = current;
      setActive(current);
    }
  }, [detail, current]);

  // Title: click the pencil, type, Enter.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const rename = useMutation({
    mutationFn: (title: string) => videoStudioService.updateProject(projectId, { title }),
    onSuccess: () => {
      setTitleDraft(null);
      refresh();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const submitTitle = () => {
    const title = (titleDraft ?? '').trim();
    if (!title || title === detail?.project.title) {
      setTitleDraft(null);
      return;
    }
    rename.mutate(title.slice(0, 80));
  };

  // The one-prompt start leaves its text for this project: the chat sends it as the first message.
  const [initialPrompt, setInitialPrompt] = useState<string | null>(null);
  useEffect(() => {
    const p = takeStudioStartPrompt(projectId);
    if (p) setInitialPrompt(p);
  }, [projectId]);
  const dropInitialPrompt = () => setInitialPrompt(null);

  // Step by step (default) or the chat with the AI Employee; remembered per video.
  const [view, setView] = useState<'steps' | 'chat'>('steps');
  useEffect(() => {
    setView(savedView(projectId));
  }, [projectId]);
  // A start from the one-prompt box (or a recreate) opens in the chat, where that prompt is sent.
  useEffect(() => {
    if (initialPrompt) setView('chat');
  }, [initialPrompt]);
  const switchView = (v: 'steps' | 'chat') => {
    setView(v);
    saveView(projectId, v);
  };
  const [chatPrefill, setChatPrefill] = useState<string | null>(null);
  const dropChatPrefill = useCallback(() => setChatPrefill(null), []);
  const askAgent = (prefill?: string) => {
    switchView('chat');
    if (prefill) setChatPrefill(prefill);
  };
  const tk = loose(t);

  // The room left under the header: the chat workspace fills exactly the rest of the desktop
  // window (or the browser tab), so the composer is always on screen.
  const headRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState<number | null>(null);
  const loaded = !!detail;
  useEffect(() => {
    const head = headRef.current;
    if (!head) return;
    const host = head.closest<HTMLElement>('.vq-window__body');
    const measure = () => {
      const total = host ? host.clientHeight : window.innerHeight;
      setAvail(Math.max(360, Math.floor(total - head.getBoundingClientRect().height - 40)));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(head);
    if (host) ro?.observe(host);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [loaded]);

  // Old project → the same video, remade in the chat-first studio.
  const router = useRouter();
  const recreate = useMutation({
    mutationFn: () => recreateInNewStudio(detail!.project),
    onSuccess: (id) => {
      void queryClient.invalidateQueries({ queryKey: STUDIO_PROJECTS_KEY });
      router.push(`/dashboard/social/studio/${id}`);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const back = (
    <Button
      component={Link}
      href="/dashboard/social/studio"
      variant="subtle"
      color="neutral"
      size="xs"
      leftSection={<IconArrowLeft size={14} />}
    >
      {t('webStudio.shell.back')}
    </Button>
  );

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
  const config = configQuery.data;
  if (!config || !config.enabled || isStudioOffError(detailQuery.error)) return <StudioNotEnabled />;

  if (detailQuery.isLoading) {
    return (
      <Center mih={320}>
        <Loader size="sm" />
      </Center>
    );
  }
  if (!detail) {
    return (
      <Box p="md">
        <Stack gap="sm" align="flex-start">
          {back}
          <Alert color="danger" title={t('webStudio.shell.notFoundTitle')}>
            <Stack gap="xs" align="flex-start">
              <Text size="sm">{(detailQuery.error as Error)?.message || t('webStudio.shell.notFoundBody')}</Text>
              <Button size="xs" variant="light" onClick={() => detailQuery.refetch()}>{t('webStudio.action.retry')}</Button>
            </Stack>
          </Alert>
        </Stack>
      </Box>
    );
  }

  const { project } = detail;
  const reachable = studioReachableSteps(detail);
  const step: StudioWorkspaceStep = active && reachable[active] ? active : current;
  const busy = project.status === 'processing' || project.status === 'rendering';
  const mode = project.mode ?? 'on_camera';
  const build = studioBuildOf(project);
  // The second step follows the presenter: record takes, pick the AI voice, the avatar clip, or
  // (no voice) a short note on the sound.
  const pipeline = studioProjectPipeline(project);

  const stepName = studioWorkspaceStepLabel(t, step, mode, build);
  const legacy = isLegacyStudioProject(project, agentIds);
  const firstError = (detail.issues ?? []).find((i) => i.severity === 'error') ?? null;

  const manual = (
    <Stack gap="md">
      <Group gap="xs" wrap="nowrap" align="flex-start" className={agentClasses.manualNote}>
        <DirectorFace state="idle" size={28} hue={persona.hue} accessory={persona.accessory} />
        <Text size="xs" c="dimmed" style={{ flex: 1 }}>{t('webStudioAgent.manual.note', { name: persona.name })}</Text>
      </Group>
      <KeepEditStart detail={detail} onChanged={refresh} />
      <StudioStepper active={step} current={current} reachable={reachable} onChange={setActive} mode={mode} build={build} />
      <Group justify="flex-end">
        <AskAgentButton ask={{ label: stepName, prefill: t('webStudioAgent.prefill.step', { step: stepName }), focus: { type: 'step', id: step, label: stepName } }} />
      </Group>
      <FieldAgentAssist stepKey={step}>
        {step === 'script' && (
          <Stack gap="md">
            <StudioBuildCard detail={detail} config={config} onChanged={refresh} />
            <StudioScriptStep detail={detail} config={config} onChanged={refresh} />
          </Stack>
        )}
        {step === 'record' && pipeline === 'on_camera' && (
          <RecordStep detail={detail} config={config} onChanged={refresh} onContinue={() => setActive('ai_edit')} />
        )}
        {step === 'record' && pipeline === 'faceless' && build.voice === 'ai_voice' && (
          <VoiceStep detail={detail} config={config} onChanged={refresh} onContinue={() => setActive('ai_edit')} />
        )}
        {step === 'record' && pipeline === 'faceless' && build.voice !== 'ai_voice' && (
          <StudioSoundStep build={build} onContinue={() => setActive('ai_edit')} />
        )}
        {step === 'record' && pipeline === 'avatar' && (
          <AvatarStep detail={detail} onChanged={refresh} onContinue={() => setActive('ai_edit')} />
        )}
        {step === 'ai_edit' && <AiEditPanel detail={detail} config={config} onChanged={refresh} onOpenEditor={() => setActive('edit')} />}
        {step === 'edit' && <EditStep detail={detail} config={config} onChanged={refresh} />}
        {step === 'publish' && <PublishPanel detail={detail} onChanged={refresh} onOpenEditor={() => setActive('edit')} />}
      </FieldAgentAssist>
      {(step === 'edit' || step === 'publish') && <TranslatePanel detail={detail} />}
    </Stack>
  );

  return (
    <Box p={{ base: 'xs', sm: 'md' }} pb={{ base: 'xs', sm: 'sm' }} style={avail ? { ['--studio-avail' as string]: `${avail}px` } : undefined}>
      <Stack gap={6} ref={headRef} pb="xs">
        <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
          <Group gap={4} wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
            <Tooltip label={t('webStudio.shell.back')} withArrow>
              <ActionIcon component={Link} href="/dashboard/social/studio" variant="subtle" color="neutral" aria-label={t('webStudio.shell.back')}>
                <IconArrowLeft size={16} />
              </ActionIcon>
            </Tooltip>
            {titleDraft === null ? (
              <Group gap={2} wrap="nowrap" style={{ minWidth: 0 }}>
                <Title order={4} lineClamp={1} style={{ minWidth: 0 }}>
                  {project.title || t('webStudio.list.untitled')}
                </Title>
                <Tooltip label={t('webStudio.shell.rename')} withArrow>
                  <ActionIcon
                    variant="subtle"
                    color="neutral"
                    size="sm"
                    aria-label={t('webStudio.shell.rename')}
                    onClick={() => setTitleDraft(project.title || '')}
                  >
                    <IconPencil size={14} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            ) : (
              <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }} maw={520}>
                <TextInput
                  aria-label={t('webStudio.shell.rename')}
                  size="xs"
                  style={{ flex: 1 }}
                  value={titleDraft}
                  maxLength={80}
                  autoFocus
                  disabled={rename.isPending}
                  onChange={(e) => setTitleDraft(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitTitle();
                    if (e.key === 'Escape') setTitleDraft(null);
                  }}
                />
                <ActionIcon aria-label={t('webStudio.action.save')} loading={rename.isPending} onClick={submitTitle}>
                  <IconCheck size={16} />
                </ActionIcon>
                <ActionIcon
                  variant="subtle"
                  color="neutral"
                  aria-label={t('webStudio.action.cancel')}
                  disabled={rename.isPending}
                  onClick={() => setTitleDraft(null)}
                >
                  <IconX size={16} />
                </ActionIcon>
              </Group>
            )}
          </Group>
          {/* FR-08 credits meter (Video Studio v2 orgs only; it hides itself otherwise). */}
          <StudioCreditsMeter projectId={project.id} />
          <Group gap={4} wrap="nowrap" visibleFrom="xs">
            {config.dryRun && (
              <Tooltip label={t('webStudio.dryRun.note')} multiline w={260} withArrow>
                <Badge color="warning" variant="light">{t('webStudio.dryRun.badge')}</Badge>
              </Tooltip>
            )}
            <StudioStatusBadge status={project.status} mode={project.mode} />
            <StudioModeBadge mode={mode} build={build} />
            <Badge color="neutral" variant="outline">{project.aspect}</Badge>
          </Group>
        </Group>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <SegmentedControl
            size="xs"
            value={view}
            onChange={(v) => switchView(v as 'steps' | 'chat')}
            aria-label={t('webStudioWizard.view.label')}
            data-testid="studio-view-switch"
            data={[
              { value: 'steps', label: t('webStudioWizard.view.steps') },
              {
                value: 'chat',
                label: (
                  <Group gap={4} wrap="nowrap" justify="center">
                    <span>{t('webStudioWizard.view.chat')}</span>
                    <AiBadge />
                  </Group>
                ),
              },
            ]}
          />
          {view === 'steps' && (
            <Button
              size="xs"
              variant="light"
              leftSection={<DirectorFace state="idle" size={18} hue={persona.hue} accessory={persona.accessory} />}
              rightSection={<AiBadge />}
              onClick={() => askAgent()}
              data-testid="studio-ask-agent"
              styles={{ label: { maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' } }}
            >
              {t('webStudioWizard.ask', { name: persona.name })}
            </Button>
          )}
        </Group>
        {busy && (
          <Group gap="xs" wrap="nowrap">
            <Progress value={Math.max(3, Math.min(100, project.progress || 0))} size="sm" animated style={{ flex: 1 }} maw={420} />
            <Text size="xs" c="dimmed" truncate>
              {project.step ? studioStepLabel(t, project.step) : t(`webStudio.status.${project.status}`)} · {Math.round(project.progress || 0)}%
            </Text>
          </Group>
        )}
        {/* In the chat view a problem shows as the same card title the step-by-step view uses
            (one source of truth: the project's issues); the full card with its fixes is a click away. */}
        {view === 'chat' && (firstError || project.status === 'failed') && (
          <Alert color="danger" p="xs" title={firstError ? tk(`webStudioWizard.issue.${firstError.code}.title`) : t('webStudio.shell.failedTitle')} data-testid="studio-shell-error">
            <Group justify="space-between" gap="xs" wrap="wrap">
              <Text size="sm" style={{ flex: 1, minWidth: 200 }}>
                {firstError ? tk(`webStudioWizard.issue.${firstError.code}.what`, { take: t('webStudioWizard.card.thisTake'), size: '', aspect: project.aspect, db: '', lang: '', spoken: '' }) : project.error || t('webStudio.shell.failedBody')}
              </Text>
              <Button size="xs" variant="light" color="danger" onClick={() => switchView('steps')}>
                {t('webStudioWizard.view.steps')}
              </Button>
            </Group>
          </Alert>
        )}
        {legacy && view === 'chat' && (
          <Alert color="series4" variant="light" p="xs" data-testid="studio-legacy-banner">
            <Group justify="space-between" gap="xs" wrap="wrap">
              <Text size="sm" style={{ flex: 1, minWidth: 200 }}>{t('webStudioAgent.legacy.body', { name: persona.name })}</Text>
              <Button size="xs" color="series4" leftSection={<IconSparkles size={14} />} loading={recreate.isPending} onClick={() => recreate.mutate()}>
                {t('webStudioAgent.legacy.recreate')}
              </Button>
            </Group>
          </Alert>
        )}
      </Stack>

      {view === 'steps' ? (
        <StudioWizard
          detail={detail}
          config={config}
          onChanged={refresh}
          onAsk={askAgent}
          askName={persona.name}
          height={avail}
        />
      ) : (
        <StudioAgentWorkspace
          detail={detail}
          manual={manual}
          onOpenManualScript={() => setActive('script')}
          onProjectChanged={refresh}
          initialPrompt={initialPrompt}
          onInitialPromptUsed={dropInitialPrompt}
          prefill={chatPrefill}
          onPrefillUsed={dropChatPrefill}
        />
      )}
    </Box>
  );
}
