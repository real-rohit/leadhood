'use client';

import { type ReactNode, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Card,
  Center,
  Loader,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Text,
} from '@mantine/core';
import { useT, type AppKey } from '@/i18n/app';
import { modelName, providerName } from './studio-tiers';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  STUDIO_CAPTION_FONTS,
  videoStudioService,
  type StudioCaptionFont,
  type StudioCaptionPresetId,
  type StudioConfig,
  type StudioFacelessSettings,
  type StudioPolishSettings,
  type StudioTtsProviderId,
} from '@/services/video-studio.service';
import { demoTimeline } from '@/components/video-studio/captions/demo-data';
import type { CaptionPreviewProps } from '@/components/video-studio/captions/CaptionPreview';
import { cssVar } from '@/theme/tokens.generated';

// GSAP + caption fonts: browser only, loaded when the settings open.
const CaptionStyleField = dynamic(
  () => import('@/components/video-studio/captions/CaptionStylePicker').then((m) => m.CaptionStyleField),
  { ssr: false },
);
const CaptionPreview = dynamic<CaptionPreviewProps>(
  () => import('@/components/video-studio/captions/CaptionPreview').then((m) => m.CaptionPreview),
  {
    ssr: false,
    loading: () => (
      <Center mih={200}>
        <Loader size="sm" />
      </Center>
    ),
  },
);

/** Font names are the fonts' own names (the same in every language). */
const FONT_NAMES: Record<StudioCaptionFont, string> = {
  anton: 'Anton',
  montserrat: 'Montserrat',
  poppins: 'Poppins',
  oswald: 'Oswald',
  noto: 'Noto Sans',
};
const POSITIONS: StudioPolishSettings['captionPosition'][] = ['bottom', 'middle', 'top'];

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

const int = (v: string | number, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback;

/** Faceless videos: narration voice defaults, the voice sample length, AI clips. One control per key. */
export function StudioFacelessSection({
  config,
  value,
  onChange,
  canEdit,
}: {
  config: StudioConfig;
  value: StudioFacelessSettings;
  onChange: (patch: Partial<StudioFacelessSettings>) => void;
  canEdit: boolean;
}) {
  const { t } = useT();
  const { cost: creditCost } = useCreditText();
  // The mock provider is the dry-run stand-in: offered only in test mode (or when already saved).
  const providers = (config.ttsProviders ?? []).filter((p) => p.id !== 'mock' || config.dryRun || value.ttsProvider === 'mock');
  const provider = providers.find((p) => p.id === value.ttsProvider) ?? null;
  const model = provider?.models.find((m) => m.id === value.ttsModel) ?? null;
  const voicesQuery = useQuery({
    queryKey: ['video-studio', 'tts-voices', value.ttsProvider],
    queryFn: () => videoStudioService.ttsVoices(value.ttsProvider),
    enabled: value.enabled,
    retry: false,
    staleTime: 60_000,
  });
  const stock = (voicesQuery.data ?? []).filter((v) => v.kind === 'stock');
  const voiceOptions = [
    ...stock.map((v) => ({ value: v.id, label: v.language ? `${v.name} · ${v.language}` : v.name })),
    ...(value.stockVoiceId && !stock.some((v) => v.id === value.stockVoiceId) ? [{ value: value.stockVoiceId, label: value.stockVoiceId }] : []),
  ];
  const minOverMax = value.voiceSampleMinSeconds > value.voiceSampleMaxSeconds;

  return (
    <Stack gap="md">
      <Switch
        label={<Text fw={600} size="sm">{t('webStudioVoice.set.enabled')}</Text>}
        description={t('webStudioVoice.set.enabledHelp')}
        checked={value.enabled}
        disabled={!canEdit}
        onChange={(e) => onChange({ enabled: e.currentTarget.checked })}
      />
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <Select
          label={t('webStudioVoice.set.provider')}
          description={t('webStudioVoice.set.providerHelp')}
          allowDeselect={false}
          disabled={!canEdit || !providers.length}
          value={provider ? value.ttsProvider : null}
          placeholder={value.ttsProvider}
          onChange={(v) => {
            const next = providers.find((p) => p.id === v);
            if (next) onChange({ ttsProvider: next.id as StudioTtsProviderId, ttsModel: next.models[0]?.id ?? value.ttsModel, stockVoiceId: null });
          }}
          data={providers.map((p) => ({
            value: p.id,
            label: p.available ? providerName(p, t, 'voice') : t('webStudio.set.ai.needsKey', { name: providerName(p, t, 'voice') }),
          }))}
        />
        <Select
          label={t('webStudioVoice.set.model')}
          description={model ? t('webStudioVoice.set.modelPrice', { usd: creditCost(model.usdPer1kChars) }) : t('webStudioVoice.set.modelHelp')}
          allowDeselect={false}
          disabled={!canEdit || !provider?.models.length}
          value={model ? value.ttsModel : null}
          placeholder={value.ttsModel}
          onChange={(v) => v && onChange({ ttsModel: v })}
          data={(provider?.models ?? []).map((m) => ({ value: m.id, label: modelName(provider?.id, m, t) }))}
        />
        <Select
          label={t('webStudioVoice.set.stockVoice')}
          description={t('webStudioVoice.set.stockVoiceHelp')}
          placeholder={voicesQuery.isLoading ? t('webStudioSteps.loading') : t('webStudioVoice.set.stockVoiceFirst')}
          clearable
          searchable
          disabled={!canEdit}
          value={value.stockVoiceId}
          onChange={(v) => onChange({ stockVoiceId: v || null })}
          data={voiceOptions}
        />
        <Switch
          label={t('webStudioVoice.set.preferClone')}
          description={t('webStudioVoice.set.preferCloneHelp')}
          checked={value.preferClonedVoice}
          disabled={!canEdit}
          onChange={(e) => onChange({ preferClonedVoice: e.currentTarget.checked })}
        />
        <Switch
          label={t('webStudioVoice.set.aiVideo')}
          description={t('webStudioVoice.set.aiVideoHelp')}
          checked={value.aiVideo}
          disabled={!canEdit}
          onChange={(e) => onChange({ aiVideo: e.currentTarget.checked })}
        />
      </SimpleGrid>
      {provider && !provider.available && !config.dryRun && (
        <Alert color="warning" p="xs">{t('webStudioVoice.set.needsKey', { name: providerName(provider, t, 'voice') })}</Alert>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        <NumberInput
          label={t('webStudioVoice.set.sampleMin')}
          description={t('webStudioVoice.set.sampleMinHelp')}
          min={30}
          max={300}
          allowDecimal={false}
          suffix=" s"
          disabled={!canEdit}
          value={value.voiceSampleMinSeconds}
          onChange={(v) => onChange({ voiceSampleMinSeconds: int(v, value.voiceSampleMinSeconds, 30, 300) })}
        />
        <NumberInput
          label={t('webStudioVoice.set.sampleMax')}
          description={t('webStudioVoice.set.sampleMaxHelp')}
          min={30}
          max={600}
          allowDecimal={false}
          suffix=" s"
          disabled={!canEdit}
          value={value.voiceSampleMaxSeconds}
          onChange={(v) => onChange({ voiceSampleMaxSeconds: int(v, value.voiceSampleMaxSeconds, 30, 600) })}
        />
      </SimpleGrid>
      {minOverMax && <Alert color="danger" p="xs">{t('webStudioVoice.set.minOverMax')}</Alert>}
    </Stack>
  );
}

/** Animated captions and polish: one control per StudioPolishSettings key, with a live preview on demo words. */
export function StudioPolishSection({
  value,
  onChange,
  canEdit,
}: {
  value: StudioPolishSettings;
  onChange: (patch: Partial<StudioPolishSettings>) => void;
  canEdit: boolean;
}) {
  const { t } = useT();
  const timeline = useMemo(() => {
    const tl = demoTimeline(value.captionPreset);
    tl.captions = {
      ...tl.captions!,
      keywords: value.aiKeywordEmphasis ? tl.captions?.keywords : [],
      options: {
        font: value.captionFont,
        size: value.captionSize,
        position: value.captionPosition,
        speed: value.captionSpeed,
        uppercase: value.uppercase,
        autoEmphasis: value.autoEmphasis,
        polish: { punchIn: value.punchIns, lowerThirds: value.lowerThirds, ctaCard: value.ctaCard, sfx: value.sfx },
      },
    };
    if (!value.lowerThirds) tl.overlays = (tl.overlays ?? []).filter((o) => o.kind !== 'lower_third');
    if (!value.ctaCard) tl.overlays = (tl.overlays ?? []).filter((o) => o.kind !== 'cta');
    return tl;
  }, [value]);

  const toggles: { key: keyof StudioPolishSettings; label: AppKey; help: AppKey }[] = [
    { key: 'uppercase', label: 'webStudioVoice.polish.uppercase', help: 'webStudioVoice.polish.uppercaseHelp' },
    { key: 'aiKeywordEmphasis', label: 'webStudioVoice.polish.aiKeywords', help: 'webStudioVoice.polish.aiKeywordsHelp' },
    { key: 'autoEmphasis', label: 'webStudioVoice.polish.autoEmphasis', help: 'webStudioVoice.polish.autoEmphasisHelp' },
    { key: 'punchIns', label: 'webStudioVoice.polish.punchIns', help: 'webStudioVoice.polish.punchInsHelp' },
    { key: 'lowerThirds', label: 'webStudioVoice.polish.lowerThirds', help: 'webStudioVoice.polish.lowerThirdsHelp' },
    { key: 'ctaCard', label: 'webStudioVoice.polish.ctaCard', help: 'webStudioVoice.polish.ctaCardHelp' },
    { key: 'sfx', label: 'webStudioVoice.polish.sfx', help: 'webStudioVoice.polish.sfxHelp' },
  ];

  return (
    <Stack gap="md">
      <Switch
        label={<Text fw={600} size="sm">{t('webStudioVoice.polish.animated')}</Text>}
        description={t('webStudioVoice.polish.animatedHelp')}
        checked={value.animatedCaptions}
        disabled={!canEdit}
        onChange={(e) => onChange({ animatedCaptions: e.currentTarget.checked })}
      />
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Stack gap="md">
          <CaptionStyleField
            label={t('webStudioVoice.polish.preset')}
            description={t('webStudioVoice.polish.presetHelp')}
            disabled={!canEdit}
            value={value.captionPreset}
            onChange={(v: StudioCaptionPresetId) => onChange({ captionPreset: v })}
          />
          <Select
            label={t('webStudioVoice.polish.font')}
            allowDeselect={false}
            disabled={!canEdit}
            value={value.captionFont}
            onChange={(v) => v && onChange({ captionFont: v as StudioCaptionFont })}
            data={STUDIO_CAPTION_FONTS.map((id) => ({ value: id, label: FONT_NAMES[id] }))}
          />
          <Labeled label={t('webStudioVoice.polish.size', { n: Math.round(value.captionSize * 100) })}>
            <Slider
              min={60}
              max={160}
              step={5}
              disabled={!canEdit}
              value={Math.round(value.captionSize * 100)}
              onChange={(v) => onChange({ captionSize: v / 100 })}
              label={(v) => `${v}%`}
            />
          </Labeled>
          <Labeled label={t('webStudioVoice.polish.speed', { n: value.captionSpeed.toFixed(2) })}>
            <Slider
              min={0.5}
              max={2}
              step={0.05}
              disabled={!canEdit}
              value={value.captionSpeed}
              onChange={(v) => onChange({ captionSpeed: Math.round(v * 100) / 100 })}
              label={(v) => `${v.toFixed(2)}×`}
            />
          </Labeled>
          <Labeled label={t('webStudioVoice.polish.position')}>
            <SegmentedControl
              value={value.captionPosition}
              disabled={!canEdit}
              onChange={(v) => onChange({ captionPosition: v as StudioPolishSettings['captionPosition'] })}
              data={POSITIONS.map((p) => ({ value: p, label: t(`webStudioVoice.polish.pos.${p}`) }))}
            />
          </Labeled>
        </Stack>
        <Card withBorder radius="md" p="xs">
          <Text size="xs" c="dimmed" mb={4}>{t('webStudioVoice.polish.preview')}</Text>
          <CaptionPreview timeline={timeline} maxHeight={360}>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: `linear-gradient(160deg, ${cssVar.video.captionGold}, ${cssVar.video.brandPrimary} 55%, ${cssVar.video.cardInk})`,
              }}
            />
          </CaptionPreview>
        </Card>
      </SimpleGrid>
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        {toggles.map((x) => (
          <Switch
            key={x.key}
            label={t(x.label)}
            description={t(x.help)}
            checked={value[x.key] as boolean}
            disabled={!canEdit}
            onChange={(e) => onChange({ [x.key]: e.currentTarget.checked } as Partial<StudioPolishSettings>)}
          />
        ))}
      </SimpleGrid>
    </Stack>
  );
}
