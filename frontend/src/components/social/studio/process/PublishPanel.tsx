'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  Progress,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import '@mantine/dates/styles.css';
import { notifications } from '@mantine/notifications';
import { IconExternalLink, IconMovie, IconRefresh, IconRocket, IconSend } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { getSocket } from '@/utils/socket';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { VideosService, aspectRatioCss, type MarketingVideo } from '@/services/videos.service';
import {
  STUDIO_SOCKET_EVENT,
  videoStudioService,
  type StudioHandoffChannel,
  type StudioHandoffInput,
  type StudioHandoffResult,
  type StudioProjectDetail,
  type StudioProjectUpdatedEvent,
} from '@/services/video-studio.service';
import {
  HANDOFF_CAPTION_MAX,
  REEL_MAX_SECONDS,
  REEL_MIN_SECONDS,
  STORY_MAX_SECONDS,
  reelBlock,
  splitSeconds,
  storyBlock,
  timelineSeconds,
} from './process.util';
import { videoStudioReviewService } from '@/services/video-studio-review.service';
import { StudioQaCard } from '../review/QaCard';
import { VideoActions } from './VideoActions';

/** Same cache as the Videos tab (ProductVideoWizard's VIDEOS_KEY). */
const VIDEOS_KEY = ['marketing-videos'];
const QUIET_MS = 10_000;
const POLL_MS = 5_000;

const CHANNELS: StudioHandoffChannel[] = ['facebook', 'instagram', 'whatsapp_status'];
type PlacementChoice = 'auto' | 'feed' | 'reel' | 'story';

/** What the hand-off answers today; the extra fields are read when the server sends them. */
type HandoffAnswer = StudioHandoffResult;

/**
 * Publish step: render the final video, watch it, then hand it to Social as a post draft
 * (Facebook / Instagram feed, Reel or Story) and / or queue it as a WhatsApp Status. Nothing is
 * posted from here: the draft goes through the normal Social approval and the Status waits in the
 * Status planner.
 */
export function PublishPanel({
  detail,
  onChanged,
  onOpenEditor,
}: {
  detail: StudioProjectDetail;
  /** Reload the project. */
  onChanged: () => void;
  /** Open the Edit step (shown next to "Render again" when given). */
  onOpenEditor?: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { project } = detail;
  const projectId = project.id;
  const rendering = project.status === 'rendering';
  const processing = project.status === 'processing';
  const busy = rendering || processing;
  const hasTimeline = !!project.timeline;
  const hasVideo = !!project.materialId;
  const renderFailed = project.status === 'failed' && project.step === 'render';

  // ---- live progress: socket first, a poll when it goes quiet ----
  const onChangedRef = useRef(onChanged);
  useEffect(() => {
    onChangedRef.current = onChanged;
  }, [onChanged]);
  const lastEventAt = useRef(0);
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onUpdated = (event: StudioProjectUpdatedEvent) => {
      if (!event || event.projectId !== projectId) return;
      lastEventAt.current = Date.now();
      onChangedRef.current();
    };
    socket.on(STUDIO_SOCKET_EVENT, onUpdated);
    return () => {
      socket.off(STUDIO_SOCKET_EVENT, onUpdated);
    };
  }, [projectId]);
  useEffect(() => {
    if (!rendering) return;
    const timer = setInterval(() => {
      if (Date.now() - lastEventAt.current > QUIET_MS) onChangedRef.current();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [rendering]);

  // ---- the finished video (the same row the Videos tab shows) ----
  const videosQuery = useQuery({
    queryKey: VIDEOS_KEY,
    queryFn: () => VideosService.list(),
    enabled: !!project.videoId,
    staleTime: 15_000,
  });
  const video: MarketingVideo | undefined = project.videoId
    ? (videosQuery.data ?? []).find((v) => v.id === project.videoId)
    : undefined;
  // A render just ended (or a new file replaced the old one): read the library row again.
  const wasRendering = useRef(rendering);
  useEffect(() => {
    if (wasRendering.current && !rendering) {
      void queryClient.invalidateQueries({ queryKey: VIDEOS_KEY });
      void queryClient.invalidateQueries({ queryKey: ['marketing-materials'] });
    }
    wasRendering.current = rendering;
  }, [rendering, queryClient]);

  const seconds = video?.durationSeconds ?? timelineSeconds(project.timeline);
  const length = seconds != null ? splitSeconds(seconds) : null;
  const lengthText = length
    ? length.min > 0
      ? t('webStudioProcess.minSec', { min: length.min, sec: length.sec })
      : t('webStudioProcess.seconds', { n: length.sec })
    : null;

  const render = useMutation({
    mutationFn: () => videoStudioService.render(projectId, 'final'),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioProcess.render.started') });
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  // ---- hand-off form ----
  const [channels, setChannels] = useState<StudioHandoffChannel[]>(['facebook', 'instagram']);
  const [placement, setPlacement] = useState<PlacementChoice>('auto');
  const [caption, setCaption] = useState('');
  const [scheduleAt, setScheduleAt] = useState<Date | null>(null);
  const [result, setResult] = useState<HandoffAnswer | null>(null);

  const social = channels.some((c) => c !== 'whatsapp_status');
  const reelWhy = reelBlock(project.aspect, seconds);
  const storyWhy = storyBlock(seconds);
  // A placement that stopped fitting (the video was rendered again in another shape) falls back.
  const chosen: PlacementChoice =
    (placement === 'reel' && reelWhy) || (placement === 'story' && storyWhy) ? 'auto' : placement;

  const [confirmNow, setConfirmNow] = useState(false);
  const handoff = useMutation({
    mutationFn: (now: boolean) => {
      if (!now && scheduleAt && scheduleAt.getTime() < Date.now() - 60_000) {
        throw new Error(t('webStudioProcess.handoff.schedulePast'));
      }
      // Only what the person set is sent; the server picks the rest.
      const input: StudioHandoffInput = { channels };
      if (social && chosen !== 'auto') input.placement = chosen;
      if (caption.trim()) input.caption = caption.trim();
      if (now) input.publishNow = true;
      else if (scheduleAt) input.scheduleAt = scheduleAt.toISOString();
      return videoStudioService.handoff(projectId, input) as Promise<HandoffAnswer>;
    },
    onSuccess: (answer, now) => {
      setResult(answer);
      setConfirmNow(false);
      if (answer.caption) setCaption(answer.caption);
      notifications.show({
        color: 'success',
        message: now ? t('webStudioProcess.publishNow.done') : t('webStudioProcess.handoff.done'),
      });
      void queryClient.invalidateQueries({ queryKey: ['social-posts'] });
      void queryClient.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const socialPostId = result?.socialPostId ?? project.socialPostId;
  const statusCount = result?.statusPostIds?.length ?? 0;
  const placementOptions: Array<{ value: PlacementChoice; label: string; disabled?: boolean }> = [
    { value: 'auto', label: t('webStudioProcess.handoff.placement.auto') },
    { value: 'feed', label: t('webStudioProcess.handoff.placement.feed') },
    { value: 'reel', label: t('webStudioProcess.handoff.placement.reel'), disabled: !!reelWhy },
    { value: 'story', label: t('webStudioProcess.handoff.placement.story'), disabled: !!storyWhy },
  ];

  if (!hasTimeline) {
    return <Alert color="primary">{t('webStudioProcess.publish.noTimeline')}</Alert>;
  }

  return (
    <Stack gap="md">
      <Stack gap={2}>
        <Title order={4}>{t('webStudioProcess.publish.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webStudioProcess.publish.intro')}
        </Text>
      </Stack>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        {/* ---------------- Render + player ---------------- */}
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Text fw={600}>{t('webStudioProcess.render.title')}</Text>
              <Group gap={6}>
                <Badge color="neutral" variant="outline">
                  {project.aspect}
                </Badge>
                {lengthText && (
                  <Badge color="neutral" variant="outline">
                    {lengthText}
                  </Badge>
                )}
              </Group>
            </Group>

            {rendering ? (
              <Stack gap={6}>
                <Progress value={Math.max(3, Math.min(100, project.progress || 0))} size="md" animated />
                <Text size="sm">
                  {t('webStudioProcess.render.progress', { pct: Math.round(project.progress || 0) })}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webStudioProcess.render.leaveNote')}
                </Text>
              </Stack>
            ) : processing ? (
              <Alert color="primary" p="xs">
                {t('webStudioProcess.render.aiBusy')}
              </Alert>
            ) : null}

            {renderFailed && (
              <Alert color="danger" p="xs" title={t('webStudioProcess.render.failedTitle')}>
                {project.error || t('webStudioProcess.render.failedBody')}
              </Alert>
            )}

            {hasVideo && !rendering && (
              <>
                {video?.status === 'done' && video.url ? (
                  <video
                    key={video.url}
                    src={resolvePublicMediaUrl(video.url)}
                    controls
                    playsInline
                    preload="metadata"
                    style={{
                      width: '100%',
                      aspectRatio: aspectRatioCss(project.aspect),
                      maxHeight: 480,
                      background: 'var(--color-overlay-media)',
                      borderRadius: 8,
                    }}
                  />
                ) : (
                  <Box
                    style={{
                      aspectRatio: aspectRatioCss(project.aspect),
                      maxHeight: 480,
                      borderRadius: 8,
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--color-overlay-media)',
                    }}
                  >
                    {videosQuery.isFetching ? (
                      <Loader size="sm" />
                    ) : (
                      <Stack gap={6} align="center" p="sm">
                        <Text size="sm" c="dimmed" ta="center">
                          {t('webStudioProcess.render.openInVideos')}
                        </Text>
                        <Button size="compact-xs" variant="light" onClick={() => videosQuery.refetch()}>
                          {t('webStudioProcess.render.reload')}
                        </Button>
                      </Stack>
                    )}
                  </Box>
                )}
              </>
            )}

            {hasVideo && !rendering && (
              <VideoActions project={project} url={video?.status === 'done' && video.url ? (resolvePublicMediaUrl(video.url) ?? null) : null} onChanged={onChanged} />
            )}

            {!hasVideo && !rendering && !renderFailed && (
              <Text size="sm" c="dimmed">
                {t('webStudioProcess.render.notYet')}
              </Text>
            )}

            <Group gap="xs" wrap="wrap">
              <Button
                variant={hasVideo && !renderFailed ? 'default' : 'filled'}
                leftSection={hasVideo || renderFailed ? <IconRefresh size={16} /> : <IconMovie size={16} />}
                loading={render.isPending}
                disabled={busy}
                onClick={() => render.mutate()}
              >
                {renderFailed
                  ? t('webStudioProcess.render.retry')
                  : hasVideo
                    ? t('webStudioProcess.render.again')
                    : t('webStudioProcess.render.start')}
              </Button>
              {onOpenEditor && (
                <Button variant="subtle" color="neutral" disabled={busy} onClick={onOpenEditor}>
                  {t('webStudioProcess.render.backToEditor')}
                </Button>
              )}
              {hasVideo && (
                <Button
                  component={Link}
                  href="/dashboard/social?tab=videos"
                  variant="subtle"
                  rightSection={<IconExternalLink size={14} />}
                >
                  {t('webStudioProcess.links.videos')}
                </Button>
              )}
            </Group>
            {hasVideo && !rendering && (
              <Text size="xs" c="dimmed">
                {t('webStudioProcess.render.againHelp')}
              </Text>
            )}
          </Stack>
        </Card>

        {/* ---------------- Final check (skill QA) ---------------- */}
        {hasTimeline && (
          <StudioQaCard
            api={videoStudioReviewService}
            projectId={project.id}
            timeline={project.timeline}
            onFixed={onChanged}
          />
        )}

        {/* ---------------- Hand-off ---------------- */}
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Text fw={600}>{t('webStudioProcess.handoff.title')}</Text>

            {!hasVideo ? (
              <Text size="sm" c="dimmed">
                {t('webStudioProcess.handoff.renderFirst')}
              </Text>
            ) : (
              <>
                {project.socialPostId && !result && (
                  <Alert color="primary" p="xs">
                    <Group gap="xs" justify="space-between" wrap="wrap">
                      <Text size="sm">{t('webStudioProcess.handoff.hasDraft')}</Text>
                      <Button
                        component={Link}
                        href={`/dashboard/social?post=${project.socialPostId}`}
                        size="compact-xs"
                        variant="light"
                        rightSection={<IconExternalLink size={12} />}
                      >
                        {t('webStudioProcess.links.post')}
                      </Button>
                    </Group>
                  </Alert>
                )}

                <Checkbox.Group
                  label={t('webStudioProcess.handoff.channels')}
                  value={channels}
                  onChange={(v) => setChannels(CHANNELS.filter((c) => v.includes(c)))}
                >
                  <Group gap="md" mt={6} wrap="wrap">
                    {CHANNELS.map((c) => (
                      <Checkbox key={c} value={c} label={t(`webStudioProcess.handoff.channel.${c}`)} />
                    ))}
                  </Group>
                </Checkbox.Group>

                {social && (
                  <Stack gap={4}>
                    <Text size="sm" fw={500}>
                      {t('webStudioProcess.handoff.placement')}
                    </Text>
                    <SegmentedControl
                      fullWidth
                      size="xs"
                      value={chosen}
                      onChange={(v) => setPlacement(v as PlacementChoice)}
                      data={placementOptions}
                    />
                    <Text size="xs" c="dimmed">
                      {chosen === 'auto'
                        ? t('webStudioProcess.handoff.placement.autoHelp')
                        : t(`webStudioProcess.handoff.placement.${chosen}Help`)}
                    </Text>
                    {reelWhy && (
                      <Text size="xs" c="dimmed">
                        {reelWhy === 'aspect'
                          ? t('webStudioProcess.handoff.reelNeedsVertical')
                          : t('webStudioProcess.handoff.reelNeedsLength', {
                              min: REEL_MIN_SECONDS,
                              max: REEL_MAX_SECONDS,
                              n: Math.round(seconds ?? 0),
                            })}
                      </Text>
                    )}
                    {storyWhy && (
                      <Text size="xs" c="dimmed">
                        {t('webStudioProcess.handoff.storyNeedsLength', {
                          max: STORY_MAX_SECONDS,
                          n: Math.round(seconds ?? 0),
                        })}
                      </Text>
                    )}
                  </Stack>
                )}

                <Textarea
                  label={t('webStudioProcess.handoff.caption')}
                  description={t('webStudioProcess.handoff.captionHelp')}
                  placeholder={t('webStudioProcess.handoff.captionPlaceholder')}
                  autosize
                  minRows={3}
                  maxRows={10}
                  maxLength={HANDOFF_CAPTION_MAX}
                  value={caption}
                  onChange={(e) => setCaption(e.currentTarget.value)}
                />

                <DateTimePicker
                  label={t('webStudioProcess.handoff.schedule')}
                  description={t('webStudioProcess.handoff.scheduleHelp')}
                  placeholder={t('webStudioProcess.handoff.schedulePlaceholder')}
                  clearable
                  minDate={new Date()}
                  value={scheduleAt}
                  onChange={(v) => setScheduleAt(v ? new Date(v) : null)}
                />

                {confirmNow ? (
                  <Alert color="warning" p="sm" title={t('webStudioProcess.publishNow.confirmTitle')}>
                    <Stack gap="xs">
                      <Text size="sm">{t('webStudioProcess.publishNow.confirmBody')}</Text>
                      <Group gap="xs" wrap="wrap">
                        <Button
                          color="success"
                          leftSection={<IconRocket size={16} />}
                          loading={handoff.isPending && handoff.variables === true}
                          disabled={busy || channels.length === 0}
                          onClick={() => handoff.mutate(true)}
                        >
                          {t('webStudioProcess.publishNow.confirm')}
                        </Button>
                        <Button variant="default" disabled={handoff.isPending} onClick={() => setConfirmNow(false)}>
                          {t('webStudioProcess.publishNow.cancel')}
                        </Button>
                      </Group>
                    </Stack>
                  </Alert>
                ) : (
                  <Group gap="xs" wrap="wrap">
                    <Button
                      leftSection={<IconRocket size={16} />}
                      disabled={busy || channels.length === 0 || handoff.isPending}
                      onClick={() => setConfirmNow(true)}
                    >
                      {t('webStudioProcess.publishNow.button')}
                    </Button>
                    <Button
                      variant="default"
                      leftSection={<IconSend size={16} />}
                      loading={handoff.isPending && handoff.variables === false}
                      disabled={busy || channels.length === 0}
                      onClick={() => handoff.mutate(false)}
                    >
                      {socialPostId && social
                        ? t('webStudioProcess.handoff.update')
                        : scheduleAt
                          ? t('webStudioProcess.handoff.send')
                          : t('webStudioProcess.publishNow.draft')}
                    </Button>
                    {channels.length === 0 && (
                      <Text size="xs" c="danger">
                        {t('webStudioProcess.handoff.pickChannel')}
                      </Text>
                    )}
                  </Group>
                )}
                <Text size="xs" c="dimmed">
                  {t('webStudioProcess.publishNow.help')}
                </Text>

                {result && (
                  <Alert color="success" title={t('webStudioProcess.result.title')}>
                    <Stack gap="xs" align="flex-start">
                      {result.socialPostId && result.socialPostStatus === 'scheduled' && (
                        <Text size="sm">{t('webStudioProcess.publishNow.postGoing')}</Text>
                      )}
                      {result.socialPostId && result.socialPostStatus === 'pending_approval' && (
                        <Text size="sm">{t('webStudioProcess.publishNow.postWaits')}</Text>
                      )}
                      {(result.statusPostedNow ?? 0) > 0 && (
                        <Text size="sm">
                          {t('webStudioProcess.publishNow.statusPosted', { n: result.statusPostedNow ?? 0 })}
                        </Text>
                      )}
                      {result.socialPostId && !result.socialPostStatus && (
                        <Text size="sm">
                          {result.placement
                            ? t('webStudioProcess.result.draftAs', {
                                placement: t(`webStudioProcess.handoff.placement.${result.placement}`),
                              })
                            : t('webStudioProcess.result.draft')}
                        </Text>
                      )}
                      {statusCount > (result.statusPostedNow ?? 0) && (
                        <Text size="sm">
                          {result.statusScheduledAt
                            ? t('webStudioProcess.result.statusAt', {
                                n: statusCount,
                                time: new Date(result.statusScheduledAt).toLocaleString(),
                              })
                            : t('webStudioProcess.result.status', { n: statusCount })}
                        </Text>
                      )}
                      {(result.notes ?? []).map((note) => (
                        <Text key={note} size="xs" c="dimmed">
                          {note}
                        </Text>
                      ))}
                      <Group gap="xs" wrap="wrap">
                        {result.socialPostId && (
                          <Button
                            component={Link}
                            href={`/dashboard/social?post=${result.socialPostId}`}
                            size="xs"
                            rightSection={<IconExternalLink size={14} />}
                          >
                            {t('webStudioProcess.links.post')}
                          </Button>
                        )}
                        {statusCount > 0 && (
                          <Button
                            component={Link}
                            href="/dashboard/social?tab=status"
                            size="xs"
                            variant="light"
                            rightSection={<IconExternalLink size={14} />}
                          >
                            {t('webStudioProcess.links.status')}
                          </Button>
                        )}
                        <Button
                          component={Link}
                          href="/dashboard/social?tab=videos"
                          size="xs"
                          variant="light"
                          rightSection={<IconExternalLink size={14} />}
                        >
                          {t('webStudioProcess.links.videos')}
                        </Button>
                      </Group>
                    </Stack>
                  </Alert>
                )}
              </>
            )}
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}
