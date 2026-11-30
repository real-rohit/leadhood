'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, Modal, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowRight } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  videoStudioService,
  type StudioAsset,
  type StudioConfig,
  type StudioProject,
  type StudioProjectDetail,
  type StudioProjectSettings,
  type StudioTimelineMeta,
  type TimelineV1,
} from '@/services/video-studio.service';
import { videoStudioReviewService } from '@/services/video-studio-review.service';
import { useAuthStore } from '@/store/auth.store';
import { createStudioMediaResolver } from '@/utils/studio-media-resolver';
import { BrollAssetGrid } from '../process/BrollAssetGrid';
import { StudioBackgroundCard } from '../background/StudioBackgroundCard';
import { GenerateWithDialog } from '../process/GenerateWithDialog';
import { StudioDefaultToolSelect } from '../process/StudioDefaultToolSelect';
import { studioCostToConfirm } from '../review/review.utils';
import { CaptionScriptControl, useCaptionScript } from './CaptionScriptControl';
import {
  StudioEditorPort,
  type StudioEditorActions,
  type StudioEditorRegenerateInput,
  type StudioEditorSwapInput,
} from './component-ports';

export { studioCostToConfirm };

/** Quiet time after the last change before the timeline is saved. */
const SAVE_DEBOUNCE_MS = 1200;
const PREVIEW_POLL_MS = 3000;
const PREVIEW_MAX_MS = 10 * 60 * 1000;

type SaveState = 'saved' | 'unsaved' | 'saving' | 'error';

/** Where a finished preview render can be played from, whichever way the server reports it. */
function previewSource(project: StudioProject): { url?: string; key?: string } {
  const loose = project as unknown as Record<string, unknown>;
  const meta = (project.timelineMeta ?? {}) as unknown as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  return {
    url: str(loose.previewUrl) ?? str(meta.previewUrl),
    key: str(loose.previewKey) ?? str(meta.previewKey),
  };
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Edit step: the timeline editor (or its read-only stand-in) on the project's Timeline v1.
 * Changes are saved a moment after the person stops editing; B-roll swap / regenerate and the
 * preview render go through the Studio API. A paid AI clip always shows its cost and asks first.
 */
export function EditStep({
  detail,
  config,
  onChanged,
  onContinue,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  /** Reload the project (timeline, assets or status changed). */
  onChanged: () => void;
  /** Open the next step (Publish). */
  onContinue?: () => void;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const { project } = detail;
  const projectId = project.id;
  const currentUserId = useAuthStore((s) => s.userProfile?.id ?? null);

  const [timeline, setTimeline] = useState<TimelineV1 | null>(project.timeline);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [costAsk, setCostAsk] = useState<{ usd: number; answer: (ok: boolean) => void } | null>(null);
  /** The B-roll slot the "Generate with" picker is open for. */
  const [generateSlot, setGenerateSlot] = useState<string | null>(null);

  const timelineRef = useRef<TimelineV1 | null>(project.timeline);
  const metaRef = useRef<StudioTimelineMeta>(project.timelineMeta ?? { brollAssets: {} });
  const dirtyRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Saves run one after another, never two at once. */
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  /** While a preview renders the server refuses saves, so they wait. */
  const holdSavesRef = useRef(false);
  const serverJsonRef = useRef(JSON.stringify(project.timeline ?? null));
  const mounted = useRef(true);

  const mediaResolver = useMemo(() => createStudioMediaResolver(projectId), [projectId]);
  const captionScript = useCaptionScript(detail);

  useEffect(() => {
    metaRef.current = project.timelineMeta ?? { brollAssets: {} };
  }, [project.timelineMeta]);

  /** Takes the server's timeline as the current one (after a swap, a finished AI clip, a reload). */
  const adopt = useCallback((next: TimelineV1 | null) => {
    serverJsonRef.current = JSON.stringify(next ?? null);
    timelineRef.current = next;
    dirtyRef.current = false;
    setTimeline(next);
    setSaveState('saved');
    setSaveError(null);
  }, []);

  // The project was reloaded (socket update, a clip finished): show the server's timeline unless
  // the person has edits that are not saved yet.
  useEffect(() => {
    const json = JSON.stringify(project.timeline ?? null);
    if (json === serverJsonRef.current) return;
    if (dirtyRef.current || timerRef.current) return;
    adopt(project.timeline);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.timeline, project.updatedAt]);

  /** Sends the latest unsaved timeline. Rejects when the save fails (the edits stay marked unsaved). */
  const flush = useCallback((): Promise<void> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    chainRef.current = chainRef.current
      .catch(() => undefined)
      .then(async () => {
        const next = timelineRef.current;
        if (!dirtyRef.current || !next) return;
        dirtyRef.current = false;
        if (mounted.current) setSaveState('saving');
        try {
          const saved = await videoStudioService.saveTimeline(projectId, next);
          serverJsonRef.current = JSON.stringify(saved.timeline ?? next);
          if (saved.timelineMeta) metaRef.current = saved.timelineMeta;
          if (mounted.current) {
            setSaveError(null);
            setSaveState(dirtyRef.current ? 'unsaved' : 'saved');
          }
        } catch (err) {
          dirtyRef.current = true;
          if (mounted.current) {
            setSaveError((err as Error).message);
            setSaveState('error');
          }
          throw err;
        }
      });
    return chainRef.current;
  }, [projectId]);

  const scheduleSave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (holdSavesRef.current) return; // sent when the preview render ends
      flush().catch(() => undefined); // the status line shows the error and "Save now"
    }, SAVE_DEBOUNCE_MS);
  }, [flush]);

  const onChange = useCallback(
    (next: TimelineV1) => {
      timelineRef.current = next;
      dirtyRef.current = true;
      setTimeline(next);
      setSaveState((s) => (s === 'saving' ? s : 'unsaved'));
      scheduleSave();
    },
    [scheduleSave],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Leaving the step: send what is still waiting.
      if (dirtyRef.current && !holdSavesRef.current) flush().catch(() => undefined);
      else if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [flush]);

  /** Reads the project again and shows its timeline (the server changed it). */
  const reload = useCallback(async (): Promise<TimelineV1 | null> => {
    const fresh = await videoStudioService.getProject(projectId);
    metaRef.current = fresh.project.timelineMeta ?? { brollAssets: {} };
    if (mounted.current && !dirtyRef.current) adopt(fresh.project.timeline);
    onChanged();
    return fresh.project.timeline;
  }, [adopt, onChanged, projectId]);

  const slotOf = useCallback(
    (brollId: string): string => {
      const slotId = metaRef.current.brollAssets?.[brollId]?.slotId;
      if (!slotId) throw new Error(t('webStudioSteps.edit.noSlot'));
      return slotId;
    },
    [t],
  );

  const askCost = useCallback(
    (usd: number) => new Promise<boolean>((resolve) => setCostAsk({ usd, answer: resolve })),
    [],
  );

  const actions = useMemo<StudioEditorActions>(
    () => ({
      save: async (next: TimelineV1) => {
        timelineRef.current = next;
        dirtyRef.current = true;
        setTimeline(next);
        await flush();
      },

      swapBroll: async (brollId: string, input: StudioEditorSwapInput) => {
        const slotId = slotOf(brollId);
        await flush(); // the server works on the timeline it holds
        // Only the fields the editor set are sent.
        const body: StudioEditorSwapInput = { kind: input.kind };
        if (input.productId) body.productId = input.productId;
        if (input.assetId) body.assetId = input.assetId;
        if (input.prompt?.trim()) body.prompt = input.prompt.trim();
        await videoStudioService.swapBroll(projectId, slotId, body);
        const next = await reload();
        notifications.show({ color: 'success', message: t('webStudioSteps.edit.swapped') });
        return next;
      },

      regenerateBroll: async (brollId: string, input: StudioEditorRegenerateInput = {}) => {
        const slotId = slotOf(brollId);
        await flush();
        const body: { prompt?: string; provider?: StudioEditorRegenerateInput['provider']; model?: string } = {};
        if (input.prompt?.trim()) body.prompt = input.prompt.trim();
        if (input.provider) body.provider = input.provider;
        if (input.model) body.model = input.model;

        let asset: StudioAsset;
        try {
          // No cost is confirmed on the first ask: a free clip (showcase, test mode) just runs,
          // a paid one comes back with its price.
          asset = await videoStudioService.regenerateBroll(projectId, slotId, body);
        } catch (err) {
          const usd = studioCostToConfirm(err);
          if (usd === null) throw err;
          const ok = await askCost(usd);
          if (!ok) {
            notifications.show({ message: t('webStudioSteps.edit.costCancelled') });
            return null;
          }
          asset = await videoStudioService.regenerateBroll(projectId, slotId, { ...body, confirmCostUsd: usd });
        }
        notifications.show({ color: 'success', message: t('webStudioSteps.edit.regenStarted') });
        await reload();
        return asset;
      },

      importFlowClip: async (brollId: string, file: File) => {
        const slotId = slotOf(brollId);
        await flush();
        await videoStudioService.importFlowClip(projectId, file, { slotId });
        const next = await reload();
        notifications.show({ color: 'success', message: t('webStudioFlow.import.done') });
        return next;
      },

      renderPreview: async () => {
        await flush();
        holdSavesRef.current = true;
        try {
          await videoStudioService.render(projectId, 'preview');
          onChanged();
          const deadline = Date.now() + PREVIEW_MAX_MS;
          let latest: StudioProject | null = null;
          while (Date.now() < deadline) {
            await wait(PREVIEW_POLL_MS);
            latest = (await videoStudioService.getProject(projectId)).project;
            if (latest.status !== 'rendering') break;
          }
          if (!latest || latest.status === 'rendering') throw new Error(t('webStudioSteps.edit.previewTimeout'));
          if (latest.status === 'failed') throw new Error(latest.error || t('webStudioSteps.edit.previewFailed'));
          const source = previewSource(latest);
          if (source.url) return source.url;
          if (source.key) {
            mediaResolver.invalidate(source.key); // same key, new file
            return await mediaResolver(source.key);
          }
          throw new Error(t('webStudioSteps.edit.previewNoFile'));
        } finally {
          holdSavesRef.current = false;
          onChanged();
          // Edits made while the preview rendered are saved now.
          if (dirtyRef.current && mounted.current) flush().catch(() => undefined);
        }
      },

      // "Swap tool" on a scene opens the same "Generate with" picker as the slot grid below.
      openGenerateWith: (brollId: string) => {
        try {
          setGenerateSlot(slotOf(brollId));
        } catch (err) {
          notifications.show({ color: 'danger', message: (err as Error).message });
        }
      },
    }),
    [askCost, flush, mediaResolver, onChanged, projectId, reload, slotOf, t],
  );

  // ---- "Default tool for B-roll" of this video (a project override of the Studio setting) ----
  const toolsQuery = useQuery({
    queryKey: ['video-studio', 'generate-tools', projectId, 'defaults', project.settings?.broll?.defaultTool ?? null],
    queryFn: () => videoStudioService.generateTools({ projectId }),
    enabled: !!project.timeline && project.status !== 'processing',
    retry: false,
    staleTime: 30_000,
  });
  const saveDefaultTool = useMutation({
    mutationFn: (defaultTool: string) =>
      // Project settings merge key by key on the server: only broll.defaultTool changes.
      videoStudioService.updateProject(projectId, {
        settings: { broll: { defaultTool } } as unknown as StudioProjectSettings,
      }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioTools.default.saved') });
      void toolsQuery.refetch();
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  // Review loop on the editor: comments → Apply comments → new version → Approve → Post.
  const review = useMemo(
    () => ({
      api: videoStudioReviewService,
      projectId,
      skillIds: project.source?.skillIds ?? [],
      currentUserId,
      onPost: onContinue ? () => void goOnRef.current() : undefined,
      onTimelineChanged: () => {
        void reload().catch(() => undefined);
      },
      flush,
    }),
    [currentUserId, flush, onContinue, project.source?.skillIds, projectId, reload],
  );
  const goOnRef = useRef<() => Promise<void>>(async () => undefined);

  const answerCost = (ok: boolean) => {
    costAsk?.answer(ok);
    setCostAsk(null);
  };

  const goOn = async () => {
    try {
      await flush();
      onContinue?.();
    } catch {
      // The status line already shows why the save failed.
    }
  };
  useEffect(() => {
    goOnRef.current = goOn;
  });

  if (project.status === 'processing') {
    return <Alert color="primary">{t('webStudioSteps.edit.busy')}</Alert>;
  }
  if (!timeline) {
    return <Alert color="primary">{t('webStudioSteps.edit.noTimeline')}</Alert>;
  }

  const costText = creditCost(costAsk?.usd ?? 0);

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Title order={4}>{t('webStudioSteps.edit.title')}</Title>
        <Group gap="xs">
          {saveState === 'error' ? (
            <>
              <Text size="xs" c="danger">
                {t('webStudioSteps.edit.saveFailed', { error: saveError ?? '' })}
              </Text>
              <Button size="compact-xs" variant="light" onClick={() => flush().catch(() => undefined)}>
                {t('webStudioSteps.edit.saveNow')}
              </Button>
            </>
          ) : (
            <Badge variant="light" color={saveState === 'saved' ? 'success' : 'gray'}>
              {saveState === 'saved'
                ? t('webStudioSteps.edit.saved')
                : saveState === 'saving'
                  ? t('webStudioSteps.edit.saving')
                  : t('webStudioSteps.edit.unsaved')}
            </Badge>
          )}
        </Group>
      </Group>

      {config.dryRun && (
        <Text size="xs" c="dimmed">
          {t('webStudioSteps.edit.dryRun')}
        </Text>
      )}

      {project.timelineMeta?.musicMissing && (
        <Alert color="warning" variant="light">
          {t('webStudioSteps.edit.musicMissing')}
        </Alert>
      )}

      <StudioEditorPort
        timeline={timeline}
        onChange={onChange}
        mediaResolver={mediaResolver}
        actions={actions}
        assets={detail.assets}
        review={review}
        captionDisplay={captionScript.applies ? captionScript.display : undefined}
        captionsExtra={
          captionScript.applies ? (
            <CaptionScriptControl
              detail={detail}
              script={captionScript.script}
              loading={captionScript.loading}
              onChanged={onChanged}
            />
          ) : undefined
        }
      />

      {/* Only a video with a person in it has a background to change (not a voice-only video). */}
      {project.mode !== 'faceless' && (
        <StudioBackgroundCard projectId={projectId} beforeRun={flush} onDone={() => void reload().catch(() => undefined)} />
      )}

      <Card withBorder radius="md" p="md">
        <Stack gap="sm">
          <Stack gap={2}>
            <Text fw={600}>{t('webStudioTools.slots.title')}</Text>
            <Text size="xs" c="dimmed">
              {t('webStudioTools.slots.help')}
            </Text>
          </Stack>
          <StudioDefaultToolSelect
            tools={toolsQuery.data?.tools ?? []}
            value={saveDefaultTool.isPending ? saveDefaultTool.variables : toolsQuery.data?.defaultTool}
            description={t('webStudioTools.default.projectHelp')}
            loading={toolsQuery.isLoading}
            disabled={saveDefaultTool.isPending}
            error={toolsQuery.isError ? t('webStudioTools.default.loadFailed') : undefined}
            onChange={(toolId) => toolId !== toolsQuery.data?.defaultTool && saveDefaultTool.mutate(toolId)}
          />
          <BrollAssetGrid assets={detail.assets} config={config} onGenerateWith={setGenerateSlot} descriptions={Object.fromEntries(((detail.project.script as { brollSlots?: { id: string; description?: string }[] } | null)?.brollSlots ?? []).map((s) => [s.id, s.description ?? '']))} />
        </Stack>
      </Card>

      <GenerateWithDialog
        projectId={projectId}
        slotId={generateSlot}
        assets={detail.assets}
        onClose={() => setGenerateSlot(null)}
        beforeRun={flush}
        onDone={reload}
      />

      {onContinue && (
        <Group justify="flex-end">
          <Button rightSection={<IconArrowRight size={16} />} loading={saveState === 'saving'} onClick={goOn}>
            {t('webStudioSteps.edit.continue')}
          </Button>
        </Group>
      )}

      <Modal
        opened={!!costAsk}
        onClose={() => answerCost(false)}
        title={t('webStudioSteps.edit.costTitle')}
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">{t('webStudioSteps.edit.costBody', { cost: costText })}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => answerCost(false)}>
              {t('webStudioSteps.cancel')}
            </Button>
            <Button onClick={() => answerCost(true)}>{t('webStudioSteps.edit.costConfirm', { cost: costText })}</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
