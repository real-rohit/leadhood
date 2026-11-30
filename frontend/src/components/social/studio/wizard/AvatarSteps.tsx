'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, FileButton, Group, Loader, SegmentedControl, Select, SimpleGrid, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconClock, IconCoin, IconFileUpload, IconHeadphones, IconLanguage, IconPlayerPlay, IconPlus, IconRefresh, IconUsers, IconWand } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { STUDIO_SKILLS_KEY, studioLibraryService, type StudioSkillDraft } from '@/services/video-studio-library.service';
import { SkillEditor } from '../library/SkillEditor';
import { askConfirm } from '@/components/common/ConfirmHost';
import {
  videoStudioService,
  type StudioAspect,
  type StudioAvatarClipStatus,
  type StudioConfig,
  type StudioDictionaryEntry,
  type StudioProjectDetail,
} from '@/services/video-studio.service';
import { BG_KEYS, LookCard, STOCK_KEYS } from '../steps/PresenterClipPanel';
import { VoiceStep } from '../steps/VoiceStep';
import { OwnVoiceCard } from './OwnVoiceCard';
import { SkillSampleButton } from '@/components/guide-videos/SkillSampleButton';
import { DEFAULT_STUDIO_SKILL_ID } from './UploadSteps';
import { HEYGEN_OPTIONS_KEY, fetchHeyGenOptions, type HeyGenOptions } from '@/components/social/HeyGenVideoMaker';
import { AvatarAddModal } from '../avatar/AvatarAddModal';
import { TwinStatusRows, useHeygenTwins } from '../avatar/HeygenTwinForm';
import {
  WIZARD_ASPECTS,
  aspectKey,
  avatarPickId,
  avatarScenes,
  detectScriptLanguageCode,
  languageName,
  saveAvatarPick,
  saveSceneAvatars,
  savedAvatarPick,
  savedSceneAvatars,
  scriptFromPasted,
  scriptSeconds,
  scriptText,
  type WizardAvatarPick,
} from './wizard.util';

const BUSY: StudioAvatarClipStatus['status'][] = ['queued', 'voicing', 'rendering', 'waiting', 'saving'];
const AVATARS_PAGE = '/dashboard/social/studio?tab=avatars';

/**
 * Avatar video, step 2: who presents it. "My AI avatar" shows the person's own avatars first
 * (their HeyGen look-alike) with a way to add one; "A ready-made presenter" shows ready-made looks
 * and the free Leadhood presenters.
 */
export function AvatarPickPanel({ projectId, own, onPicked }: { projectId: string; own: boolean; onPicked: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState<WizardAvatarPick | null>(() => savedAvatarPick(projectId));
  const presenters = useQuery({
    queryKey: ['video-studio', 'presenters'],
    queryFn: () => videoStudioService.listPresenters(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const heygen = presenters.data?.heygen;
  // Video avatars still being made (or that HeyGen could not train): shown with their status, so a
  // new avatar never just "goes missing" from this list.
  const twins = useHeygenTwins(own && !!heygen?.connected);
  const unready = (twins.data?.twins ?? []).filter((x) => x.status && x.status !== 'completed').slice(0, 4);
  const looks = useMemo(() => heygen?.looks ?? [], [heygen]);
  const mine = looks.filter((l) => l.own);
  const others = looks.filter((l) => !l.own);
  const choose = (p: WizardAvatarPick) => {
    setPick(p);
    saveAvatarPick(projectId, p);
    onPicked();
    // HeyGen way: an avatar speaks in its own voice by default (changeable in the Listen step).
    const own = p.source === 'heygen' && p.voiceId && !heygen?.platform;
    void videoStudioService
      .setAvatarVoice(projectId, own ? { voiceId: p.voiceId as string, lookId: p.lookId } : { voiceId: null })
      .catch(() => undefined);
  };
  const studioPick = pick?.source === 'studio' ? pick : null;
  const stockIds = presenters.data?.studio.stockIds ?? ['aarav'];
  const backgrounds = presenters.data?.studio.backgrounds ?? ['studio'];

  if (presenters.isLoading) return <Loader size="sm" />;
  return (
    <Stack gap="md">
      {heygen?.error && <Alert color="warning" p="xs">{heygen.error}</Alert>}
      {own && (
        <Stack gap="xs">
          <Group justify="space-between">
            <Text fw={600} size="sm">{t('webStudioWizard.avatar.mine')}</Text>
            <Button variant="subtle" size="compact-sm" leftSection={<IconPlus size={14} />} onClick={() => setAdding(true)} data-testid="wizard-avatar-add">
              {t('webStudioWizard.avatar.add')}
            </Button>
          </Group>
          {mine.length ? (
            <SimpleGrid cols={{ base: 3, sm: 5 }} spacing="xs">
              {mine.map((look) => (
                <LookCard key={look.id} look={look} picked={pick?.lookId === look.id} onPick={() => choose({ source: 'heygen', lookId: look.id, lookName: look.name, ...(look.voiceId ? { voiceId: look.voiceId } : {}) })} />
              ))}
            </SimpleGrid>
          ) : (
            <Alert color="info" p="sm">
              <Stack gap={6}>
                <Text size="sm">{heygen?.connected ? t('webStudioWizard.avatar.noneYet') : t('webStudioWizard.avatar.connect')}</Text>
                {heygen?.connected ? (
                  <Button onClick={() => setAdding(true)} size="xs" w="fit-content" leftSection={<IconPlus size={14} />}>
                    {t('webStudioWizard.avatar.add')}
                  </Button>
                ) : (
                  <Button component={Link} href={presenters.data?.connectPage ?? AVATARS_PAGE} size="xs" w="fit-content" leftSection={<IconPlus size={14} />}>
                    {t('webStudioVoice.presenter.connectLink')}
                  </Button>
                )}
              </Stack>
            </Alert>
          )}
          {unready.length > 0 && (
            <Card withBorder padding="xs">
              <TwinStatusRows twins={unready} />
            </Card>
          )}
        </Stack>
      )}
      {!!others.length && (
        <Stack gap="xs">
          <Text fw={600} size="sm">{t('webStudioWizard.avatar.looks')}</Text>
          <SimpleGrid cols={{ base: 3, sm: 5 }} spacing="xs">
            {others.slice(0, own ? 10 : 20).map((look) => (
              <LookCard key={look.id} look={look} picked={pick?.lookId === look.id} onPick={() => choose({ source: 'heygen', lookId: look.id, lookName: look.name, ...(look.voiceId ? { voiceId: look.voiceId } : {}) })} />
            ))}
          </SimpleGrid>
          <Badge variant="light" color="warning" leftSection={<IconCoin size={12} />} w="fit-content">{t('webStudioVoice.presenter.heygenCost')}</Badge>
        </Stack>
      )}
      <Card withBorder padding="sm" style={{ borderColor: studioPick ? 'var(--mantine-primary-color-filled)' : undefined }}>
        <Stack gap="xs">
          <Group justify="space-between">
            <Text fw={600} size="sm">{t('webStudioWizard.avatar.studio')}</Text>
            <Badge variant="light" color="success">{t('webStudioVoice.presenter.free')}</Badge>
          </Group>
          <Group grow align="flex-end">
            <Select
              label={t('webStudioVoice.presenter.who')}
              value={studioPick?.stockId ?? null}
              placeholder={t('webStudioWizard.avatar.pickOne')}
              onChange={(v) => v && choose({ source: 'studio', stockId: v, backgroundId: studioPick?.backgroundId ?? 'studio' })}
              data={stockIds.map((id) => ({ value: id, label: id in STOCK_KEYS ? t(STOCK_KEYS[id as keyof typeof STOCK_KEYS]) : id }))}
              allowDeselect={false}
            />
            <Select
              label={t('webVideoAvatar.bg.title')}
              value={studioPick?.backgroundId ?? 'studio'}
              disabled={!studioPick}
              onChange={(v) => v && studioPick && choose({ ...studioPick, backgroundId: v })}
              data={backgrounds.map((id) => ({ value: id, label: id in BG_KEYS ? t(BG_KEYS[id as keyof typeof BG_KEYS]) : id }))}
              allowDeselect={false}
            />
          </Group>
        </Stack>
      </Card>
      {/* Add an avatar right here (no trip to My avatars): the same upload steps and tips. */}
      <AvatarAddModal
        opened={adding}
        onClose={() => {
          setAdding(false);
          void queryClient.invalidateQueries({ queryKey: ['video-studio', 'presenters'] });
        }}
      />
    </Stack>
  );
}

/** Words of the script in the brand words list, plus the form to add how one should sound. */
function WordFixes({ script, onSaved }: { script: string; onSaved: () => void }) {
  const { t } = useT();
  const [word, setWord] = useState('');
  const [say, setSay] = useState('');
  const dict = useQuery({ queryKey: ['video-studio', 'dictionary'], queryFn: () => videoStudioService.getDictionary(), retry: false, staleTime: 30_000 });
  const lower = script.toLowerCase();
  const used = (dict.data?.entries ?? []).filter((e) => e.say && lower.includes(e.word.toLowerCase()));
  const save = useMutation({
    mutationFn: async () => {
      const w = word.trim();
      const s = say.trim();
      const rest = (dict.data?.entries ?? []).filter((e) => e.word.toLowerCase() !== w.toLowerCase());
      const entry: StudioDictionaryEntry = { word: w, say: s };
      return videoStudioService.saveDictionary([...rest, entry]);
    },
    onSuccess: () => {
      setWord('');
      setSay('');
      void dict.refetch();
      notifications.show({ color: 'success', message: t('webStudioWizard.preview.wordSaved') });
      onSaved();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  return (
    <Card withBorder padding="sm">
      <Stack gap="xs">
        <Text fw={600} size="sm">{t('webStudioWizard.preview.wordsTitle')}</Text>
        <Text size="xs" c="dimmed">{t('webStudioWizard.preview.wordsHelp')}</Text>
        <Group grow align="flex-end" gap="xs">
          <TextInput label={t('webStudioWizard.preview.word')} placeholder="Statuario" value={word} onChange={(e) => setWord(e.currentTarget.value)} />
          <TextInput label={t('webStudioWizard.preview.sayAs')} placeholder="स्टैचुअरियो" value={say} onChange={(e) => setSay(e.currentTarget.value)} />
        </Group>
        <Button size="xs" w="fit-content" disabled={!word.trim() || !say.trim() || dict.data?.canEdit === false} loading={save.isPending} onClick={() => save.mutate()}>
          {t('webStudioWizard.preview.saveWord')}
        </Button>
        {dict.data?.canEdit === false && <Text size="xs" c="dimmed">{t('webStudioWizard.preview.askAdmin')}</Text>}
        {!!used.length && (
          <Group gap={6}>
            {used.map((e) => (
              <Badge key={e.word} variant="light" color="neutral">{e.word} → {e.say}</Badge>
            ))}
          </Group>
        )}
      </Stack>
    </Card>
  );
}

/**
 * Starts the full presenter clip (the video itself) with the picked avatar(s), after the HeyGen
 * credits question. Used by "Make the preview" and by "Next" when nobody made a preview, so the
 * person can go straight on to the edit. Returns null when the person said no.
 */
export async function startFullAvatarClip(
  projectId: string,
  lineCount: number,
  t: ReturnType<typeof useT>['t'],
): Promise<unknown> {
  const pick = savedAvatarPick(projectId);
  if (!pick) throw new Error(t('webStudioWizard.avatar.pickFirst'));
  const scenes = avatarScenes(pick, savedSceneAvatars(projectId), lineCount);
  const anyHeygen = pick.source === 'heygen' || !!scenes?.some((s) => s.source === 'heygen');
  if (anyHeygen && !(await askConfirm(t('webStudioVoice.presenter.creditsBody')))) return null;
  return videoStudioService.makeAvatarClip(projectId, {
    ...(pick.source === 'heygen' ? { source: 'heygen' as const, lookId: pick.lookId } : { source: 'studio' as const, stockId: pick.stockId, backgroundId: pick.backgroundId ?? 'studio' }),
    ...(anyHeygen ? { confirm: true } : {}),
    ...(scenes ? { scenes } : {}),
  });
}

/**
 * Avatar video, preview step: make the clip with the picked avatar, watch it (the voice and the
 * lips), change the voice or fix words it says wrong, and make it again until it is right.
 */
export function AvatarPreviewPanel({
  detail,
  config,
  onChanged,
  onChangeAvatar,
  onEditScript,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
  onChangeAvatar: () => void;
  onEditScript: () => void;
}) {
  const { t } = useT();
  const { project, takes } = detail;
  const pick = savedAvatarPick(project.id);
  // More than one avatar: the scenes (runs of script lines) and who says each.
  const scenes = pick ? avatarScenes(pick, savedSceneAvatars(project.id), (project.script?.lines ?? []).filter((l) => l.text.trim()).length) : null;
  const castSize = scenes ? new Set(scenes.map((s) => (s.source === 'heygen' ? s.lookId : `${s.stockId}:${s.backgroundId}`))).size : 1;
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [fixed, setFixed] = useState(false);
  const clip = useQuery({
    queryKey: ['video-studio', 'avatar-clip', project.id],
    queryFn: () => videoStudioService.getAvatarClip(project.id),
    retry: false,
    refetchInterval: (q) => (BUSY.includes(q.state.data?.status ?? 'none') ? 5000 : false),
  });
  const status = clip.data?.status ?? 'none';
  const working = BUSY.includes(status);
  const prev = useRef(status);
  useEffect(() => {
    if (status === 'done' && BUSY.includes(prev.current)) {
      setPlayUrl(null);
      setFixed(false);
      onChanged();
    }
    prev.current = status;
  }, [status, onChanged]);
  const take = [...takes].reverse().find((x) => x.device === 'avatar' && x.status !== 'failed' && x.status !== 'uploading') ?? null;
  const script = (project.script?.lines ?? []).map((l) => l.text).join(' ');

  const [length, setLength] = useState<'5' | '10' | 'full'>('full');
  const make = useMutation({
    mutationFn: async () => {
      const testSeconds = length === 'full' ? undefined : (Number(length) as 5 | 10);
      if (!pick) throw new Error(t('webStudioWizard.avatar.pickFirst'));
      const anyHeygen = pick.source === 'heygen' || !!scenes?.some((s) => s.source === 'heygen');
      if (anyHeygen && !(await askConfirm(t('webStudioVoice.presenter.creditsBody')))) return null;
      return videoStudioService.makeAvatarClip(
        project.id,
        {
          ...(pick.source === 'heygen' ? { source: 'heygen' as const, lookId: pick.lookId } : { source: 'studio' as const, stockId: pick.stockId, backgroundId: pick.backgroundId ?? 'studio' }),
          ...(anyHeygen ? { confirm: true } : {}),
          ...(scenes ? { scenes } : {}),
          ...(testSeconds ? { testSeconds } : {}),
        },
      );
    },
    onSuccess: (r) => {
      if (!r) return;
      prev.current = 'queued';
      void clip.refetch();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const play = async () => {
    if (!take) return;
    if (playUrl) return setPlayUrl(null);
    try {
      setPlayUrl(await videoStudioService.takeUrl(take.id));
    } catch (e) {
      notifications.show({ color: 'danger', message: (e as Error).message });
    }
  };
  const nameOf = usePickName();
  const pickName = nameOf(pick);
  const statusText: Record<string, string> = {
    queued: t('webStudioVoice.presenter.status.queued'),
    voicing: t('webStudioVoice.presenter.status.voicing'),
    rendering: t('webStudioVoice.presenter.status.rendering'),
    waiting: t('webStudioVoice.presenter.status.waiting'),
    saving: t('webStudioVoice.presenter.status.saving'),
  };

  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Text size="sm">
          {castSize > 1 ? t('webStudioWizard.preview.cast', { name: pickName, n: castSize - 1 }) : t('webStudioWizard.preview.who', { name: pickName })}
        </Text>
        <Group gap={4}>
          <Button size="compact-xs" variant="subtle" onClick={onChangeAvatar}>{t('webStudioWizard.preview.changeAvatar')}</Button>
          <Button size="compact-xs" variant="subtle" onClick={onEditScript}>{t('webStudioWizard.preview.sceneAvatars')}</Button>
        </Group>
      </Group>

      <Card withBorder padding="sm" data-testid="studio-avatar-preview">
        <Stack gap="xs">
          <Group gap="xs" wrap="wrap">
            <Text size="xs" c="dimmed">{t('webStudioWizard.preview.lengthLabel')}</Text>
            <SegmentedControl
              size="xs"
              value={length}
              onChange={(v) => setLength(v as '5' | '10' | 'full')}
              data={[
                { value: '5', label: t('webStudioWizard.preview.test', { n: 5 }) },
                { value: '10', label: t('webStudioWizard.preview.test', { n: 10 }) },
                { value: 'full', label: t('webStudioWizard.preview.full') },
              ]}
              data-testid="studio-avatar-length"
            />
          </Group>
          <Text size="xs" c="dimmed">{length === 'full' ? t('webStudioWizard.preview.fullHelp') : t('webStudioWizard.preview.testHelp')}</Text>
          {!working && clip.data?.testUrl && clip.data.testSeconds && (
            <Stack gap={4}>
              <Text size="sm" fw={600}>{t('webStudioWizard.preview.testReady', { n: clip.data.testSeconds })}</Text>
              <video key={clip.data.testUrl} src={clip.data.testUrl} controls playsInline style={{ width: '100%', maxWidth: 360, maxHeight: 460, borderRadius: 8 }} />
            </Stack>
          )}
          {working ? (
            <Group gap="xs" wrap="nowrap"><Loader size="xs" /><Text size="sm" c="dimmed">{statusText[status]}</Text></Group>
          ) : take ? (
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Text size="sm" fw={600}>{fixed ? t('webStudioWizard.preview.remakeHint') : t('webStudioWizard.preview.ready')}</Text>
              <Group gap="xs">
                <Button size="compact-sm" variant="light" leftSection={<IconPlayerPlay size={14} />} onClick={play}>
                  {playUrl ? t('webStudioSteps.record.hide') : t('webStudioSteps.record.play')}
                </Button>
                <Button size="compact-sm" variant={fixed ? 'filled' : 'default'} leftSection={<IconRefresh size={14} />} loading={make.isPending} disabled={!pick} onClick={() => make.mutate()}>
                  {t('webStudioWizard.preview.again')}
                </Button>
              </Group>
            </Group>
          ) : (
            <Stack gap={6} align="flex-start">
              <Text size="sm" c="dimmed">{t('webStudioWizard.preview.none')}</Text>
              <Button leftSection={<IconWand size={16} />} loading={make.isPending} disabled={!pick || !project.script} onClick={() => make.mutate()}>
                {t('webStudioWizard.preview.make')}
              </Button>
            </Stack>
          )}
          {status === 'failed' && clip.data?.error && (
            <Alert color="danger" p="xs">
              <Stack gap={6}>
                <Text size="sm">{clip.data.error}</Text>
                {clip.data.consentUrl && (
                  <Button component="a" href={clip.data.consentUrl} target="_blank" rel="noopener noreferrer" size="compact-sm" w="fit-content" data-testid="studio-avatar-consent-link">
                    {t('webStudioWizard.preview.consentLink')}
                  </Button>
                )}
              </Stack>
            </Alert>
          )}
          {playUrl && (
            <video src={playUrl} controls autoPlay playsInline onError={() => setPlayUrl(null)} style={{ width: '100%', maxWidth: 360, maxHeight: 460, borderRadius: 8 }} />
          )}
          <Text size="xs" c="dimmed">{t('webStudioWizard.preview.check')}</Text>
        </Stack>
      </Card>

      <WordFixes script={script} onSaved={() => setFixed(true)} />
      <OwnVoiceCard projectId={project.id} onChanged={() => setFixed(true)} />
      <Button size="compact-xs" variant="subtle" w="fit-content" onClick={onEditScript}>{t('webStudioWizard.preview.editScript')}</Button>

      <Text fw={600} size="sm">{t('webStudioWizard.preview.voiceTitle')}</Text>
      <VoiceStep detail={detail} config={config} onChanged={() => { setFixed(true); onChanged(); }} autoPick />
    </Stack>
  );
}

/** The name a presenter pick shows (a HeyGen look's name, or the free presenter's). */
function usePickName() {
  const { t } = useT();
  return (pick: WizardAvatarPick | null | undefined): string =>
    !pick
      ? t('webStudioWizard.avatar.none')
      : pick.source === 'heygen'
        ? pick.lookName || t('webStudioWizard.avatar.mine')
        : pick.stockId && pick.stockId in STOCK_KEYS
          ? t(STOCK_KEYS[pick.stockId as keyof typeof STOCK_KEYS])
          : (pick.stockId ?? '');
}

/**
 * The HeyGen way to use more than one avatar: every scene (script line) shows who says it, and any
 * scene can get another presenter. Empty = the main avatar picked in the avatar step.
 */
function SceneAvatars({ projectId, text, own }: { projectId: string; text: string; own: boolean }) {
  const { t } = useT();
  const nameOf = usePickName();
  const main = savedAvatarPick(projectId);
  const [picks, setPicks] = useState<Array<WizardAvatarPick | null>>(() => savedSceneAvatars(projectId));
  const lines = useMemo(() => scriptFromPasted(text, 'en').lines.map((l) => l.text), [text]);
  const presenters = useQuery({
    queryKey: ['video-studio', 'presenters'],
    queryFn: () => videoStudioService.listPresenters(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const options = useMemo(() => {
    const out: Array<{ value: string; label: string; pick: WizardAvatarPick }> = [];
    const looks = presenters.data?.heygen.looks ?? [];
    for (const look of [...looks.filter((l) => l.own), ...(own ? looks.filter((l) => !l.own).slice(0, 10) : looks.filter((l) => !l.own))]) {
      const pick: WizardAvatarPick = { source: 'heygen', lookId: look.id, lookName: look.name };
      out.push({ value: avatarPickId(pick), label: look.name, pick });
    }
    for (const id of presenters.data?.studio.stockIds ?? []) {
      const pick: WizardAvatarPick = { source: 'studio', stockId: id, backgroundId: main?.source === 'studio' ? (main.backgroundId ?? 'studio') : 'studio' };
      out.push({ value: avatarPickId(pick), label: `${nameOf(pick)} · ${t('webStudioVoice.presenter.free')}`, pick });
    }
    return out;
  }, [presenters.data, own, main, nameOf, t]);
  if (!main || !lines.length) return null;
  const setLine = (i: number, value: string | null) => {
    const next = Array.from({ length: Math.max(picks.length, lines.length) }, (_, j) => picks[j] ?? null);
    const opt = options.find((o) => o.value === value);
    next[i] = opt && opt.value !== avatarPickId(main) ? opt.pick : null;
    setPicks(next);
    saveSceneAvatars(projectId, next);
  };
  const cast = new Set(lines.map((_, i) => avatarPickId(picks[i] ?? main)));
  return (
    <Card withBorder padding="sm" data-testid="studio-scene-avatars">
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Text size="sm" fw={600}>{t('webStudioWizard.scenes.title')}</Text>
          <Badge variant="light" leftSection={<IconUsers size={12} />}>{t('webStudioWizard.scenes.count', { n: cast.size })}</Badge>
        </Group>
        <Text size="xs" c="dimmed">{t('webStudioWizard.scenes.help', { name: nameOf(main) })}</Text>
        {lines.map((line, i) => (
          <Group key={i} gap="xs" wrap="nowrap" align="center">
            <Badge variant="default" w={34} style={{ flexShrink: 0 }}>{i + 1}</Badge>
            <Text size="sm" lineClamp={2} style={{ flex: 1, minWidth: 0 }}>{line}</Text>
            <Select
              size="xs"
              w={190}
              style={{ flexShrink: 0 }}
              searchable
              aria-label={t('webStudioWizard.scenes.who', { n: i + 1 })}
              value={avatarPickId(picks[i] ?? main)}
              onChange={(v) => setLine(i, v)}
              data={[
                { value: avatarPickId(main), label: `${nameOf(main)} · ${t('webStudioWizard.scenes.main')}` },
                ...options.filter((o) => o.value !== avatarPickId(main)).map(({ value, label }) => ({ value, label })),
              ]}
              allowDeselect={false}
            />
          </Group>
        ))}
      </Stack>
    </Card>
  );
}

/**
 * Avatar video, script step (the HeyGen way): paste the script in one box. Its language and its
 * length are read from it (only the language's name is shown, there is nothing to pick); each scene
 * can get its own avatar; no script yet → the AI writes one from a line about the video, following
 * a skill picked here (or one uploaded right here).
 */
export function PasteScriptPanel({
  projectId,
  text,
  onText,
  aspect,
  onAspect,
  own = false,
  sceneAvatars = false,
}: {
  projectId: string;
  text: string;
  onText: (text: string) => void;
  /** "I will speak myself": where it is posted (the shape), until the first take is recorded. */
  aspect?: StudioAspect;
  onAspect?: (a: StudioAspect) => void;
  /** "My AI avatar": the person's own avatars first in the scene lists. */
  own?: boolean;
  /** Avatar videos: pick the avatar of each scene (line). */
  sceneAvatars?: boolean;
}) {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const [topic, setTopic] = useState('');
  // The default recipe is picked from the start (the server uses it when none is sent anyway).
  const [skillId, setSkillId] = useState<string | null>(DEFAULT_STUDIO_SKILL_ID);
  const [draft, setDraft] = useState<{ draft: StudioSkillDraft; notes: string[] } | null>(null);
  const code = detectScriptLanguageCode(text);
  const seconds = scriptSeconds(text);
  const skillsQuery = useQuery({ queryKey: STUDIO_SKILLS_KEY, queryFn: () => studioLibraryService.listSkills(), retry: false });
  const skills = skillsQuery.data?.skills ?? [];
  const zipMb = skillsQuery.data?.limits.maxSkillZipMb ?? 0;
  const write = useMutation({
    mutationFn: () =>
      videoStudioService.generateScript(projectId, { topic: topic.trim(), targetSeconds: 30, ...(skillId ? { skillIds: [skillId] } : {}) }),
    onSuccess: (p) => onText(scriptText(p.script)),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const parse = useMutation({
    mutationFn: (file: File) => studioLibraryService.parseSkill(file),
    onSuccess: (r) => setDraft({ draft: r.draft, notes: r.notes }),
    onError: (e: Error) => notifications.show({ color: 'danger', title: t('webStudioSkills.skills.importFailed'), message: e.message }),
  });
  const pickFile = (file: File | null) => {
    if (!file) return;
    if (zipMb && file.size > zipMb * 1024 * 1024) {
      notifications.show({ color: 'danger', message: t('webStudioSkills.skills.tooBig', { mb: zipMb }) });
      return;
    }
    parse.mutate(file);
  };
  return (
    <Stack gap="sm">
      <Textarea
        label={sceneAvatars ? t('webStudioWizard.paste.label') : t('webStudioWizard.about.scriptLabel')}
        placeholder={t('webStudioWizard.paste.placeholder')}
        autosize
        minRows={8}
        maxRows={20}
        value={text}
        onChange={(e) => onText(e.currentTarget.value)}
        data-testid="studio-paste-script"
      />
      <Group gap="xs" wrap="wrap">
        <Badge variant="light" leftSection={<IconClock size={12} />}>
          {seconds ? t('webStudioWizard.paste.seconds', { n: seconds }) : t('webStudioWizard.paste.empty')}
        </Badge>
        {!!text.trim() && (
          <Badge variant="light" color="neutral" leftSection={<IconLanguage size={12} />} data-testid="studio-paste-language">
            {t('webStudioWizard.paste.languageIs', { name: languageName(code, locale, t('webStudioWizard.lang.hinglish')) })}
          </Badge>
        )}
      </Group>
      <Text size="xs" c="dimmed">{t('webStudioWizard.paste.help')}</Text>
      {aspect && onAspect && (
        <Group gap={6} wrap="wrap">
          <Text size="xs" c="dimmed">{t('webStudioWizard.about.aspect')}</Text>
          {WIZARD_ASPECTS.map((a) => (
            <Button key={a} size="compact-xs" variant={aspect === a ? 'filled' : 'default'} onClick={() => onAspect(a)}>
              {t(`webStudioWizard.aspect.${aspectKey(a)}` as AppKey)}
            </Button>
          ))}
        </Group>
      )}
      {sceneAvatars && !!text.trim() && <SceneAvatars projectId={projectId} text={text} own={own} />}
      <Card withBorder padding="sm">
        <Stack gap={6}>
          <Text size="sm" fw={600}>{t('webStudioWizard.paste.noScript')}</Text>
          <TextInput
            placeholder={t('webStudioWizard.paste.topicPlaceholder')}
            value={topic}
            onChange={(e) => setTopic(e.currentTarget.value)}
          />
          <Group gap="xs" wrap="wrap" align="flex-end">
            <Select
              style={{ flex: 1, minWidth: 200 }}
              size="sm"
              label={t('webStudioWizard.paste.skill')}
              placeholder={t('webStudioWizard.paste.skillNone')}
              clearable
              searchable
              value={skillId}
              onChange={setSkillId}
              data={skills.map((s) => ({ value: s.id, label: s.name }))}
              nothingFoundMessage={t('webStudioWizard.paste.skillEmpty')}
              data-testid="studio-paste-skill"
            />
            {(() => {
              const picked = skills.find((s) => s.id === skillId);
              return picked ? <SkillSampleButton slug={picked.slug} name={picked.name} /> : null;
            })()}
            <FileButton onChange={pickFile} accept=".zip,.md,.markdown,.txt,application/zip,text/markdown,text/plain">
              {(props) => (
                <Button {...props} variant="default" leftSection={<IconFileUpload size={16} />} loading={parse.isPending}>
                  {t('webStudioWizard.paste.skillUpload')}
                </Button>
              )}
            </FileButton>
          </Group>
          <Button w="fit-content" leftSection={<IconWand size={16} />} loading={write.isPending} disabled={!topic.trim()} onClick={() => write.mutate()}>
            {t('webStudioWizard.paste.write')}
          </Button>
        </Stack>
      </Card>
      {/* An uploaded skill is read first and shown to check, then saved and picked for this script. */}
      <SkillEditor
        opened={!!draft}
        onClose={() => setDraft(null)}
        initial={draft?.draft ?? null}
        notes={draft?.notes}
        onSaved={(s) => {
          setDraft(null);
          setSkillId(s.id);
          void queryClient.invalidateQueries({ queryKey: STUDIO_SKILLS_KEY });
        }}
      />
    </Stack>
  );
}

type HeygenVoice = HeyGenOptions['voices'][number];

/**
 * The HeyGen voices for the Listen step picker: the picked avatar's own voice first, then the
 * org's other avatar voices, then HeyGen's library (the video's language first). The voice in use
 * is always listed, even when the HeyGen list did not load.
 */
export function heygenVoiceOptions(
  voices: HeygenVoice[],
  avatarVoiceId: string | null,
  currentId: string | null,
  language: string | null,
  labels: { avatar: string; own: string; library: string },
) {
  const lang = String(language || '').toLowerCase();
  const wanted = lang.startsWith('hi') ? 'hindi' : lang.startsWith('en') ? 'english' : lang;
  const label = (v: HeygenVoice) => [v.name, v.language, v.gender].filter(Boolean).join(' · ');
  const seen = new Set<string>();
  const take = (v: HeygenVoice) => !!v.id && !seen.has(v.id) && (seen.add(v.id), true);
  const groups: { group: string; items: { value: string; label: string }[] }[] = [];
  if (avatarVoiceId) {
    seen.add(avatarVoiceId);
    const own = voices.find((v) => v.id === avatarVoiceId);
    groups.push({ group: labels.avatar, items: [{ value: avatarVoiceId, label: own ? label(own) : labels.avatar }] });
  }
  const mine = voices.filter((v) => v.own).filter(take);
  if (mine.length) groups.push({ group: labels.own, items: mine.map((v) => ({ value: v.id, label: label(v) })) });
  const rank = (v: HeygenVoice) => (wanted && String(v.language || '').toLowerCase().includes(wanted) ? 0 : 1);
  const lib = voices.filter((v) => !v.own).filter(take).sort((a, b) => rank(a) - rank(b));
  const libItems = lib.map((v) => ({ value: v.id, label: label(v) }));
  if (currentId && !seen.has(currentId)) libItems.unshift({ value: currentId, label: currentId });
  if (libItems.length) groups.push({ group: labels.library, items: libItems });
  return groups;
}

/**
 * Avatar video, listen step: hear the script in the voice first (audio only, quick and cheap),
 * fix words it says wrong or change the voice, and listen again, before any lip-sync clip.
 */
export function ListenPanel({
  detail,
  config,
  onChanged,
  onEditScript,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
  onEditScript: () => void;
}) {
  const { t } = useT();
  const { project } = detail;
  const [audio, setAudio] = useState<{ url: string; seconds: number } | null>(null);
  const [stale, setStale] = useState(false);
  const script = (project.script?.lines ?? []).map((l) => l.text).join(' ');
  // The HeyGen avatar's own voice (default) or the AI voice.
  const savedPick = savedAvatarPick(project.id);
  // A pick saved before looks carried their voice (or a look with none): find it in the presenter list.
  const presenters = useQuery({
    queryKey: ['video-studio', 'presenters'],
    queryFn: () => videoStudioService.listPresenters(),
    enabled: savedPick?.source === 'heygen' && !savedPick.voiceId,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const listedVoice =
    savedPick?.source === 'heygen' && !savedPick.voiceId && !presenters.data?.heygen.platform
      ? presenters.data?.heygen.looks.find((l) => l.id === savedPick.lookId)?.voiceId ?? null
      : null;
  const pick: WizardAvatarPick | null = savedPick && listedVoice ? { ...savedPick, voiceId: listedVoice } : savedPick;
  const pickVoice = pick?.source === 'heygen' && pick.voiceId ? pick : null;
  const voiceQuery = useQuery({
    queryKey: ['video-studio', 'avatar-voice', project.id],
    queryFn: () => videoStudioService.getAvatarVoice(project.id),
    enabled: !!pickVoice,
    retry: false,
  });
  // Every HeyGen voice the org may use (its avatars' voices first, then HeyGen's library), so the
  // video can speak in another voice than the picked avatar's (Sourabh, 2026-11-24).
  const heygenOptions = useQuery({
    queryKey: HEYGEN_OPTIONS_KEY,
    queryFn: fetchHeyGenOptions,
    enabled: !!pickVoice,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const heardVoice = voiceQuery.data?.avatarVoice?.voiceId ?? null;
  const useOwn = !!pickVoice && !!heardVoice;
  const voiceData = useMemo(
    () => heygenVoiceOptions(heygenOptions.data?.voices ?? [], pickVoice?.voiceId ?? null, heardVoice, project.language ?? null, {
      avatar: t('webStudioWizard.avatarVoice.thisAvatar'),
      own: t('webStudioWizard.avatarVoice.yourVoices'),
      library: t('webStudioWizard.avatarVoice.library'),
    }),
    [heygenOptions.data?.voices, pickVoice?.voiceId, heardVoice, project.language, t],
  );
  const previewUrl = heygenOptions.data?.voices.find((v) => v.id === heardVoice)?.previewAudioUrl ?? null;
  const setVoice = useMutation({
    mutationFn: (voiceId: string | null) =>
      videoStudioService.setAvatarVoice(
        project.id,
        voiceId ? { voiceId, ...(voiceId === pickVoice?.voiceId && pickVoice?.lookId ? { lookId: pickVoice.lookId } : {}) } : { voiceId: null },
      ),
    onSuccess: () => {
      setStale(!!audio);
      void voiceQuery.refetch();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const listen = useMutation({
    mutationFn: () => videoStudioService.listenAvatarVoice(project.id),
    onSuccess: (r) => {
      setAudio({ url: r.url, seconds: Math.round(r.durationMs / 1000) });
      setStale(false);
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  return (
    <Stack gap="sm">
      <Card withBorder padding="sm" data-testid="studio-avatar-listen">
        <Stack gap="xs">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm" fw={600}>{audio && !stale ? t('webStudioWizard.listen.ready', { n: audio.seconds }) : t('webStudioWizard.listen.first')}</Text>
            <Button
              size="compact-sm"
              variant={audio && !stale ? 'default' : 'filled'}
              leftSection={audio ? <IconRefresh size={14} /> : <IconHeadphones size={14} />}
              loading={listen.isPending}
              onClick={() => listen.mutate()}
            >
              {audio ? t('webStudioWizard.listen.again') : t('webStudioWizard.listen.make')}
            </Button>
          </Group>
          {audio && <audio key={audio.url} src={audio.url} controls autoPlay style={{ width: '100%' }} />}
          {stale && <Text size="xs" c="warning">{t('webStudioWizard.listen.stale')}</Text>}
          <Text size="xs" c="dimmed">{t('webStudioWizard.listen.help')}</Text>
        </Stack>
      </Card>
      {pickVoice && (
        <Card withBorder padding="sm" data-testid="studio-avatar-voice-choice">
          <Stack gap={6}>
            <Text size="sm" fw={600}>{t('webStudioWizard.avatarVoice.title')}</Text>
            <SegmentedControl
              value={useOwn ? 'avatar' : 'ai'}
              disabled={setVoice.isPending}
              onChange={(v) => setVoice.mutate(v === 'avatar' ? (pickVoice.voiceId as string) : null)}
              data={[
                { value: 'avatar', label: t('webStudioWizard.avatarVoice.own') },
                { value: 'ai', label: t('webStudioWizard.avatarVoice.ai') },
              ]}
            />
            {useOwn && (
              <Group gap="xs" align="flex-end" wrap="wrap">
                <Select
                  style={{ flex: 1, minWidth: 220 }}
                  size="sm"
                  label={t('webStudioWizard.avatarVoice.pick')}
                  searchable
                  allowDeselect={false}
                  value={heardVoice}
                  data={voiceData}
                  disabled={setVoice.isPending}
                  rightSection={heygenOptions.isFetching ? <Loader size={14} /> : undefined}
                  nothingFoundMessage={t('webStudioWizard.avatarVoice.none')}
                  onChange={(v) => {
                    if (v && v !== heardVoice) setVoice.mutate(v);
                  }}
                  data-testid="studio-avatar-voice-pick"
                />
                {previewUrl && <audio key={previewUrl} src={previewUrl} controls style={{ height: 34, maxWidth: 260 }} />}
              </Group>
            )}
            <Text size="xs" c="dimmed">{useOwn ? t('webStudioWizard.avatarVoice.ownHelp') : t('webStudioWizard.avatarVoice.aiHelp')}</Text>
          </Stack>
        </Card>
      )}
      <WordFixes script={script} onSaved={() => setStale(true)} />
      <OwnVoiceCard projectId={project.id} onChanged={() => setStale(true)} />
      <Button size="compact-xs" variant="subtle" w="fit-content" onClick={onEditScript}>{t('webStudioWizard.preview.editScript')}</Button>
      {!useOwn && (
        <>
          <Text fw={600} size="sm">{t('webStudioWizard.preview.voiceTitle')}</Text>
          <VoiceStep detail={detail} config={config} onChanged={() => { setStale(!!audio); onChanged(); }} autoPick />
        </>
      )}
    </Stack>
  );
}
