'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  MultiSelect,
  Progress,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconLanguage } from '@tabler/icons-react';
import { type AppKey, useT } from '@/i18n/app';
import { getSocket } from '@/utils/socket';
import type { StudioProjectDetail } from '@/services/video-studio.service';
import {
  STUDIO_TRANSLATION_SOCKET_EVENT,
  type StudioTranslateSource,
  type StudioTranslation,
  videoStudioTranslateService,
} from '@/services/video-studio-translate.service';

const USABLE = ['uploaded', 'transcribing', 'ready'];
const RUNNING = ['queued', 'submitting', 'translating', 'importing'];

function statusKey(tr: StudioTranslation): AppKey {
  if (tr.status === 'translating' && tr.lipSync) return 'webStudioTranslate.status.translatingLips';
  return `webStudioTranslate.status.${tr.status}` as AppKey;
}

/**
 * "Translate": the project's video in other languages. Pick languages, lip sync on or off, see
 * the cost on the button, confirm, then follow each language live and open the new video.
 */
export function TranslatePanel({ detail }: { detail: StudioProjectDetail }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { project, takes } = detail;
  const hasTake = takes.some((tk) => USABLE.includes(tk.status));
  const hasFinal = !!project.videoId;
  const hasVideo = hasTake || hasFinal;

  const [targets, setTargets] = useState<string[]>([]);
  const [lipSync, setLipSync] = useState(true);
  const [keepCaptions, setKeepCaptions] = useState(true);
  const [source, setSource] = useState<StudioTranslateSource>(hasFinal ? 'final' : 'take');
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => {
    if (!hasFinal) setSource('take');
  }, [hasFinal]);

  const langsQuery = useQuery({
    queryKey: ['video-studio', 'translate-languages'],
    queryFn: () => videoStudioTranslateService.languages(),
    staleTime: 5 * 60_000,
    enabled: hasVideo,
  });
  const langs = langsQuery.data;
  const heygen = !!langs?.providers.heygen;
  const anyService = !!langs && (langs.providers.heygen || langs.providers.elevenlabs);
  useEffect(() => {
    if (langs && !langs.providers.heygen) setLipSync(false);
  }, [langs]);

  const options = useMemo(
    () =>
      (langs?.languages ?? [])
        .filter((l) => (lipSync ? l.lipSync : l.voiceOnly))
        .filter((l) => l.code !== project.language || l.name.includes('('))
        .map((l) => ({ value: l.id, label: l.name })),
    [langs, lipSync, project.language],
  );

  const input = { targets, lipSync, keepCaptions, source };
  const quoteQuery = useQuery({
    queryKey: ['video-studio', 'translate-quote', project.id, input],
    queryFn: () => videoStudioTranslateService.quote(project.id, input),
    enabled: hasVideo && targets.length > 0,
    retry: false,
  });
  const quote = quoteQuery.data;

  const listKey = ['video-studio', 'translations', project.id];
  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: () => videoStudioTranslateService.list(project.id),
    enabled: hasVideo,
    refetchInterval: (q) => (q.state.data?.translations.some((tr) => RUNNING.includes(tr.status)) ? 15_000 : false),
  });

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (tr: StudioTranslation) => {
      if (tr?.sourceProjectId !== project.id) return;
      queryClient.setQueryData<{ translations: StudioTranslation[] }>(listKey, (old) =>
        old ? { translations: old.translations.map((x) => (x.id === tr.id ? tr : x)) } : old,
      );
      if (tr.status === 'done' || tr.status === 'failed') void queryClient.invalidateQueries({ queryKey: listKey });
    };
    socket.on(STUDIO_TRANSLATION_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_TRANSLATION_SOCKET_EVENT, onUpdated);
    };
    // listKey is rebuilt from project.id on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, queryClient]);

  const start = useMutation({
    mutationFn: () =>
      videoStudioTranslateService.start(project.id, {
        ...input,
        confirm: true,
        ...(quote && quote.quote.totalUsd > 0 ? { confirmCostUsd: quote.quote.totalUsd } : {}),
      }),
    onSuccess: () => {
      setConfirmOpen(false);
      setTargets([]);
      notifications.show({ color: 'success', message: t('webStudioTranslate.translate.started') });
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const buttonLabel = !quote
    ? t('webStudioTranslate.translate.button')
    : quote.quote.costKind === 'free'
      ? t('webStudioTranslate.translate.buttonTest')
      : quote.quote.costKind === 'own_plan'
        ? t('webStudioTranslate.translate.buttonPlan')
        : t('webStudioTranslate.translate.buttonPaid', { credits: quote.credits });

  const translations = listQuery.data?.translations ?? [];

  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="sm">
        <Group gap="xs">
          <IconLanguage size={18} />
          <Title order={5}>{t('webStudioTranslate.translate.title')}</Title>
        </Group>
        <Text size="sm" c="dimmed">{t('webStudioTranslate.translate.body')}</Text>

        {!hasVideo ? (
          <Text size="sm" c="dimmed">{t('webStudioTranslate.translate.none')}</Text>
        ) : langs && !anyService ? (
          <Alert color="warning" p="xs">{t('webStudioTranslate.translate.noService')}</Alert>
        ) : (
          <>
            {hasFinal && hasTake && (
              <Stack gap={4}>
                <Text size="sm" fw={500}>{t('webStudioTranslate.translate.source')}</Text>
                <SegmentedControl
                  value={source}
                  onChange={(v) => setSource(v as StudioTranslateSource)}
                  data={[
                    { value: 'final', label: t('webStudioTranslate.translate.sourceFinal') },
                    { value: 'take', label: t('webStudioTranslate.translate.sourceTake') },
                  ]}
                />
              </Stack>
            )}
            <MultiSelect
              label={t('webStudioTranslate.translate.languages')}
              placeholder={t('webStudioTranslate.translate.languagesPlaceholder')}
              data={options}
              value={targets}
              onChange={(v) => setTargets(v.slice(0, 5))}
              searchable
              clearable
              maxValues={5}
              disabled={langsQuery.isLoading}
              maw={520}
            />
            <Switch
              checked={lipSync}
              onChange={(e) => setLipSync(e.currentTarget.checked)}
              disabled={!heygen}
              label={t('webStudioTranslate.translate.lipSync')}
              description={heygen ? t('webStudioTranslate.translate.lipSyncHelp') : t('webStudioTranslate.translate.lipSyncNeedsHeygen')}
            />
            <Switch
              checked={keepCaptions}
              onChange={(e) => setKeepCaptions(e.currentTarget.checked)}
              label={t('webStudioTranslate.translate.captions')}
            />
            {quoteQuery.isError && (
              <Alert color="danger" p="xs">{(quoteQuery.error as Error)?.message}</Alert>
            )}
            {quote && !quote.canStart && quote.why && (
              <Alert color="warning" p="xs">{quote.why}</Alert>
            )}
            <Group>
              <Button
                leftSection={<IconLanguage size={16} />}
                disabled={!targets.length || !quote || !quote.canStart}
                loading={quoteQuery.isFetching}
                onClick={() => setConfirmOpen(true)}
              >
                {quoteQuery.isFetching ? t('webStudioTranslate.translate.checking') : buttonLabel}
              </Button>
            </Group>
          </>
        )}

        {translations.length > 0 && (
          <Stack gap="xs" mt="xs">
            <Text size="sm" fw={500}>{t('webStudioTranslate.translate.history')}</Text>
            {translations.map((tr) => (
              <Stack key={tr.id} gap={4}>
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Group gap={6} wrap="wrap">
                    <Text size="sm">{tr.targetName}</Text>
                    <Badge size="xs" variant="light" tt="none" color={tr.lipSync ? undefined : 'neutral'}>
                      {tr.lipSync ? t('webStudioTranslate.badge.lipSync') : t('webStudioTranslate.badge.voiceOnly')}
                    </Badge>
                    <Badge
                      size="xs"
                      variant="outline"
                      tt="none"
                      maw="100%"
                      color={tr.status === 'failed' ? 'danger' : tr.status === 'done' ? 'success' : 'neutral'}
                    >
                      {t(statusKey(tr))}
                    </Badge>
                  </Group>
                  {tr.resultProjectId && (
                    <Button component={Link} href={`/dashboard/social/studio/${tr.resultProjectId}`} size="compact-sm" variant="light">
                      {t('webStudioTranslate.translate.open')}
                    </Button>
                  )}
                </Group>
                {RUNNING.includes(tr.status) && <Progress value={Math.max(3, tr.progress)} size="xs" animated />}
                {tr.status === 'failed' && tr.error && (
                  <Text size="xs" c="danger">{tr.error}</Text>
                )}
              </Stack>
            ))}
          </Stack>
        )}
      </Stack>

      <Modal opened={confirmOpen} onClose={() => setConfirmOpen(false)} title={t('webStudioTranslate.translate.confirmTitle')}>
        {quote && (
          <Stack gap="sm">
            <Text size="sm">
              {t('webStudioTranslate.translate.confirmBody', {
                languages: quote.targets.map((x) => x.name).join(', '),
                minutes: quote.quote.minutes,
              })}
            </Text>
            <Text size="sm" fw={500}>
              {quote.quote.costKind === 'free'
                ? t('webStudioTranslate.translate.confirmFree')
                : quote.quote.costKind === 'own_plan'
                  ? t('webStudioTranslate.translate.confirmPlan', { minutes: quote.quote.planMinutes })
                  : t('webStudioTranslate.translate.confirmPaid', { credits: quote.credits })}
            </Text>
            {!quote.lipSync && <Text size="xs" c="dimmed">{t('webStudioTranslate.translate.voiceOnlyNote')}</Text>}
            <Group justify="flex-end" gap="xs">
              <Button variant="subtle" color="neutral" onClick={() => setConfirmOpen(false)} disabled={start.isPending}>
                {t('webStudioTranslate.translate.cancel')}
              </Button>
              <Button onClick={() => start.mutate()} loading={start.isPending}>
                {t('webStudioTranslate.translate.start')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}
