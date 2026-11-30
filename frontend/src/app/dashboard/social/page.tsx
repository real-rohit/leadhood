'use client';
import { askConfirm } from '@/components/common/ConfirmHost';
import { DoItWithAgentButton } from '@/components/browser-playbooks/DoItWithAgentButton';

import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Checkbox,
  Divider,
  Group,
  Image,
  Loader,
  Menu,
  Modal,
  ScrollArea,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Switch,
  Tabs,
  Text,
  Textarea,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { Calendar } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import {
  IconCalendarEvent,
  IconChartBar,
  IconCheck,
  IconDots,
  IconExternalLink,
  IconList,
  IconPencil,
  IconPlayerPlayFilled,
  IconPlus,
  IconRefresh,
  IconRocket,
  IconSettings,
  IconMessageCircle,
  IconMovie,
  IconBrandWhatsapp,
  IconBrandFacebook,
  IconBrandInstagram,
  IconBrandLinkedin,
  IconQrcode,
  IconChartLine,
  IconHash,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconX,
  IconPlugConnected,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import Link from 'next/link';
import { FacebookChannel } from '@/components/social/channels/FacebookChannel';
import { InstagramChannel } from '@/components/social/channels/InstagramChannel';
import { WhatsAppChannel } from '@/components/social/channels/WhatsAppChannel';
import { BoostPostModal } from '@/components/social/BoostPostModal';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { useAuthStore } from '@/store/auth.store';
import {
  SOCIAL_STATUS_COLOR,
  SOCIAL_STATUS_LABEL,
  SocialPost,
  SocialService,
  type SocialSettingsUpdate,
  isEditedAiPost,
  isSocialApprover,
} from '@/services/social.service';
import { SocialAiPlanner } from '@/components/social/SocialAiPlanner';
import { SocialVideoMaker } from '@/components/social/SocialVideoMaker';
import { WhatsAppStatusPlanner, type StatusPost } from '@/components/social/WhatsAppStatusPlanner';
import { VideosService } from '@/services/videos.service';
import { getSocket } from '@/utils/socket';
import { SocialOpsDraftForms } from '@/components/social/SocialOpsDraftForms';
import { SocialReviewRequestsSetting } from '@/components/social/SocialReviewRequestsSetting';
import { ChannelIcon, SocialPostComposer } from '@/components/social/SocialPostComposer';
import { SocialPerformance } from '@/components/social/SocialPerformance';
import { SocialCampaigns } from '@/components/social/SocialCampaigns';
import { COMMENTS_KEY, SocialComments } from '@/components/social/SocialComments';
import { SocialCommentQueue } from '@/components/social/SocialCommentQueue';
import { SocialLinkedinQueue } from '@/components/social/SocialLinkedinQueue';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT, type AppT } from '@/i18n/app';
import { SocialInsights } from '@/components/social/SocialInsights';
import { SocialDiscover } from '@/components/social/SocialDiscover';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import api from '@/utils/api';

const POSTS_KEY = ['social-posts'];

const FILTERS: { value: string; statuses?: string }[] = [
  { value: 'all' },
  { value: 'approval', statuses: 'pending_approval' },
  { value: 'scheduled', statuses: 'scheduled,publishing' },
  { value: 'published', statuses: 'published,partially_published' },
  { value: 'failed', statuses: 'failed' },
  { value: 'draft', statuses: 'draft,cancelled' },
];

function filterLabel(t: AppT, value: string): string {
  const labels: Record<string, string> = {
    all: t('app.all'),
    approval: t('webMore.social.fApproval'),
    scheduled: t('webMore.social.fScheduled'),
    published: t('webMore.social.fPublished'),
    failed: t('webMore.social.fFailed'),
    draft: t('webMore.social.fDrafts'),
  };
  return labels[value] || value;
}

/** Shown name of a post status (falls back to the service's English label). */
function socialStatusLabel(t: AppT, status: string): string {
  const labels: Record<string, string> = {
    draft: t('webMore.social.stDraft'),
    pending_approval: t('webMore.social.stPending'),
    scheduled: t('webMore.social.stScheduled'),
    publishing: t('webMore.social.stPublishing'),
    published: t('webMore.social.stPublished'),
    partially_published: t('webMore.social.stPartial'),
    failed: t('webMore.social.stFailed'),
    cancelled: t('webMore.social.stCancelled'),
  };
  return labels[status] || (SOCIAL_STATUS_LABEL as Record<string, string>)[status] || status;
}

/** The time a post belongs to on the calendar. */
function postTime(p: SocialPost): string {
  return p.publishedAt || p.scheduledAt || p.createdAt;
}

export default function SocialPage() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const approver = isSocialApprover(role);
  const { hasPermission } = usePermissions();
  // Connecting pages / numbers and their AI mode stay with org settings admins.
  const channelAdmin = hasPermission(Permission.MANAGE_SETTINGS);

  const [tab, setTab] = useState<string | null>('calendar');
  useMcpHintsTab(tab);
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  const [filter, setFilter] = useState('all');
  const [visibleMonth, setVisibleMonth] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => dayjs().format('YYYY-MM-DD'));
  const [composerOpen, setComposerOpen] = useState(false);
  const [editing, setEditing] = useState<SocialPost | null>(null);
  const [composerDate, setComposerDate] = useState<Date | null>(null);
  const [composerMedia, setComposerMedia] = useState<string[] | undefined>(undefined);
  const [composerBrief, setComposerBrief] = useState<string | undefined>(undefined);
  const [rejecting, setRejecting] = useState<SocialPost | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [boosting, setBoosting] = useState<SocialPost | null>(null);
  const [statusModalPost, setStatusModalPost] = useState<SocialPost | null>(null);
  const [statusSelectedIds, setStatusSelectedIds] = useState<string[]>([]);
  const [statusSearch, setStatusSearch] = useState('');
  const [statusPosting, setStatusPosting] = useState(false);

  const { data: statusOverview } = useQuery({
    queryKey: ['whatsapp-status'],
    queryFn: () => api.get<{ numbers: Array<{ id: string; name: string; phoneNumber?: string | null; status: string }> }>('whatsapp-status'),
    staleTime: 60_000,
  });
  const connectedStatusNumbers = (statusOverview?.numbers || []).filter(
    (n) =>
      n.status === 'CONNECTED' &&
      n.name !== 'Playground Dummy Instance' &&
      !n.name.toLowerCase().includes('dummy') &&
      !n.name.toLowerCase().includes('playground'),
  );

  const { data: upcomingStatusPosts = [] } = useQuery({
    queryKey: ['whatsapp-status-posts', true],
    queryFn: () => api.get<StatusPost[]>('whatsapp-status/posts?upcoming=true&limit=20'),
    refetchInterval: 10_000,
  });

  const { data: activeVideos = [] } = useQuery({
    queryKey: ['active-rendering-videos'],
    queryFn: async () => {
      try {
        const list = await VideosService.list();
        return (list || []).filter((v) => v.status === 'queued' || v.status === 'rendering');
      } catch {
        return [];
      }
    },
    refetchInterval: 10_000,
  });

  const statusPostNow = useMutation({
    mutationFn: (id: string) => api.post(`whatsapp-status/posts/${id}/post-now`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      notifications.show({ color: 'green', message: 'WhatsApp status is posting now!' });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const statusSkip = useMutation({
    mutationFn: (id: string) => api.post(`whatsapp-status/posts/${id}/skip`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      notifications.show({ message: 'WhatsApp status cancelled/skipped' });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  // Real-time WebSocket event listeners for all Social Media updates
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const onPostUpdated = (payload: any) => {
      queryClient.invalidateQueries({ queryKey: POSTS_KEY });
      if (payload.action === 'settled' && payload.status === 'published') {
        notifications.show({ color: 'green', message: 'Social post published live!' });
      }
    };

    const onStatusUpdated = (payload: any) => {
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      queryClient.invalidateQueries({ queryKey: ['whatsapp-status'] });
      if (payload.action === 'posted') {
        notifications.show({ color: 'green', message: 'Status successfully published to WhatsApp!' });
      } else if (payload.action === 'failed') {
        notifications.show({ color: 'red', message: `WhatsApp status failed: ${payload.error || 'Unknown error'}` });
      }
    };

    const onVideoUpdated = (payload: any) => {
      queryClient.invalidateQueries({ queryKey: ['active-rendering-videos'] });
      queryClient.invalidateQueries({ queryKey: ['marketing-videos'] });
      queryClient.invalidateQueries({ queryKey: ['videos'] });
      if (payload.status === 'done') {
        notifications.show({ color: 'green', message: '🎬 AI Video generated and ready in library!' });
      } else if (payload.status === 'failed') {
        notifications.show({ color: 'red', message: `Video generation failed: ${payload.error || 'Rendering error'}` });
      }
    };

    const onAiUpdated = (payload: any) => {
      queryClient.invalidateQueries({ queryKey: ['social-ai-profile'] });
      if (payload.status === 'done') {
        queryClient.invalidateQueries({ queryKey: POSTS_KEY });
        notifications.show({ color: 'green', message: '✨ AI Content Planner finished generating drafts!' });
      }
    };

    socket.on('social:post:updated', onPostUpdated);
    socket.on('social:status:updated', onStatusUpdated);
    socket.on('social:video:updated', onVideoUpdated);
    socket.on('social:video:progress', onVideoUpdated);
    socket.on('social:ai:updated', onAiUpdated);

    return () => {
      socket.off('social:post:updated', onPostUpdated);
      socket.off('social:status:updated', onStatusUpdated);
      socket.off('social:video:updated', onVideoUpdated);
      socket.off('social:video:progress', onVideoUpdated);
      socket.off('social:ai:updated', onAiUpdated);
    };
  }, [queryClient]);

  // ?tab=… deep links, and the result of a LinkedIn / YouTube sign-in (?connected= / ?connect_error=).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('tab');
    if (wanted && ['calendar', 'posts', 'comments', 'commentQueue', 'linkedin', 'performance', 'insights', 'discover', 'campaigns', 'ai', 'videos', 'status', 'settings', 'facebook', 'instagram', 'whatsapp'].includes(wanted)) setTab(wanted);
    const connected = params.get('connected');
    const connectError = params.get('connect_error');
    if (connected) {
      const count = Number(params.get('count') || 1);
      notifications.show({
        color: 'green',
        message:
          t('webMore.social.connectedName', { name: connected === 'youtube' ? 'YouTube' : 'LinkedIn' }) +
          (count > 1 ? ` — ${t('webMore.social.nAccountsAdded', { n: count })}` : ''),
      });
      queryClient.invalidateQueries({ queryKey: ['social-channels'] });
      queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
    } else if (connectError) {
      notifications.show({ color: 'red', title: t('webMore.whatsapp.couldNotConnect'), message: connectError });
    }
    if (connected || connectError) {
      params.delete('connected');
      params.delete('connect_error');
      params.delete('count');
      const qs = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
    }
    // Runs once on load; the language arriving later must not show the toast again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient]);

  const monthStart = dayjs(visibleMonth).startOf('month');
  const monthEnd = dayjs(visibleMonth).endOf('month');

  const { data: channels = [], isSuccess: channelsLoaded } = useQuery({
    queryKey: ['social-channels'],
    queryFn: () => SocialService.channels(),
  });
  const { data: commentCounts } = useQuery({
    queryKey: [...COMMENTS_KEY, 'counts'],
    queryFn: async () => (await SocialService.comments.list({ status: 'new', limit: 1 }))?.counts ?? null,
    refetchInterval: 60_000,
  });
  const { data: settings } = useQuery({
    queryKey: ['social-settings'],
    queryFn: () => SocialService.settings(),
  });
  const { data: monthPosts = [], isLoading: monthLoading } = useQuery({
    queryKey: [...POSTS_KEY, 'month', monthStart.format('YYYY-MM')],
    queryFn: () =>
      SocialService.list({
        from: monthStart.subtract(7, 'day').toISOString(),
        to: monthEnd.add(7, 'day').toISOString(),
      }),
    enabled: tab === 'calendar',
  });
  const statusFilter = FILTERS.find((f) => f.value === filter)?.statuses;
  const { data: listPosts = [], isLoading: listLoading } = useQuery({
    queryKey: [...POSTS_KEY, 'list', filter],
    queryFn: () =>
      SocialService.list({ ...(statusFilter ? { status: statusFilter } : {}), limit: 100 }),
    enabled: tab === 'posts',
  });
  const { data: pending = [] } = useQuery({
    queryKey: [...POSTS_KEY, 'pending-count'],
    queryFn: () => SocialService.list({ status: 'pending_approval' }),
    enabled: approver,
  });

  const needsApproval = Boolean(settings?.requireApproval) && !approver;
  const channelName = (instanceId: string) =>
    channels.find((c) => c.instanceId === instanceId)?.name ?? t('webMore.social.removedAccount');

  const refresh = () => queryClient.invalidateQueries({ queryKey: POSTS_KEY });

  const action = useMutation({
    mutationFn: async ({ kind, post }: { kind: string; post: SocialPost }) => {
      switch (kind) {
        case 'approve':
          return SocialService.approve(post.id);
        case 'unschedule':
          return SocialService.unschedule(post.id);
        case 'retry':
          return SocialService.retry(post.id);
        case 'submit':
          return SocialService.submit(post.id);
        case 'delete':
          return SocialService.remove(post.id);
        default:
          throw new Error(`Unknown action ${kind}`);
      }
    },
    onSuccess: (_data, { kind }) => {
      const message: Record<string, string> = {
        approve: t('webMore.social.mApproved'),
        unschedule: t('webMore.social.mUnscheduled'),
        retry: t('webMore.social.mRetrying'),
        submit: needsApproval ? t('webMore.social.mSentApproval') : t('webMore.social.mScheduled'),
        delete: t('webMore.social.mDeleted'),
      };
      notifications.show({ color: 'green', message: message[kind] });
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const reject = useMutation({
    mutationFn: ({ post, reason }: { post: SocialPost; reason: string }) =>
      SocialService.reject(post.id, reason),
    onSuccess: () => {
      notifications.show({ message: t('webMore.social.sentBack') });
      setRejecting(null);
      setRejectReason('');
      refresh();
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const saveSettings = useMutation({
    mutationFn: (data: SocialSettingsUpdate) => SocialService.updateSettings(data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['social-settings'] }),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const [linkNumber, setLinkNumber] = useState<string | null>(null);
  useEffect(() => {
    if (settings && linkNumber === null) setLinkNumber(settings.whatsappNumber ?? '');
  }, [settings, linkNumber]);

  const openComposer = (post: SocialPost | null, date: Date | null = null, mediaIds?: string[], brief?: string) => {
    setComposerBrief(brief);
    setEditing(post);
    setComposerDate(date);
    setComposerMedia(mediaIds);
    setComposerOpen(true);
  };

  // Notification deep link: /dashboard/social?post=<id> opens it in the list.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('post');
    if (!id) return;
    SocialService.get(id)
      .then((found) => {
        setTab('posts');
        setFilter(found.status === 'pending_approval' ? 'approval' : 'all');
        // ?edit=1 (e.g. a blog post just shared, G9.3) opens it in the composer.
        if (new URLSearchParams(window.location.search).get('edit') === '1') openComposer(found);
      })
      .catch(() => undefined);
  }, []);

  const postsByDay = useMemo(() => {
    const map = new Map<string, SocialPost[]>();
    for (const p of monthPosts) {
      const key = dayjs(postTime(p)).format('YYYY-MM-DD');
      map.set(key, [...(map.get(key) || []), p]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => dayjs(postTime(a)).valueOf() - dayjs(postTime(b)).valueOf());
    }
    return map;
  }, [monthPosts]);
  const dayPosts = postsByDay.get(selectedDay) || [];

  const renderPost = (post: SocialPost) => {
    const thumb = post.media[0];
    const editable = ['draft', 'pending_approval', 'scheduled', 'failed', 'cancelled'].includes(post.status);
    return (
      <Card key={post.id} withBorder radius="md" p="sm">
        <Group align="flex-start" wrap="nowrap" gap="sm">
          {thumb ? (
            thumb.mediaType === 'video' ? (
              <Center w={72} h={72} bg="dark.6" style={{ borderRadius: 6, flexShrink: 0 }}>
                <IconPlayerPlayFilled size={20} color="white" />
              </Center>
            ) : (
              <ZoomableImage
                src={resolvePublicMediaUrl(thumb.url)}
                w={72}
                h={72}
                radius="sm"
                fit="cover"
                alt=""
                wrapperStyle={{ flexShrink: 0 }}
                onZoom={() => openPhoto(post.media.filter((m) => m.mediaType !== 'video').map((m) => m.url))}
              />
            )
          ) : null}
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Group justify="space-between" wrap="nowrap" gap="xs">
              <Group gap={6}>
                <Badge color={SOCIAL_STATUS_COLOR[post.status]} variant="light">
                  {socialStatusLabel(t, post.status)}
                </Badge>
                {post.source === 'ai' && (
                  <Tooltip
                    label={
                      post.metadata?.factLabels?.length
                        ? t('webMore.social.aiDraftBasedOn', { facts: post.metadata.factLabels.join(', ') })
                        : t('webMore.social.aiDraft')
                    }
                  >
                    <Badge
                      variant="light"
                      color="primary"
                      size="sm"
                      leftSection={<IconSparkles size={10} />}
                    >
                      {isEditedAiPost(post) ? t('webMore.social.aiEdited') : 'AI'}
                    </Badge>
                  </Tooltip>
                )}
                {post.media.length > 1 && (
                  <Badge variant="outline" color="gray" size="sm">
                    {t('webMore.groups.nMedia', { n: post.media.length })}
                  </Badge>
                )}
                <Text size="xs" c="dimmed">
                  {post.publishedAt
                    ? t('webMore.social.publishedAt', { when: dayjs(post.publishedAt).format('D MMM, h:mm A') })
                    : post.scheduledAt
                      ? post.status === 'draft'
                        ? t('webMore.social.plannedFor', { when: dayjs(post.scheduledAt).format('D MMM, h:mm A') })
                        : t('webMore.social.goesLive', { when: dayjs(post.scheduledAt).format('D MMM, h:mm A') })
                      : t('webMore.social.noTimeSet')}
                </Text>
              </Group>
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <ActionIcon variant="subtle" color="gray" aria-label={t('webMore.social.postActions')}>
                    <IconDots size={16} />
                  </ActionIcon>
                </Menu.Target>
                <Menu.Dropdown>
                  {editable && (
                    <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => openComposer(post)}>
                      {t('app.edit')}
                    </Menu.Item>
                  )}
                  {['draft', 'cancelled'].includes(post.status) && (
                    <Menu.Item
                      leftSection={<IconCalendarEvent size={14} />}
                      onClick={() => action.mutate({ kind: 'submit', post })}
                    >
                      {needsApproval ? t('webMore.social.sendForApproval') : t('webMore.social.schedule')}
                    </Menu.Item>
                  )}
                  {['scheduled', 'pending_approval'].includes(post.status) && (
                    <Menu.Item onClick={() => action.mutate({ kind: 'unschedule', post })}>
                      {t('webMore.social.moveToDraft')}
                    </Menu.Item>
                  )}
                  {approver && post.media.length > 0 && ['published', 'partially_published', 'scheduled'].includes(post.status) && (
                    <Menu.Item leftSection={<IconRocket size={14} />} onClick={() => setBoosting(post)}>
                      {t('webMore.social.boostMenu')}
                    </Menu.Item>
                  )}
                  {connectedStatusNumbers.length > 0 && post.status !== 'publishing' && (
                    <Menu.Item
                      leftSection={<IconBrandWhatsapp size={14} color="var(--mantine-color-green-6)" />}
                      onClick={() => {
                        setStatusModalPost(post);
                        setStatusSelectedIds([]);
                        setStatusSearch('');
                      }}
                    >
                      Post to WhatsApp Status
                    </Menu.Item>
                  )}
                  {['failed', 'partially_published'].includes(post.status) && (
                    <Menu.Item
                      leftSection={<IconRefresh size={14} />}
                      onClick={() => action.mutate({ kind: 'retry', post })}
                    >
                      {t('webMore.social.retryAccounts')}
                    </Menu.Item>
                  )}
                  {post.status !== 'publishing' && (
                    <Menu.Item
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      onClick={async () => {
                        const live = post.targets.some((tg) => tg.status === 'published');
                        const msg = live
                          ? t('webMore.social.deleteLiveConfirm')
                          : t('webMore.social.deleteConfirm');
                        if (await askConfirm(msg, { danger: true })) action.mutate({ kind: 'delete', post });
                      }}
                    >
                      {t('app.delete')}
                    </Menu.Item>
                  )}
                </Menu.Dropdown>
              </Menu>
            </Group>

            <Text size="sm" mt={6} lineClamp={3} style={{ whiteSpace: 'pre-wrap' }}>
              {post.caption || <Text span c="dimmed">{t('webMore.social.noCaption')}</Text>}
            </Text>

            <Group gap="xs" mt={6}>
              {(post.metadata?.placement === 'story' || post.metadata?.placement === 'reel') && (
                <Badge variant="outline" color="info" style={{ textTransform: 'none' }}>
                  {post.metadata.placement === 'story' ? t('webMore.status.badgeStory') : t('webMore.status.badgeReel')}
                  {post.metadata.origin === 'whatsapp_status' ? ` · ${t('webMore.status.badgeFromStatus')}` : ''}
                </Badge>
              )}
              {post.targets.map((tg) => (
                <Tooltip
                  key={tg.id}
                  label={tg.error || (tg.firstCommentError ? t('webSocialSuite.extras.firstCommentFailed', { error: tg.firstCommentError }) : null) || (tg.status === 'published' ? t('webMore.social.openLive') : socialStatusLabel(t, tg.status))}
                  multiline
                  w={tg.error || tg.firstCommentError ? 280 : undefined}
                >
                  <Badge
                    variant="light"
                    color={tg.status === 'published' ? 'green' : tg.status === 'failed' ? 'red' : 'gray'}
                    leftSection={<ChannelIcon channel={tg.channel} size={12} />}
                    rightSection={tg.permalink ? <IconExternalLink size={10} /> : null}
                    component={tg.permalink ? 'a' : 'div'}
                    {...(tg.permalink ? { href: tg.permalink, target: '_blank', rel: 'noreferrer' } : {})}
                    style={{ cursor: tg.permalink ? 'pointer' : 'default', textTransform: 'none' }}
                  >
                    {channelName(tg.instanceId)}
                  </Badge>
                </Tooltip>
              ))}
            </Group>

            {post.rejectionReason && post.status === 'draft' && (
              <Text size="xs" c="orange" mt={4}>
                {t('webMore.social.changesRequested', { reason: post.rejectionReason })}
              </Text>
            )}
            {post.status === 'failed' && post.targets.some((tg) => tg.error) && (
              <Text size="xs" c="red" mt={4} lineClamp={2}>
                {post.targets.find((tg) => tg.error)?.error}
              </Text>
            )}

            {post.status === 'pending_approval' && approver && (
              <Group gap="xs" mt="xs">
                <Button
                  size="xs"
                  color="green"
                  leftSection={<IconCheck size={14} />}
                  loading={action.isPending && action.variables?.post.id === post.id}
                  onClick={() => action.mutate({ kind: 'approve', post })}
                >
                  {t('webMore.social.approve')}
                </Button>
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconX size={14} />}
                  onClick={() => setRejecting(post)}
                >
                  {t('webMore.social.requestChanges')}
                </Button>
              </Group>
            )}
          </Box>
        </Group>
      </Card>
    );
  };

  const connectedCount = channels.filter((c) => c.connected).length;

  return (
    <Box p="md">
      {photoViewer}
      <Group justify="space-between" mb="lg" align="flex-start">
        <Box>
          <Title order={2}>{t('webMore.social.title')}</Title>
          <Text c="dimmed" size="sm">
            {t('webMore.social.subtitle')}
          </Text>
        </Box>
        <Button leftSection={<IconPlus size={16} />} onClick={() => openComposer(null)}>
          {t('webMore.social.newPost')}
        </Button>
      </Group>

      {channelsLoaded && channels.length === 0 && (
        <Card withBorder mb="md" p="md" radius="md">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Box style={{ flex: 1, minWidth: 260 }}>
              <Text fw={600}>{t('webMore.social.getStarted')}</Text>
              <Text size="sm" c="dimmed" mt={4}>
                {t('webMore.social.step1')}
                <br />
                {t('webMore.social.step2')}
                <br />
                {t('webMore.social.step3')}
              </Text>
            </Box>
            {approver ? (
              <Button onClick={() => setTab('settings')}>{t('webMore.social.setUpAccounts')}</Button>
            ) : (
              <Text size="sm" c="dimmed">
                {t('webMore.social.askOwner')}
              </Text>
            )}
          </Group>
        </Card>
      )}

      {channels.length > 0 && connectedCount === 0 && (
        <Card withBorder mb="md" p="sm" bg="var(--mantine-color-yellow-light)">
          <Text size="sm">
            {t('webMore.social.noneActiveBefore')}{' '}
            <Anchor component="button" type="button" onClick={() => setTab('settings')}>Messenger</Anchor> {t('webMore.broadcasts.or')}{' '}
            <Anchor component="button" type="button" onClick={() => setTab('settings')}>Instagram</Anchor> {t('webMore.social.noneActiveAfter')}
          </Text>
        </Card>
      )}

      <Tabs value={tab} onChange={setTab} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="calendar" leftSection={<IconCalendarEvent size={16} />}>
            {t('webMore.social.tabCalendar')}
          </Tabs.Tab>
          <Tabs.Tab
            value="posts"
            leftSection={<IconList size={16} />}
            rightSection={
              approver && pending.length > 0 ? (
                <Badge size="xs" color="yellow" circle>
                  {pending.length}
                </Badge>
              ) : null
            }
          >
            {t('webMore.social.tabPosts')}
          </Tabs.Tab>
          <Tabs.Tab
            value="comments"
            leftSection={<IconMessageCircle size={16} />}
            rightSection={
              commentCounts && commentCounts.newLeads > 0 ? (
                <Badge size="xs" color="green" circle>
                  {commentCounts.newLeads}
                </Badge>
              ) : null
            }
          >
            {t('webMore.social.tabComments')}
          </Tabs.Tab>
          <Tabs.Tab value="commentQueue" leftSection={<IconMessageCircle size={16} />}>
            {t('webCommentQueue.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="linkedin" leftSection={<IconBrandLinkedin size={16} />}>
            {t('webLinkedinQueue.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="performance" leftSection={<IconChartBar size={16} />}>
            {t('webMore.social.tabPerformance')}
          </Tabs.Tab>
          <Tabs.Tab value="insights" leftSection={<IconChartLine size={16} />}>
            {t('webSocialSuite.insights.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="discover" leftSection={<IconHash size={16} />}>
            {t('webSocialSuite.discover.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="campaigns" leftSection={<IconQrcode size={16} />}>
            {t('webCampaign.tab')}
          </Tabs.Tab>
          <Tabs.Tab value="ai" leftSection={<IconSparkles size={16} />}>
            {t('webMore.social.tabAi')}
          </Tabs.Tab>
          <Tabs.Tab value="videos" leftSection={<IconMovie size={16} />}>
            {t('webMore.social.tabVideos')}
          </Tabs.Tab>
          <Tabs.Tab value="status" leftSection={<IconBrandWhatsapp size={16} />}>
            {t('webMore.status.tab')}
          </Tabs.Tab>
          {channelAdmin && (
            <>
              <Tabs.Tab value="facebook" leftSection={<IconBrandFacebook size={16} />}>
                Facebook
              </Tabs.Tab>
              <Tabs.Tab value="instagram" leftSection={<IconBrandInstagram size={16} />}>
                Instagram
              </Tabs.Tab>
              <Tabs.Tab value="whatsapp" leftSection={<IconBrandWhatsapp size={16} />}>
                {t('webMore.social.tabWhatsappNumbers')}
              </Tabs.Tab>
            </>
          )}
          {approver && (
            <Tabs.Tab value="settings" leftSection={<IconSettings size={16} />}>
              {t('app.settings')}
            </Tabs.Tab>
          )}
        </Tabs.List>

        <Tabs.Panel value="calendar">
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg">
            <Card withBorder radius="md" p="md">
              {monthLoading ? (
                <Center h={300}>
                  <Loader />
                </Center>
              ) : (
                <Calendar
                  date={visibleMonth}
                  onDateChange={(date) => setVisibleMonth(new Date(date))}
                  onNextMonth={(date) => setVisibleMonth(new Date(date))}
                  onPreviousMonth={(date) => setVisibleMonth(new Date(date))}
                  size="lg"
                  fullWidth
                  highlightToday
                  getDayProps={(date) => ({
                    selected: date === selectedDay,
                    onClick: () => setSelectedDay(date),
                  })}
                  renderDay={(date) => {
                    const posts = postsByDay.get(date) || [];
                    const color = posts.some((p) => p.status === 'failed')
                      ? 'red'
                      : posts.some((p) => p.status === 'pending_approval')
                        ? 'yellow'
                        : posts.every((p) => p.status === 'published')
                          ? 'green'
                          : 'blue';
                    return (
                      <Stack gap={2} align="center" justify="center">
                        <Text size="sm">{dayjs(date).date()}</Text>
                        {posts.length > 0 && (
                          <Badge size="xs" variant="filled" color={color} circle>
                            {posts.length}
                          </Badge>
                        )}
                      </Stack>
                    );
                  }}
                />
              )}
            </Card>

            <Card withBorder radius="md" p="md">
              <Group justify="space-between" mb="sm">
                <Box>
                  <Text fw={600}>{dayjs(selectedDay).format('dddd, MMM D')}</Text>
                  <Text size="xs" c="dimmed">
                    {t('webMore.social.nPosts', { n: dayPosts.length })}
                  </Text>
                </Box>
                {!dayjs(selectedDay).isBefore(dayjs(), 'day') && (
                  <Button
                    size="xs"
                    variant="light"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => {
                      // Default to 10am that day, or an hour from now if that has passed.
                      let at = dayjs(selectedDay).hour(10).minute(0).second(0);
                      if (at.isBefore(dayjs())) at = dayjs().add(1, 'hour').minute(0).second(0);
                      openComposer(null, at.toDate());
                    }}
                  >
                    {t('webMore.social.planPost')}
                  </Button>
                )}
              </Group>
              {dayPosts.length === 0 ? (
                <Center h={200}>
                  <Text c="dimmed" size="sm">
                    {t('webMore.social.nothingPlanned')}
                  </Text>
                </Center>
              ) : (
                <Stack gap="xs">{dayPosts.map(renderPost)}</Stack>
              )}
            </Card>
          </SimpleGrid>
        </Tabs.Panel>

        <Tabs.Panel value="posts">
          {activeVideos.length > 0 && (
            <Alert
              mb="md"
              maw={820}
              color="blue"
              variant="light"
              icon={<Loader size={16} />}
              title="AI Video Generation in Progress"
            >
              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Text size="sm">
                  {activeVideos.length} {activeVideos.length === 1 ? 'video is' : 'videos are'} currently generating/rendering ({activeVideos.map((v) => v.name || v.template).join(', ')}).
                </Text>
                <Button size="xs" variant="subtle" onClick={() => setTab('videos')}>
                  View Videos Tab →
                </Button>
              </Group>
            </Alert>
          )}

          {upcomingStatusPosts.length > 0 && (
            <Card withBorder mb="md" radius="md" p="sm" maw={820} bg="var(--mantine-color-green-0)">
              <Group justify="space-between" mb="xs">
                <Group gap="xs">
                  <ThemeIcon size={24} radius="xl" color="green" variant="filled">
                    <IconBrandWhatsapp size={14} />
                  </ThemeIcon>
                  <Text fw={600} size="sm">
                    WhatsApp Status Queue
                  </Text>
                  <Badge size="xs" color="green" variant="light">
                    {upcomingStatusPosts.length} in queue
                  </Badge>
                </Group>
                <Button size="compact-xs" variant="subtle" color="green" onClick={() => setTab('status')}>
                  Status Planner →
                </Button>
              </Group>
              <Stack gap="xs">
                {upcomingStatusPosts.map((sp) => (
                  <Card key={sp.id} withBorder radius="sm" p="xs" bg="white">
                    <Group justify="space-between" wrap="nowrap" align="center">
                      <Group gap="sm" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
                        {sp.materialUrl ? (
                          sp.materialType === 'video' ? (
                            <Box
                              pos="relative"
                              w={52}
                              h={52}
                              bg="dark.7"
                              style={{ borderRadius: 6, display: 'grid', placeItems: 'center', flexShrink: 0 }}
                            >
                              <IconPlayerPlayFilled size={18} color="white" />
                            </Box>
                          ) : (
                            <Image
                              src={resolvePublicMediaUrl(sp.materialUrl)}
                              w={52}
                              h={52}
                              radius="sm"
                              fit="cover"
                              alt=""
                              style={{ flexShrink: 0 }}
                              fallbackSrc="https://placehold.co/52x52?text=Photo"
                            />
                          )
                        ) : (
                          <Box
                            w={52}
                            h={52}
                            bg="green.1"
                            style={{ borderRadius: 6, display: 'grid', placeItems: 'center', flexShrink: 0 }}
                          >
                            <ThemeIcon size={28} radius="xl" color="green" variant="light">
                              <IconBrandWhatsapp size={16} />
                            </ThemeIcon>
                          </Box>
                        )}
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Group gap={6} wrap="nowrap">
                            <Badge size="xs" variant="filled" color="green">
                              {sp.numberName || 'WhatsApp'}
                            </Badge>
                            <Badge size="xs" variant="light" color={sp.source === 'plan' ? 'indigo' : 'teal'}>
                              {sp.source === 'plan' ? 'Auto Schedule' : 'Custom Post'}
                            </Badge>
                            {sp.status === 'posting' ? (
                              <Badge size="xs" color="green" variant="filled">
                                Posting now...
                              </Badge>
                            ) : (
                              <Text size="xs" c="dimmed">
                                {dayjs(sp.scheduledAt).format('D MMM, h:mm A')}
                              </Text>
                            )}
                          </Group>
                          <Text size="xs" fw={600} lineClamp={1} mt={3}>
                            {sp.materialName || (sp.source === 'plan' ? 'Daily Stock Media' : 'WhatsApp Status')}
                          </Text>
                          {sp.text && (
                            <Text size="xs" c="dimmed" lineClamp={2} style={{ whiteSpace: 'pre-line' }}>
                              {sp.text}
                            </Text>
                          )}
                        </Box>
                      </Group>
                      {sp.status === 'scheduled' && (
                        <Group gap="xs" wrap="nowrap">
                          <Button
                            size="xs"
                            color="green"
                            leftSection={<IconPlayerPlayFilled size={12} />}
                            loading={statusPostNow.isPending && (statusPostNow.variables as string) === sp.id}
                            onClick={() => statusPostNow.mutate(sp.id)}
                          >
                            Post now
                          </Button>
                          <ActionIcon
                            size="sm"
                            variant="subtle"
                            color="gray"
                            title="Cancel"
                            onClick={() => statusSkip.mutate(sp.id)}
                          >
                            <IconX size={14} />
                          </ActionIcon>
                        </Group>
                      )}
                    </Group>
                  </Card>
                ))}
              </Stack>
            </Card>
          )}

          <SegmentedControl
            mb="md"
            value={filter}
            onChange={setFilter}
            data={FILTERS.map((f) => ({ value: f.value, label: filterLabel(t, f.value) }))}
          />
          {listLoading ? (
            <Center h={200}>
              <Loader />
            </Center>
          ) : listPosts.length === 0 ? (
            <Center h={200}>
              <Text c="dimmed" size="sm">
                {t('webMore.social.noPosts')}
              </Text>
            </Center>
          ) : (
            <Stack gap="xs" maw={820}>
              {listPosts.map(renderPost)}
            </Stack>
          )}
        </Tabs.Panel>

        <Tabs.Panel value="comments">
          <SocialComments canEdit={approver} />
        </Tabs.Panel>

        <Tabs.Panel value="commentQueue">
          <SocialCommentQueue approver={approver} />
        </Tabs.Panel>

        <Tabs.Panel value="linkedin">
          <SocialLinkedinQueue approver={approver} />
        </Tabs.Panel>

        <Tabs.Panel value="performance">
          <SocialPerformance />
        </Tabs.Panel>

        <Tabs.Panel value="insights">
          <SocialInsights onOpenSettings={() => setTab('settings')} />
        </Tabs.Panel>

        <Tabs.Panel value="discover">
          <SocialDiscover canEdit={approver} onOpenSettings={() => setTab('settings')} />
        </Tabs.Panel>

        <Tabs.Panel value="campaigns">
          <SocialCampaigns />
        </Tabs.Panel>

        <Tabs.Panel value="ai">
          <SocialAiPlanner
            approver={approver}
            onDraftsCreated={refresh}
            onWritePost={(brief) => openComposer(null, null, undefined, brief)}
          />
        </Tabs.Panel>

        <Tabs.Panel value="videos">
          <SocialVideoMaker onUseInPost={(materialId) => openComposer(null, null, [materialId])} />
        </Tabs.Panel>

        <Tabs.Panel value="status">
          <WhatsAppStatusPlanner />
        </Tabs.Panel>

        {channelAdmin && (
          <>
            <Tabs.Panel value="facebook">
              <FacebookChannel />
            </Tabs.Panel>
            <Tabs.Panel value="instagram">
              <InstagramChannel />
            </Tabs.Panel>
            <Tabs.Panel value="whatsapp">
              <WhatsAppChannel onOpenStatus={() => setTab('status')} />
            </Tabs.Panel>
          </>
        )}

        {approver && (
          <Tabs.Panel value="settings">
            <Group mb="sm">
              <DoItWithAgentButton size="sm" playbooks={['youtube', 'ig_fb_page']} />
            </Group>
            <Card withBorder radius="md" p="md" maw={620}>
              <Switch
                checked={settings?.requireApproval ?? true}
                disabled={!settings || saveSettings.isPending}
                onChange={(e) => saveSettings.mutate({ requireApproval: e.currentTarget.checked })}
                label={t('webMore.social.requireApproval')}
                description={t('webMore.social.requireApprovalHelp')}
              />
              <Switch
                mt="md"
                checked={settings?.trackedLinks ?? true}
                disabled={!settings || saveSettings.isPending}
                onChange={(e) => saveSettings.mutate({ trackedLinks: e.currentTarget.checked })}
                label={t('webMore.social.trackedLinks')}
                description={t('webMore.social.trackedLinksHelp')}
              />
              <Switch
                mt="md"
                checked={settings?.weeklyReport ?? true}
                disabled={!settings || saveSettings.isPending}
                onChange={(e) => saveSettings.mutate({ weeklyReport: e.currentTarget.checked })}
                label={t('webMore.social.weeklyReport')}
                description={t('webMore.social.weeklyReportHelp')}
              />
              {(settings?.trackedLinks ?? true) && (
                <TextInput
                  mt="sm"
                  ml={54}
                  maw={360}
                  label={t('webMore.social.linkNumber')}
                  description={t('webMore.social.linkNumberHelp')}
                  placeholder="91 98765 43210"
                  value={linkNumber ?? ''}
                  onChange={(e) => setLinkNumber(e.currentTarget.value)}
                  onBlur={() => {
                    const next = (linkNumber ?? '').trim();
                    if (next !== (settings?.whatsappNumber ?? '')) {
                      saveSettings.mutate(
                        { whatsappNumber: next || null },
                        { onSuccess: () => notifications.show({ message: t('webMore.social.saved') }) },
                      );
                    }
                  }}
                />
              )}
              {settings && (
                <SocialOpsDraftForms
                  selected={settings.opsDraftForms ?? []}
                  saving={saveSettings.isPending}
                  onChange={(opsDraftForms) => saveSettings.mutate({ opsDraftForms })}
                />
              )}
              {settings?.reviewRequests && (
                <SocialReviewRequestsSetting
                  value={settings.reviewRequests}
                  saving={saveSettings.isPending}
                  onChange={(reviewRequests) => saveSettings.mutate({ reviewRequests })}
                />
              )}
              <Alert variant="light" color="blue" mt="lg" icon={<IconPlugConnected size={16} />}>
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Text size="sm">{t('webConnections.movedHint')}</Text>
                  <Button component={Link} href="/dashboard/settings/connections" size="xs" variant="light">
                    {t('webConnections.open')}
                  </Button>
                </Group>
              </Alert>
            </Card>
          </Tabs.Panel>
        )}
      </Tabs>

      <BoostPostModal post={boosting} onClose={() => setBoosting(null)} />

      <SocialPostComposer
        opened={composerOpen}
        onClose={() => setComposerOpen(false)}
        post={editing}
        defaultScheduledAt={composerDate}
        initialMediaIds={composerMedia}
        channels={channels}
        needsApproval={needsApproval}
        trackedLinksOn={settings?.trackedLinks ?? true}
        initialBrief={composerBrief}
        onSaved={refresh}
      />

      <Modal opened={Boolean(rejecting)} onClose={() => setRejecting(null)} title={t('webMore.social.requestChanges')}>
        <Stack>
          <Textarea
            label={t('webMore.social.whatChange')}
            autosize
            minRows={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRejecting(null)}>
              {t('app.cancel')}
            </Button>
            <Button
              loading={reject.isPending}
              onClick={() => rejecting && reject.mutate({ post: rejecting, reason: rejectReason })}
            >
              {t('webMore.social.sendBack')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={statusModalPost !== null}
        onClose={() => {
          if (!statusPosting) setStatusModalPost(null);
        }}
        title={
          <Group gap={8}>
            <ThemeIcon size={28} radius="xl" color="green" variant="light">
              <IconBrandWhatsapp size={18} />
            </ThemeIcon>
            <div>
              <Text fw={600} size="sm">Post to WhatsApp Status</Text>
              <Text size="xs" c="dimmed">Select WhatsApp numbers to publish this status</Text>
            </div>
          </Group>
        }
        size="md"
        radius="md"
      >
        <Stack gap="sm">
          {/* Post preview card */}
          {statusModalPost && (
            <Card withBorder p="xs" radius="sm" bg="var(--mantine-color-gray-0)">
              <Group gap="sm" wrap="nowrap" align="flex-start">
                {statusModalPost.media[0] ? (
                  <Image
                    src={resolvePublicMediaUrl(statusModalPost.media[0].url)}
                    w={56}
                    h={56}
                    radius="sm"
                    fit="cover"
                    alt=""
                    style={{ flexShrink: 0 }}
                  />
                ) : (
                  <Box
                    w={56}
                    h={56}
                    bg="gray.2"
                    style={{ borderRadius: 6, display: 'grid', placeItems: 'center', flexShrink: 0 }}
                  >
                    <IconBrandWhatsapp size={24} color="gray" />
                  </Box>
                )}
                <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                  <Text size="xs" fw={600} c="dimmed">
                    STATUS PREVIEW
                  </Text>
                  <Text size="sm" lineClamp={2} style={{ whiteSpace: 'pre-wrap' }}>
                    {statusModalPost.caption || <Text span c="dimmed">No caption</Text>}
                  </Text>
                </Stack>
              </Group>
            </Card>
          )}

          {/* Search & Select All Header */}
          <Group justify="space-between" align="center" mt={4}>
            <TextInput
              placeholder="Search number or name..."
              size="xs"
              leftSection={<IconSearch size={14} />}
              value={statusSearch}
              onChange={(e) => setStatusSearch(e.currentTarget.value)}
              style={{ flex: 1 }}
              rightSection={
                statusSearch ? (
                  <ActionIcon size="xs" variant="subtle" onClick={() => setStatusSearch('')}>
                    <IconX size={12} />
                  </ActionIcon>
                ) : null
              }
            />
            <Button
              size="xs"
              variant="subtle"
              color={statusSelectedIds.length === connectedStatusNumbers.length && connectedStatusNumbers.length > 0 ? 'red' : 'green'}
              onClick={() => {
                if (statusSelectedIds.length === connectedStatusNumbers.length) {
                  setStatusSelectedIds([]);
                } else {
                  setStatusSelectedIds(connectedStatusNumbers.map((n) => n.id));
                }
              }}
            >
              {statusSelectedIds.length === connectedStatusNumbers.length && connectedStatusNumbers.length > 0
                ? 'Deselect all'
                : `Select all (${connectedStatusNumbers.length})`}
            </Button>
          </Group>

          {/* Number List */}
          <ScrollArea.Autosize mah={280} type="auto">
            <Stack gap={6} pr={4}>
              {connectedStatusNumbers
                .filter(
                  (n) =>
                    !statusSearch.trim() ||
                    n.name.toLowerCase().includes(statusSearch.trim().toLowerCase()) ||
                    (n.phoneNumber && n.phoneNumber.includes(statusSearch.trim())),
                )
                .map((num) => {
                  const isSelected = statusSelectedIds.includes(num.id);
                  return (
                    <Card
                      key={num.id}
                      p="xs"
                      withBorder
                      radius="sm"
                      onClick={() => {
                        setStatusSelectedIds((prev) =>
                          isSelected ? prev.filter((id) => id !== num.id) : [...prev, num.id],
                        );
                      }}
                      style={{
                        cursor: 'pointer',
                        borderColor: isSelected
                          ? 'var(--mantine-color-green-6)'
                          : 'var(--mantine-color-gray-3)',
                        backgroundColor: isSelected
                          ? 'var(--mantine-color-green-0)'
                          : undefined,
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <Group justify="space-between" wrap="nowrap">
                        <Group gap="sm" wrap="nowrap">
                          <Checkbox
                            checked={isSelected}
                            onChange={() => {}} // handled by card onClick
                            color="green"
                            styles={{ input: { cursor: 'pointer' } }}
                          />
                          <ThemeIcon size={28} radius="xl" variant="light" color="green">
                            <IconBrandWhatsapp size={16} />
                          </ThemeIcon>
                          <Box style={{ minWidth: 0 }}>
                            <Text size="sm" fw={500} lineClamp={1}>
                              {num.name}
                            </Text>
                            {num.phoneNumber && (
                              <Text size="xs" c="dimmed">
                                {num.phoneNumber}
                              </Text>
                            )}
                          </Box>
                        </Group>
                        <Badge size="xs" variant="light" color="green">
                          Connected
                        </Badge>
                      </Group>
                    </Card>
                  );
                })}
              {connectedStatusNumbers.filter(
                (n) =>
                  !statusSearch.trim() ||
                  n.name.toLowerCase().includes(statusSearch.trim().toLowerCase()) ||
                  (n.phoneNumber && n.phoneNumber.includes(statusSearch.trim())),
              ).length === 0 && (
                <Text size="sm" c="dimmed" ta="center" py="md">
                  No WhatsApp numbers match &quot;{statusSearch}&quot;
                </Text>
              )}
            </Stack>
          </ScrollArea.Autosize>

          {/* Modal Footer */}
          <Divider my={4} />
          <Group justify="space-between" align="center">
            <Text size="xs" c="dimmed">
              <b>{statusSelectedIds.length}</b> of {connectedStatusNumbers.length} selected
            </Text>
            <Group gap="xs">
              <Button
                variant="default"
                size="sm"
                disabled={statusPosting}
                onClick={() => setStatusModalPost(null)}
              >
                Cancel
              </Button>
              <Button
                color="green"
                size="sm"
                leftSection={<IconBrandWhatsapp size={16} />}
                loading={statusPosting}
                disabled={statusSelectedIds.length === 0 || statusPosting}
                onClick={async () => {
                  if (!statusModalPost || statusSelectedIds.length === 0) return;
                  setStatusPosting(true);
                  try {
                    await Promise.all(
                      statusSelectedIds.map((instanceId) =>
                        api.post('whatsapp-status/posts', {
                          whatsappInstanceId: instanceId,
                          ...(statusModalPost.media[0]?.marketingMaterialId
                            ? { materialId: statusModalPost.media[0].marketingMaterialId }
                            : { type: 'text' }),
                          text: statusModalPost.caption?.trim() || null,
                        }),
                      ),
                    );
                    queryClient.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
                    notifications.show({
                      color: 'green',
                      title: 'Success',
                      message: `Status queued successfully on ${statusSelectedIds.length} WhatsApp ${statusSelectedIds.length === 1 ? 'number' : 'numbers'}!`,
                    });
                    setStatusModalPost(null);
                  } catch (err) {
                    notifications.show({
                      color: 'red',
                      title: 'Error',
                      message: (err as Error)?.message || 'Failed to post WhatsApp status',
                    });
                  } finally {
                    setStatusPosting(false);
                  }
                }}
              >
                Post to Status ({statusSelectedIds.length})
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>
    </Box>
  );
}
