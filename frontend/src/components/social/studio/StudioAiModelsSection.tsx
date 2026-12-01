'use client';

import { useQuery } from '@tanstack/react-query';
import { Alert, Loader, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useCreditText } from '@/utils/ai-credits-rate';
import {
  STUDIO_DEFAULT_MODELS,
  type StudioAiModels,
  type StudioModelJob,
  type StudioModelOption,
  type StudioModelUnit,
  videoStudioService,
} from '@/services/video-studio.service';

const AUTO = '__auto__';
const PROVIDERS = ['claude', 'gemini', 'openai', 'elevenlabs'] as const;

/**
 * Settings → AI models: the model of each Studio job (Automatic = built-in model with the
 * retired-model fallback), each option with the credits of one typical job.
 */
export function StudioAiModelsSection({
  value,
  onChange,
  voice,
  onVoiceChange,
  canEdit,
  enabled,
}: {
  value: StudioAiModels | undefined;
  onChange: (job: StudioModelJob, model: string | null) => void;
  /** faceless.ttsProvider / ttsModel (the narration voice keeps its own setting). */
  voice: { provider: string; model: string };
  onVoiceChange: (provider: string, model: string) => void;
  canEdit: boolean;
  enabled: boolean;
}) {
  const { t } = useT();
  const { cost } = useCreditText();
  const picks = { ...STUDIO_DEFAULT_MODELS, ...(value ?? {}) };
  const query = useQuery({
    queryKey: ['video-studio', 'model-options'],
    queryFn: () => videoStudioService.modelOptions(),
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });

  const per = (unit: StudioModelUnit, usd: number, voiceJob = false) =>
    t(voiceJob ? 'webStudioModels.per.voiceMinute' : `webStudioModels.per.${unit}`, { credits: cost(usd) });

  const grouped = (options: StudioModelOption[], unit: StudioModelUnit, voiceJob = false) =>
    PROVIDERS.map((p) => ({
      group: t(`webStudioModels.group.${p}`),
      items: options
        .filter((o) => o.provider === p)
        .map((o) => ({
          value: o.value,
          label: t('webStudioModels.option', {
            name: o.live ? o.label : t('webStudioModels.notLive', { name: o.label }),
            per: per(unit, o.usd, voiceJob),
          }),
        })),
    })).filter((g) => g.items.length > 0);

  if (query.isLoading) {
    return (
      <Stack gap={4} align="flex-start">
        <Loader size="sm" />
        <Text size="xs" c="dimmed">{t('webStudioModels.loading')}</Text>
      </Stack>
    );
  }
  if (query.isError || !query.data) {
    return <Alert color="warning" p="xs">{t('webStudioModels.loadFailed')}</Alert>;
  }

  const data = query.data;
  const voiceOption = data.voice.options.find((o) => o.value === voice.model && o.provider === voice.provider);
  return (
    <Stack gap="sm">
      {!data.geminiKey && <Alert color="info" p="xs">{t('webStudioModels.noGeminiKey')}</Alert>}
      <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
        {data.jobs.map((job) => {
          const pick = picks[job.job];
          const picked = pick ? job.options.find((o) => o.value === pick) : null;
          return (
            <Stack key={job.job} gap={4}>
              <Select
                label={t(`webStudioModels.job.${job.job}`)}
                description={t(`webStudioModels.job.${job.job}Hint`)}
                allowDeselect={false}
                searchable
                disabled={!canEdit}
                value={pick ?? AUTO}
                onChange={(v) => v && onChange(job.job, v === AUTO ? null : v)}
                data={[
                  {
                    value: AUTO,
                    label: t('webStudioModels.auto', { model: job.auto.model, per: per(job.unit, job.auto.usd) }),
                  },
                  ...grouped(job.options, job.unit),
                ]}
              />
              {picked && !picked.live && (
                <Alert color="warning" icon={<IconAlertTriangle size={16} />} p="xs">
                  {t('webStudioModels.notLiveHelp')}
                </Alert>
              )}
            </Stack>
          );
        })}
        <Select
          label={t('webStudioModels.job.voice')}
          description={t('webStudioModels.job.voiceHint')}
          allowDeselect={false}
          searchable
          disabled={!canEdit}
          value={voiceOption ? `${voiceOption.provider}:${voiceOption.value}` : null}
          placeholder={voice.model}
          onChange={(v) => {
            if (!v) return;
            const [provider, ...rest] = v.split(':');
            onVoiceChange(provider, rest.join(':'));
          }}
          data={grouped(data.voice.options, data.voice.unit, true).map((g) => ({
            ...g,
            items: g.items.map((i) => ({
              ...i,
              value: `${data.voice.options.find((o) => o.value === i.value)?.provider ?? 'gemini'}:${i.value}`,
            })),
          }))}
        />
      </SimpleGrid>
      <Text size="xs" c="dimmed">{t('webStudioModels.estimate')}</Text>
    </Stack>
  );
}
