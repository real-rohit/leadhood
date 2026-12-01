'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { ActionIcon, Alert, Badge, Box, Group, Loader, Modal, ScrollArea, Select, Stack, Text, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconPlayerPlay, IconSchool } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import { APP_LANGUAGE_OPTIONS } from '@/i18n/languages';
import { pageKeyForPath } from '@/components/mcp-hints/hints';

export interface GuideVideo {
  id: string;
  title: string;
  description: string | null;
  chapter: string;
  durationSeconds: number | null;
  videoUrl: string | null;
  posterUrl: string | null;
}

interface GuideList {
  language: string | null;
  fallback: boolean;
  /** Every language this feature has videos in. */
  languages?: string[];
  videos: GuideVideo[];
}

const KNOWN_CHAPTERS = ['overview', 'create', 'edit', 'delete', 'share', 'settings', 'tips'];

export function formatGuideDuration(s: number | null | undefined): string {
  if (!s || s <= 0) return '';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

/** Pages (route keys) that have web guide videos; cached, so every page change costs nothing. */
export function useAvailableGuidePages() {
  return useQuery({
    queryKey: ['guide-videos-available', 'web'],
    queryFn: async () => {
      const data = await api.get<{ features: { featureKey: string }[] }>('/guide-videos/available', { platform: 'web' });
      return new Set((data?.features ?? []).map((f) => f.featureKey));
    },
    staleTime: 10 * 60_000,
    retry: false,
  });
}

/**
 * Header button "How it works": shown only on pages that have tutorial videos recorded on the
 * web. Opens the player in the reader's language (or the closest one with videos).
 */
export function GuideVideosButton() {
  const { t } = useT();
  const pathname = usePathname();
  const pageKey = useMemo(() => pageKeyForPath(pathname ?? ''), [pathname]);
  const { data: pages } = useAvailableGuidePages();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pageKey]);
  if (!pageKey || !pages?.has(pageKey)) return null;

  return (
    <>
      <Tooltip label={t('guideVideos.button')}>
        <ActionIcon variant="subtle" color="neutral" size="lg" radius="xl" aria-label={t('guideVideos.button')} onClick={() => setOpen(true)}>
          <IconSchool size={20} stroke={1.5} />
        </ActionIcon>
      </Tooltip>
      {open ? <GuideVideoPlayerModal featureKey={pageKey} platform="web" onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The player: video on top (phone) or left (wide screen), chapter list beside / below it. */
export function GuideVideoPlayerModal({
  featureKey,
  platform,
  onClose,
  title,
  languagePick,
}: {
  featureKey: string;
  platform: 'web' | 'app';
  onClose: () => void;
  /** Modal title (default "How it works"). */
  title?: ReactNode;
  /** Show a language switch with every language the videos exist in (recipe samples). */
  languagePick?: boolean;
}) {
  const { t, lang } = useT();
  const phone = useMediaQuery('(max-width: 48em)');
  const [pickedLang, setPickedLang] = useState<string>(lang);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['guide-videos', featureKey, platform, pickedLang],
    queryFn: () => api.get<GuideList>('/guide-videos', { featureKey, platform, language: pickedLang }),
    placeholderData: (prev) => prev,
    // Play links are signed for 6 hours; refetch well before that.
    staleTime: 60 * 60_000,
  });
  const videos = data?.videos ?? [];
  const [currentId, setCurrentId] = useState<string | null>(null);
  const current = videos.find((v) => v.id === currentId) ?? videos[0] ?? null;
  const [playError, setPlayError] = useState(false);
  useEffect(() => setPlayError(false), [current?.id]);

  const chapterLabel = (c: string) =>
    KNOWN_CHAPTERS.includes(c) ? t(`guideVideos.chapter.${c}` as AppKey) : c.charAt(0).toUpperCase() + c.slice(1).replace(/-/g, ' ');
  const languageName = APP_LANGUAGE_OPTIONS.find((o) => o.value === data?.language)?.label ?? data?.language ?? '';
  const next = current ? videos[videos.findIndex((v) => v.id === current.id) + 1] : undefined;
  const languageOptions = (data?.languages ?? [])
    .map((value) => ({ value, label: APP_LANGUAGE_OPTIONS.find((o) => o.value === value)?.label ?? value }));

  return (
    <Modal opened onClose={onClose} title={<Title order={4}>{title ?? t('guideVideos.title')}</Title>} size={phone ? '100%' : 1100} fullScreen={!!phone} padding={phone ? 'sm' : 'md'}>
      {isLoading ? (
        <Group justify="center" p="xl"><Loader size="sm" /><Text size="sm" c="dimmed">{t('guideVideos.loading')}</Text></Group>
      ) : isError ? (
        <Alert color="red">{t('guideVideos.loadError')}</Alert>
      ) : !current ? (
        <Text size="sm" c="dimmed" p="md">{t('guideVideos.empty')}</Text>
      ) : (
        <Stack gap="sm">
          {languagePick && languageOptions.length > 1 ? (
            <Select
              label={t('guideVideos.language')}
              data={languageOptions}
              value={data?.language ?? null}
              onChange={(v) => v && setPickedLang(v)}
              allowDeselect={false}
              maw={260}
              data-testid="guide-video-language"
            />
          ) : null}
          {data?.fallback && languageName && !(languagePick && languageOptions.length > 1) ? (
            <Alert color="blue" variant="light" p="xs"><Text size="xs">{t('guideVideos.fallback', { language: languageName })}</Text></Alert>
          ) : null}
          <Box style={{ display: 'flex', flexDirection: phone ? 'column' : 'row', gap: 16, alignItems: 'flex-start' }}>
            <Stack gap={6} style={{ flex: phone ? undefined : '1 1 auto', width: phone ? '100%' : undefined, minWidth: 0 }}>
              <Box style={{ background: 'var(--color-overlay-media)', borderRadius: 8, overflow: 'hidden', width: '100%' }}>
                {current.videoUrl && !playError ? (
                  <video
                    key={current.id}
                    src={current.videoUrl}
                    poster={current.posterUrl ?? undefined}
                    controls
                    autoPlay
                    playsInline
                    preload="metadata"
                    onError={() => setPlayError(true)}
                    onEnded={() => next && setCurrentId(next.id)}
                    style={{ display: 'block', width: '100%', maxHeight: phone ? '50vh' : '62vh', background: 'var(--color-overlay-media)' }}
                  />
                ) : (
                  <Text style={{ color: 'var(--color-overlay-on-media-muted)' }} size="sm" p="xl" ta="center">{t('guideVideos.noPlayer')}</Text>
                )}
              </Box>
              <Group gap={6} wrap="nowrap">
                <Badge variant="light" size="sm" tt="none">{chapterLabel(current.chapter)}</Badge>
                <Text fw={600} size="sm" lineClamp={2}>{current.title}</Text>
              </Group>
              {current.description ? <Text size="sm" c="dimmed">{current.description}</Text> : null}
            </Stack>
            {videos.length > 1 ? (
              <Stack gap={4} style={{ flex: phone ? undefined : '0 0 300px', width: phone ? '100%' : 300 }}>
                <Text size="xs" fw={700} c="dimmed" tt="uppercase">{t('guideVideos.chapters')}</Text>
                <ScrollArea.Autosize mah={phone ? undefined : '62vh'}>
                  <Stack gap={4}>
                    {videos.map((v, i) => {
                      const active = v.id === current.id;
                      return (
                        <UnstyledButton
                          key={v.id}
                          onClick={() => setCurrentId(v.id)}
                          aria-current={active ? 'true' : undefined}
                          style={{
                            padding: '8px 10px',
                            borderRadius: 8,
                            background: active ? 'var(--mantine-primary-color-light)' : 'transparent',
                            // the selected row's text uses the tint's own ink (grey "dimmed" on it was 2.3:1)
                            color: active ? 'var(--mantine-primary-color-light-color)' : undefined,
                            border: '1px solid var(--mantine-color-default-border)',
                          }}
                        >
                          <Group gap={8} wrap="nowrap" align="flex-start">
                            <Box mt={2}>{active ? <IconPlayerPlay size={16} /> : <Text size="xs" c="dimmed" w={16} ta="center">{i + 1}</Text>}</Box>
                            <Stack gap={0} style={{ minWidth: 0, flex: 1 }}>
                              <Text size="sm" fw={active ? 600 : 500} lineClamp={2}>{v.title}</Text>
                              <Text size="xs" c={active ? undefined : 'dimmed'} style={active ? { opacity: 0.9 } : undefined}>
                                {chapterLabel(v.chapter)}
                                {formatGuideDuration(v.durationSeconds) ? ` · ${formatGuideDuration(v.durationSeconds)}` : ''}
                              </Text>
                            </Stack>
                          </Group>
                        </UnstyledButton>
                      );
                    })}
                  </Stack>
                </ScrollArea.Autosize>
              </Stack>
            ) : null}
          </Box>
        </Stack>
      )}
    </Modal>
  );
}
