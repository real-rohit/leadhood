'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Group,
  Modal,
  MultiSelect,
  SegmentedControl,
  Select,
  Slider,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { fetchAvatarOptions } from '@/components/video-studio/avatar/api';
import { SitesService } from '@/services/sites.service';
import { SocialService } from '@/services/social.service';
import {
  STUDIO_ASPECTS,
  STUDIO_PROJECT_MODES,
  type StudioAspect,
  type StudioConfig,
  type StudioProject,
  type StudioBuildPreset,
  type StudioProjectMode,
  type StudioScriptSource,
  videoStudioService,
} from '@/services/video-studio.service';
import { StudioBrainstorm } from './brainstorm/StudioBrainstorm';

/** The script writer takes at most this many products (backend MAX_SOURCE_PRODUCTS). */
export const STUDIO_MAX_SOURCE_PRODUCTS = 5;
const TONES: NonNullable<StudioScriptSource['tone']>[] = ['friendly', 'expert', 'energetic', 'calm'];
const LENGTH_MARKS = [15, 30, 45, 60, 90, 120];

/**
 * Catalogue search as a multi-select: the same source and pattern as the product video wizard's
 * picker (`SitesService.products`), so both video makers find the same products.
 */
export function StudioProductSearch({
  value,
  onChange,
  max = STUDIO_MAX_SOURCE_PRODUCTS,
  label,
  description,
  disabled,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  max?: number;
  label?: string;
  description?: string;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const { data = [] } = useQuery({
    queryKey: ['video-products', q],
    queryFn: () => SitesService.products(q),
    retry: false,
  });
  return (
    <MultiSelect
      label={label ?? t('webStudio.new.products')}
      description={description ?? t('webStudio.new.productsHelp', { n: value.length, max })}
      placeholder={t('webStudio.new.productsSearch')}
      searchable
      clearable
      disabled={disabled}
      searchValue={q}
      onSearchChange={setQ}
      filter={({ options }) => options}
      maxValues={max}
      value={value}
      data={[
        ...value.map((id) => ({
          value: id,
          label: names[id] ?? data.find((p) => p.id === id)?.name ?? t('webStudio.new.productPicked'),
        })),
        ...data.filter((p) => !value.includes(p.id)).map((p) => ({ value: p.id, label: p.name })),
      ]}
      onChange={(ids) => {
        setNames((n) => ({ ...n, ...Object.fromEntries(data.map((p) => [p.id, p.name])) }));
        onChange(ids);
      }}
    />
  );
}

/** Query key of the avatar module options (`GET /video-studio/avatar/options`). */
export const STUDIO_AVATAR_OPTIONS_KEY = ['video-studio', 'avatar-options'] as const;

/**
 * Modes a new video may use: on camera always; faceless when the org's faceless setting is on;
 * avatar when the avatar module is on for the org.
 */
export function studioAvailableModes(config: StudioConfig, avatarEnabled: boolean): StudioProjectMode[] {
  return STUDIO_PROJECT_MODES.filter(
    (m) => m === 'on_camera' || (m === 'faceless' && config.settings.faceless?.enabled === true) || (m === 'avatar' && avatarEnabled),
  );
}

/**
 * Ready-made ways a new video can be made: the modes above, then Pure AI (an AI clip for every
 * scene) and Custom (pick presenter, voice and scenes in the Build card).
 */
export function studioAvailablePresets(config: StudioConfig, avatarEnabled: boolean): StudioBuildPreset[] {
  return [...studioAvailableModes(config, avatarEnabled).filter((m) => m !== 'custom'), 'pure_ai', 'custom'] as StudioBuildPreset[];
}

/** The two ways into a new video: today's form, or a chat with the AI that suggests ideas. */
type NewVideoWay = 'quick' | 'brainstorm';

/**
 * "New video": "Quick" (the form below) or "Brainstorm with AI" (StudioBrainstorm). Quick: how it is made (on camera / faceless / avatar), what the video is about (topic, products, a live offer, a post idea), how long,
 * which shape and tone. Creates the project, asks the AI for the script, then opens the workspace.
 */
export function NewProjectDialog({
  opened,
  onClose,
  config,
  onCreated,
}: {
  opened: boolean;
  onClose: () => void;
  config: StudioConfig;
  /** Called with the new project (its script is written when `scriptReady`). */
  onCreated: (project: StudioProject, scriptReady: boolean) => void;
}) {
  const { t } = useT();
  const defaults = config.settings;
  const [topic, setTopic] = useState('');
  const [brief, setBrief] = useState('');
  const [productIds, setProductIds] = useState<string[]>([]);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [postIdeaId, setPostIdeaId] = useState<string | null>(null);
  const [targetSeconds, setTargetSeconds] = useState<number>(defaults.targetSeconds);
  const [aspect, setAspect] = useState<StudioAspect>(defaults.defaultAspect);
  const [tone, setTone] = useState<NonNullable<StudioScriptSource['tone']>>('friendly');
  const [stage, setStage] = useState<'idle' | 'creating' | 'writing'>('idle');
  const [mode, setMode] = useState<StudioBuildPreset>('on_camera');
  const [way, setWay] = useState<NewVideoWay>('quick');
  const [brainstormBusy, setBrainstormBusy] = useState(false);

  const { data: avatarOptions } = useQuery({
    queryKey: STUDIO_AVATAR_OPTIONS_KEY,
    queryFn: () => fetchAvatarOptions(),
    enabled: opened,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const modes = studioAvailablePresets(config, avatarOptions?.enabled === true);
  const pickedMode: StudioBuildPreset = modes.includes(mode) ? mode : 'on_camera';

  // A fresh form each time it opens, on the org's current defaults.
  useEffect(() => {
    if (!opened) return;
    setTopic('');
    setBrief('');
    setProductIds([]);
    setOfferId(null);
    setPostIdeaId(null);
    setTargetSeconds(defaults.targetSeconds);
    setAspect(defaults.defaultAspect);
    setTone('friendly');
    setMode('on_camera');
    setStage('idle');
    setWay('quick');
  }, [opened, defaults.targetSeconds, defaults.defaultAspect]);

  const { data: offers = [] } = useQuery({
    queryKey: ['studio-new-offers'],
    queryFn: () => SocialService.offers.list(),
    enabled: opened,
    retry: false,
    staleTime: 60_000,
  });
  const liveOffers = offers.filter((o) => o.state === 'live');
  const { data: ideaTopics = [] } = useQuery({
    queryKey: ['studio-new-ideas'],
    queryFn: async () => (await SocialService.ideas()).ideas?.topics ?? [],
    enabled: opened,
    retry: false,
    staleTime: 60_000,
  });

  const hasSubject = Boolean(topic.trim() || brief.trim() || productIds.length || offerId || postIdeaId);
  const busy = stage !== 'idle' || brainstormBusy;

  const create = useMutation({
    mutationFn: async () => {
      const source: StudioScriptSource = {
        topic: topic.trim() || null,
        brief: brief.trim() || null,
        productIds,
        offerId,
        postIdeaId,
        targetSeconds,
        tone,
      };
      setStage('creating');
      const project = await videoStudioService.createProject({
        title: topic.trim() ? topic.trim().slice(0, 80) : undefined,
        aspect,
        source,
        preset: pickedMode,
      });
      setStage('writing');
      try {
        const withScript = await videoStudioService.generateScript(project.id);
        return { project: withScript, scriptReady: true };
      } catch (e) {
        // The project exists; the script can be written again from the Script step.
        notifications.show({
          color: 'warning',
          title: t('webStudio.new.scriptFailedTitle'),
          message: e instanceof Error ? e.message : t('webStudio.new.scriptFailedBody'),
        });
        return { project, scriptReady: false };
      }
    },
    onSuccess: ({ project, scriptReady }) => {
      setStage('idle');
      onCreated(project, scriptReady);
    },
    onError: (e: Error) => {
      setStage('idle');
      notifications.show({ color: 'danger', message: e.message });
    },
  });

  return (
    <Modal
      opened={opened}
      onClose={() => !busy && onClose()}
      title={<Text fw={600}>{t('webStudio.new.title')}</Text>}
      size={way === 'brainstorm' ? 1100 : 'lg'}
      closeOnClickOutside={!busy}
      closeOnEscape={!busy}
    >
      <Stack gap="md">
        <SegmentedControl
          value={way}
          disabled={busy}
          onChange={(v) => setWay(v as NewVideoWay)}
          data={[
            { value: 'quick', label: t('webStudioBrainstorm.way.quick') },
            { value: 'brainstorm', label: t('webStudioBrainstorm.way.brainstorm') },
          ]}
        />

        {/* Both stay mounted, so switching back and forth keeps the chat and the form. */}
        <Box display={way === 'brainstorm' ? undefined : 'none'}>
          <StudioBrainstorm
            config={config}
            modes={modes.filter((m): m is Exclude<StudioBuildPreset, 'custom'> => m !== 'custom')}
            liveOffers={liveOffers}
            onBusyChange={setBrainstormBusy}
            onCreated={onCreated}
          />
        </Box>

        <Stack gap="md" display={way === 'quick' ? undefined : 'none'}>
          <Text size="sm" c="dimmed">{t('webStudio.new.intro')}</Text>

          {modes.length > 1 && (
            <Stack gap={6}>
              <Text size="sm" fw={500}>{t('webStudio.new.mode')}</Text>
              <Select
                aria-label={t('webStudio.new.mode')}
                allowDeselect={false}
                value={pickedMode}
                disabled={busy}
                onChange={(v) => v && setMode(v as StudioBuildPreset)}
                data={modes.map((m) => ({ value: m, label: t(`webStudio.mode.${m}`) }))}
              />
              <Text size="xs" c="dimmed">{t(`webStudio.mode.${pickedMode}Help`)}</Text>
            </Stack>
          )}

          <TextInput
            label={t('webStudio.new.topic')}
            placeholder={t('webStudio.new.topicPlaceholder')}
            value={topic}
            maxLength={200}
            disabled={busy}
            onChange={(e) => setTopic(e.currentTarget.value)}
            data-autofocus
          />
          <Textarea
            label={t('webStudio.new.brief')}
            description={t('webStudio.new.briefHelp')}
            placeholder={t('webStudio.new.briefPlaceholder')}
            autosize
            minRows={2}
            maxRows={6}
            maxLength={1500}
            value={brief}
            disabled={busy}
            onChange={(e) => setBrief(e.currentTarget.value)}
          />

          <StudioProductSearch value={productIds} onChange={setProductIds} disabled={busy} />

          <Group grow align="flex-start" preventGrowOverflow={false} wrap="wrap">
            <Select
              label={t('webStudio.new.offer')}
              description={liveOffers.length ? t('webStudio.new.offerHelp') : t('webStudio.new.offerNone')}
              placeholder={t('webStudio.new.none')}
              clearable
              disabled={busy || !liveOffers.length}
              value={offerId}
              onChange={setOfferId}
              data={liveOffers.map((o) => ({ value: o.id, label: o.title }))}
              miw={220}
            />
            <Select
              label={t('webStudio.new.idea')}
              description={ideaTopics.length ? t('webStudio.new.ideaHelp') : t('webStudio.new.ideaNone')}
              placeholder={t('webStudio.new.none')}
              clearable
              searchable
              disabled={busy || !ideaTopics.length}
              value={postIdeaId}
              onChange={setPostIdeaId}
              // Ideas have no ids of their own: the backend finds one by its title.
              data={[...new Set(ideaTopics.map((i) => i.title).filter(Boolean))].map((title) => ({ value: title, label: title }))}
              miw={220}
            />
          </Group>

          <Stack gap={6} pb="md">
            <Text size="sm" fw={500}>{t('webStudio.new.length', { n: targetSeconds })}</Text>
            <Slider
              min={15}
              max={120}
              step={5}
              value={targetSeconds}
              disabled={busy}
              onChange={setTargetSeconds}
              label={(v) => t('webStudio.unit.seconds', { n: v })}
              marks={LENGTH_MARKS.map((v) => ({ value: v, label: String(v) }))}
            />
          </Stack>

          <Group align="flex-start" gap="lg" wrap="wrap">
            <Stack gap={6}>
              <Text size="sm" fw={500}>{t('webStudio.field.aspect')}</Text>
              <SegmentedControl
                value={aspect}
                disabled={busy}
                onChange={(v) => setAspect(v as StudioAspect)}
                data={STUDIO_ASPECTS.map((a) => ({ value: a, label: t(`webStudio.aspect.${a}`) }))}
              />
            </Stack>
            <Stack gap={6}>
              <Text size="sm" fw={500}>{t('webStudio.new.tone')}</Text>
              <SegmentedControl
                value={tone}
                disabled={busy}
                onChange={(v) => setTone(v as NonNullable<StudioScriptSource['tone']>)}
                data={TONES.map((v) => ({ value: v, label: t(`webStudio.tone.${v}`) }))}
              />
            </Stack>
          </Group>

          {!hasSubject && <Alert color="info" p="xs">{t('webStudio.new.needSubject')}</Alert>}
          {config.dryRun && <Alert color="warning" p="xs">{t('webStudio.dryRun.note')}</Alert>}

          <Group justify="flex-end" gap="sm" align="center">
            {busy && (
              <Text size="sm" c="dimmed" role="status">
                {stage === 'writing' ? t('webStudio.new.writing') : t('webStudio.new.creating')}
              </Text>
            )}
            <Button variant="default" disabled={busy} onClick={onClose}>{t('webStudio.action.cancel')}</Button>
            <Button
              leftSection={<IconSparkles size={16} />}
              loading={busy}
              disabled={!hasSubject}
              onClick={() => create.mutate()}
            >
              {t('webStudio.new.submit')}
            </Button>
          </Group>
        </Stack>
      </Stack>
    </Modal>
  );
}
