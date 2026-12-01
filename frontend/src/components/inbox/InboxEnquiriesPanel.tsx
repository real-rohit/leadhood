'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Group,
  Loader,
  Modal,
  NumberInput,
  Paper,
  Stack,
  Text,
  TextInput,
  Textarea,
  Box,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconPhoto, IconPlus } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { useT, type AppKey } from '@/i18n/app';

export type EnquiryPhotoRef = { url?: string; storageKey?: string };

export type EnquiryCreatePrefill = {
  requestedName?: string;
  timeline?: string;
  quantity?: number | null;
  unit?: string | null;
  referencePhotos?: EnquiryPhotoRef[];
  notesHint?: string;
};

type InboxEnquiry = {
  id: string;
  requestedName: string;
  quantity: string | null;
  unit: string | null;
  timeline: string | null;
  status: string;
  source: string;
  referencePhotos?: EnquiryPhotoRef[] | null;
  createdAt: string;
};

const STATUS_COLOR: Record<string, string> = {
  needs_review: 'caution',
  mapped: 'success',
  sourcing: 'warning',
  sourced: 'primary',
  rejected: 'neutral',
};

const STATUS_LABEL: Record<string, AppKey> = {
  needs_review: 'webWork.inboxUi.enqNeedsReview',
  mapped: 'webWork.inboxUi.enqMapped',
  sourcing: 'webWork.inboxUi.enqSourcing',
  sourced: 'webWork.inboxUi.enqSourced',
  rejected: 'webWork.inboxUi.enqRejected',
};

function PhotoThumb({
  photo,
  size = 28,
}: {
  photo: EnquiryPhotoRef;
  size?: number;
}) {
  const { t } = useT();
  const { url, loading, failed } = useResolvedMediaUrl(
    photo.url || null,
    photo.storageKey || null,
  );
  if (loading) {
    return (
      <Box
        style={{
          width: size,
          height: size,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 6,
          background: 'var(--color-bg-subtle)',
          border: '1px solid var(--color-border-default)',
        }}
      >
        <Loader size="xs" />
      </Box>
    );
  }
  if (failed || !url) {
    return (
      <Box
        style={{
          width: size,
          height: size,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 6,
          background: 'var(--color-bg-subtle)',
          border: '1px solid var(--color-border-default)',
          color: 'var(--mantine-color-dimmed)',
        }}
      >
        <IconPhoto size={Math.max(14, size * 0.4)} />
      </Box>
    );
  }
  return (
     
    <img
      src={url}
      alt={t('webWork.inboxUi.reference')}
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        objectFit: 'cover',
        borderRadius: 6,
        display: 'block',
        border: '1px solid var(--color-border-default)',
      }}
    />
  );
}

function PhotoPreview({ photo }: { photo: EnquiryPhotoRef }) {
  const { t } = useT();
  const { url, loading, failed } = useResolvedMediaUrl(
    photo.url || null,
    photo.storageKey || null,
  );

  if (loading) {
    return (
      <Box
        style={{
          width: '100%',
          height: 160,
          display: 'grid',
          placeItems: 'center',
          borderRadius: 8,
          background: 'var(--color-bg-subtle)',
          border: '1px solid var(--color-border-default)',
        }}
      >
        <Loader size="sm" />
      </Box>
    );
  }

  if (failed || !url) {
    return (
      <Box
        style={{
          width: '100%',
          height: 120,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          borderRadius: 8,
          background: 'var(--color-bg-subtle)',
          border: '1px solid var(--color-border-default)',
          color: 'var(--mantine-color-dimmed)',
        }}
      >
        <IconPhoto size={28} />
        <Text size="xs" c="dimmed">
          {t('webWork.inboxUi.photoNoPreview')}
        </Text>
      </Box>
    );
  }

  return (
     
    <img
      src={url}
      alt={t('webWork.inboxUi.referencePhoto')}
      style={{
        width: '100%',
        maxHeight: 220,
        objectFit: 'contain',
        borderRadius: 8,
        display: 'block',
        background: 'var(--color-bg-subtle)',
        border: '1px solid var(--color-border-default)',
      }}
    />
  );
}

function isImagePlaceholder(text: string) {
  const t = text.trim().toLowerCase();
  return (
    /^\[(?:image|photo|pic)(?:\s*[—–-].*)?\]$/i.test(t) ||
    t === '[image]' ||
    t.startsWith('[image')
  );
}

/** Build create-prefill from an inbox customer message. */
export function prefillFromInboxMessage(msg: {
  content?: string | null;
  metadata?: Record<string, any> | null;
}): EnquiryCreatePrefill {
  const meta = msg.metadata || {};
  const mediaType = String(meta.mediaType || meta.mimeType || '').toLowerCase();
  const mediaUrl =
    typeof meta.mediaUrl === 'string'
      ? meta.mediaUrl
      : typeof meta.url === 'string'
        ? meta.url
        : undefined;
  const storageKey =
    typeof meta.storageKey === 'string'
      ? meta.storageKey
      : typeof meta.key === 'string'
        ? meta.key
        : undefined;

  const isImage =
    mediaType === 'image' ||
    mediaType.startsWith('image/') ||
    isImagePlaceholder(msg.content || '') ||
    (!mediaType && (!!mediaUrl || !!storageKey));

  const photos: EnquiryPhotoRef[] = [];
  if (
    isImage &&
    (mediaUrl || storageKey) &&
    mediaType !== 'video' &&
    mediaType !== 'audio' &&
    mediaType !== 'document' &&
    !mediaType.startsWith('video/') &&
    !mediaType.startsWith('audio/')
  ) {
    photos.push({
      url: mediaUrl,
      storageKey,
    });
  }

  const caption =
    typeof meta.caption === 'string' ? meta.caption.trim() : '';
  const raw = (msg.content || '').trim();
  const requestedName =
    caption ||
    (raw && !isImagePlaceholder(raw) ? raw.slice(0, 500) : '') ||
    (photos.length ? 'Photo enquiry' : '');

  return {
    requestedName,
    referencePhotos: photos,
    notesHint: photos.length
      ? 'Created from customer message photo'
      : 'Created from customer message',
  };
}

export function InboxEnquiriesPanel({
  leadId,
  createPrefill,
  onPrefillConsumed,
}: {
  leadId: string;
  createPrefill?: EnquiryCreatePrefill | null;
  onPrefillConsumed?: () => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [qty, setQty] = useState<number | string>('');
  const [unit, setUnit] = useState('');
  const [timeline, setTimeline] = useState('');
  const [photos, setPhotos] = useState<EnquiryPhotoRef[]>([]);

  const { data: enquiries = [], isLoading } = useQuery({
    queryKey: ['lead-enquiries', leadId],
    queryFn: () => api.get<InboxEnquiry[]>(`/leads/${leadId}/enquiries`),
    enabled: !!leadId,
  });

  const openCreate = (prefill?: EnquiryCreatePrefill | null) => {
    setName(prefill?.requestedName || '');
    setQty(prefill?.quantity ?? '');
    setUnit(prefill?.unit || '');
    setTimeline(prefill?.timeline || '');
    setPhotos(prefill?.referencePhotos || []);
    setCreateOpen(true);
  };

  useEffect(() => {
    if (!createPrefill) return;
    openCreate(createPrefill);
    onPrefillConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createPrefill]);

  const createMutation = useMutation({
    mutationFn: () =>
      api.post(`/leads/${leadId}/enquiries`, {
        requestedName: name.trim(),
        quantity:
          qty === '' || qty === null || qty === undefined
            ? null
            : typeof qty === 'number'
              ? qty
              : Number(qty) || null,
        unit: unit.trim() || null,
        timeline: timeline.trim() || null,
        referencePhotos: photos.length ? photos : undefined,
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setName('');
      setQty('');
      setUnit('');
      setTimeline('');
      setPhotos([]);
      queryClient.invalidateQueries({ queryKey: ['lead-enquiries', leadId] });
      queryClient.invalidateQueries({ queryKey: ['enquiries-board'] });
      notifications.show({
        title: t('webWork.inboxUi.enquiryCreated'),
        message: t('webWork.inboxUi.enquirySavedForReview'),
        color: 'success',
      });
    },
    onError: (err: Error) => {
      notifications.show({
        title: t('app.failed'),
        message: err.message || t('webWork.inboxUi.enquiryNotCreated'),
        color: 'danger',
      });
    },
  });

  const recent = useMemo(() => (enquiries || []).slice(0, 5), [enquiries]);

  return (
    <Stack gap={4}>
      <Group justify="space-between" align="center">
        <Text size="xs" fw={700} c="dimmed" style={{ letterSpacing: '0.05em' }}>
          {t('webWork.inboxUi.productEnquiries')}
        </Text>
        <Button
          size="compact-xs"
          variant="light"
          leftSection={<IconPlus size={12} />}
          onClick={() => openCreate()}
        >
          {t('app.add')}
        </Button>
      </Group>

      <Paper
        p="xs"
        radius="md"
        style={{
          background: 'var(--color-bg-subtle)',
          border: '1px solid var(--color-border-default)',
        }}
      >
        {isLoading ? (
          <Group justify="center" py={6}>
            <Loader size="xs" />
          </Group>
        ) : recent.length === 0 ? (
          <Text size="xs" c="dimmed" fs="italic">
            {t('webWork.inboxUi.noEnquiriesYet')}
          </Text>
        ) : (
          <Stack gap={6}>
            {recent.map((e) => (
              <Group key={e.id} justify="space-between" align="flex-start" wrap="nowrap" gap={6}>
                <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                  <Group gap={4} wrap="nowrap">
                    {(e.referencePhotos || []).slice(0, 1).map((p, i) => (
                      <PhotoThumb key={i} photo={p} size={32} />
                    ))}
                    <Text size="xs" fw={600} lineClamp={2}>
                      {e.requestedName}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    {e.quantity || '—'}
                    {e.unit ? ` ${e.unit}` : ''}
                    {' · '}
                    {e.timeline || t('webWork.inboxUi.noTimeline')}
                  </Text>
                </Stack>
                <Badge
                  size="xs"
                  color={STATUS_COLOR[e.status] || 'neutral'}
                  variant="light"
                  style={{ flexShrink: 0 }}
                >
                  {STATUS_LABEL[e.status] ? t(STATUS_LABEL[e.status]) : String(e.status).replace(/_/g, ' ')}
                </Badge>
              </Group>
            ))}
            {enquiries.length > 5 && (
              <Text size="xs" c="dimmed">
                {t('webWork.inboxUi.moreEnquiries', { n: enquiries.length - 5 })}
              </Text>
            )}
          </Stack>
        )}
      </Paper>

      <Modal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title={t('webWork.inboxUi.createEnquiry')}
        size="md"
      >
        <Stack gap="sm">
          {photos.length > 0 && (
            <Stack gap={6}>
              <Text size="xs" fw={600} c="dimmed">
                {t('webWork.inboxUi.linkedFromMessage')}
              </Text>
              {photos.map((p, i) => (
                <PhotoPreview key={`${p.storageKey || p.url || i}`} photo={p} />
              ))}
            </Stack>
          )}
          <Textarea
            label={t('webWork.inboxUi.whatCustomerWants')}
            description={t('webWork.inboxUi.whatCustomerWantsHint')}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            minRows={2}
            required
          />
          <Group grow>
            <NumberInput
              label={t('webWork.inboxUi.quantity')}
              value={qty}
              onChange={setQty}
              min={0}
            />
            <TextInput
              label={t('webWork.inboxUi.unit')}
              placeholder={t('webWork.inboxUi.unitHint')}
              value={unit}
              onChange={(e) => setUnit(e.currentTarget.value)}
            />
          </Group>
          <TextInput
            label={t('webWork.inboxUi.timeline')}
            placeholder={t('webWork.inboxUi.timelineHint')}
            value={timeline}
            onChange={(e) => setTimeline(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="light" onClick={() => setCreateOpen(false)}>
              {t('app.cancel')}
            </Button>
            <Button
              disabled={!name.trim()}
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              {t('webWork.inboxUi.createEnquiryBtn')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
