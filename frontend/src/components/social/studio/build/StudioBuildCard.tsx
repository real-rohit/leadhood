'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Collapse, Group, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text, Title, UnstyledButton } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAdjustments, IconArrowRight, IconChevronDown, IconChevronUp, IconMusic, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { fetchAvatarOptions } from '@/components/video-studio/avatar/api';
import { STUDIO_AVATAR_OPTIONS_KEY, studioAvailablePresets } from '@/components/social/studio/NewProjectDialog';
import { StudioDefaultToolSelect } from '@/components/social/studio/process/StudioDefaultToolSelect';
import {
  STUDIO_PRESENTERS,
  STUDIO_SCENE_SOURCES,
  STUDIO_TOOL_AUTO,
  studioBuildOf,
  studioVoicesFor,
  videoStudioService,
  type StudioBuild,
  type StudioBuildPatch,
  type StudioBuildPreset,
  type StudioConfig,
  type StudioPresenter,
  type StudioProjectDetail,
  type StudioProjectSettings,
  type StudioSceneSource,
  type StudioVoiceSource,
} from '@/services/video-studio.service';

/** Most AI clips one video may have (same bound as the server, BROLL_MAX_AI_CLIPS). */
const MAX_AI_CLIPS = 6;
const AI_CLIP_GROUPS = ['veo', 'ai_video', 'external'];

/**
 * "How this video is made" on the Script step: a preset (on camera, faceless, avatar, Pure AI,
 * custom) and the independent choices under it (presenter, voice, scene default, default
 * "Generate with" tool for AI scenes), plus this video's AI clip switch and clip limit. Each
 * scene can still override its picture in the script lines below.
 */
export function StudioBuildCard({
  detail,
  config,
  onChanged,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
}) {
  const { t } = useT();
  const { cap: creditCap } = useCreditText();
  const { project } = detail;
  const build = studioBuildOf(project);
  const busy = project.status === 'processing' || project.status === 'rendering';
  const [open, setOpen] = useState(false);

  const { data: avatarOptions } = useQuery({
    queryKey: STUDIO_AVATAR_OPTIONS_KEY,
    queryFn: () => fetchAvatarOptions(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const presets = studioAvailablePresets(config, avatarOptions?.enabled === true);
  const presenters = STUDIO_PRESENTERS.filter((p) => p !== 'avatar' || avatarOptions?.enabled === true || build.presenter === 'avatar');

  const toolsQuery = useQuery({
    queryKey: ['video-studio', 'generate-tools', project.id, 'build'],
    queryFn: () => videoStudioService.generateTools({ projectId: project.id }),
    staleTime: 60_000,
    retry: false,
  });
  const aiTools = useMemo(() => (toolsQuery.data?.tools ?? []).filter((tool) => AI_CLIP_GROUPS.includes(tool.group)), [toolsQuery.data]);

  const save = useMutation({
    mutationFn: (patch: StudioBuildPatch) => videoStudioService.setProjectBuild(project.id, patch),
    onSuccess: () => onChanged(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const saveSettings = useMutation({
    mutationFn: (settings: StudioProjectSettings) => videoStudioService.updateProject(project.id, { settings }),
    onSuccess: () => onChanged(),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const own = (project.settings?.broll ?? {}) as Partial<StudioConfig['settings']['broll']>;
  const aiClipsOn = typeof own.aiVideo === 'boolean' ? own.aiVideo : config.settings.broll.aiVideo;
  const maxClips = typeof own.maxAiVideoClips === 'number' ? own.maxAiVideoClips : config.settings.broll.maxAiVideoClips;
  const capUsd = typeof own.maxAiVideoUsdPerVideo === 'number' ? own.maxAiVideoUsdPerVideo : config.settings.broll.maxAiVideoUsdPerVideo;
  const setBroll = (patch: Partial<StudioConfig['settings']['broll']>) =>
    saveSettings.mutate({ broll: patch } as unknown as StudioProjectSettings);

  const working = busy || save.isPending || saveSettings.isPending;
  const preset: StudioBuildPreset = build.preset;
  const voices = studioVoicesFor(build.presenter);
  const wantsAi = build.scenes === 'ai_video' || build.voice === 'veo_audio';

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        {/* Folded by default: the plan below is the main thing on the Script step. */}
        <UnstyledButton onClick={() => setOpen((v) => !v)} aria-expanded={open} w="100%">
          <Group justify="space-between" wrap="nowrap" gap="xs" align="flex-start">
            <Box style={{ minWidth: 0 }}>
              <Group gap={8} wrap="nowrap">
                <IconAdjustments size={18} />
                <Title order={5}>{t('webStudioBuild.title')}</Title>
              </Group>
              {!open && (
                <Text size="sm" c="dimmed" mt={2}>
                  {[
                    t(`webStudio.mode.${preset}`),
                    t(`webStudioBuild.voice.${build.voice}`),
                    t(`webStudioBuild.scenes.${build.scenes}`),
                  ].join(' · ')}{' '}
                  <Text span size="sm" c="primary" fw={600}>{t('webStudioBuild.change')}</Text>
                </Text>
              )}
            </Box>
            {open ? <IconChevronUp size={18} /> : <IconChevronDown size={18} />}
          </Group>
        </UnstyledButton>
        <Collapse expanded={open}>
          <Stack gap="sm">
            <Text size="sm" c="dimmed">{t('webStudioBuild.intro')}</Text>

            <Select
              label={t('webStudioBuild.preset')}
              description={t(`webStudio.mode.${preset}Help`)}
              allowDeselect={false}
              disabled={working}
              value={preset}
              onChange={(v) => v && v !== preset && save.mutate({ preset: v as StudioBuildPreset })}
              data={(presets.includes(preset) ? presets : [...presets, preset]).map((p) => ({ value: p, label: t(`webStudio.mode.${p}`) }))}
            />

            <Stack gap={4}>
              <Text size="sm" fw={500}>{t('webStudioBuild.presenter')}</Text>
              <SegmentedControl
                fullWidth
                disabled={working}
                value={build.presenter}
                onChange={(v) => save.mutate({ presenter: v as StudioPresenter })}
                data={presenters.map((p) => ({ value: p, label: t(`webStudioBuild.presenter.${p}`) }))}
              />
              <Text size="xs" c="dimmed">{t(`webStudioBuild.presenter.${build.presenter}Help`)}</Text>
            </Stack>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Select
                label={t('webStudioBuild.voice')}
                description={t(`webStudioBuild.voice.${build.voice}Help`)}
                allowDeselect={false}
                disabled={working || voices.length < 2}
                value={build.voice}
                onChange={(v) => v && save.mutate({ voice: v as StudioVoiceSource })}
                data={voices.map((v) => ({ value: v, label: t(`webStudioBuild.voice.${v}`) }))}
              />
              <Select
                label={t('webStudioBuild.scenes')}
                description={t(`webStudioBuild.scenes.${build.scenes}Help`)}
                allowDeselect={false}
                disabled={working}
                value={build.scenes}
                onChange={(v) => v && save.mutate({ scenes: v as StudioSceneSource })}
                data={STUDIO_SCENE_SOURCES.map((s) => ({ value: s, label: t(`webStudioBuild.scenes.${s}`) }))}
              />
            </SimpleGrid>

            <StudioDefaultToolSelect
              label={t('webStudioBuild.sceneTool')}
              description={t('webStudioBuild.sceneToolHelp')}
              tools={aiTools}
              value={build.sceneTool || STUDIO_TOOL_AUTO}
              loading={toolsQuery.isLoading}
              disabled={working}
              onChange={(toolId) => toolId !== build.sceneTool && save.mutate({ sceneTool: toolId })}
            />

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Switch
                label={t('webStudioBuild.aiClips')}
                description={t('webStudioBuild.aiClipsHelp', { cap: creditCap(capUsd) })}
                checked={aiClipsOn}
                disabled={working}
                onChange={(e) => setBroll({ aiVideo: e.currentTarget.checked })}
              />
              <NumberInput
                label={t('webStudioBuild.maxClips')}
                description={t('webStudioBuild.maxClipsHelp')}
                min={0}
                max={MAX_AI_CLIPS}
                step={1}
                allowDecimal={false}
                disabled={working}
                value={maxClips}
                onBlur={(e) => {
                  const n = Math.round(Number(e.currentTarget.value));
                  if (Number.isFinite(n) && n !== maxClips) setBroll({ maxAiVideoClips: Math.min(MAX_AI_CLIPS, Math.max(0, n)) });
                }}
              />
            </SimpleGrid>
            {wantsAi && !aiClipsOn && (
              <Alert color="info" p="xs">
                <Text size="xs">{t('webStudioBuild.flowFree')}</Text>
              </Alert>
            )}
            {build.voice === 'veo_audio' && (
              <Text size="xs" c="dimmed">{t('webStudioBuild.veoAudioNote')}</Text>
            )}
          </Stack>
        </Collapse>
      </Stack>
    </Card>
  );
}

/** The second step of a video without a presenter and without an AI voice: nothing to record. */
export function StudioSoundStep({ build, onContinue }: { build: StudioBuild; onContinue: () => void }) {
  const { t } = useT();
  const Icon = build.voice === 'music' ? IconMusic : build.voice === 'veo_audio' ? IconVolume : IconVolumeOff;
  return (
    <Card withBorder radius="md" p="md" maw={640}>
      <Stack gap="sm" align="flex-start">
        <Group gap={8}>
          <Icon size={18} />
          <Title order={5}>{t(`webStudioBuild.voice.${build.voice}`)}</Title>
        </Group>
        <Text size="sm">{t(`webStudioBuild.sound.${build.voice}`)}</Text>
        <Text size="xs" c="dimmed">{t('webStudioBuild.sound.change')}</Text>
        <Button rightSection={<IconArrowRight size={14} />} onClick={onContinue}>
          {t('webStudioBuild.sound.continue')}
        </Button>
      </Stack>
    </Card>
  );
}
