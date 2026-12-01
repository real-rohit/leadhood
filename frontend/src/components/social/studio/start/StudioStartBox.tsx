'use client';

import { useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Box,
  Button,
  CloseButton,
  Collapse,
  Group,
  Menu,
  Paper,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  ThemeIcon,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAdjustmentsHorizontal,
  IconAt,
  IconBook2,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconDiscount2,
  IconHome,
  IconLanguage,
  IconMovie,
  IconPaperclip,
  IconPhoto,
  IconSparkles,
  IconUser,
  IconVideo,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { fetchAvatarOptions } from '@/components/video-studio/avatar/api';
import {
  STUDIO_ASPECTS,
  type StudioAspect,
  type StudioBuildPreset,
  type StudioConfig,
  type StudioProject,
  type StudioScriptSource,
  videoStudioService,
} from '@/services/video-studio.service';
import {
  STUDIO_REFERENCES_KEY,
  STUDIO_SKILLS_KEY,
  mentionsInText,
  studioLibraryService,
  toTokens,
} from '@/services/video-studio-library.service';
import { cssVar } from '@/theme/tokens.generated';
import { STUDIO_AVATAR_OPTIONS_KEY, studioAvailablePresets } from '../NewProjectDialog';
import { EMPTY_MENTION_VALUE, ProductMentionInput, type MentionValue } from './ProductMentionInput';
import { studioAgentClient } from '../agent/studio-agent.client';
import { leaveStudioStartPrompt } from '../agent/recreate';
import { DirectorFace } from '../agent/DirectorFace';
import { useStudioAgentPersona } from '../agent/usePersona';

export type StudioPresenter = 'me' | 'avatar' | 'none';
const LENGTHS = [15, 30, 45, 60, 90];
const TONES: NonNullable<StudioScriptSource['tone']>[] = ['friendly', 'expert', 'energetic', 'calm'];
const LANGUAGES = ['en', 'hinglish', 'hi'] as const;
/** Pictures / clips attached on the start box (the server's own limit per video is 40). */
const MAX_ATTACHMENTS = 6;
const MAX_ATTACHMENT_MB = 200;
type AttachmentUse = 'background' | 'scene';
type Attachment = { id: string; file: File; use: AttachmentUse };
/** What the planner reads next to each attached file (English: the AI reads it). */
const ATTACHMENT_NOTES: Record<AttachmentUse, string> = {
  background: 'Background for the video: use this picture behind the speaker or the text in every scene.',
  scene: 'Show this in the video where it fits the words.',
};

/** Spoken length of a pasted script (about 2.5 words a second), 10–120 s. */
export function secondsForScript(script: string): number {
  const words = script.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(10, Math.min(120, Math.round(words / 2.5)));
}

/** The ready-made start points shown on a first visit (they fill the box, nothing is made yet). */
export const STUDIO_STARTERS = [
  { key: 'productHome', icon: IconHome, presenter: 'none' as StudioPresenter, skillId: 'starter:product-showcase', seconds: 30 },
  { key: 'talkingReel', icon: IconUser, presenter: 'me' as StudioPresenter, skillId: 'starter:presenter-explainer', seconds: 45 },
  { key: 'offerReel', icon: IconDiscount2, presenter: 'none' as StudioPresenter, skillId: null, seconds: 30 },
] as const;
export type StudioStarterKey = (typeof STUDIO_STARTERS)[number]['key'];

/**
 * A length written in the brief ("20 second reel", "30s", "1 minute", "1.5 min"), 15–120 s, or
 * null. Words in Hindi too (सेकंड, मिनट), since people type in their own language.
 */
export function secondsFromBrief(text: string): number | null {
  const m =
    /(\d+(?:\.\d+)?)\s*-?\s*(seconds?|secs?|s|सेकंड|minutes?|mins?|मिनट)(?![a-z])/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  const secs = /^(min|mins|minute|minutes|मिनट)$/.test(unit) ? n * 60 : n;
  if (!Number.isFinite(secs) || secs < 5 || secs > 600) return null;
  return Math.max(15, Math.min(120, Math.round(secs)));
}

/** Presenter → how the video is made: me = on camera; avatar; none = AI voice (faceless) or Pure AI. */
function presetFor(presenter: StudioPresenter, presets: StudioBuildPreset[]): StudioBuildPreset {
  if (presenter === 'me') return 'on_camera';
  if (presenter === 'avatar' && presets.includes('avatar')) return 'avatar';
  return presets.includes('faceless') ? 'faceless' : 'pure_ai';
}

/** A chip under the box that opens a small menu. Shows the picked value when there is one. */
function PickChip({
  icon,
  label,
  value,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  value?: string | null;
  children: React.ReactNode;
}) {
  return (
    <Menu position="bottom-start" shadow="md" width={280} withinPortal>
      <Menu.Target>
        <Button
          variant={value ? 'light' : 'default'}
          radius="xl"
          style={{ flexShrink: 0 }}
          size="sm"
          leftSection={icon}
          rightSection={<IconChevronDown size={14} />}
          styles={{ label: { maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' } }}
        >
          {value ?? label}
        </Button>
      </Menu.Target>
      <Menu.Dropdown mah={360} style={{ overflowY: 'auto' }}>{children}</Menu.Dropdown>
    </Menu>
  );
}

/**
 * Studio home's start: one "What video do you want?" box with chips (@product, skill, reference,
 * length, presenter). Smart defaults for the rest; "More options" holds shape and tone, and the
 * full form. One button writes the plan (script + scenes) and opens the video.
 */
export function StudioStartBox({
  config,
  onCreated,
  onAllOptions,
  showStarters,
}: {
  config: StudioConfig;
  onCreated: (project: Pick<StudioProject, 'id'>) => void;
  /** Opens the full "New video" form. */
  onAllOptions: () => void;
  /** First visit: the three starter cards under the box. */
  showStarters: boolean;
}) {
  const { t } = useT();
  const [value, setValue] = useState<MentionValue>(EMPTY_MENTION_VALUE);
  const [skillId, setSkillId] = useState<string | null>(null);
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const [pickedSeconds, setSeconds] = useState<number | null>(null);
  const [presenter, setPresenter] = useState<StudioPresenter>('me');
  const [aspect, setAspect] = useState<StudioAspect>(config.settings.defaultAspect);
  const [tone, setTone] = useState<NonNullable<StudioScriptSource['tone']>>('friendly');
  const [advanced, setAdvanced] = useState(false);
  const [stage, setStage] = useState<'idle' | 'creating' | 'writing' | 'uploading'>('idle');
  /** describe = Kiran writes the script; script = the person's own words, spoken as written. */
  const [mode, setMode] = useState<'describe' | 'script'>('describe');
  const [language, setLanguage] = useState<string>(config.settings.language || 'hinglish');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const persona = useStudioAgentPersona();
  /** Options the person picked by hand (the agent does not change those). */
  const touched = useRef(new Set<'tone' | 'presenter' | 'aspect'>());
  const insertAt = useRef<() => void>(() => {});

  const { data: avatarOptions } = useQuery({
    queryKey: STUDIO_AVATAR_OPTIONS_KEY,
    queryFn: () => fetchAvatarOptions(),
    retry: false,
    staleTime: 5 * 60_000,
  });
  const presets = studioAvailablePresets(config, avatarOptions?.enabled === true);
  const { data: skillsData } = useQuery({ queryKey: STUDIO_SKILLS_KEY, queryFn: () => studioLibraryService.listSkills(), retry: false });
  const { data: refsData } = useQuery({ queryKey: STUDIO_REFERENCES_KEY, queryFn: () => studioLibraryService.listReferences(), retry: false });
  const skills = skillsData?.skills ?? [];
  const references = (refsData?.references ?? []).filter((r) => r.status === 'ready');
  const skill = skills.find((s) => s.id === skillId) ?? null;
  const reference = references.find((r) => r.id === referenceId) ?? null;

  const text = value.text.trim();
  const busy = stage !== 'idle';
  const scriptMode = mode === 'script';
  // The chip follows a length written in the brief until the person picks one themselves; a
  // pasted script is as long as its words.
  const seconds = scriptMode
    ? secondsForScript(text)
    : (pickedSeconds ?? secondsFromBrief(text) ?? config.settings.targetSeconds);

  const addFiles = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    const ok = files.filter((f) => /^(image|video)\//.test(f.type) && f.size <= MAX_ATTACHMENT_MB * 1024 * 1024);
    if (ok.length < files.length) {
      notifications.show({ color: 'warning', message: t('webStudioSkills.attach.badFile', { mb: MAX_ATTACHMENT_MB }) });
    }
    setAttachments((prev) => {
      const room = MAX_ATTACHMENTS - prev.length;
      if (ok.length > room) {
        notifications.show({ color: 'warning', message: t('webStudioSkills.attach.tooMany', { n: MAX_ATTACHMENTS }) });
      }
      const hasBackground = prev.some((a) => a.use === 'background');
      return [
        ...prev,
        ...ok.slice(0, Math.max(0, room)).map((file, i) => ({
          id: `${Date.now()}-${i}-${file.name}`,
          file,
          // The first picture is the background unless one is picked already.
          use: (!hasBackground && i === 0 && file.type.startsWith('image/') ? 'background' : 'scene') as AttachmentUse,
        })),
      ];
    });
    if (fileInput.current) fileInput.current.value = '';
  };

  const create = useMutation({
    mutationFn: async () => {
      const mentions = mentionsInText(value.text, value.mentions);
      const brief = toTokens(text, mentions);
      const source: StudioScriptSource = {
        brief,
        productIds: mentions.map((m) => m.id).slice(0, 5),
        targetSeconds: seconds,
        tone,
        ...(skillId ? { skillIds: [skillId] } : {}),
        ...(referenceId ? { referenceIds: [referenceId] } : {}),
        ...(scriptMode ? { userScript: brief } : {}),
      };
      setStage('creating');
      // The pictures / clips go on the video before its script is planned, so the plan uses them.
      const uploadAttachments = async (projectId: string) => {
        if (!attachments.length) return;
        setStage('uploading');
        let failed = 0;
        for (const a of attachments) {
          try {
            await studioLibraryService.uploadProjectAsset(projectId, a.file, ATTACHMENT_NOTES[a.use]);
          } catch {
            failed++;
          }
        }
        if (failed) {
          notifications.show({ color: 'warning', message: t('webStudioSkills.attach.someFailed', { n: failed }) });
        }
      };
      // The options are a form the agent fills from what the person wrote ("30 sec reel, avatar,
      // calm"); a chip the person picked by hand stays as picked. A pasted script is not a brief,
      // so it is not read for options.
      let pick = { seconds, tone, presenter, aspect };
      if (!scriptMode) try {
        const presenters = (['me', 'avatar', 'none'] as StudioPresenter[]).filter((p) => p !== 'avatar' || presets.includes('avatar'));
        const fill = await studioAgentClient.formFill({
          form: 'studio_start',
          text,
          fields: [
            ...(pickedSeconds === null ? [{ id: 'seconds', label: t('webStudioSkills.chip.length'), type: 'number' as const, min: 10, max: 120 }] : []),
            ...(!touched.current.has('tone') ? [{ id: 'tone', label: t('webStudio.new.tone'), type: 'select' as const, options: TONES.map((v) => ({ value: v })) }] : []),
            ...(!touched.current.has('presenter') ? [{ id: 'presenter', label: t('webStudioSkills.chip.presenter'), type: 'select' as const, options: presenters.map((v) => ({ value: v })) }] : []),
            ...(!touched.current.has('aspect') ? [{ id: 'aspect', label: t('webStudio.field.aspect'), type: 'select' as const, options: STUDIO_ASPECTS.map((v) => ({ value: v })) }] : []),
          ],
          current: pick,
        });
        const v = fill?.values ?? {};
        pick = {
          seconds: typeof v.seconds === 'number' && v.seconds >= 10 && v.seconds <= 120 ? Math.round(v.seconds) : pick.seconds,
          tone: TONES.includes(v.tone as never) ? (v.tone as typeof tone) : pick.tone,
          presenter: presenters.includes(v.presenter as never) ? (v.presenter as StudioPresenter) : pick.presenter,
          aspect: STUDIO_ASPECTS.includes(v.aspect as never) ? (v.aspect as StudioAspect) : pick.aspect,
        };
        // Show what the agent picked on the chips too.
        if (pick.seconds !== seconds) setSeconds(pick.seconds);
        setTone(pick.tone);
        setPresenter(pick.presenter);
        setAspect(pick.aspect);
      } catch {
        /* the form keeps what it has */
      }
      // The chat-first studio: the server makes the project and the agent takes the first turn.
      const live = await studioAgentClient.start({
        prompt: brief.slice(0, 2000),
        aspect: pick.aspect,
        preset: presetFor(pick.presenter, presets),
        productIds: source.productIds ?? [],
        ...(skillId ? { skillIds: [skillId] } : {}),
        ...(referenceId ? { referenceIds: [referenceId] } : {}),
        targetSeconds: pick.seconds,
        tone: pick.tone,
        language,
        ...(scriptMode ? { userScript: brief.slice(0, 8000) } : {}),
      });
      if (live) {
        await uploadAttachments(live.projectId);
        return { id: live.projectId };
      }
      // No title: the server names the video after the script's title once it is written.
      const project = await videoStudioService.createProject({
        aspect: pick.aspect,
        language,
        source: { ...source, targetSeconds: pick.seconds, tone: pick.tone },
        preset: presetFor(pick.presenter, presets),
      });
      await uploadAttachments(project.id);
      // The chat opens with the brief as its first message.
      leaveStudioStartPrompt(project.id, text);
      setStage('writing');
      try {
        return await videoStudioService.generateScript(project.id);
      } catch (e) {
        notifications.show({
          color: 'warning',
          title: t('webStudio.new.scriptFailedTitle'),
          message: e instanceof Error ? e.message : t('webStudio.new.scriptFailedBody'),
        });
        return project;
      }
    },
    onSuccess: (project) => {
      setStage('idle');
      onCreated(project);
    },
    onError: (e: Error) => {
      setStage('idle');
      notifications.show({ color: 'danger', message: e.message });
    },
  });

  const applyStarter = (key: StudioStarterKey) => {
    const s = STUDIO_STARTERS.find((x) => x.key === key)!;
    setValue({ text: t(`webStudioSkills.starter.${key}.prompt`), mentions: [] });
    touched.current.add('presenter');
    setPresenter(s.presenter === 'avatar' && !presets.includes('avatar') ? 'none' : s.presenter);
    setSeconds(s.seconds);
    if (s.skillId && skills.some((x) => x.id === s.skillId)) setSkillId(s.skillId);
    if (key === 'productHome') requestAnimationFrame(() => insertAt.current());
  };

  const presenterLabel = t(`webStudioSkills.presenter.${presenter}`);

  return (
    <Stack gap="lg">
      <Paper withBorder radius="lg" p={{ base: 'md', sm: 'xl' }} shadow="xs" bg={cssVar.bg.card}>
        <Stack gap="md">
          <Group gap="md" wrap="nowrap" align="center">
            <DirectorFace state={busy ? 'thinking' : 'idle'} size={64} hue={persona.hue} accessory={persona.accessory} label={persona.name} />
            <Box style={{ minWidth: 0 }}>
              <Title order={3} fz={{ base: 'xl', sm: 26 }}>{t('webStudioSkills.start.title')}</Title>
              <Text size="sm" c="dimmed" mt={4}>{t('webStudioAgent.start.subtitle', { name: persona.name })}</Text>
            </Box>
          </Group>

          <SegmentedControl
            size="xs"
            radius="xl"
            w="fit-content"
            value={mode}
            disabled={busy}
            onChange={(v) => setMode(v as typeof mode)}
            data={[
              { value: 'describe', label: t('webStudioSkills.mode.describe') },
              { value: 'script', label: t('webStudioSkills.mode.script') },
            ]}
          />

          <ProductMentionInput
            aria-label={t('webStudioSkills.start.title')}
            placeholder={scriptMode ? t('webStudioSkills.mode.scriptPlaceholder') : t('webStudioSkills.start.placeholder')}
            value={value}
            onChange={setValue}
            insertRef={(fn) => {
              insertAt.current = fn;
            }}
            autosize
            minRows={3}
            maxRows={8}
            size="md"
            disabled={busy}
            data-autofocus
          />
          {scriptMode && (
            <Text size="xs" c="dimmed" mt={-8}>
              {t('webStudioSkills.mode.scriptHelp', { n: seconds })}
            </Text>
          )}

          <input
            ref={fileInput}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={(e) => addFiles(e.currentTarget.files)}
          />
          {attachments.length > 0 && (
            <Stack gap={6}>
              {attachments.map((a) => (
                <Group key={a.id} gap="xs" wrap="nowrap" justify="space-between">
                  <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                    {a.file.type.startsWith('video/') ? <IconMovie size={16} /> : <IconPhoto size={16} />}
                    <Text size="sm" truncate maw={220}>{a.file.name}</Text>
                  </Group>
                  <Group gap={6} wrap="nowrap">
                    <SegmentedControl
                      size="xs"
                      disabled={busy}
                      value={a.use}
                      onChange={(v) =>
                        setAttachments((prev) =>
                          prev.map((x) =>
                            x.id === a.id
                              ? { ...x, use: v as AttachmentUse }
                              : v === 'background' && x.use === 'background'
                                ? { ...x, use: 'scene' }
                                : x,
                          ),
                        )
                      }
                      data={[
                        { value: 'background', label: t('webStudioSkills.attach.background'), disabled: a.file.type.startsWith('video/') },
                        { value: 'scene', label: t('webStudioSkills.attach.scene') },
                      ]}
                    />
                    <CloseButton
                      size="sm"
                      disabled={busy}
                      aria-label={t('webStudioSkills.attach.remove')}
                      onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
                    />
                  </Group>
                </Group>
              ))}
            </Stack>
          )}

          {/* One row of chips; on a phone it scrolls sideways instead of stacking. */}
          <Group gap="xs" wrap="nowrap" style={{ overflowX: 'auto', scrollbarWidth: 'none' }} mx={-4} px={4} py={2}>
            <Button
              variant="default"
              radius="xl"
              size="sm"
              leftSection={<IconAt size={15} />}
              style={{ flexShrink: 0 }}
              disabled={busy}
              onClick={() => insertAt.current()}
            >
              {t('webStudioSkills.chip.product')}
            </Button>

            <Button
              variant={attachments.length ? 'light' : 'default'}
              radius="xl"
              size="sm"
              leftSection={<IconPaperclip size={15} />}
              style={{ flexShrink: 0 }}
              disabled={busy || attachments.length >= MAX_ATTACHMENTS}
              onClick={() => fileInput.current?.click()}
            >
              {attachments.length
                ? t('webStudioSkills.attach.chipCount', { n: attachments.length })
                : t('webStudioSkills.attach.chip')}
            </Button>

            <PickChip
              icon={<IconLanguage size={15} />}
              label=""
              value={
                (LANGUAGES as readonly string[]).includes(language)
                  ? t(`webStudio.lang.${language as (typeof LANGUAGES)[number]}`)
                  : language
              }
            >
              <Menu.Label>{t('webStudioSkills.chip.language')}</Menu.Label>
              {LANGUAGES.map((l) => (
                <Menu.Item key={l} onClick={() => setLanguage(l)} leftSection={l === language ? <IconCheck size={14} /> : <Box w={14} />}>
                  {t(`webStudio.lang.${l}`)}
                </Menu.Item>
              ))}
            </PickChip>

            <PickChip icon={<IconBook2 size={15} />} label={t('webStudioSkills.chip.skill')} value={skill?.name}>
              <Menu.Item onClick={() => setSkillId(null)} leftSection={!skillId ? <IconCheck size={14} /> : <Box w={14} />}>
                {t('webStudioSkills.chip.noSkill')}
              </Menu.Item>
              {skills.map((s) => (
                <Menu.Item
                  key={s.id}
                  onClick={() => setSkillId(s.id)}
                  leftSection={s.id === skillId ? <IconCheck size={14} /> : <Box w={14} />}
                >
                  <Text size="sm" lineClamp={1}>{s.name}</Text>
                  <Text size="xs" c="dimmed" lineClamp={1}>{s.starter ? t('webStudioSkills.skills.starterBadge') : s.description}</Text>
                </Menu.Item>
              ))}
            </PickChip>

            <PickChip icon={<IconVideo size={15} />} label={t('webStudioSkills.chip.reference')} value={reference?.title}>
              <Menu.Item onClick={() => setReferenceId(null)} leftSection={!referenceId ? <IconCheck size={14} /> : <Box w={14} />}>
                {t('webStudioSkills.chip.noReference')}
              </Menu.Item>
              {!references.length && (
                <Text size="xs" c="dimmed" px="sm" py={6}>{t('webStudioSkills.chip.noReferencesYet')}</Text>
              )}
              {references.map((r) => (
                <Menu.Item
                  key={r.id}
                  onClick={() => setReferenceId(r.id)}
                  leftSection={r.id === referenceId ? <IconCheck size={14} /> : <Box w={14} />}
                >
                  {r.title}
                </Menu.Item>
              ))}
            </PickChip>

            {!scriptMode && (
              <PickChip icon={<IconClock size={15} />} label="" value={t('webStudio.unit.seconds', { n: seconds })}>
                <Menu.Label>{t('webStudioSkills.chip.length')}</Menu.Label>
                {LENGTHS.map((n) => (
                  <Menu.Item key={n} onClick={() => setSeconds(n)} leftSection={n === seconds ? <IconCheck size={14} /> : <Box w={14} />}>
                    {t('webStudio.unit.seconds', { n })}
                  </Menu.Item>
                ))}
              </PickChip>
            )}

            <PickChip icon={<IconUser size={15} />} label="" value={presenterLabel}>
              <Menu.Label>{t('webStudioSkills.chip.presenter')}</Menu.Label>
              {(['me', 'avatar', 'none'] as StudioPresenter[])
                .filter((p) => p !== 'avatar' || presets.includes('avatar'))
                .map((p) => (
                  <Menu.Item key={p} onClick={() => {
                      touched.current.add('presenter');
                      setPresenter(p);
                    }} leftSection={p === presenter ? <IconCheck size={14} /> : <Box w={14} />}>
                    <Text size="sm">{t(`webStudioSkills.presenter.${p}`)}</Text>
                    <Text size="xs" c="dimmed">{t(`webStudioSkills.presenter.${p}Help`)}</Text>
                  </Menu.Item>
                ))}
            </PickChip>
          </Group>

          <Collapse expanded={advanced}>
            <Paper radius="md" p="md" bg={cssVar.bg.subtle}>
              <Group align="flex-start" gap="lg" wrap="wrap">
                <Stack gap={6}>
                  <Text size="sm" fw={500}>{t('webStudio.field.aspect')}</Text>
                  <SegmentedControl
                    value={aspect}
                    disabled={busy}
                    onChange={(v) => {
                      touched.current.add('aspect');
                      setAspect(v as StudioAspect);
                    }}
                    data={STUDIO_ASPECTS.map((a) => ({ value: a, label: t(`webStudio.aspect.${a}`) }))}
                  />
                </Stack>
                <Stack gap={6}>
                  <Text size="sm" fw={500}>{t('webStudio.new.tone')}</Text>
                  <SegmentedControl
                    value={tone}
                    disabled={busy}
                    onChange={(v) => {
                      touched.current.add('tone');
                      setTone(v as NonNullable<StudioScriptSource['tone']>);
                    }}
                    data={TONES.map((v) => ({ value: v, label: t(`webStudio.tone.${v}`) }))}
                  />
                </Stack>
              </Group>
              <Button variant="subtle" size="xs" mt="sm" px={0} onClick={onAllOptions} disabled={busy}>
                {t('webStudioSkills.start.allOptions')}
              </Button>
            </Paper>
          </Collapse>

          <Group justify="space-between" gap="sm" wrap="wrap">
            <Button
              variant="subtle"
              color="neutral"
              size="sm"
              leftSection={<IconAdjustmentsHorizontal size={16} />}
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
            >
              {advanced ? t('webStudioSkills.start.lessOptions') : t('webStudioSkills.start.moreOptions')}
            </Button>
            <Group gap="sm" wrap="nowrap" style={{ flexGrow: 1 }} justify="flex-end">
              {busy && (
                <Text size="sm" c="dimmed" role="status">
                  {stage === 'writing'
                    ? t('webStudioSkills.start.writing')
                    : stage === 'uploading'
                      ? t('webStudioSkills.attach.uploading')
                      : t('webStudio.new.creating')}
                </Text>
              )}
              <Button
                size="md"
                leftSection={<IconSparkles size={18} />}
                loading={busy}
                disabled={!text}
                onClick={() => create.mutate()}
              >
                {t('webStudioAgent.start.submit', { name: persona.name })}
              </Button>
            </Group>
          </Group>
        </Stack>
      </Paper>

      {showStarters && (
        <Stack gap="xs">
          <Text size="sm" fw={600}>{t('webStudioSkills.starter.title')}</Text>
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            {STUDIO_STARTERS.map((s) => (
              <UnstyledButton key={s.key} onClick={() => applyStarter(s.key)} disabled={busy} style={{ height: '100%' }}>
                <Paper withBorder radius="md" p="md" h="100%">
                  <Group gap="sm" wrap="nowrap" align="flex-start">
                    <ThemeIcon variant="light" size={40} radius="md">
                      <s.icon size={22} />
                    </ThemeIcon>
                    <Box>
                      <Text fw={600} size="sm">{t(`webStudioSkills.starter.${s.key}.title`)}</Text>
                      <Text size="xs" c="dimmed" mt={2}>{t(`webStudioSkills.starter.${s.key}.body`)}</Text>
                    </Box>
                  </Group>
                </Paper>
              </UnstyledButton>
            ))}
          </SimpleGrid>
        </Stack>
      )}
    </Stack>
  );
}

