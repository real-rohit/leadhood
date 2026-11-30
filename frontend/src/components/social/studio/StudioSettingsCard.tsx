'use client';

import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Divider,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconCoin } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { modelName, providerName } from './studio-tiers';
import { useCreditText } from '@/utils/ai-credits-rate';
import { CreditCapInput } from '@/components/billing/CreditCapInput';
import { CAPTION_STYLES, type CaptionStyle } from '@/services/videos.service';
import { CaptionStyleCards } from '@/components/social/video/CaptionStyleCards';
import { StudioFacelessSection, StudioPolishSection } from '@/components/social/studio/StudioFacelessPolishSettings';
import { StudioDefaultToolSelect } from '@/components/social/studio/process/StudioDefaultToolSelect';
import { StudioAiModelsSection } from '@/components/social/studio/StudioAiModelsSection';
import {
  STUDIO_ASPECTS,
  STUDIO_DEFAULT_FACELESS,
  STUDIO_DEFAULT_MODELS,
  STUDIO_DEFAULT_POLISH,
  TIMELINE_LOOK_PRESETS,
  type StudioAiModels,
  type StudioAspect,
  type StudioConfig,
  type StudioFacelessSettings,
  type StudioOrgSettings,
  type StudioPolishSettings,
  type StudioResolvedSettings,
  type StudioSettingsPatch,
  type StudioVideoModel,
  type StudioVideoProviderId,
  type TimelineLookPreset,
  type TimelineTransition,
  videoStudioService,
} from '@/services/video-studio.service';

const LANGUAGES = ['en', 'hinglish', 'hi'] as const;
const TRANSITIONS: TimelineTransition[] = ['cut', 'fade', 'slide', 'zoom'];
const AGGRESSIVENESS: StudioOrgSettings['autoCut']['aggressiveness'][] = ['gentle', 'normal', 'tight'];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Only the top-level keys that changed, so an untouched group is never sent (and never re-checked). */
export function studioSettingsPatch(saved: StudioOrgSettings, form: StudioOrgSettings): Partial<StudioOrgSettings> {
  const patch: Partial<StudioOrgSettings> = {};
  (Object.keys(form) as (keyof StudioOrgSettings)[]).forEach((key) => {
    if (!same(saved[key], form[key])) Object.assign(patch, { [key]: form[key] });
  });
  return patch;
}

/** Only the keys of a group that changed (faceless / polish merge key by key on the server). */
function groupPatch<T extends object>(saved: T, form: T): Partial<T> | undefined {
  const patch: Partial<T> = {};
  (Object.keys(form) as (keyof T)[]).forEach((key) => {
    if (!same(saved[key], form[key])) patch[key] = form[key];
  });
  return Object.keys(patch).length ? patch : undefined;
}

/** The server's settings with faceless / polish filled in (an older server may not send them). */
function withGroups(s: StudioResolvedSettings): StudioResolvedSettings {
  return {
    ...s,
    faceless: { ...STUDIO_DEFAULT_FACELESS, ...(s.faceless ?? {}) },
    polish: { ...STUDIO_DEFAULT_POLISH, ...(s.polish ?? {}) },
    models: { ...STUDIO_DEFAULT_MODELS, ...(s.models ?? {}) },
  };
}

/** The full settings change: base keys that changed plus the changed faceless / polish keys. */
export function studioResolvedSettingsPatch(saved: StudioResolvedSettings, form: StudioResolvedSettings): StudioSettingsPatch {
  const { faceless: sf, polish: sp, ...savedBase } = saved;
  const { faceless: ff, polish: fp, ...formBase } = form;
  const patch: StudioSettingsPatch = studioSettingsPatch(savedBase, formBase);
  const faceless = groupPatch<StudioFacelessSettings>(sf, ff);
  const polish = groupPatch<StudioPolishSettings>(sp, fp);
  if (faceless) patch.faceless = faceless;
  if (polish) patch.polish = polish;
  return patch;
}

/** $0.35, $1.50; three decimals only for prices under 10 cents ($0.025). */

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Stack gap="sm">
      <div>
        <Text fw={600}>{title}</Text>
        {hint && <Text size="xs" c="dimmed">{hint}</Text>}
      </div>
      {children}
    </Stack>
  );
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <Stack gap={6}>
      <div>
        <Text size="sm" fw={500}>{label}</Text>
        {hint && <Text size="xs" c="dimmed">{hint}</Text>}
      </div>
      {children}
    </Stack>
  );
}

/** What the chosen AI video model costs and can do, in one glance. */
function ModelFacts({ model, flow = false }: { model: StudioVideoModel; flow?: boolean }) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  const yesNo = (v: boolean | undefined) => (v ? t('webStudio.set.yes') : t('webStudio.set.no'));
  const facts: [string, string][] = [
    [t('webStudio.set.model.price'), flow ? t('webStudioFlow.credits') : t('webStudio.set.model.priceValue', { usd: creditCost(model.usdPerSecond) })],
    [t('webStudio.set.model.length'), t('webStudio.set.model.lengthValue', { min: model.minSeconds, max: model.maxSeconds })],
    [t('webStudio.set.model.aspects'), model.aspects.join(' · ')],
    [t('webStudio.set.model.imageToVideo'), yesNo(model.imageToVideo)],
    [t('webStudio.set.model.textToVideo'), yesNo(model.textToVideo)],
    [t('webStudio.set.model.audio'), yesNo(model.withAudio)],
  ];
  return (
    <Card withBorder radius="md" p="sm">
      <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs" verticalSpacing="xs">
        {facts.map(([label, value]) => (
          <div key={label}>
            <Text size="xs" c="dimmed">{label}</Text>
            <Text size="sm" fw={500}>{value}</Text>
          </div>
        ))}
      </SimpleGrid>
    </Card>
  );
}

/**
 * Studio settings: the org's defaults for every new Studio video. One control for every
 * `StudioOrgSettings` key; only an owner or admin can change them (others see them read-only).
 */
export function StudioSettingsCard({
  config,
  onSaved,
}: {
  config: StudioConfig;
  onSaved: (settings: StudioResolvedSettings) => void;
}) {
  const { t } = useT();
  const { cost: creditCost, cap: creditCap } = useCreditText();
  const saved = useMemo(() => withGroups(config.settings), [config.settings]);
  const canEdit = config.canEditSettings;
  const [form, setForm] = useState<StudioResolvedSettings>(saved);
  useEffect(() => setForm(saved), [saved]);

  const patch = useMemo(() => studioResolvedSettingsPatch(saved, form), [saved, form]);
  // "Generate with" tools for the default B-roll tool (prices for the default shape).
  const toolsQuery = useQuery({
    queryKey: ['video-studio', 'generate-tools', 'org', form.defaultAspect],
    queryFn: () => videoStudioService.generateTools({ aspect: form.defaultAspect }),
    enabled: config.enabled,
    retry: false,
    staleTime: 60_000,
  });
  const dirty = Object.keys(patch).length > 0;

  const save = useMutation({
    mutationFn: () => videoStudioService.updateSettings(patch),
    onSuccess: (settings) => {
      onSaved(settings);
      notifications.show({ color: 'success', message: t('webStudio.set.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const set = <K extends keyof StudioOrgSettings>(key: K, value: StudioOrgSettings[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const setTp = (p: Partial<StudioOrgSettings['teleprompter']>) =>
    setForm((f) => ({ ...f, teleprompter: { ...f.teleprompter, ...p } }));
  const setCut = (p: Partial<StudioOrgSettings['autoCut']>) =>
    setForm((f) => ({ ...f, autoCut: { ...f.autoCut, ...p } }));
  const setBroll = (p: Partial<StudioOrgSettings['broll']>) =>
    setForm((f) => ({ ...f, broll: { ...f.broll, ...p } }));
  const setFaceless = (p: Partial<StudioFacelessSettings>) =>
    setForm((f) => ({ ...f, faceless: { ...f.faceless, ...p } }));
  const setModel = (job: keyof StudioAiModels, model: string | null) =>
    setForm((f) => ({ ...f, models: { ...STUDIO_DEFAULT_MODELS, ...(f.models ?? {}), [job]: model } }));
  const setPolish = (p: Partial<StudioPolishSettings>) =>
    setForm((f) => ({ ...f, polish: { ...f.polish, ...p } }));
  const num = (v: string | number, fallback: number, min: number, max: number, whole = false) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
    return clamp(whole ? Math.round(v) : v, min, max);
  };

  // The mock provider is the dry-run stand-in: offered only in test mode (or when already saved).
  // Google Flow only while its Super Admin module is on (or when it is the saved provider).
  const providers = config.videoProviders.filter(
    (p) =>
      (p.id !== 'mock' || config.dryRun || form.broll.videoProvider === 'mock') &&
      (p.id !== 'flow' || config.flowModule !== false || form.broll.videoProvider === 'flow'),
  );
  const provider = providers.find((p) => p.id === form.broll.videoProvider) ?? null;
  const model = provider?.models.find((m) => m.id === form.broll.videoModel) ?? null;
  const aiVideo = form.broll.aiVideo;
  const worstCase = model ? form.broll.maxAiVideoClips * model.maxSeconds * model.usdPerSecond : null;
  const languageOptions = [
    ...LANGUAGES.map((l) => ({ value: l as string, label: t(`webStudio.lang.${l}`) })),
    ...(LANGUAGES.includes(form.language as (typeof LANGUAGES)[number]) ? [] : [{ value: form.language, label: form.language }]),
  ];
  const captionStyle: CaptionStyle = CAPTION_STYLES.includes(form.captionStyleId as CaptionStyle)
    ? (form.captionStyleId as CaptionStyle)
    : 'bold_pop';

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
          <div>
            <Title order={4}>{t('webStudio.set.title')}</Title>
            <Text size="sm" c="dimmed">{t('webStudio.set.desc')}</Text>
          </div>
          {config.dryRun && <Badge color="warning" variant="light">{t('webStudio.dryRun.badge')}</Badge>}
        </Group>
        {!canEdit && <Alert color="info" p="xs">{t('webStudio.set.ownerOnly')}</Alert>}

        {/* ---------------- Format and look ---------------- */}
        <Section title={t('webStudio.set.sec.format')} hint={t('webStudio.set.sec.formatHint')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Labeled label={t('webStudio.field.aspect')}>
              <SegmentedControl
                value={form.defaultAspect}
                disabled={!canEdit}
                onChange={(v) => set('defaultAspect', v as StudioAspect)}
                data={STUDIO_ASPECTS.map((a) => ({ value: a, label: t(`webStudio.aspect.${a}`) }))}
              />
            </Labeled>
            <Select
              label={t('webStudio.set.look')}
              description={t('webStudio.set.lookHelp')}
              allowDeselect={false}
              disabled={!canEdit}
              value={form.defaultLook}
              onChange={(v) => v && set('defaultLook', v as TimelineLookPreset)}
              data={TIMELINE_LOOK_PRESETS.map((l) => ({ value: l, label: t(`webStudio.look.${l}`) }))}
            />
            <Labeled label={t('webStudio.set.lookIntensity', { n: Math.round(form.lookIntensity * 100) })}>
              <Slider
                min={0}
                max={100}
                step={5}
                disabled={!canEdit}
                value={Math.round(form.lookIntensity * 100)}
                onChange={(v) => set('lookIntensity', clamp(v / 100, 0, 1))}
                label={(v) => `${v}%`}
              />
            </Labeled>
            <Labeled label={t('webStudio.set.targetSeconds', { n: form.targetSeconds })} hint={t('webStudio.set.targetSecondsHelp')}>
              <Slider
                min={15}
                max={120}
                step={5}
                disabled={!canEdit}
                value={form.targetSeconds}
                onChange={(v) => set('targetSeconds', v)}
                label={(v) => t('webStudio.unit.seconds', { n: v })}
              />
            </Labeled>
            <Select
              label={t('webStudio.set.language')}
              description={t('webStudio.set.languageHelp')}
              allowDeselect={false}
              disabled={!canEdit}
              value={form.language}
              onChange={(v) => v && set('language', v)}
              data={languageOptions}
            />
          </SimpleGrid>
        </Section>

        <Divider />

        {/* ---------------- AI model per job (Automatic = retired-model fallback) ---------------- */}
        <Section title={t('webStudioModels.sec')} hint={t('webStudioModels.secHint')}>
          <StudioAiModelsSection
            value={form.models}
            onChange={setModel}
            voice={{ provider: form.faceless.ttsProvider, model: form.faceless.ttsModel }}
            onVoiceChange={(provider, model) =>
              setFaceless({ ttsProvider: provider as StudioFacelessSettings['ttsProvider'], ttsModel: model })
            }
            canEdit={canEdit}
            enabled={config.enabled}
          />
        </Section>

        <Divider />

        {/* ---------------- Recording + teleprompter ---------------- */}
        <Section title={t('webStudio.set.sec.record')} hint={t('webStudio.set.sec.recordHint')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Labeled label={t('webStudio.set.maxTakes')} hint={t('webStudio.set.maxTakesHelp')}>
              <SegmentedControl
                maw={240}
                value={String(form.maxTakes)}
                disabled={!canEdit}
                onChange={(v) => set('maxTakes', Number(v) as 1 | 2 | 3)}
                data={['1', '2', '3']}
              />
            </Labeled>
            <Labeled label={t('webStudio.set.tp.speed', { n: form.teleprompter.speed.toFixed(2) })} hint={t('webStudio.set.tp.speedHelp')}>
              <Slider
                min={0.25}
                max={3}
                step={0.05}
                disabled={!canEdit}
                value={form.teleprompter.speed}
                onChange={(v) => setTp({ speed: Math.round(v * 100) / 100 })}
                label={(v) => `${v.toFixed(2)}×`}
              />
            </Labeled>
            <NumberInput
              label={t('webStudio.set.tp.fontSize')}
              description={t('webStudio.set.tp.fontSizeHelp')}
              min={16}
              max={96}
              allowDecimal={false}
              disabled={!canEdit}
              value={form.teleprompter.fontSize}
              onChange={(v) => setTp({ fontSize: num(v, form.teleprompter.fontSize, 16, 96, true) })}
            />
            <NumberInput
              label={t('webStudio.set.tp.countdown')}
              description={t('webStudio.set.tp.countdownHelp')}
              min={0}
              max={10}
              allowDecimal={false}
              disabled={!canEdit}
              value={form.teleprompter.countdown}
              onChange={(v) => setTp({ countdown: num(v, form.teleprompter.countdown, 0, 10, true) })}
            />
            <Switch
              label={t('webStudio.set.tp.voiceFollow')}
              description={t('webStudio.set.tp.voiceFollowHelp')}
              checked={form.teleprompter.voiceFollow}
              disabled={!canEdit}
              onChange={(e) => setTp({ voiceFollow: e.currentTarget.checked })}
            />
            <Switch
              label={t('webStudio.set.tp.mirror')}
              description={t('webStudio.set.tp.mirrorHelp')}
              checked={form.teleprompter.mirror}
              disabled={!canEdit}
              onChange={(e) => setTp({ mirror: e.currentTarget.checked })}
            />
          </SimpleGrid>
        </Section>

        <Divider />

        {/* ---------------- Auto-cut ---------------- */}
        <Section title={t('webStudio.set.sec.cut')} hint={t('webStudio.set.sec.cutHint')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Switch
              label={t('webStudio.set.cut.fillers')}
              description={t('webStudio.set.cut.fillersHelp')}
              checked={form.autoCut.fillers}
              disabled={!canEdit}
              onChange={(e) => setCut({ fillers: e.currentTarget.checked })}
            />
            <Switch
              label={t('webStudio.set.cut.silences')}
              description={t('webStudio.set.cut.silencesHelp')}
              checked={form.autoCut.silences}
              disabled={!canEdit}
              onChange={(e) => setCut({ silences: e.currentTarget.checked })}
            />
            <NumberInput
              label={t('webStudio.set.cut.maxSilence')}
              description={t('webStudio.set.cut.maxSilenceHelp')}
              min={0.2}
              max={3}
              step={0.1}
              decimalScale={1}
              disabled={!canEdit || !form.autoCut.silences}
              value={form.autoCut.maxSilenceSec}
              onChange={(v) => setCut({ maxSilenceSec: Math.round(num(v, form.autoCut.maxSilenceSec, 0.2, 3) * 10) / 10 })}
            />
            <Labeled label={t('webStudio.set.cut.aggressiveness')} hint={t(`webStudio.set.cut.aggr.${form.autoCut.aggressiveness}Help`)}>
              <SegmentedControl
                value={form.autoCut.aggressiveness}
                disabled={!canEdit}
                onChange={(v) => setCut({ aggressiveness: v as StudioOrgSettings['autoCut']['aggressiveness'] })}
                data={AGGRESSIVENESS.map((a) => ({ value: a, label: t(`webStudio.set.cut.aggr.${a}`) }))}
              />
            </Labeled>
          </SimpleGrid>
        </Section>

        <Divider />

        {/* ---------------- B-roll ---------------- */}
        <Section title={t('webStudio.set.sec.broll')} hint={t('webStudio.set.sec.brollHint')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Switch
              label={t('webStudio.set.broll.productMedia')}
              description={t('webStudio.set.broll.productMediaHelp')}
              checked={form.broll.productMedia}
              disabled={!canEdit}
              onChange={(e) => setBroll({ productMedia: e.currentTarget.checked })}
            />
            <Switch
              label={t('webStudio.set.broll.showcase')}
              description={t('webStudio.set.broll.showcaseHelp')}
              checked={form.broll.showcase}
              disabled={!canEdit}
              onChange={(e) => setBroll({ showcase: e.currentTarget.checked })}
            />
            <Switch
              label={t('webStudio.set.broll.aiImages')}
              description={t('webStudio.set.broll.aiImagesHelp')}
              checked={form.broll.aiImages}
              disabled={!canEdit}
              onChange={(e) => setBroll({ aiImages: e.currentTarget.checked })}
            />
            <Labeled label={t('webStudio.set.broll.transition')} hint={t('webStudio.set.broll.transitionHelp')}>
              <SegmentedControl
                value={form.broll.defaultTransition}
                disabled={!canEdit}
                onChange={(v) => setBroll({ defaultTransition: v as TimelineTransition })}
                data={TRANSITIONS.map((v) => ({ value: v, label: t(`webStudio.transition.${v}`) }))}
              />
            </Labeled>
            <StudioDefaultToolSelect
              tools={toolsQuery.data?.tools ?? []}
              value={form.broll.defaultTool}
              disabled={!canEdit}
              loading={toolsQuery.isLoading}
              error={toolsQuery.isError ? t('webStudioTools.default.loadFailed') : undefined}
              onChange={(defaultTool) => setBroll({ defaultTool })}
            />
          </SimpleGrid>

          <Card withBorder radius="md" p="md">
            <Stack gap="md">
              <Switch
                label={<Text fw={600} size="sm">{t('webStudio.set.ai.on')}</Text>}
                description={t('webStudio.set.ai.onHelp')}
                checked={aiVideo}
                disabled={!canEdit}
                onChange={(e) => setBroll({ aiVideo: e.currentTarget.checked })}
              />
              {aiVideo && (
                <Alert color="warning" icon={<IconCoin size={18} />} title={t('webStudio.set.ai.costTitle')} p="sm">
                  <Stack gap={4}>
                    <Text size="sm">{t('webStudio.set.ai.costBody', { cap: creditCap(form.broll.maxAiVideoUsdPerVideo) })}</Text>
                    {worstCase !== null && model && (
                      <Text size="sm">
                        {t('webStudio.set.ai.costMath', {
                          clips: form.broll.maxAiVideoClips,
                          seconds: model.maxSeconds,
                          price: creditCost(model.usdPerSecond),
                          total: creditCost(worstCase),
                        })}
                      </Text>
                    )}
                    {config.dryRun && <Text size="sm">{t('webStudio.dryRun.note')}</Text>}
                  </Stack>
                </Alert>
              )}
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <Select
                  label={t('webStudio.set.ai.provider')}
                  description={t('webStudio.set.ai.providerHelp')}
                  allowDeselect={false}
                  disabled={!canEdit}
                  value={provider ? form.broll.videoProvider : null}
                  placeholder={form.broll.videoProvider}
                  onChange={(v) => {
                    const next = providers.find((p) => p.id === v);
                    if (!next) return;
                    setBroll({
                      videoProvider: next.id as StudioVideoProviderId,
                      videoModel: next.models[0]?.id ?? form.broll.videoModel,
                    });
                  }}
                  data={providers.map((p) => ({
                    value: p.id,
                    label: p.available
                      ? providerName(p, t)
                      : p.id === 'flow'
                        ? t('webStudioFlow.connectChrome', { name: p.label })
                        : t('webStudio.set.ai.needsKey', { name: providerName(p, t) }),
                  }))}
                />
                <Select
                  label={t('webStudio.set.ai.model')}
                  description={t('webStudio.set.ai.modelHelp')}
                  allowDeselect={false}
                  searchable
                  disabled={!canEdit || !provider?.models.length}
                  value={model ? model.id : null}
                  placeholder={form.broll.videoModel}
                  onChange={(v) => v && setBroll({ videoModel: v })}
                  data={(provider?.models ?? []).map((m) => ({
                    value: m.id,
                    label:
                      provider?.id === 'flow'
                        ? `${m.label} · ${t('webStudioFlow.credits')}`
                        : t('webStudio.set.ai.modelOption', { name: modelName(provider?.id, m, t), usd: creditCost(m.usdPerSecond), max: m.maxSeconds }),
                  }))}
                />
              </SimpleGrid>
              {provider && !provider.available && (
                <Alert color={aiVideo ? 'danger' : 'info'} icon={<IconAlertTriangle size={18} />} p="xs">
                  {provider.id === 'flow' ? t('webStudioFlow.connectHelp') : t('webStudio.set.ai.needsKeyHelp', { name: providerName(provider, t) })}
                </Alert>
              )}
              {!provider && (
                <Alert color="warning" p="xs">{t('webStudio.set.ai.unknownProvider', { name: form.broll.videoProvider })}</Alert>
              )}
              {provider && !model && (
                <Alert color="warning" p="xs">{t('webStudio.set.ai.unknownModel', { name: form.broll.videoModel })}</Alert>
              )}
              {model && <ModelFacts model={model} flow={provider?.id === 'flow'} />}
              {model && !model.aspects.includes(form.defaultAspect) && (
                <Alert color="warning" p="xs">
                  {t('webStudio.set.ai.aspectMismatch', { aspect: form.defaultAspect, aspects: model.aspects.join(', ') })}
                </Alert>
              )}
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
                <NumberInput
                  label={t('webStudio.set.ai.maxClips')}
                  description={t('webStudio.set.ai.maxClipsHelp')}
                  min={0}
                  max={6}
                  allowDecimal={false}
                  disabled={!canEdit}
                  value={form.broll.maxAiVideoClips}
                  onChange={(v) => setBroll({ maxAiVideoClips: num(v, form.broll.maxAiVideoClips, 0, 6, true) })}
                />
                <CreditCapInput
                  label={t('webStudio.set.ai.maxUsd')}
                  description={t('webStudio.set.ai.maxUsdHelp')}
                  maxUsd={50}
                  disabled={!canEdit}
                  usd={form.broll.maxAiVideoUsdPerVideo}
                  onUsdChange={(v) => setBroll({ maxAiVideoUsdPerVideo: v ?? 0 })}
                />
              </SimpleGrid>
            </Stack>
          </Card>
        </Section>

        <Divider />

        {/* ---------------- Finishing ---------------- */}
        <Section title={t('webStudio.set.sec.finish')} hint={t('webStudio.set.sec.finishHint')}>
          <Switch
            label={t('webStudio.set.captions')}
            description={t('webStudio.set.captionsHelp')}
            checked={form.captions}
            disabled={!canEdit}
            onChange={(e) => set('captions', e.currentTarget.checked)}
          />
          {form.captions && (
            <Labeled label={t('webStudio.set.captionStyle')}>
              <CaptionStyleCards value={captionStyle} onChange={(s) => set('captionStyleId', s)} disabled={!canEdit} />
            </Labeled>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Switch
              label={t('webStudio.set.music')}
              description={t('webStudio.set.musicHelp')}
              checked={form.music}
              disabled={!canEdit}
              onChange={(e) => set('music', e.currentTarget.checked)}
            />
            <Switch
              label={t('webStudio.set.endCard')}
              description={t('webStudio.set.endCardHelp')}
              checked={form.endCard}
              disabled={!canEdit}
              onChange={(e) => set('endCard', e.currentTarget.checked)}
            />
            <Switch
              label={t('webStudio.set.logo')}
              description={t('webStudio.set.logoHelp')}
              checked={form.logo}
              disabled={!canEdit}
              onChange={(e) => set('logo', e.currentTarget.checked)}
            />
          </SimpleGrid>
        </Section>

        <Divider />

        {/* ---------------- Captions + polish (every StudioPolishSettings key) ---------------- */}
        <Section title={t('webStudioVoice.set.sec.polish')} hint={t('webStudioVoice.set.sec.polishHint')}>
          <StudioPolishSection value={form.polish} onChange={setPolish} canEdit={canEdit} />
        </Section>

        <Divider />

        {/* ---------------- Faceless videos (every StudioFacelessSettings key) ---------------- */}
        <Section title={t('webStudioVoice.set.sec.faceless')} hint={t('webStudioVoice.set.sec.facelessHint')}>
          <StudioFacelessSection config={config} value={form.faceless} onChange={setFaceless} canEdit={canEdit} />
        </Section>

        <Divider />

        {/* ---------------- After the render ---------------- */}
        <Section title={t('webStudio.set.sec.after')}>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Switch
              label={t('webStudio.set.autoDraftPost')}
              description={t('webStudio.set.autoDraftPostHelp')}
              checked={form.autoDraftPost}
              disabled={!canEdit}
              onChange={(e) => set('autoDraftPost', e.currentTarget.checked)}
            />
            <NumberInput
              label={t('webStudio.set.keepRaw')}
              description={t('webStudio.set.keepRawHelp')}
              min={1}
              max={365}
              allowDecimal={false}
              disabled={!canEdit}
              value={form.keepRawTakesDays}
              onChange={(v) => set('keepRawTakesDays', num(v, form.keepRawTakesDays, 1, 365, true))}
            />
          </SimpleGrid>
        </Section>

        {canEdit && (
          <Group gap="sm">
            <Button loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
              {t('webStudio.set.save')}
            </Button>
            {dirty && (
              <Button variant="subtle" color="neutral" disabled={save.isPending} onClick={() => setForm(saved)}>
                {t('webStudio.set.reset')}
              </Button>
            )}
          </Group>
        )}
      </Stack>
    </Card>
  );
}
