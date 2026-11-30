'use client';

/**
 * Versions: v1, v2 … newest first. Tick two to compare side by side with one playhead,
 * restore an older one, approve a draft.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  Loader,
  Modal,
  Paper,
  SimpleGrid,
  Slider,
  Stack,
  Text,
} from '@mantine/core';
import { IconArrowBackUp, IconCheck, IconColumns, IconPlayerPause, IconPlayerPlay, IconRobot } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import Link from 'next/link';
import type {
  StudioReviewApi,
  StudioTranslationSummary,
  StudioVersion,
  StudioVersionChange,
} from '@/services/video-studio-review.service';
import { describeOp } from './ApplyCommentsDialog';
import { errorText, latestVersion, type OpTimelineView } from './review.utils';

export function VersionsPanel({
  versions,
  loading,
  error,
  onApprove,
  onRestore,
  busyId,
  onCompare,
  timeline,
  onCritic,
  criticBusy,
  translations = [],
}: {
  versions: StudioVersion[];
  loading?: boolean;
  error?: string | null;
  onApprove: (v: StudioVersion) => void;
  onRestore: (v: StudioVersion) => void;
  busyId?: string | null;
  onCompare: (a: StudioVersion, b: StudioVersion) => void;
  timeline?: OpTimelineView | null;
  /** "Check my fixes" on the newest version (needs its preview). */
  onCritic?: (v: StudioVersion) => void;
  criticBusy?: boolean;
  translations?: StudioTranslationSummary[];
}) {
  const { t } = useT();
  const [picked, setPicked] = useState<string[]>([]);
  const [restoreAsk, setRestoreAsk] = useState<StudioVersion | null>(null);
  const latest = latestVersion(versions);

  const toggle = (id: string, checked: boolean) =>
    setPicked((cur) => (checked ? [...cur.filter((x) => x !== id), id].slice(-2) : cur.filter((x) => x !== id)));

  if (loading)
    return (
      <Group justify="center" py="md">
        <Loader size="sm" />
      </Group>
    );
  if (error)
    return (
      <Alert color="danger" variant="light">
        {t('webStudioReview.versions.loadFailed', { error })}
      </Alert>
    );
  if (!versions.length)
    return (
      <Text size="sm" c="dimmed" ta="center" py="md">
        {t('webStudioReview.versions.empty')}
      </Text>
    );

  const pair = picked.map((id) => versions.find((v) => v.id === id)).filter((v): v is StudioVersion => !!v);

  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text size="xs" c="dimmed">
          {t('webStudioReview.versions.compareHelp')}
        </Text>
        <Button
          size="compact-xs"
          variant="light"
          leftSection={<IconColumns size={12} />}
          disabled={pair.length !== 2}
          onClick={() => {
            const [a, b] = [...pair].sort((x, y) => x.number - y.number);
            onCompare(a, b);
          }}
        >
          {t('webStudioReview.versions.compare')}
        </Button>
      </Group>
      {versions.map((v) => {
        const isLatest = v.id === latest?.id;
        const approved = v.status === 'approved';
        return (
          <Paper key={v.id} withBorder radius="md" p="xs" style={{ background: isLatest ? cssVar.bg.subtle : undefined }}>
            <Group gap="sm" wrap="nowrap" align="flex-start">
              <Checkbox
                mt={4}
                checked={picked.includes(v.id)}
                onChange={(e) => toggle(v.id, e.currentTarget.checked)}
                aria-label={`${t('webStudioReview.versions.compare')} ${t('webStudioReview.versions.label', { n: v.number })}`}
              />
              <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                <Group gap={6}>
                  <Text fw={800}>{t('webStudioReview.versions.label', { n: v.number })}</Text>
                  <Badge size="xs" variant="light" color={approved ? 'success' : 'gray'}>
                    {approved ? t('webStudioReview.versions.approved') : t('webStudioReview.versions.draft')}
                  </Badge>
                  {isLatest && (
                    <Badge size="xs" variant="outline">
                      {t('webStudioReview.versions.latest')}
                    </Badge>
                  )}
                  {v.createdAt && (
                    <Text size="xs" c="dimmed">
                      {new Date(v.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                    </Text>
                  )}
                </Group>
                <Text size="sm">{v.note || (v.ops.length ? '' : t('webStudioReview.versions.first'))}</Text>
                {v.ops.length > 0 && (
                  <Text size="xs" c="dimmed">
                    {t('webStudioReview.versions.changes', { n: v.ops.length })}
                    {v.commentIds.length ? ` · ${t('webStudioReview.versions.fixes', { n: v.commentIds.length })}` : ''}
                    {': '}
                    {v.ops
                      .slice(0, 3)
                      .map((op) => describeOp(t, op, timeline))
                      .join('; ')}
                    {v.ops.length > 3 ? '…' : ''}
                  </Text>
                )}
                {v.critic && v.critic.comments.length > 0 && (
                  <Group gap={4} wrap="nowrap" align="flex-start">
                    <IconRobot size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                    <Text size="xs" c="dimmed">
                      {t('webStudioReview.versions.criticScore', {
                        done: v.critic.comments.filter((c) => c.fixed).length,
                        total: v.critic.comments.length,
                      })}
                    </Text>
                  </Group>
                )}
                <Group gap={4}>
                  {!isLatest && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      leftSection={<IconArrowBackUp size={12} />}
                      loading={busyId === v.id}
                      onClick={() => setRestoreAsk(v)}
                    >
                      {t('webStudioReview.versions.restore')}
                    </Button>
                  )}
                  {isLatest && onCritic && v.commentIds.length > 0 && (v.previewUrl || v.previewKey) && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      title={t('webStudioReview.versions.checkFixesHelp')}
                      leftSection={<IconRobot size={12} />}
                      loading={criticBusy && busyId === v.id}
                      onClick={() => onCritic(v)}
                    >
                      {t('webStudioReview.versions.checkFixes')}
                    </Button>
                  )}
                  {!approved && isLatest && (
                    <Button
                      size="compact-xs"
                      variant="light"
                      color="success"
                      leftSection={<IconCheck size={12} />}
                      loading={busyId === v.id}
                      onClick={() => onApprove(v)}
                    >
                      {t('webStudioReview.versions.approve')}
                    </Button>
                  )}
                </Group>
              </Stack>
            </Group>
          </Paper>
        );
      })}

      {translations.length > 0 && (
        <Stack gap={4} mt="xs">
          <Text size="sm" fw={600}>
            {t('webStudioReview.versions.translations')}
          </Text>
          {translations.map((tr) => (
            <Group key={tr.id} justify="space-between" gap="xs" wrap="nowrap">
              <Text size="sm">{tr.targetName}</Text>
              <Group gap={6} wrap="nowrap">
                <Text size="xs" c="dimmed">
                  {tr.statusText || tr.status}
                </Text>
                {tr.resultProjectId && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    component={Link}
                    href={`/dashboard/social/studio/${tr.resultProjectId}`}
                  >
                    {t('webStudioReview.versions.openTranslation')}
                  </Button>
                )}
              </Group>
            </Group>
          ))}
        </Stack>
      )}

      <Modal
        opened={!!restoreAsk}
        onClose={() => setRestoreAsk(null)}
        title={restoreAsk ? t('webStudioReview.versions.restoreTitle', { n: restoreAsk.number }) : ''}
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">{restoreAsk && t('webStudioReview.versions.restoreBody', { n: restoreAsk.number })}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setRestoreAsk(null)}>
              {t('webStudioReview.compose.cancel')}
            </Button>
            <Button
              onClick={() => {
                if (restoreAsk) onRestore(restoreAsk);
                setRestoreAsk(null);
              }}
            >
              {t('webStudioReview.versions.restore')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

/** Two versions side by side with one playhead; the change list when a version has no preview. */
export function VersionCompareModal({
  pair,
  onClose,
  api,
  projectId,
}: {
  pair: [StudioVersion, StudioVersion] | null;
  onClose: () => void;
  api: StudioReviewApi;
  projectId: string;
}) {
  const { t } = useT();
  const [a, b] = pair ?? [null, null];
  const cmp = useQuery({
    queryKey: ['video-studio', 'review', projectId, 'compare', a?.number, b?.number],
    queryFn: () => api.compareVersions(projectId, a!.number, b!.number),
    enabled: !!a && !!b,
    retry: false,
  });
  // The compare answer carries fresh preview links; the list's links are the fallback.
  const ua = { data: cmp.data?.a?.previewUrl ?? a?.previewUrl ?? undefined, isLoading: cmp.isLoading && !a?.previewUrl };
  const ub = { data: cmp.data?.b?.previewUrl ?? b?.previewUrl ?? undefined, isLoading: cmp.isLoading && !b?.previewUrl };
  const changes = { data: cmp.data?.changes, isLoading: cmp.isLoading, isError: cmp.isError, error: cmp.error };

  const refs = [useRef<HTMLVideoElement | null>(null), useRef<HTMLVideoElement | null>(null)];
  const [timeS, setTimeS] = useState(0);
  const [lenS, setLenS] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!pair) {
      setPlaying(false);
      setTimeS(0);
    }
  }, [pair]);

  // One clock: the first video leads, the other follows it.
  useEffect(() => {
    if (!playing) {
      refs.forEach((r) => r.current?.pause());
      return;
    }
    refs.forEach((r) => void r.current?.play().catch(() => undefined));
    let raf = 0;
    const tick = () => {
      const lead = refs[0].current ?? refs[1].current;
      if (lead) {
        setTimeS(lead.currentTime);
        refs.forEach((r) => {
          if (r.current && r.current !== lead && Math.abs(r.current.currentTime - lead.currentTime) > 0.2)
            r.current.currentTime = lead.currentTime;
        });
        if (lead.ended) setPlaying(false);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  const seek = (s: number) => {
    setTimeS(s);
    refs.forEach((r) => {
      if (r.current) r.current.currentTime = s;
    });
  };

  const side = (v: StudioVersion | null, url: string | undefined, loadingUrl: boolean, i: number) => (
    <Stack gap={4}>
      <Text fw={700} ta="center">
        {v ? t('webStudioReview.versions.label', { n: v.number }) : ''}
      </Text>
      <Box
        style={{
          background: cssVar.bg.inverse,
          borderRadius: 10,
          aspectRatio: '9 / 16',
          maxHeight: '58vh',
          margin: '0 auto',
          width: '100%',
          display: 'grid',
          placeItems: 'center',
          overflow: 'hidden',
        }}
      >
        {url ? (
          <video
            ref={(el) => {
              refs[i].current = el;
            }}
            src={url}
            playsInline
            muted={i === 1}
            preload="auto"
            onLoadedMetadata={(e) => setLenS((l) => Math.max(l, e.currentTarget.duration || 0))}
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        ) : loadingUrl ? (
          <Loader size="sm" />
        ) : (
          <Text size="xs" ta="center" px="sm" style={{ color: cssVar.overlay.onMediaMuted }}>
            {v ? t('webStudioReview.versions.noPreview', { n: v.number }) : ''}
          </Text>
        )}
      </Box>
    </Stack>
  );

  const list: StudioVersionChange[] = changes.data ?? [];
  const bothPlayable = !!ua.data && !!ub.data;

  return (
    <Modal
      opened={!!pair}
      onClose={onClose}
      size="xl"
      centered
      title={a && b ? t('webStudioReview.versions.compareTitle', { a: a.number, b: b.number }) : ''}
    >
      <Stack gap="sm">
        {(ua.data || ub.data || ua.isLoading || ub.isLoading) && (
          <SimpleGrid cols={2} spacing="sm">
            {side(a, ua.data, ua.isLoading, 0)}
            {side(b, ub.data, ub.isLoading, 1)}
          </SimpleGrid>
        )}
        {(ua.data || ub.data) && (
          <Group gap="sm" wrap="nowrap">
            <Button
              size="xs"
              leftSection={playing ? <IconPlayerPause size={14} /> : <IconPlayerPlay size={14} />}
              onClick={() => setPlaying((p) => !p)}
            >
              {playing ? t('webStudioReview.versions.pause') : t('webStudioReview.versions.play')}
            </Button>
            <Slider
              style={{ flex: 1 }}
              min={0}
              max={Math.max(0.1, lenS)}
              step={0.05}
              value={timeS}
              onChange={seek}
              label={(s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`}
              aria-label={t('webStudioReview.versions.play')}
            />
          </Group>
        )}
        {(!bothPlayable || list.length > 0) && a && b && (
          <Stack gap={4}>
            <Text fw={600} size="sm">
              {t('webStudioReview.versions.whatChanged', { a: a.number, b: b.number })}
            </Text>
            {changes.isLoading ? (
              <Loader size="xs" />
            ) : changes.isError ? (
              <Text size="xs" c="danger">
                {errorText(changes.error)}
              </Text>
            ) : list.length === 0 ? (
              <Text size="xs" c="dimmed">
                {t('webStudioReview.versions.noChanges')}
              </Text>
            ) : (
              <Stack gap={2} component="ul" style={{ margin: 0, paddingLeft: 18 }}>
                {list.map((c, i) => (
                  <Text key={i} size="sm" component="li">
                    {c.text}
                  </Text>
                ))}
              </Stack>
            )}
          </Stack>
        )}
      </Stack>
    </Modal>
  );
}
