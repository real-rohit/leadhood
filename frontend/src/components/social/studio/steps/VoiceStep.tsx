'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Radio,
  ScrollArea,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowRight, IconMicrophone, IconPlayerPlay, IconPlayerStop } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { modelName, providerName } from '../studio-tiers';
import { useCreditText } from '@/utils/ai-credits-rate';
import { useAuthStore } from '@/store/auth.store';
import {
  videoStudioService,
  type StudioConfig,
  type StudioProjectDetail,
  type StudioProjectVoiceInput,
  type StudioTtsProviderId,
  type StudioTtsVoice,
} from '@/services/video-studio.service';

import {
  STUDIO_VOICE_DEFAULTS,
  STUDIO_VOICES_KEY,
  scriptCharacters,
  sortTtsVoices,
  ttsEstimateUsd,
} from '../voice/voice.util';

/**
 * Voice step of a faceless video: pick the narration voice (my default clone first, my other clones, then the team's
 * clones and the stock voices), tune speed / stability / similarity and see what the narration
 * will cost. The AI edit then speaks the script with this voice (its first step, "narrate").
 */
export function VoiceStep({
  detail,
  config,
  onChanged,
  onContinue,
  autoPick,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
  onContinue?: () => void;
  /** No voice saved yet: save the suggested one by itself (the AI picks, the person can change it). */
  autoPick?: boolean;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const myId = useAuthStore((s) => s.userProfile?.id ?? null);
  const { project } = detail;
  const faceless = config.settings.faceless;
  const saved = project.voice;
  const provider: StudioTtsProviderId = saved?.provider ?? faceless?.ttsProvider ?? 'gemini';
  const providerInfo = (config.ttsProviders ?? []).find((p) => p.id === provider) ?? null;

  const voicesQuery = useQuery({
    queryKey: ['video-studio', 'tts-voices', provider],
    queryFn: () => videoStudioService.ttsVoices(provider),
    retry: false,
    staleTime: 60_000,
  });
  const memberVoicesQuery = useQuery({
    queryKey: STUDIO_VOICES_KEY,
    queryFn: () => videoStudioService.listVoices(),
    retry: false,
    staleTime: 30_000,
  });
  const myVoiceIds = useMemo(
    () =>
      new Set(
        (memberVoicesQuery.data ?? [])
          .filter((v) => v.userId === myId && v.status === 'ready')
          .map((v) => v.id),
      ),
    [memberVoicesQuery.data, myId],
  );
  const voices = useMemo(() => sortTtsVoices(voicesQuery.data ?? [], myVoiceIds), [voicesQuery.data, myVoiceIds]);
  const hasMyClone = voices.some((v) => v.studioVoiceId && myVoiceIds.has(v.studioVoiceId));

  // ---- the form, from the saved voice (or the org defaults) ----
  const initial = useMemo(
    () => ({
      voiceId: saved?.voiceId ?? null,
      model: saved?.model ?? faceless?.ttsModel ?? providerInfo?.models[0]?.id ?? '',
      stability: saved?.stability ?? STUDIO_VOICE_DEFAULTS.stability,
      similarity: saved?.similarity ?? STUDIO_VOICE_DEFAULTS.similarity,
      speed: saved?.speed ?? STUDIO_VOICE_DEFAULTS.speed,
    }),
    [saved, faceless?.ttsModel, providerInfo],
  );
  const [form, setForm] = useState(initial);
  useEffect(() => setForm(initial), [initial]);

  // No voice picked yet: suggest the one the server would use (my clone when preferred, else the stock default).
  const suggested = useMemo(() => {
    if (faceless?.preferClonedVoice) {
      const mine = voices.find((v) => v.studioVoiceId && myVoiceIds.has(v.studioVoiceId));
      if (mine) return mine.id;
    }
    return voices.find((v) => v.id === faceless?.stockVoiceId)?.id ?? voices.find((v) => v.kind === 'stock')?.id ?? null;
  }, [voices, myVoiceIds, faceless?.preferClonedVoice, faceless?.stockVoiceId]);
  const voiceId = form.voiceId ?? suggested;
  const picked = voices.find((v) => v.id === voiceId) ?? null;

  const dirty =
    !saved ||
    saved.voiceId !== voiceId ||
    (saved.model ?? '') !== form.model ||
    (saved.stability ?? STUDIO_VOICE_DEFAULTS.stability) !== form.stability ||
    (saved.similarity ?? STUDIO_VOICE_DEFAULTS.similarity) !== form.similarity ||
    (saved.speed ?? STUDIO_VOICE_DEFAULTS.speed) !== form.speed;

  // ---- cost: the server's estimate when it has one, else characters × model price ----
  const chars = scriptCharacters(project.script);
  const model = providerInfo?.models.find((m) => m.id === form.model) ?? null;
  const estimateQuery = useQuery({
    queryKey: ['video-studio', 'estimate', project.id, project.status, 'voice', saved?.voiceId ?? null],
    queryFn: () => videoStudioService.estimate(project.id),
    retry: false,
    staleTime: 30_000,
  });
  const serverTts = estimateQuery.data?.ttsUsd;
  const localTts = ttsEstimateUsd(chars, model?.usdPer1kChars);
  const ttsUsd = typeof serverTts === 'number' && !dirty ? serverTts : localTts;

  const save = useMutation({
    mutationFn: () => {
      if (!voiceId) throw new Error(t('webStudioVoice.step.pickFirst'));
      const input: StudioProjectVoiceInput = {
        voiceId,
        provider,
        ...(form.model ? { model: form.model } : {}),
        studioVoiceId: picked?.studioVoiceId ?? null,
        stability: form.stability,
        similarity: form.similarity,
        speed: form.speed,
      };
      return videoStudioService.setProjectVoice(project.id, input);
    },
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioVoice.step.saved') });
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const autoSaved = useRef(false);
  useEffect(() => {
    if (!autoPick || saved || !suggested || autoSaved.current || save.isPending) return;
    autoSaved.current = true;
    save.mutate();
  }, [autoPick, saved, suggested, save]);

  // ---- preview of a voice (the provider's own sample) ----
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const samples = useRef(new Map<string, string>());
  useEffect(() => () => audioRef.current?.pause(), []);
  const togglePreview = async (voice: StudioTtsVoice) => {
    audioRef.current?.pause();
    if (playingId === voice.id) {
      setPlayingId(null);
      return;
    }
    setPlayingId(null);
    // Stock voices without a sample of their own (Gemini): the server makes one once.
    let url = voice.previewUrl || samples.current.get(voice.id) || null;
    if (!url && voice.kind !== 'cloned') {
      setLoadingId(voice.id);
      try {
        url = (await videoStudioService.ttsVoiceSample(provider, voice.id)).url;
        samples.current.set(voice.id, url);
      } catch (e) {
        notifications.show({ color: 'warning', message: e instanceof Error ? e.message : t('webStudioVoice.step.sampleFailed') });
      } finally {
        setLoadingId(null);
      }
    }
    if (!url) return;
    const audio = new Audio(url);
    audioRef.current = audio;
    audio.onended = () => setPlayingId(null);
    audio.play().then(
      () => setPlayingId(voice.id),
      () => setPlayingId(null),
    );
  };

  const busy = project.status === 'processing' || project.status === 'rendering';
  const narrationSec = saved?.narrationMs ? Math.round(saved.narrationMs / 1000) : null;

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Title order={4}>{t('webStudioVoice.step.title')}</Title>
        <Text size="sm" c="dimmed">{t('webStudioVoice.step.intro')}</Text>
      </Stack>

      {!faceless?.enabled && <Alert color="warning" p="xs">{t('webStudioVoice.step.facelessOff')}</Alert>}
      {providerInfo && !providerInfo.available && !config.dryRun && (
        <Alert color="warning" p="xs">{t('webStudioVoice.step.providerOff', { name: providerName(providerInfo, t, 'voice') })}</Alert>
      )}
      {narrationSec !== null && (
        <Alert color="success" p="xs">
          {t('webStudioVoice.step.narrationMade', { n: narrationSec })}
          {saved?.dryRun ? ` · ${t('webStudio.dryRun.badge')}` : ''}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        {/* ---------------- Voices ---------------- */}
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <Text fw={600}>{t('webStudioVoice.step.voices')}</Text>
              <Button
                component={Link}
                href="/dashboard/social/studio?tab=voice"
                size="compact-xs"
                variant="subtle"
                leftSection={<IconMicrophone size={12} />}
              >
                {hasMyClone ? t('webStudioVoice.step.addAnother') : t('webStudioVoice.step.makeMine')}
              </Button>
            </Group>
            {voicesQuery.isLoading ? (
              <Center mih={120}>
                <Loader size="sm" />
              </Center>
            ) : voicesQuery.isError ? (
              <Alert color="danger" p="xs">
                <Stack gap={6} align="flex-start">
                  <Text size="sm">{(voicesQuery.error as Error)?.message || t('webStudioVoice.step.voicesFailed')}</Text>
                  <Button size="xs" variant="light" onClick={() => voicesQuery.refetch()}>{t('webStudio.action.retry')}</Button>
                </Stack>
              </Alert>
            ) : !voices.length ? (
              <Text size="sm" c="dimmed">{t('webStudioVoice.step.noVoices')}</Text>
            ) : (
              <ScrollArea.Autosize mah={360} type="auto">
                <Radio.Group value={voiceId ?? ''} onChange={(v) => setForm((f) => ({ ...f, voiceId: v }))}>
                  <Stack gap={6}>
                    {voices.map((v) => {
                      const mine = !!v.studioVoiceId && myVoiceIds.has(v.studioVoiceId);
                      return (
                        <Card key={v.id} withBorder radius="sm" p="xs">
                          <Group justify="space-between" wrap="nowrap" gap="xs">
                            <Radio
                              value={v.id}
                              disabled={busy}
                              label={
                                <Group gap={6} wrap="wrap">
                                  <Text size="sm" fw={500}>{v.name}</Text>
                                  {mine ? (
                                    <Badge size="xs" color="primary" variant="light">{t('webStudioVoice.step.mine')}</Badge>
                                  ) : v.kind === 'cloned' ? (
                                    <Badge size="xs" color="accent" variant="light">{t('webStudioVoice.step.team')}</Badge>
                                  ) : (
                                    <Badge size="xs" color="neutral" variant="outline">{t('webStudioVoice.step.stock')}</Badge>
                                  )}
                                  {v.kind === 'cloned' && v.isDefault && (
                                    <Badge size="xs" color="primary" variant="filled">
                                      {mine ? t('webStudioVoice.list.default') : t('webStudioVoice.step.theirDefault')}
                                    </Badge>
                                  )}
                                  {v.language && <Text size="xs" c="dimmed">{v.language}</Text>}
                                </Group>
                              }
                            />
                            {(v.previewUrl || v.kind !== 'cloned') && (
                              <Tooltip label={t('webStudioVoice.step.listen')} withArrow>
                                <ActionIcon
                                  variant="light"
                                  color="primary"
                                  loading={loadingId === v.id}
                                  aria-label={t('webStudioVoice.step.listen')}
                                  onClick={() => void togglePreview(v)}
                                >
                                  {playingId === v.id ? <IconPlayerStop size={16} /> : <IconPlayerPlay size={16} />}
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </Group>
                        </Card>
                      );
                    })}
                  </Stack>
                </Radio.Group>
              </ScrollArea.Autosize>
            )}
            {!saved && suggested && <Text size="xs" c="dimmed">{t('webStudioVoice.step.suggested')}</Text>}
          </Stack>
        </Card>

        {/* ---------------- Sound + cost ---------------- */}
        <Card withBorder radius="md" p="md">
          <Stack gap="md">
            <Text fw={600}>{t('webStudioVoice.step.tune')}</Text>
            {providerInfo && providerInfo.models.length > 1 && (
              <Select
                label={t('webStudioVoice.step.model')}
                allowDeselect={false}
                disabled={busy}
                value={model ? form.model : null}
                placeholder={form.model}
                onChange={(v) => v && setForm((f) => ({ ...f, model: v }))}
                data={providerInfo.models.map((m) => ({
                  value: m.id,
                  label: t('webStudioVoice.step.modelOption', { name: modelName(providerInfo.id, m, t), usd: creditCost(m.usdPer1kChars) }),
                }))}
              />
            )}
            <Stack gap={4}>
              <Text size="sm" fw={500}>{t('webStudioVoice.step.speed', { n: form.speed.toFixed(2) })}</Text>
              <Slider
                min={0.7}
                max={1.2}
                step={0.05}
                disabled={busy}
                value={form.speed}
                onChange={(v) => setForm((f) => ({ ...f, speed: Math.round(v * 100) / 100 }))}
                label={(v) => `${v.toFixed(2)}×`}
              />
            </Stack>
            {/* Steadiness and closeness only change ElevenLabs voices; Gemini ignores them. */}
            {provider !== 'gemini' && (<>
            <Stack gap={4}>
              <Text size="sm" fw={500}>{t('webStudioVoice.step.stability', { n: Math.round(form.stability * 100) })}</Text>
              <Text size="xs" c="dimmed">{t('webStudioVoice.step.stabilityHelp')}</Text>
              <Slider
                min={0}
                max={100}
                step={5}
                disabled={busy}
                value={Math.round(form.stability * 100)}
                onChange={(v) => setForm((f) => ({ ...f, stability: v / 100 }))}
                label={(v) => `${v}%`}
              />
            </Stack>
            <Stack gap={4}>
              <Text size="sm" fw={500}>{t('webStudioVoice.step.similarity', { n: Math.round(form.similarity * 100) })}</Text>
              <Text size="xs" c="dimmed">{t('webStudioVoice.step.similarityHelp')}</Text>
              <Slider
                min={0}
                max={100}
                step={5}
                disabled={busy}
                value={Math.round(form.similarity * 100)}
                onChange={(v) => setForm((f) => ({ ...f, similarity: v / 100 }))}
                label={(v) => `${v}%`}
              />
            </Stack>
            </>)}

            <Card withBorder radius="sm" p="sm">
              <Group justify="space-between" wrap="nowrap">
                <Stack gap={0}>
                  <Text size="sm">{t('webStudioVoice.step.cost')}</Text>
                  <Text size="xs" c="dimmed">{t('webStudioVoice.step.chars', { n: chars })}</Text>
                </Stack>
                <Text size="sm" fw={700}>{config.dryRun ? creditCost(0) : creditCost(ttsUsd)}</Text>
              </Group>
              {config.dryRun && <Text size="xs" c="dimmed" mt={4}>{t('webStudio.dryRun.note')}</Text>}
            </Card>

            <Group gap="xs" wrap="wrap">
              <Button loading={save.isPending} disabled={busy || !voiceId || !dirty} onClick={() => save.mutate()}>
                {t('webStudioVoice.step.save')}
              </Button>
              {onContinue && (
                <Button
                  variant={dirty ? 'default' : 'filled'}
                  rightSection={<IconArrowRight size={16} />}
                  disabled={busy || !project.script || project.status === 'draft'}
                  onClick={onContinue}
                >
                  {t('webStudioVoice.step.continue')}
                </Button>
              )}
            </Group>
            {narrationSec !== null && dirty && <Text size="xs" c="dimmed">{t('webStudioVoice.step.rerunNote')}</Text>}
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
