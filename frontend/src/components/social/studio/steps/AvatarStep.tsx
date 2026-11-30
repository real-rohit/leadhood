'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Center, Group, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowRight, IconCheck, IconCoin } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  ApiSpeechProvider,
  apiUploadTake,
  fetchAvatarOptions,
  type SpeechCostConfirm,
} from '@/components/video-studio/avatar/api';
import type { AvatarStudioProps } from '@/components/video-studio/avatar/AvatarStudio';
import type { AvatarChoice, SavedAvatarOption } from '@/components/video-studio/avatar/AvatarPicker';
import { useAuthStore } from '@/store/auth.store';
import {
  STUDIO_AVATARS_KEY,
  avatarPhotoMime,
  clampLandmarks,
  initialAvatarPick,
  projectAvatarBody,
  splitAvatars,
} from '../avatar/avatar.util';
import { useSavedAvatarChoices } from '../avatar/useSavedAvatarChoices';
import type { TimelineV1 as AvatarTimeline } from '@/components/video-studio/avatar/core/timeline';
import { videoStudioService, type StudioAvatarTakeWord, type StudioProjectDetail } from '@/services/video-studio.service';
import { STUDIO_AVATAR_OPTIONS_KEY } from '../NewProjectDialog';

import { PresenterClipPanel } from './PresenterClipPanel';

function StudioLoading() {
  return (
    <Center mih={240}>
      <Loader size="sm" />
    </Center>
  );
}

// Canvas, WebAudio and (for VRM) three.js: browser only, loaded when the step opens.
const AvatarStudio = dynamic<AvatarStudioProps>(
  () => import('@/components/video-studio/avatar/AvatarStudio').then((m) => m.AvatarStudio),
  { ssr: false, loading: StudioLoading },
);

/** The clip's take key, length and word timings from the avatar studio's Timeline v1. */
export function avatarTakeFromTimeline(
  timeline: Pick<AvatarTimeline, 'aroll' | 'captions'>,
): { takeKey: string; durationMs: number; words: StudioAvatarTakeWord[] } | null {
  const clip = timeline.aroll?.[0];
  if (!clip?.takeKey) return null;
  const durationMs = Math.max(0, Math.round((clip.srcOutMs ?? 0) - (clip.srcInMs ?? 0)));
  const words = (timeline.captions?.words ?? []).map((w) => ({
    text: w.text,
    startMs: Math.round(w.startMs),
    endMs: Math.round(w.endMs),
  }));
  return { takeKey: clip.takeKey, durationMs, words };
}

/**
 * Avatar step: a presenter speaks the approved script (the avatar studio records the clip in the
 * browser and uploads it), then the clip is saved as the video's take. The avatar studio's own
 * timeline is not kept: the AI edit builds the timeline (B-roll, captions, music) around the clip.
 */
export function AvatarStep({
  detail,
  onChanged,
  onContinue,
}: {
  detail: StudioProjectDetail;
  onChanged: () => void;
  onContinue?: () => void;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const { project, takes } = detail;
  // A paid (ElevenLabs) voice: the server asks to confirm its cost first; the modal answers.
  const [costAsk, setCostAsk] = useState<(SpeechCostConfirm & { resolve: (ok: boolean) => void }) | null>(null);
  const answerCost = (ok: boolean) => {
    costAsk?.resolve(ok);
    setCostAsk(null);
  };
  // Leaving the step with the question open answers "no".
  useEffect(() => () => costAsk?.resolve(false), [costAsk]);
  const speech = useMemo(
    () =>
      new ApiSpeechProvider(
        (c) =>
          new Promise<boolean>((resolve) => {
            setCostAsk((prev) => {
              prev?.resolve(false);
              return { ...c, resolve };
            });
          }),
      ),
    [],
  );
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const sendingRef = useRef<string | null>(null);

  const optionsQuery = useQuery({
    queryKey: STUDIO_AVATAR_OPTIONS_KEY,
    queryFn: () => fetchAvatarOptions(),
    retry: false,
    staleTime: 5 * 60_000,
  });

  // ---- saved avatars: the picker list, the avatar this video opens with, saving a new one ----
  const queryClient = useQueryClient();
  const myId = useAuthStore((s) => s.userProfile?.id ?? null);
  const savedQuery = useQuery({
    queryKey: STUDIO_AVATARS_KEY,
    queryFn: () => videoStudioService.listAvatars(),
    enabled: optionsQuery.data?.enabled === true,
    retry: false,
    staleTime: 60_000,
  });
  const savedList = useMemo(() => savedQuery.data ?? [], [savedQuery.data]);
  const { choices, failed } = useSavedAvatarChoices(savedList);
  const pickerSaved: SavedAvatarOption[] = useMemo(() => {
    const { mine, team } = splitAvatars(savedList, myId);
    return [
      ...mine.filter((a) => a.ready).map((a) => ({ id: a.id, name: a.name, isDefault: a.isDefault, choice: choices[a.id] })),
      ...team.map((a) => ({ id: a.id, name: a.name, isDefault: a.isDefault, owner: a.userName, choice: choices[a.id] })),
    ];
  }, [savedList, myId, choices]);
  const startPick = useMemo(() => initialAvatarPick(project.avatar, savedList, myId), [project.avatar, savedList, myId]);
  const initialChoice: AvatarChoice | null =
    startPick.kind === 'stock'
      ? { kind: 'stock', id: startPick.stockId }
      : (choices[startPick.avatar.id] ?? (failed[startPick.avatar.id] ? { kind: 'stock', id: 'aarav' } : null));
  const setAvatar = useMutation({
    mutationFn: (c: AvatarChoice) => {
      const body = projectAvatarBody({ savedId: c.savedId, stockId: c.kind === 'stock' ? c.id : null });
      return body ? videoStudioService.setProjectAvatar(project.id, body) : Promise.resolve(null);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const saveAvatar = async (c: AvatarChoice, name: string, consent: boolean, consentId?: string): Promise<string> => {
    let created;
    if (c.kind === 'stock') {
      created = await videoStudioService.createAvatar({ name, kind: 'stock', stockId: c.id });
    } else {
      const blob = await fetch(c.kind === 'photo' ? c.src : c.url).then((r) => r.blob());
      const first = await videoStudioService.createAvatar(
        c.kind === 'photo'
          ? { name, kind: 'photo', landmarks: clampLandmarks(c.landmarks), consent, consentId }
          : { name, kind: 'vrm', consent, consentId },
      );
      // The server reads the real type from the bytes; this is only its fallback.
      const mime = c.kind === 'photo' ? (avatarPhotoMime({ name: 'photo', type: blob.type }) ?? 'image/jpeg') : 'model/gltf-binary';
      try {
        created = await videoStudioService.uploadAvatarFile(first.id, blob, mime);
      } catch (e) {
        // No half-saved avatar ("File missing") is left behind.
        void videoStudioService.deleteAvatar(first.id).catch(() => undefined);
        throw e;
      }
    }
    notifications.show({ color: 'success', message: t('webStudioVoice.avatar.avatarSaved') });
    void queryClient.invalidateQueries({ queryKey: STUDIO_AVATARS_KEY });
    setAvatar.mutate({ ...c, savedId: created.id });
    return created.id;
  };

  const script = useMemo(
    () => (project.script?.lines ?? []).map((l) => l.text.trim()).filter(Boolean).join(' '),
    [project.script],
  );
  const avatarTake = takes.find((take) => take.device === 'avatar') ?? null;
  const takeSeconds = avatarTake?.durationSec ? Math.round(Number(avatarTake.durationSec)) : null;
  const busy = project.status === 'processing' || project.status === 'rendering';

  const register = useMutation({
    mutationFn: (timeline: AvatarTimeline) => {
      const take = avatarTakeFromTimeline(timeline);
      if (!take) throw new Error(t('webStudioVoice.avatar.noClip'));
      return videoStudioService.registerAvatarTake(project.id, take).then(() => take.takeKey);
    },
    onSuccess: (takeKey) => {
      setLastSaved(takeKey);
      notifications.show({ color: 'success', message: t('webStudioVoice.avatar.saved') });
      onChanged();
    },
    onError: (e: Error) => {
      // The same clip may be sent again after a failed save.
      sendingRef.current = null;
      notifications.show({ color: 'danger', title: t('webStudioVoice.avatar.saveFailed'), message: e.message });
    },
  });

  // Wait for the saved avatars (and the file of the one this video opens with) before the studio mounts.
  const waitingForAvatar = optionsQuery.data?.enabled === true && (savedQuery.isLoading || (!savedQuery.isError && !initialChoice));
  if (optionsQuery.isLoading || waitingForAvatar) return <StudioLoading />;
  const options = optionsQuery.data;

  return (
    <Stack gap="md">
      <Modal opened={!!costAsk} onClose={() => answerCost(false)} title={t('webStudioVoice.avatar.costTitle')} centered>
        <Stack gap="sm">
          <Alert color="warning" icon={<IconCoin size={18} />} p="sm">
            {t('webStudioVoice.avatar.costBody', { usd: creditCost(costAsk?.estimateUsd ?? 0) })}
          </Alert>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => answerCost(false)}>{t('webStudio.action.cancel')}</Button>
            <Button onClick={() => answerCost(true)}>
              {t('webStudioVoice.avatar.costConfirm', { usd: creditCost(costAsk?.estimateUsd ?? 0) })}
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Stack gap={2}>
        <Title order={4}>{t('webStudioVoice.avatar.title')}</Title>
        <Text size="sm" c="dimmed">{t('webStudioVoice.avatar.intro')}</Text>
      </Stack>

      {optionsQuery.isError && (
        <Alert color="danger" p="xs">
          {(optionsQuery.error as Error)?.message || t('webStudioVoice.avatar.loadFailed')}
        </Alert>
      )}
      {options && !options.enabled && <Alert color="warning">{t('webStudioVoice.avatar.off')}</Alert>}
      {!project.script && <Alert color="info" p="xs">{t('webStudioVoice.avatar.needScript')}</Alert>}

      {avatarTake && (
        <Alert color="success" icon={<IconCheck size={16} />} p="sm">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm">
              {takeSeconds !== null
                ? t('webStudioVoice.avatar.clipReady', { n: takeSeconds })
                : t('webStudioVoice.avatar.clipReadyNoLength')}
            </Text>
            {onContinue && (
              <Button size="xs" rightSection={<IconArrowRight size={14} />} disabled={busy} onClick={onContinue}>
                {t('webStudioVoice.avatar.continue')}
              </Button>
            )}
          </Group>
        </Alert>
      )}
      {avatarTake && <Text size="xs" c="dimmed">{t('webStudioVoice.avatar.replaceNote')}</Text>}
      {register.isPending && (
        <Group gap="xs">
          <Loader size="xs" />
          <Text size="sm" c="dimmed">{t('webStudioVoice.avatar.saving')}</Text>
        </Group>
      )}

      {options?.enabled && (
        <PresenterClipPanel
          projectId={project.id}
          hasScript={!!project.script}
          disabled={busy}
          onSaved={onChanged}
        />
      )}
      {options?.enabled && project.script && !busy && (
        <Text size="sm" fw={600}>{t('webStudioVoice.presenter.orBrowser')}</Text>
      )}
      {options?.enabled && project.script && !busy && (
        <AvatarStudio
          // A new clip remounts nothing: the studio keeps the chosen avatar and background.
          key={project.id}
          speech={speech}
          uploadTake={apiUploadTake}
          voices={options.voices}
          defaultScript={script}
          savedAvatars={pickerSaved}
          initialChoice={initialChoice ?? undefined}
          onChoiceChange={(c) => {
            // A photo or model that is not saved yet stays on this device only.
            if (c.savedId || c.kind === 'stock') setAvatar.mutate(c);
          }}
          onSaveAvatar={saveAvatar}
          onTimeline={(timeline) => {
            const take = avatarTakeFromTimeline(timeline);
            // One registration per clip, also while the first one is still being saved.
            if (take && take.takeKey !== lastSaved && take.takeKey !== sendingRef.current) {
              sendingRef.current = take.takeKey;
              register.mutate(timeline);
            }
          }}
        />
      )}
    </Stack>
  );
}
