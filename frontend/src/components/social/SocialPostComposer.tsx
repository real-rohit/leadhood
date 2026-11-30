'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  FileButton,
  Group,
  Image,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { DateTimePicker } from '@mantine/dates';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconBrandFacebook,
  IconBrandInstagram,
  IconBrandLinkedin,
  IconBrandWhatsapp,
  IconBrandYoutube,
  IconPlayerPlayFilled,
  IconSearch,
  IconUpload,
} from '@tabler/icons-react';
import Link from 'next/link';
import api from '@/utils/api';
import { compressImageFile } from '@/utils/file';
import { productFileError, productFileKind } from '@/utils/product-media';
import {
  MarketingMaterial,
  MarketingMaterialsService,
} from '@/services/marketing-materials.service';
import {
  SocialChannel,
  SocialChannelAccount,
  SocialPost,
  SocialPostInput,
  SocialService,
} from '@/services/social.service';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { cssVar } from '@/theme/tokens.generated';
import { SocialAiAssist } from './SocialAiAssist';
import { EMPTY_POST_EXTRAS, SocialPostExtras, type PostExtras } from './SocialPostExtras';
import { useT } from '@/i18n/app';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

const IG_CAPTION_MAX = 2200;
const MEDIA_MAX = 10;
const LINKEDIN_TEXT_MAX = 3000;
const LINKEDIN_IMAGES_MAX = 9;
const YOUTUBE_DESCRIPTION_MAX = 5000;

type Props = {
  opened: boolean;
  onClose: () => void;
  /** Post to edit; null = new post. */
  post: SocialPost | null;
  /** Pre-fill the schedule time (e.g. a day clicked on the calendar). */
  defaultScheduledAt?: Date | null;
  /** Pre-select library media for a new post (e.g. "Use in a post" on a video). */
  initialMediaIds?: string[];
  channels: SocialChannelAccount[];
  /** True when this user's submissions go to an owner/admin first. */
  needsApproval: boolean;
  /** Org adds tracked WhatsApp links to posts (Social Media settings); shows the per-post switch. */
  trackedLinksOn?: boolean;
  /** Open "Write with AI" with this brief (a post idea from customer questions). */
  initialBrief?: string;
  onSaved: () => void;
};

const accountKey = (channel: SocialChannel, instanceId: string) => `${channel}:${instanceId}`;

export function ChannelIcon({ channel, size = 16 }: { channel: SocialChannel; size?: number }) {
  switch (channel) {
    case 'facebook':
      return <IconBrandFacebook size={size} color={cssVar.brand.facebook} />;
    case 'linkedin':
      return <IconBrandLinkedin size={size} color={cssVar.brand.linkedin} />;
    case 'youtube':
      return <IconBrandYoutube size={size} color={cssVar.brand.youtube} />;
    default:
      return <IconBrandInstagram size={size} color={cssVar.brand.instagram} />;
  }
}

/** Same as the backend: first line without hashtags, cut under 100 characters. */
function youtubeTitle(text: string): string {
  const line =
    text
      .replace(/[<>]/g, '')
      .split('\n')
      .map((l) => l.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, '$1').replace(/\s+/g, ' ').trim())
      .find(Boolean) ?? '';
  if (line.length <= 100) return line;
  const cut = line.slice(0, 99);
  const space = cut.lastIndexOf(' ');
  return `${(space > 60 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function isJpeg(m: MarketingMaterial): boolean {
  const mime = (m.mimeType || '').toLowerCase();
  if (mime) return mime === 'image/jpeg' || mime === 'image/jpg';
  return /\.jpe?g($|\?)/i.test(m.url);
}

export function SocialPostComposer({
  opened,
  onClose,
  post,
  defaultScheduledAt,
  initialMediaIds,
  channels,
  needsApproval,
  trackedLinksOn = false,
  initialBrief,
  onSaved,
}: Props) {
  const { t } = useT();
  const qc = useQueryClient();
  const [caption, setCaption] = useState('');
  const [trackedLink, setTrackedLink] = useState(true);
  const [extras, setExtras] = useState<PostExtras>(EMPTY_POST_EXTRAS);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [selectedStatusNumbers, setSelectedStatusNumbers] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [scheduledAt, setScheduledAt] = useState<Date | null>(null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Id once the post exists, so a failed submit followed by a retry doesn't create a duplicate. */
  const [postId, setPostId] = useState<string | null>(null);
  /** Captured when the modal opens; decides "Schedule" vs "Publish now". */
  const [openedAt, setOpenedAt] = useState(0);

  const { data: materials = [] } = useQuery({
    queryKey: ['marketing-materials'],
    queryFn: () => MarketingMaterialsService.list(),
    enabled: opened,
  });

  const { data: statusOverview } = useQuery({
    queryKey: ['whatsapp-status'],
    queryFn: () => api.get<{ numbers: Array<{ id: string; name: string; status: string; phoneNumber?: string | null }> }>('whatsapp-status'),
    enabled: opened,
    staleTime: 60_000,
  });
  const connectedWhatsappNumbers = (statusOverview?.numbers || []).filter(
    (n) =>
      n.status === 'CONNECTED' &&
      n.name !== 'Playground Dummy Instance' &&
      !n.name.toLowerCase().includes('dummy') &&
      !n.name.toLowerCase().includes('playground'),
  );

  // Reset the form whenever the modal opens on a (different) post.
  useEffect(() => {
    if (!opened) return;
    setError(null);
    setSearch('');
    setPostId(post?.id ?? null);
    setOpenedAt(Date.now());
    setSelectedStatusNumbers([]);
    if (post) {
      setCaption(post.caption);
      setSelectedAccounts(post.targets.map((tg) => accountKey(tg.channel, tg.instanceId)));
      setOverrides(
        Object.fromEntries(
          post.targets
            .filter((tg) => tg.captionOverride)
            .map((tg) => [accountKey(tg.channel, tg.instanceId), tg.captionOverride as string]),
        ),
      );
      setMediaIds(
        post.media.map((m) => m.marketingMaterialId).filter((id): id is string => Boolean(id)),
      );
      setScheduledAt(post.scheduledAt ? new Date(post.scheduledAt) : null);
      setTrackedLink(post.metadata?.trackedLink !== false);
      setExtras({
        placement: post.metadata?.placement ?? 'feed',
        firstComment: post.metadata?.firstComment ?? '',
        productTags: post.metadata?.productTags ?? [],
      });
    } else {
      setTrackedLink(true);
      setExtras(EMPTY_POST_EXTRAS);
      setCaption('');
      setSelectedAccounts(channels.filter((c) => c.connected).map((c) => accountKey(c.channel, c.instanceId)));
      setOverrides({});
      setMediaIds(initialMediaIds ?? []);
      setScheduledAt(defaultScheduledAt ?? null);
    }
  }, [opened, post, channels, defaultScheduledAt, initialMediaIds]);

  const handleDirectUpload = async (file: File | null) => {
    if (!file) return;
    setUploading(true);
    try {
      const invalid = productFileError(file);
      if (invalid) throw new Error(invalid);
      const kind = productFileKind(file);
      const upload = kind === 'image' ? await compressImageFile(file) : file;
      const created = await MarketingMaterialsService.create({
        name: upload.name.replace(/\.[^/.]+$/, ''),
        isActive: true,
        fileName: upload.name,
        mimeType: upload.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        fileData: await readFileAsDataUrl(upload),
      });
      qc.invalidateQueries({ queryKey: ['marketing-materials'] });
      setMediaIds((ids) => [created.id, ...ids]);
      notifications.show({ color: 'green', message: 'Photo/video uploaded and selected' });
    } catch (e) {
      notifications.show({ color: 'red', message: (e as Error).message || 'Upload failed' });
    } finally {
      setUploading(false);
    }
  };

  const materialById = useMemo(() => new Map(materials.map((m) => [m.id, m])), [materials]);
  const selectedMaterials = mediaIds
    .map((id) => materialById.get(id))
    .filter((m): m is MarketingMaterial => Boolean(m));
  const visibleMaterials = useMemo(() => {
    const q = search.trim().toLowerCase();
    const active = materials.filter((m) => m.isActive || mediaIds.includes(m.id));
    if (!q) return active;
    return active.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.tags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [materials, search, mediaIds]);

  const selectedChannels = new Set(
    selectedAccounts.map((key) => key.split(':')[0] as SocialChannel),
  );

  const hasSocialAccounts = selectedAccounts.length > 0;
  const hasStatusNumbers = selectedStatusNumbers.length > 0;
  const hasDestinations = hasSocialAccounts || hasStatusNumbers;

  // Same rules the backend enforces, shown while composing.
  const warnings: string[] = [];
  // PNG / WebP photos are converted to JPEG for Instagram on publish: a note, not a block.
  const igJpegNote =
    selectedChannels.has('instagram') && selectedMaterials.some((m) => m.mediaType === 'image' && !isJpeg(m));
  if (selectedChannels.has('instagram')) {
    if (!selectedMaterials.length) warnings.push(t('webMore.social.wIgMedia'));
    if (caption.length > IG_CAPTION_MAX) warnings.push(t('webMore.social.wIgCaption', { n: IG_CAPTION_MAX }));
  }
  const videoCount = selectedMaterials.filter((m) => m.mediaType === 'video').length;
  const mixed = videoCount > 1 || (videoCount === 1 && selectedMaterials.length > 1);
  if (selectedChannels.has('facebook') && mixed) {
    warnings.push(t('webMore.social.wMix', { name: 'Facebook' }));
  }
  if (selectedChannels.has('linkedin')) {
    if (mixed) warnings.push(t('webMore.social.wMix', { name: 'LinkedIn' }));
    if (!videoCount && selectedMaterials.length > LINKEDIN_IMAGES_MAX) {
      warnings.push(t('webMore.social.wLiPhotos', { n: LINKEDIN_IMAGES_MAX }));
    }
    if (caption.length > LINKEDIN_TEXT_MAX) warnings.push(t('webMore.social.wLiText', { n: LINKEDIN_TEXT_MAX }));
  }
  const ytTitle = selectedChannels.has('youtube') ? youtubeTitle(caption) : '';
  if (selectedChannels.has('youtube')) {
    if (selectedMaterials.length !== 1 || videoCount !== 1) {
      warnings.push(t('webMore.social.wYtVideo'));
    }
    if (!ytTitle) warnings.push(t('webMore.social.wYtTitle'));
    if (caption.length > YOUTUBE_DESCRIPTION_MAX) {
      warnings.push(t('webMore.social.wYtDesc', { n: YOUTUBE_DESCRIPTION_MAX }));
    }
  }
  if (hasStatusNumbers && !hasSocialAccounts && !caption.trim() && mediaIds.length === 0) {
    warnings.push(t('webMore.social.wStatusEmpty'));
  }

  const isFuture = scheduledAt && scheduledAt.getTime() > openedAt + 60_000;
  // A picked time that has already passed (today's date with 7:00 meant as 7 PM) used to be
  // published right away without a word. Say so and wait for a later time instead.
  if (scheduledAt && !isFuture) warnings.push(t('webMore.social.wPastTime'));

  const toggleMedia = (id: string) => {
    setMediaIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= MEDIA_MAX ? ids : [...ids, id],
    );
  };

  const submitLabel = needsApproval && hasSocialAccounts
    ? t('webMore.social.sendForApproval')
    : isFuture
      ? hasSocialAccounts && hasStatusNumbers
        ? 'Schedule post & status'
        : hasStatusNumbers
          ? 'Schedule WhatsApp Status'
          : t('webMore.social.schedule')
      : hasSocialAccounts && hasStatusNumbers
        ? 'Publish post & status now'
        : hasStatusNumbers
          ? 'Post to WhatsApp Status'
          : t('webMore.social.publishNow');

  const hasMetaAccount = selectedAccounts.some((k) => k.startsWith('facebook:') || k.startsWith('instagram:'));
  const firstInstagramId = selectedAccounts.find((k) => k.startsWith('instagram:'))?.split(':')[1] ?? null;

  const buildInput = (): SocialPostInput => ({
    caption,
    media: mediaIds.map((marketingMaterialId) => ({ marketingMaterialId })),
    targets: selectedAccounts.map((key) => {
      const [channel, instanceId] = key.split(':') as [SocialChannel, string];
      return { channel, instanceId, captionOverride: overrides[key]?.trim() || null };
    }),
    scheduledAt: scheduledAt ? scheduledAt.toISOString() : null,
    ...(trackedLinksOn ? { trackedLink } : {}),
    ...(hasMetaAccount
      ? {
          placement: extras.placement,
          firstComment: extras.placement === 'story' ? '' : extras.firstComment.trim(),
          productTags: extras.placement === 'story' || !firstInstagramId ? [] : extras.productTags,
        }
      : {}),
  });

  const save = async (mode: 'draft' | 'submit') => {
    setSaving(mode);
    setError(null);
    try {
      let savedSocial = false;
      if (hasSocialAccounts || mode === 'draft') {
        const input = buildInput();
        const saved = postId
          ? await SocialService.update(postId, input)
          : await SocialService.create(input);
        setPostId(saved.id);
        if (mode === 'submit') {
          await SocialService.submit(saved.id, input.scheduledAt);
        }
        savedSocial = true;
      }

      let queuedStatusCount = 0;
      if (mode === 'submit' && hasStatusNumbers) {
        const postWhen = isFuture ? scheduledAt?.toISOString() : undefined;
        await Promise.all(
          selectedStatusNumbers.map((instanceId) =>
            api.post('whatsapp-status/posts', {
              whatsappInstanceId: instanceId,
              ...(mediaIds[0] ? { materialId: mediaIds[0] } : { type: 'text' }),
              text: caption.trim() || null,
              ...(postWhen ? { scheduledAt: postWhen } : {}),
            }),
          ),
        );
        queuedStatusCount = selectedStatusNumbers.length;
        qc.invalidateQueries({ queryKey: ['whatsapp-status-posts'] });
      }

      notifications.show({
        color: 'green',
        message:
          mode === 'draft'
            ? t('webMore.social.draftSaved')
            : savedSocial && queuedStatusCount > 0
              ? isFuture
                ? 'Post scheduled and WhatsApp Status queued'
                : 'Post published and WhatsApp Status queued'
              : queuedStatusCount > 0
                ? isFuture
                  ? 'WhatsApp Status scheduled'
                  : 'WhatsApp Status queued'
                : needsApproval
                  ? t('webMore.social.mSentApproval')
                  : isFuture
                    ? t('webMore.social.postScheduled')
                    : t('webMore.social.publishingNow'),
      });
      onSaved();
      onClose();
    } catch (err) {
      // The draft is kept even when submit fails validation; show why.
      setError((err as Error).message || t('webMore.social.postSaveFailed'));
      onSaved();
    } finally {
      setSaving(null);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={post ? t('webMore.social.editPost') : t('webMore.social.newSocialPost')} size="xl">
      <Stack gap="md">
        {post && ['scheduled', 'pending_approval'].includes(post.status) && (
          <Alert color="blue" variant="light">
            {t('webMore.social.savingMovesDraft')}
          </Alert>
        )}
        {post?.rejectionReason && (
          <Alert color="yellow" icon={<IconAlertTriangle size={16} />} title={t('webMore.social.changesRequestedTitle')}>
            {post.rejectionReason}
          </Alert>
        )}

        <Box>
          <Text size="sm" fw={500} mb={6}>
            {t('webMore.social.postTo')}
          </Text>
          {channels.length === 0 && connectedWhatsappNumbers.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webMore.social.noAccountConnect')}{' '}
              <Anchor component={Link} href="/dashboard/social?tab=facebook">
                Facebook Page
              </Anchor>
              , an{' '}
              <Anchor component={Link} href="/dashboard/social?tab=instagram">
                Instagram account
              </Anchor>
              , {t('webMore.social.orLiYtUnder')}{' '}
              <Anchor component={Link} href="/dashboard/settings/connections">
                Social Media → Settings
              </Anchor>
              .
            </Text>
          ) : (
            <Stack gap="xs">
              {channels.length > 0 && (
                <Checkbox.Group value={selectedAccounts} onChange={setSelectedAccounts}>
                  <Group gap="md">
                    {channels.map((c) => (
                      <Checkbox
                        key={accountKey(c.channel, c.instanceId)}
                        value={accountKey(c.channel, c.instanceId)}
                        disabled={!c.connected}
                        label={
                          <Group gap={6} wrap="nowrap">
                            <ChannelIcon channel={c.channel} />
                            <Text size="sm">{c.name}</Text>
                            {c.handle && (c.channel === 'instagram' || c.channel === 'youtube') && (
                              <Text size="xs" c="dimmed">
                                @{c.handle}
                              </Text>
                            )}
                            {!c.connected && (
                              <Badge size="xs" color="red" variant="light">
                                {c.status.toLowerCase()}
                              </Badge>
                            )}
                          </Group>
                        }
                      />
                    ))}
                  </Group>
                </Checkbox.Group>
              )}

              {connectedWhatsappNumbers.length > 0 && (
                <Box pt={channels.length > 0 ? 4 : 0}>
                  <Group justify="space-between" align="center" mb={6}>
                    <Text size="xs" fw={500} c="dimmed">
                      WhatsApp Status ({selectedStatusNumbers.length} selected)
                    </Text>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color={selectedStatusNumbers.length === connectedWhatsappNumbers.length ? 'red' : 'green'}
                      onClick={() => {
                        if (selectedStatusNumbers.length === connectedWhatsappNumbers.length) {
                          setSelectedStatusNumbers([]);
                        } else {
                          setSelectedStatusNumbers(connectedWhatsappNumbers.map((n) => n.id));
                        }
                      }}
                    >
                      {selectedStatusNumbers.length === connectedWhatsappNumbers.length
                        ? 'Deselect all'
                        : `Select all (${connectedWhatsappNumbers.length})`}
                    </Button>
                  </Group>
                  <ScrollArea.Autosize mah={130} type="auto">
                    <Group gap="md">
                      {connectedWhatsappNumbers.map((num) => {
                        const checked = selectedStatusNumbers.includes(num.id);
                        return (
                          <Checkbox
                            key={num.id}
                            checked={checked}
                            onChange={(e) => {
                              const isChecked = e.currentTarget.checked;
                              setSelectedStatusNumbers((prev) =>
                                isChecked ? [...prev, num.id] : prev.filter((id) => id !== num.id),
                              );
                            }}
                            label={
                              <Group gap={6} wrap="nowrap">
                                <IconBrandWhatsapp size={16} color="var(--mantine-color-green-6)" />
                                <Text size="sm">{num.name || 'WhatsApp'}</Text>
                                <Badge size="xs" color="green" variant="light">
                                  Status
                                </Badge>
                              </Group>
                            }
                          />
                        );
                      })}
                    </Group>
                  </ScrollArea.Autosize>
                </Box>
              )}
            </Stack>
          )}
        </Box>

        <SocialAiAssist
          caption={caption}
          initialBrief={opened ? initialBrief : undefined}
          onCaption={setCaption}
          onDraft={(draft) => {
            setCaption(draft.caption);
            if (draft.mediaIds.length) setMediaIds(draft.mediaIds.slice(0, MEDIA_MAX));
          }}
        />

        <Textarea
          label={t('webMore.productParts.caption')}
          placeholder={t('webMore.social.captionPh')}
          autosize
          minRows={4}
          maxRows={12}
          value={caption}
          onChange={(e) => setCaption(e.currentTarget.value)}
          description={t('webMore.social.nChars', { n: caption.length })}
        />

        {selectedAccounts.length > 1 && (
          <Stack gap={6}>
            {selectedAccounts.map((key) => {
              const account = channels.find((c) => accountKey(c.channel, c.instanceId) === key);
              if (!account) return null;
              const custom = key in overrides;
              return (
                <Box key={key}>
                  <Switch
                    size="xs"
                    checked={custom}
                    label={t('webMore.social.differentCaption', { name: account.name })}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      setOverrides((o) => {
                        const next = { ...o };
                        if (on) next[key] = caption;
                        else delete next[key];
                        return next;
                      });
                    }}
                  />
                  {custom && (
                    <Textarea
                      mt={4}
                      autosize
                      minRows={2}
                      leftSection={<ChannelIcon channel={account.channel} size={14} />}
                      value={overrides[key]}
                      onChange={(e) => {
                        const value = e.currentTarget.value;
                        setOverrides((o) => ({ ...o, [key]: value }));
                      }}
                    />
                  )}
                </Box>
              );
            })}
          </Stack>
        )}

        <Box>
          <Group justify="space-between" mb={6}>
            <Text size="sm" fw={500}>
              {t('webMore.social.photosVideos')}{' '}
              <Text span size="xs" c="dimmed">
                {t('webMore.social.selectedInOrder', { n: `${mediaIds.length}/${MEDIA_MAX}` })}
              </Text>
            </Text>
            <Group gap="xs">
              <FileButton onChange={handleDirectUpload} accept="image/*,video/*" disabled={uploading}>
                {(props) => (
                  <Button
                    {...props}
                    size="xs"
                    variant="light"
                    loading={uploading}
                    leftSection={<IconUpload size={14} />}
                  >
                    Upload photo/video
                  </Button>
                )}
              </FileButton>
              <Anchor component={Link} href="/dashboard/marketing-materials" size="xs">
                {t('webMore.social.uploadToLibrary')}
              </Anchor>
            </Group>
          </Group>
          <TextInput
            size="xs"
            mb="xs"
            placeholder={t('webMore.social.searchLibrary')}
            leftSection={<IconSearch size={14} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          {visibleMaterials.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t('webMore.social.libraryEmpty')}
            </Text>
          ) : (
            <SimpleGrid cols={{ base: 3, sm: 5 }} spacing="xs" mah={260} style={{ overflowY: 'auto' }}>
              {visibleMaterials.map((m) => {
                const order = mediaIds.indexOf(m.id);
                const selected = order >= 0;
                return (
                  <Card
                    key={m.id}
                    p={0}
                    withBorder
                    radius="sm"
                    onClick={() => toggleMedia(m.id)}
                    style={{
                      cursor: 'pointer',
                      outline: selected ? '2px solid var(--mantine-color-blue-6)' : undefined,
                      position: 'relative',
                    }}
                  >
                    {m.mediaType === 'video' ? (
                      <Box h={80} bg="dark.6" style={{ display: 'grid', placeItems: 'center' }}>
                        <IconPlayerPlayFilled size={22} color="white" />
                      </Box>
                    ) : (
                      <Image src={resolvePublicMediaUrl(m.url)} h={80} fit="cover" alt={m.name} />
                    )}
                    {selected && (
                      <Badge size="sm" circle style={{ position: 'absolute', top: 4, right: 4 }}>
                        {order + 1}
                      </Badge>
                    )}
                    <Text size="xs" px={4} py={2} truncate>
                      {m.name}
                    </Text>
                  </Card>
                );
              })}
            </SimpleGrid>
          )}
        </Box>

        <DateTimePicker
          label={t('webMore.social.whenPublish')}
          description={t('webMore.social.whenPublishHelp')}
          placeholder={t('webMore.social.asap')}
          clearable
          minDate={new Date()}
          // 12-hour clock with AM/PM: "7:00" on a 24-hour clock was read as 7 in the morning.
          valueFormat="DD MMM YYYY, hh:mm A"
          timePickerProps={{ format: '12h' }}
          value={scheduledAt}
          onChange={(v) => setScheduledAt(v ? new Date(v) : null)}
        />

        <SocialPostExtras
          value={extras}
          onChange={setExtras}
          hasMeta={hasMetaAccount}
          instagramInstanceId={firstInstagramId}
        />

        {trackedLinksOn && (
          <Switch
            checked={trackedLink}
            onChange={(e) => setTrackedLink(e.currentTarget.checked)}
            label={t('webMore.social.postTrackedLink')}
          />
        )}

        {ytTitle && (
          <Text size="xs" c="dimmed">
            {t('webMore.social.ytTitleLabel')} <b>{ytTitle}</b> — {t('webMore.social.ytTitleHelp')}
          </Text>
        )}
        {igJpegNote && (
          <Text size="xs" c="dimmed">
            {t('webMore.social.wIgJpeg')}
          </Text>
        )}
        {warnings.length > 0 && (
          <Alert color="orange" icon={<IconAlertTriangle size={16} />}>
            <Stack gap={2}>
              {warnings.map((w) => (
                <Text key={w} size="sm">
                  {w}
                </Text>
              ))}
            </Stack>
          </Alert>
        )}
        {error && (
          <Alert color="red" title={t('webMore.social.couldNotSubmit')}>
            {error}
          </Alert>
        )}

        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {needsApproval ? t('webMore.social.willBeReviewed') : ''}
          </Text>
          <Group>
            <Button variant="default" loading={saving === 'draft'} disabled={saving !== null} onClick={() => save('draft')}>
              {t('webMore.social.saveDraft')}
            </Button>
            <Button
              loading={saving === 'submit'}
              disabled={
                saving !== null ||
                !hasDestinations ||
                warnings.length > 0 ||
                (!hasSocialAccounts && !caption.trim() && mediaIds.length === 0)
              }
              onClick={() => save('submit')}
            >
              {submitLabel}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
