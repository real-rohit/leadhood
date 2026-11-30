'use client';

/**
 * Captions panel → "Caption writing": Auto / Hinglish (Roman letters) / Hindi (Devanagari) for a
 * Hindi or Hinglish video (settings.captionScript). The saved caption words stay as heard; the
 * preview and the render draw them in the chosen writing. Other languages: the Translate feature.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Anchor, Group, Modal, SegmentedControl, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconLanguage } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  videoStudioService,
  type StudioCaptionScript,
  type StudioProjectDetail,
} from '@/services/video-studio.service';
import { Section } from '@/components/video-studio/editor/panels/shared';
import { TranslatePanel } from '../translate/TranslatePanel';

const DEVANAGARI = /[ऀ-ॿ]/;
const HINDI_LANGS = /^(hi|hinglish)([-_].*)?$/i;

/** True when the video's captions can be written in another script (a Hindi / Hinglish video). */
export function captionScriptApplies(detail: StudioProjectDetail): boolean {
  const words = detail.project.timeline?.captions?.words ?? [];
  if (!words.length) return false;
  return HINDI_LANGS.test(detail.project.language ?? '') || words.some((w) => DEVANAGARI.test(w.text));
}

/** The writing in force and the preview words (caption word → how it is drawn). */
export function useCaptionScript(detail: StudioProjectDetail) {
  const { project } = detail;
  const applies = captionScriptApplies(detail);
  // Asked again only when the caption words change (new words), not on every project update.
  const words = project.timeline?.captions?.words ?? [];
  const wordsKey = `${words.length}:${words.map((w) => w.text).join(' ')}`;
  const query = useQuery({
    queryKey: ['video-studio', 'caption-script', project.id, wordsKey],
    queryFn: () => videoStudioService.captionScript(project.id),
    enabled: applies,
    staleTime: 60_000,
    retry: false,
  });
  return {
    applies,
    script: (query.data?.script ?? project.settings?.captionScript ?? 'auto') as StudioCaptionScript,
    display: query.data?.words,
    loading: query.isFetching,
  };
}

export function CaptionScriptControl({
  detail,
  script,
  loading,
  onChanged,
}: {
  detail: StudioProjectDetail;
  script: StudioCaptionScript;
  loading?: boolean;
  onChanged: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [translateOpen, setTranslateOpen] = useState(false);
  const [picked, setPicked] = useState<StudioCaptionScript | null>(null);
  const value = picked ?? script;

  const save = useMutation({
    mutationFn: (next: StudioCaptionScript) =>
      videoStudioService.updateProject(detail.project.id, { settings: { captionScript: next } }),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioSteps.edit.captionScript.saved') });
      void queryClient.invalidateQueries({ queryKey: ['video-studio', 'caption-script', detail.project.id] });
      onChanged();
    },
    onError: (e: Error) => {
      setPicked(null);
      notifications.show({ color: 'danger', message: e.message });
    },
  });

  const hint =
    value === 'roman'
      ? t('webStudioSteps.edit.captionScript.hint.roman')
      : value === 'native'
        ? t('webStudioSteps.edit.captionScript.hint.native')
        : t('webStudioSteps.edit.captionScript.hint.auto');

  return (
    <Section title={t('webStudioSteps.edit.captionScript.title')}>
      <Stack gap={6} data-testid="studio-caption-script">
        <SegmentedControl
          fullWidth
          size="xs"
          value={value}
          disabled={save.isPending}
          onChange={(v) => {
            const next = v as StudioCaptionScript;
            setPicked(next);
            save.mutate(next);
          }}
          data={[
            { value: 'auto', label: t('webStudioSteps.edit.captionScript.auto') },
            { value: 'roman', label: t('webStudioSteps.edit.captionScript.roman') },
            { value: 'native', label: t('webStudioSteps.edit.captionScript.native') },
          ]}
          styles={{ label: { whiteSpace: 'normal', lineHeight: 1.25 } }}
        />
        <Text size="xs" c="dimmed">
          {hint}
          {value !== 'auto' && ` ${t('webStudioSteps.edit.captionScript.applies')}`}
          {loading && ' …'}
        </Text>
        <Group gap={4} wrap="wrap">
          <Text size="xs" c="dimmed">
            {t('webStudioSteps.edit.captionScript.otherLanguage')}
          </Text>
          <Anchor component="button" type="button" size="xs" onClick={() => setTranslateOpen(true)}>
            <Group gap={4} wrap="nowrap" component="span">
              <IconLanguage size={13} />
              {t('webStudioSteps.edit.captionScript.translate')}
            </Group>
          </Anchor>
        </Group>
      </Stack>
      <Modal
        opened={translateOpen}
        onClose={() => setTranslateOpen(false)}
        title={t('webStudioSteps.edit.captionScript.translateTitle')}
        size="lg"
      >
        {translateOpen && <TranslatePanel detail={detail} />}
      </Modal>
    </Section>
  );
}
