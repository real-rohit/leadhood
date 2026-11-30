'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconMovie, IconRefresh, IconRepeat, IconSend, IconTextCaption, IconTrash } from '@tabler/icons-react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { CAPTIONS_KEY, CaptionsService, MarketingVideo, VideosService, aspectRatioCss } from '@/services/videos.service';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { LOOK_LABEL } from './LookCards';
import { useT } from '@/i18n/app';
import { PostToStatusMenu } from '@/components/social/PostToStatusMenu';
import { VIDEOS_KEY } from './ProductVideoWizard';
import { templateName, videoTitle } from './videoText';
import { getSocket } from '@/utils/socket';

dayjs.extend(relativeTime);

type KindFilter = 'all' | 'product' | 'avatar' | 'studio';
type StatusFilter = 'all' | 'done' | 'busy' | 'failed';

const isAvatar = (v: MarketingVideo) => v.template === 'heygen' || v.template === 'heygen_captions';
/** A captioned copy of a HeyGen video (free, made here, can be retried). */
const isCaptions = (v: MarketingVideo) => v.template === 'heygen_captions';
/** A final render of an AI + Human Video Studio project (edited and rendered again in the Studio). */
const isStudio = (v: MarketingVideo) => v.template === 'studio';
const studioProjectHref = (v: MarketingVideo) =>
  v.options?.studio?.projectId ? `/dashboard/social/studio/${v.options.studio.projectId}` : null;

/**
 * Every video the org made — product (template), HeyGen avatar and studio videos — with filters
 * and labelled actions. Failed rows say what went wrong and what to do next.
 */
export function VideoLibrary({
  onUseInPost,
  onMakeAgain,
  onAddCaptions,
}: {
  /** Open the post composer with this library video attached. */
  onUseInPost: (materialId: string) => void;
  /** Open the avatar drawer filled from this (failed) HeyGen video. */
  onMakeAgain: (v: MarketingVideo) => void;
  /** Open the "Add captions" drawer for this finished HeyGen video. */
  onAddCaptions: (v: MarketingVideo) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<KindFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('all');

  const { data: videos = [], isLoading } = useQuery({
    queryKey: VIDEOS_KEY,
    queryFn: () => VideosService.list(),
    // Product renders finish in a minute or two; HeyGen avatar videos take minutes, so check those slower.
    refetchInterval: (q) => {
      const busy = (q.state.data || []).filter((v) => v.status === 'queued' || v.status === 'rendering');
      if (!busy.length) return false;
      // Caption copies take a few minutes too, but are ours: check them faster than HeyGen's.
      if (busy.some((v) => !isAvatar(v))) return 3000;
      return busy.some(isCaptions) ? 6000 : 20000;
    },
  });
  // Caption defaults: who may add captions, and whether this month's limit is used up.
  const { data: caption } = useQuery({
    queryKey: CAPTIONS_KEY,
    queryFn: () => CaptionsService.settings(),
    staleTime: 30_000,
  });
  const canCaption = caption?.canAdd !== false;
  const limitReached =
    !!caption && caption.settings.monthlyLimit !== null && caption.usageThisMonth >= caption.settings.monthlyLimit;
  // A finished video is a new library item: refresh the pickers that list materials.
  const doneCount = videos.filter((v) => v.status === 'done').length;
  useEffect(() => {
    if (doneCount) queryClient.invalidateQueries({ queryKey: ['marketing-materials'] });
  }, [doneCount, queryClient]);

  // Real-time video updates via WebSocket
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const onVideo = () => {
      queryClient.invalidateQueries({ queryKey: VIDEOS_KEY });
      queryClient.invalidateQueries({ queryKey: ['marketing-materials'] });
    };
    socket.on('social:video:updated', onVideo);
    socket.on('social:video:progress', onVideo);
    return () => {
      socket.off('social:video:updated', onVideo);
      socket.off('social:video:progress', onVideo);
    };
  }, [queryClient]);

  const retry = useMutation({
    mutationFn: (id: string) => VideosService.retry(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: VIDEOS_KEY }),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const regenerate = useMutation({
    mutationFn: (id: string) => VideosService.regenerate(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: VIDEOS_KEY });
      notifications.show({ color: 'success', message: t('webVideo.lib.remakeQueued') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => VideosService.remove(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: VIDEOS_KEY }),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const hasStudio = videos.some(isStudio);
  const shown = videos.filter((v) => {
    if (kind === 'product' && (isAvatar(v) || isStudio(v))) return false;
    if (kind === 'avatar' && !isAvatar(v)) return false;
    if (kind === 'studio' && !isStudio(v)) return false;
    if (status === 'done') return v.status === 'done';
    if (status === 'busy') return v.status === 'queued' || v.status === 'rendering';
    if (status === 'failed') return v.status === 'failed';
    return true;
  });

  const statusBadge = (v: MarketingVideo) =>
    v.status === 'done' && !v.url ? (
      // The file was deleted from Marketing Materials; the row stays for the HeyGen limit.
      <Badge color="neutral" variant="light">{t('webVideo.lib.fileRemoved')}</Badge>
    ) : v.status === 'done' ? (
      <Badge color="success" variant="light">{t('webVideo.lib.ready')}</Badge>
    ) : v.status === 'failed' ? (
      <Badge color="danger" variant="light">{t('webVideo.lib.failed')}</Badge>
    ) : (
      <Badge color="info" variant="light" leftSection={<Loader size={10} />}>
        {isCaptions(v)
          ? v.status === 'queued'
            ? t('webVideo.lib.capWaiting')
            : t('webVideo.lib.capRendering')
          : v.status === 'queued'
            ? t('webVideo.lib.waiting')
            : t('webVideo.lib.rendering')}
      </Badge>
    );

  const openCopy = (id: string) =>
    document.getElementById(`video-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  return (
    <Stack gap="sm">
      <Title order={4}>{t('webVideo.lib.title')}</Title>
      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="sm" maw={720}>
        <SegmentedControl
          fullWidth
          value={kind}
          onChange={(v) => setKind(v as KindFilter)}
          data={[
            { value: 'all', label: t('app.all') },
            { value: 'product', label: t('webVideo.lib.filterProduct') },
            { value: 'avatar', label: t('webVideo.lib.filterAvatar') },
            // Shown only when the org has studio videos (the Studio is off for most orgs).
            ...(hasStudio ? [{ value: 'studio', label: t('webStudioLibrary.filter') }] : []),
          ]}
        />
        <Select
          aria-label={t('app.status')}
          value={status}
          onChange={(v) => setStatus((v as StatusFilter) || 'all')}
          allowDeselect={false}
          data={[
            { value: 'all', label: t('webVideo.lib.statusAll') },
            { value: 'done', label: t('webVideo.lib.ready') },
            { value: 'busy', label: t('webVideo.lib.statusBusy') },
            { value: 'failed', label: t('webVideo.lib.failed') },
          ]}
        />
      </SimpleGrid>

      {isLoading ? (
        <Loader size="sm" />
      ) : videos.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webVideo.lib.none')}</Text>
      ) : shown.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webVideo.lib.noneFiltered')}</Text>
      ) : (
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="sm">
          {shown.map((v) => {
            const avatar = isAvatar(v);
            const captioned = isCaptions(v);
            const studio = isStudio(v);
            const studioHref = studio ? studioProjectHref(v) : null;
            const ratio = aspectRatioCss(v.aspect);
            // The newest finished captioned copy of this HeyGen video, if any.
            const copy = !avatar || captioned ? undefined : videos.find((c) => c.sourceVideoId === v.id && c.status === 'done');
            const canAddCaptions = v.template === 'heygen' && v.status === 'done' && !!v.materialId && canCaption;
            return (
              <Card key={v.id} id={`video-${v.id}`} withBorder radius="md" p="xs">
                {v.status === 'done' && v.url ? (
                  <video
                    src={resolvePublicMediaUrl(v.url)}
                    controls
                    playsInline
                    preload="metadata"
                    style={{ width: '100%', aspectRatio: ratio, maxHeight: 420, background: 'var(--color-overlay-media)', borderRadius: 8 }}
                  />
                ) : (
                  <Box
                    style={{
                      aspectRatio: ratio,
                      maxHeight: 420,
                      borderRadius: 8,
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--color-overlay-media)',
                    }}
                  >
                    {statusBadge(v)}
                  </Box>
                )}

                <Group gap={6} mt={8}>
                  <Badge color={avatar || studio ? 'info' : 'primary'} variant="light">
                    {studio
                      ? t('webStudioLibrary.kind')
                      : avatar
                        ? t('webVideo.lib.kindAvatar')
                        : t('webVideo.lib.kindProduct')}
                  </Badge>
                  {captioned && (
                    <Badge color="primary" variant="light">{t('webVideo.lib.kindCaptions')}</Badge>
                  )}
                  {!avatar && !studio && v.options?.look && LOOK_LABEL[v.options.look] && (
                    <Badge color="neutral" variant="light">{t(LOOK_LABEL[v.options.look])}</Badge>
                  )}
                  {statusBadge(v)}
                </Group>
                <Text size="sm" fw={500} mt={4} truncate>
                  {videoTitle(t, v)}
                </Text>
                <Text size="xs" c="dimmed">
                  {[
                    avatar || studio ? null : templateName(t, v.template),
                    v.aspect,
                    v.durationSeconds ? t('webVideo.lib.seconds', { n: Math.round(v.durationSeconds) }) : null,
                    dayjs(v.createdAt).fromNow(),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>

                {v.status === 'failed' && (
                  <Alert color="danger" p={6} mt={6}>
                    {v.error && <Text size="xs">{v.error}</Text>}
                    <Text size="xs" c="dimmed" mt={v.error ? 4 : 0}>
                      {captioned
                        ? t('webVideo.lib.capFailedNext')
                        : avatar
                          ? t('webVideo.lib.makeAgainNext')
                          : t('webVideo.lib.retryNext')}
                    </Text>
                  </Alert>
                )}

                <Group gap={6} mt={8} wrap="wrap">
                  {v.status === 'done' && v.materialId && (
                    <>
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={<IconSend size={14} />}
                        onClick={() => onUseInPost(v.materialId!)}
                        title={t('webVideo.lib.useInPostHint')}
                      >
                        {t('webVideo.lib.useInPost')}
                      </Button>
                      <PostToStatusMenu materialId={v.materialId} />
                      <Button
                        size="xs"
                        variant="light"
                        color="neutral"
                        leftSection={<IconDownload size={14} />}
                        component="a"
                        href={resolvePublicMediaUrl(v.url) || '#'}
                        download
                        target="_blank"
                      >
                        {t('webVideo.lib.download')}
                      </Button>
                    </>
                  )}
                  {studioHref && (
                    <Button
                      size="xs"
                      variant="light"
                      leftSection={<IconMovie size={14} />}
                      component={Link}
                      href={studioHref}
                      title={t('webStudioLibrary.openHint')}
                    >
                      {t('webStudioLibrary.open')}
                    </Button>
                  )}
                  {canAddCaptions && (
                    <Button
                      size="xs"
                      variant="light"
                      leftSection={<IconTextCaption size={14} />}
                      onClick={() => onAddCaptions(v)}
                      title={t('webVideo.lib.captionsHint')}
                    >
                      {copy ? t('webVideo.lib.makeCaptionsAgain') : t('webVideo.lib.addCaptions')}
                    </Button>
                  )}
                  {v.status === 'failed' && !studio && (!avatar || captioned) && (
                    <Button
                      size="xs"
                      variant="light"
                      leftSection={<IconRefresh size={14} />}
                      loading={retry.isPending && retry.variables === v.id}
                      onClick={() => retry.mutate(v.id)}
                    >
                      {t('app.retry')}
                    </Button>
                  )}
                  {v.status === 'done' && !avatar && !studio && (
                    <Button
                      size="xs"
                      variant="subtle"
                      leftSection={<IconRepeat size={14} />}
                      loading={regenerate.isPending && regenerate.variables === v.id}
                      onClick={() => regenerate.mutate(v.id)}
                      title={t('webVideo.lib.remakeHint')}
                    >
                      {t('webVideo.lib.remake')}
                    </Button>
                  )}
                  {v.status === 'failed' && avatar && !captioned && (
                    <Button size="xs" variant="light" leftSection={<IconRepeat size={14} />} onClick={() => onMakeAgain(v)}>
                      {t('webVideo.lib.makeAgain')}
                    </Button>
                  )}
                  {(!avatar || captioned) && v.status !== 'rendering' && (
                    <Button
                      size="xs"
                      variant="subtle"
                      color="danger"
                      leftSection={<IconTrash size={14} />}
                      loading={remove.isPending && remove.variables === v.id}
                      onClick={() => remove.mutate(v.id)}
                      title={v.status === 'done' ? t('webVideo.lib.deleteHint') : undefined}
                    >
                      {t('app.delete')}
                    </Button>
                  )}
                </Group>
                {copy && (
                  <Text size="xs" mt={6}>
                    {t('webVideo.lib.capReady')}{' '}
                    <Anchor component="button" type="button" size="xs" onClick={() => openCopy(copy.id)}>
                      {t('webVideo.lib.capOpen')}
                    </Anchor>
                  </Text>
                )}
                {/* Auto captions skipped quietly at the monthly limit: say why there is no copy. */}
                {canAddCaptions && !copy && limitReached && caption?.settings.autoCaptions && (
                  <Text size="xs" c="dimmed" mt={6}>{t('webVideo.lib.capLimit')}</Text>
                )}
                {/* A studio video is changed in its project, not made again from here. */}
                {studioHref && (
                  <Text size="xs" c="dimmed" mt={6}>
                    {t('webStudioLibrary.editNote')}
                  </Text>
                )}
                {/* HeyGen rows stay: they are the record the monthly HeyGen limit counts. */}
                {avatar && !captioned && (
                  <Text size="xs" c="dimmed" mt={6}>
                    {t('webVideo.lib.avatarKept')}
                  </Text>
                )}
              </Card>
            );
          })}
        </SimpleGrid>
      )}
    </Stack>
  );
}
