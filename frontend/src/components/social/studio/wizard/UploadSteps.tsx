'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Badge, Box, Button, Card, FileButton, Group, Loader, Paper, Progress, SegmentedControl, Select, SimpleGrid, Stack, Text, ThemeIcon } from '@mantine/core';
import { STUDIO_SKILLS_KEY, studioLibraryService } from '@/services/video-studio-library.service';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconPlayerPlay, IconRefresh, IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import { StudioUploadError, uploadTake, type StudioUploadProgress } from '@/utils/studio-upload';
import {
  STUDIO_MAX_TAKE_BYTES,
  STUDIO_MAX_TAKE_SECONDS,
  videoStudioService,
  type StudioAspect,
  type StudioCostEstimate,
  type StudioProjectDetail,
} from '@/services/video-studio.service';
import { loose } from './StudioErrorCard';
import { SkillSampleButton } from '@/components/guide-videos/SkillSampleButton';
import { PickCard, ScriptPanel } from './WizardSteps';
import { WIZARD_EDIT_LEVELS, WIZARD_LANGUAGES, editLevelOf, wizardLanguageOf, type WizardEditLevel, type WizardLanguage } from './wizard.util';

const MAX_MB = Math.round(STUDIO_MAX_TAKE_BYTES / (1024 * 1024));
const LOOKS_VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i;

/** The frame of a picked video file (9:16, 1:1 or 16:9), or null when the browser cannot read it. */
function aspectOfFile(file: File): Promise<StudioAspect | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    const done = (a: StudioAspect | null) => {
      URL.revokeObjectURL(url);
      resolve(a);
    };
    const timer = window.setTimeout(() => done(null), 5000);
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const w = v.videoWidth;
      const h = v.videoHeight;
      if (!w || !h) return done(null);
      done(h > w * 1.15 ? '9:16' : w > h * 1.15 ? '16:9' : '1:1');
    };
    v.onerror = () => {
      window.clearTimeout(timer);
      done(null);
    };
    v.src = url;
  });
}

/** The newest take that holds a whole file. */
function readyTake(detail: StudioProjectDetail) {
  return [...detail.takes].reverse().find((t) => t.status !== 'uploading' && t.status !== 'failed') ?? null;
}

/**
 * "A video I already have", step 2: pick the video (no camera, no script first). Once it is up,
 * the AI listens to it and writes its words as the script. The spoken language is asked here,
 * because the words are heard in it.
 */
export function UploadVideoPanel({ detail, onChanged }: { detail: StudioProjectDetail; onChanged: () => void }) {
  const { t } = useT();
  const tk = loose(t);
  const { project } = detail;
  const take = readyTake(detail);
  const [upload, setUpload] = useState<{ name: string; fraction: number; retrying: boolean } | null>(null);
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);
  const listening = project.status === 'processing' && !project.timeline;
  const fail = (e: unknown) => notifications.show({ color: 'danger', message: (e as Error)?.message || String(e) });

  const setLanguage = useMutation({
    mutationFn: async (language: WizardLanguage) => {
      await videoStudioService.updateProject(project.id, { language });
      // Words already heard in another language are heard again in this one.
      if (take && project.script?.lines?.length) await videoStudioService.listen(project.id);
    },
    onSuccess: () => onChanged(),
    onError: fail,
  });

  const pick = async (file: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('video/') && !LOOKS_VIDEO.test(file.name)) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.notVideo') });
      return;
    }
    if (file.size > STUDIO_MAX_TAKE_BYTES) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.tooLarge', { mb: MAX_MB }) });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setUpload({ name: file.name, fraction: 0, retrying: false });
    setPlayUrl(null);
    try {
      // A new video replaces the old one: one video, one script.
      for (const old of detail.takes) await videoStudioService.deleteTake(old.id).catch(() => undefined);
      const aspect = await aspectOfFile(file);
      if (aspect && aspect !== project.aspect) await videoStudioService.updateProject(project.id, { aspect });
      await uploadTake(
        project.id,
        file,
        file.type,
        {},
        (p: StudioUploadProgress) => setUpload((u) => (u ? { ...u, fraction: p.fraction, retrying: p.retrying } : u)),
        { signal: controller.signal },
      );
      setUpload(null);
      await videoStudioService.listen(project.id);
      notifications.show({ color: 'success', message: t('webStudioWizard.upload.done') });
    } catch (e) {
      setUpload(null);
      if (!controller.signal.aborted) fail(e instanceof StudioUploadError ? new Error(e.message) : e);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      onChanged();
    }
  };

  const play = async () => {
    if (!take) return;
    if (playUrl) return setPlayUrl(null);
    try {
      setPlayUrl(await videoStudioService.takeUrl(take.id));
    } catch (e) {
      fail(e);
    }
  };

  const language = wizardLanguageOf(project.language);
  return (
    <Stack gap="sm">
      <Stack gap={4}>
        <Text size="sm" fw={600}>{t('webStudioWizard.upload.language')}</Text>
        <SegmentedControl
          size="xs"
          w="fit-content"
          value={language}
          disabled={setLanguage.isPending || !!upload || listening}
          onChange={(v) => setLanguage.mutate(v as WizardLanguage)}
          data={WIZARD_LANGUAGES.map((l) => ({ value: l, label: tk(`webStudioWizard.lang.${l}`) }))}
        />
      </Stack>

      {upload ? (
        <Card withBorder padding="sm">
          <Stack gap="xs">
            <Text size="sm">
              {upload.retrying ? t('webStudioSteps.record.uploadRetrying') : t('webStudioSteps.record.uploading', { name: upload.name, pct: Math.floor(upload.fraction * 100) })}
            </Text>
            <Progress value={upload.fraction * 100} animated={upload.retrying} />
            <Button size="xs" variant="default" w="fit-content" onClick={() => abortRef.current?.abort()}>{t('webStudioSteps.cancel')}</Button>
          </Stack>
        </Card>
      ) : take ? (
        <Card withBorder padding="sm" data-testid="studio-upload-done">
          <Stack gap="xs">
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Group gap="xs" wrap="nowrap">
                <ThemeIcon size={28} radius="xl" color="success"><IconCheck size={16} /></ThemeIcon>
                <Box>
                  <Text size="sm" fw={600}>{t('webStudioWizard.upload.yours')}</Text>
                  <Text size="xs" c="dimmed">
                    {[
                      Number(take.durationSec) > 0 ? t('webStudioSteps.record.seconds', { n: Math.round(Number(take.durationSec)) }) : null,
                      take.sizeBytes ? `${(take.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Box>
              </Group>
              <Group gap="xs">
                <Button size="compact-sm" variant="light" leftSection={<IconPlayerPlay size={14} />} onClick={play}>
                  {playUrl ? t('webStudioSteps.record.hide') : t('webStudioSteps.record.play')}
                </Button>
                <FileButton onChange={pick} accept="video/*,.mp4,.mov,.m4v,.webm,.mkv" disabled={listening}>
                  {(props) => (
                    <Button {...props} size="compact-sm" variant="default" leftSection={<IconRefresh size={14} />} disabled={listening}>
                      {t('webStudioWizard.upload.replace')}
                    </Button>
                  )}
                </FileButton>
              </Group>
            </Group>
            {playUrl && (
              <video src={playUrl} controls autoPlay playsInline onError={() => setPlayUrl(null)} style={{ width: '100%', maxWidth: 360, maxHeight: 420, borderRadius: 8 }} />
            )}
            {listening && (
              <Group gap="xs" wrap="nowrap">
                <Loader size="xs" />
                <Text size="sm" c="dimmed">{t('webStudioWizard.heard.listening')}</Text>
              </Group>
            )}
          </Stack>
        </Card>
      ) : (
        <FileButton onChange={pick} accept="video/*,.mp4,.mov,.m4v,.webm,.mkv">
          {(props) => (
            <Paper
              {...props}
              component="button"
              type="button"
              withBorder
              p="xl"
              radius="md"
              data-testid="studio-upload-pick"
              style={{ borderStyle: 'dashed', cursor: 'pointer', width: '100%', background: 'var(--mantine-color-body)' }}
            >
              <Stack align="center" gap={6}>
                <ThemeIcon size={44} radius="xl" variant="light"><IconUpload size={24} /></ThemeIcon>
                <Text fw={700}>{t('webStudioWizard.upload.pick')}</Text>
                <Text size="xs" c="dimmed" ta="center">
                  {t('webStudioSteps.record.uploadHint', { mb: MAX_MB, min: Math.round(STUDIO_MAX_TAKE_SECONDS / 60) })}
                </Text>
              </Stack>
            </Paper>
          )}
        </FileButton>
      )}
      <Text size="xs" c="dimmed">{t('webStudioWizard.upload.next')}</Text>
    </Stack>
  );
}

/** Step 3: the words heard in the video. They are the captions, so the person fixes any wrong word. */
export function HeardScriptPanel({ detail, onChanged, onListen, listenBusy }: { detail: StudioProjectDetail; onChanged: () => void; onListen: () => void; listenBusy: boolean }) {
  const { t } = useT();
  const { project } = detail;
  const lines = project.script?.lines?.length ?? 0;
  const listening = project.status === 'processing' && !project.timeline;
  if (listening) {
    return (
      <Group gap="sm" wrap="nowrap" data-testid="studio-heard-listening">
        <Loader size="sm" />
        <Text size="sm">{t('webStudioWizard.heard.listening')}</Text>
      </Group>
    );
  }
  if (!lines) {
    return (
      <Stack gap="sm" align="flex-start">
        {project.status === 'failed' && project.error ? (
          <Alert color="danger" w="100%">{project.error}</Alert>
        ) : (
          <Text size="sm" c="dimmed">{t('webStudioWizard.heard.none')}</Text>
        )}
        <Button leftSection={<IconRefresh size={16} />} loading={listenBusy} onClick={onListen}>{t('webStudioWizard.heard.again')}</Button>
      </Stack>
    );
  }
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webStudioWizard.heard.hint')}</Text>
      <ScriptPanel detail={detail} onChanged={onChanged} writing={false} />
      <Button size="compact-xs" variant="subtle" w="fit-content" leftSection={<IconRefresh size={12} />} loading={listenBusy} onClick={onListen}>
        {t('webStudioWizard.heard.again')}
      </Button>
    </Stack>
  );
}

const LEVEL_COST: Record<WizardEditLevel, { tag: string; color: string }> = {
  keep: { tag: 'lowest', color: 'success' },
  clean: { tag: 'low', color: 'success' },
  full: { tag: 'more', color: 'warning' },
};

/**
 * The edit style (skill) of a video, saved on its brief. "Full edit" writes its scenes with it; a
 * new pick after the scenes were written writes them again (backend refreshAutoScenes).
 */
/** The skill every video follows when none is picked (backend EXPLAINER_SKILL_ID). */
export const DEFAULT_STUDIO_SKILL_ID = 'starter:presenter-explainer';

export function StudioSkillPick({
  detail,
  disabled,
  onSaved,
}: {
  detail: StudioProjectDetail;
  disabled?: boolean;
  /** Reload the project and its cost estimate. */
  onSaved?: () => void;
}) {
  const { t } = useT();
  const skillsQuery = useQuery({ queryKey: STUDIO_SKILLS_KEY, queryFn: () => studioLibraryService.listSkills(), retry: false });
  // No skill saved = the server's default recipe (the explainer reel), so the picker shows it.
  const savedSkill = detail.project.source?.skillIds?.[0] ?? DEFAULT_STUDIO_SKILL_ID;
  const [skillId, setSkillId] = useState<string | null>(savedSkill);
  useEffect(() => setSkillId(savedSkill), [savedSkill]);
  const saveSkill = useMutation({
    mutationFn: (id: string | null) => studioLibraryService.setBrief(detail.project.id, { skillIds: id ? [id] : null }),
    onSuccess: () => onSaved?.(),
    onError: (e: Error) => {
      setSkillId(savedSkill);
      notifications.show({ color: 'danger', message: e.message });
    },
  });
  const skills = skillsQuery.data?.skills ?? [];
  const skillOptions = skills.map((s) => ({ value: s.id, label: s.name }));
  const picked = skills.find((s) => s.id === skillId);
  if (!skillOptions.length) return null;
  return (
    <Group gap="xs" align="flex-end" wrap="nowrap">
      <Select
        label={t('webStudioWizard.level.skill')}
        description={t('webStudioWizard.level.skillHelp')}
        placeholder={t('webStudioWizard.level.skillNone')}
        data={skillOptions}
        value={skillId}
        allowDeselect={false}
        disabled={disabled || saveSkill.isPending}
        onChange={(v) => {
          setSkillId(v);
          saveSkill.mutate(v);
        }}
        maw={420}
        w="100%"
        data-testid="studio-level-skill"
      />
      {saveSkill.isPending && <Loader size={18} mb={8} />}
      {picked ? <SkillSampleButton slug={picked.slug} name={picked.name} /> : null}
    </Group>
  );
}

/** Step 4: how much the AI edits the video, with what each level does and costs. */
export function EditLevelPanel({
  detail,
  onPick,
  picking,
  estimate,
  estimateLoading,
}: {
  detail: StudioProjectDetail;
  onPick: (level: WizardEditLevel) => void;
  picking: WizardEditLevel | null;
  estimate: StudioCostEstimate | undefined;
  estimateLoading: boolean;
}) {
  const { t } = useT();
  const tk = loose(t);
  const { cost } = useCreditText();
  const saved = editLevelOf(detail.project.settings);
  return (
    <Stack gap="sm">
      <StudioSkillPick detail={detail} disabled={!!picking} />
      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="sm">
        {WIZARD_EDIT_LEVELS.map((level) => {
          const on = saved === level;
          const c = LEVEL_COST[level];
          return (
            <PickCard key={level} on={on} onClick={() => onPick(level)} disabled={!!picking} testId={`studio-level-${level}`}>
              <Stack gap={6}>
                <Group justify="space-between" wrap="nowrap" gap={4}>
                  <Text fw={700} size="sm">{tk(`webStudioWizard.level.${level}`)}</Text>
                  {picking === level ? <Loader size={16} /> : on ? <ThemeIcon size={18} radius="xl"><IconCheck size={12} /></ThemeIcon> : null}
                </Group>
                <Text size="xs">{tk(`webStudioWizard.level.${level}.line`)}</Text>
                <Stack gap={2}>
                  {[1, 2, 3].map((n) => (
                    <Text key={n} size="xs" c="dimmed">• {tk(`webStudioWizard.level.${level}.f${n}`)}</Text>
                  ))}
                </Stack>
                <Group gap={4}>
                  {level === 'full' && <Badge size="xs" variant="light" color="primary">{t('webStudioWizard.level.best')}</Badge>}
                  <Badge size="xs" variant="light" color={c.color}>{tk(`webStudioWizard.level.cost.${c.tag}`)}</Badge>
                </Group>
                {on && (
                  <Text size="xs" fw={600} data-testid="studio-level-cost">
                    {estimateLoading || !estimate
                      ? '…'
                      : estimate.totalUsd
                        ? t('webStudioWizard.level.thisVideo', { cost: cost(estimate.totalUsd) })
                        : t('webStudioWizard.level.thisVideoFree')}
                  </Text>
                )}
              </Stack>
            </PickCard>
          );
        })}
      </SimpleGrid>
      {picking === 'full' && <Text size="sm" c="dimmed">{t('webStudioWizard.level.planning')}</Text>}
    </Stack>
  );
}
