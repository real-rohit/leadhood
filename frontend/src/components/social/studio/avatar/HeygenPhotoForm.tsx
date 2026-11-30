'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Avatar, Badge, Button, Checkbox, FileButton, Group, Stack, Text, TextInput } from '@mantine/core';
import { IconUserCircle } from '@tabler/icons-react';
import api, { readableApiErrorMessage } from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import type { StudioConsent } from '@/services/video-studio.service';
import { ConsentRecorder } from './ConsentRecorder';
import { AvatarUploadGuide } from './AvatarAddGuide';

/** HeyGen photo avatars take a JPEG or PNG portrait (the server checks the same rules). */
const PHOTO_TYPES = ['image/jpeg', 'image/png'];
const MAX_BYTES = 10 * 1024 * 1024;
/** Smaller photos are refused; under 512 px the server enlarges the photo to HeyGen's minimum. */
const MIN_PX = 256;
const GOOD_PX = 1000;

export type PhotoAvatarStatus = 'processing' | 'pending_consent' | 'completed' | 'failed';

export interface HeygenPhotoAvatar {
  name: string;
  lookId: string | null;
  groupId: string | null;
  status: PhotoAvatarStatus;
  error: string | null;
  previewImageUrl: string | null;
  createdAt: string;
}

export const HEYGEN_PHOTOS_KEY = ['heygen-photo-avatars'];

/**
 * The org's HeyGen photo avatars. An error means HeyGen photo avatars are not available to this
 * member: HeyGen not connected (400) or not allowed (403). The screen then offers the browser
 * cartoon-style avatar instead.
 */
export function useHeygenPhotoAvatars(enabled = true) {
  return useQuery({
    queryKey: HEYGEN_PHOTOS_KEY,
    queryFn: () => api.get<{ photos: HeygenPhotoAvatar[] }>('heygen-videos/photo-avatars'),
    enabled,
    retry: false,
    // Follow training while an avatar is still being made.
    refetchInterval: (q) =>
      (q.state.data?.photos ?? []).some((p) => p.status === 'processing' || p.status === 'pending_consent') ? 15_000 : false,
  });
}

/** Width and height of a picked image (null when the browser cannot read it). */
function imageSize(file: File): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

const STATUS_COLOR: Record<PhotoAvatarStatus, string> = {
  processing: 'blue',
  pending_consent: 'yellow',
  completed: 'green',
  failed: 'red',
};

/**
 * "Add an avatar → Photo" when HeyGen is available: one portrait becomes a real HeyGen photo avatar
 * (HeyGen animates the face and lip-syncs it to any script). Owner / admin only, FR-29 consent
 * record required (HeyGen keeps none for photo avatars). The avatar belongs to this org only.
 */
export function HeygenPhotoForm({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const photos = useHeygenPhotoAvatars();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [consent, setConsent] = useState(false);
  const [consentRec, setConsentRec] = useState<StudioConsent | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState(false);

  const pick = async (f: File | null) => {
    setProblem(null);
    if (preview) URL.revokeObjectURL(preview);
    setFile(null);
    setPreview(null);
    setSize(null);
    if (!f) return;
    if (!PHOTO_TYPES.includes(f.type)) return setProblem(t('webStudioPhotoAvatar.badType'));
    if (f.size > MAX_BYTES) return setProblem(t('webStudioPhotoAvatar.tooBig'));
    const s = await imageSize(f);
    if (s && Math.min(s.w, s.h) < MIN_PX) return setProblem(t('webStudioPhotoAvatar.tooSmall', { w: s.w, h: s.h }));
    setFile(f);
    setSize(s);
    setPreview(URL.createObjectURL(f));
  };

  const create = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error(t('webStudioPhotoAvatar.needName'));
      if (!file) throw new Error(t('webStudioPhotoAvatar.needPhoto'));
      if (!consentRec) throw new Error(t('webStudioTrust.consent.needSave'));
      if (!consent) throw new Error(t('webStudioPhotoAvatar.needConsent'));
      const stored = await api.put<{ key: string }>('heygen-videos/photo-avatars/photo', file, {
        headers: { 'Content-Type': 'application/octet-stream' },
        timeout: 5 * 60_000,
      });
      return api.post<HeygenPhotoAvatar>('heygen-videos/photo-avatars', {
        name: name.trim(),
        key: stored.key,
        consent: true,
        consentId: consentRec.id,
      });
    },
    onSuccess: () => {
      setMade(true);
      void queryClient.invalidateQueries({ queryKey: HEYGEN_PHOTOS_KEY });
      // The ready avatar shows in the presenter lists.
      void queryClient.invalidateQueries({ queryKey: ['video-studio', 'presenters'] });
      void queryClient.invalidateQueries({ queryKey: ['heygen-options'] });
    },
    onError: (e) => setProblem(e instanceof Error && e.message ? e.message : readableApiErrorMessage(e)),
  });

  const list = photos.data?.photos ?? [];

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webStudioPhotoAvatar.intro')}</Text>
      {made ? (
        <Alert color="success" p="xs">
          <Text size="sm">{t('webStudioPhotoAvatar.started')}</Text>
        </Alert>
      ) : (
        <>
          <TextInput
            label={t('webStudioVoice.list.nameLabel')}
            placeholder={t('webVideoAvatar.save.namePlaceholder')}
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <AvatarUploadGuide type="photo" heygen />
          <Group gap="sm" wrap="nowrap" align="center">
            {preview && <Avatar src={preview} size={64} radius="md" />}
            <Stack gap={4}>
              <FileButton accept={PHOTO_TYPES.join(',')} onChange={(f) => void pick(f)}>
                {(p) => (
                  <Button {...p} variant="default" leftSection={<IconUserCircle size={16} />} disabled={create.isPending}>
                    {file ? t('webStudioPhotoAvatar.otherPhoto') : t('webStudioPhotoAvatar.pickPhoto')}
                  </Button>
                )}
              </FileButton>
              {size && Math.min(size.w, size.h) < GOOD_PX && (
                <Text size="xs" c="warning">{t('webStudioTwin.check.photoSmall', { w: size.w, h: size.h })}</Text>
              )}
            </Stack>
          </Group>
          <ConsentRecorder subjectKind="avatar" value={consentRec} onSaved={setConsentRec} />
          <Checkbox
            checked={consent}
            onChange={(e) => setConsent(e.currentTarget.checked)}
            label={t('webStudioPhotoAvatar.consentBox')}
          />
          {problem && (
            <Alert color="danger" p="xs">
              <Text size="sm">{problem}</Text>
            </Alert>
          )}
          <Text size="xs" c="dimmed">{t('webStudioTwin.costNote')}</Text>
        </>
      )}
      {list.length > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={600}>{t('webStudioPhotoAvatar.listTitle')}</Text>
          {list.slice(0, 6).map((p) => (
            <Group key={`${p.lookId ?? p.groupId}-${p.createdAt}`} gap="xs" justify="space-between" wrap="nowrap">
              <Group gap="xs" wrap="nowrap">
                {p.previewImageUrl && <Avatar src={p.previewImageUrl} size={28} radius="xl" />}
                <Text size="sm" truncate>{p.name}</Text>
              </Group>
              <Badge size="sm" variant="light" color={STATUS_COLOR[p.status] ?? 'gray'} title={p.error ?? undefined}>
                {t(`webStudioPhotoAvatar.status.${p.status}` as AppKey)}
              </Badge>
            </Group>
          ))}
        </Stack>
      )}
      <Group justify="flex-end" gap="xs">
        <Button variant="default" disabled={create.isPending} onClick={onClose}>
          {made ? t('webStudioTwin.done') : t('webStudio.action.cancel')}
        </Button>
        {!made && (
          <Button loading={create.isPending} onClick={() => create.mutate()}>
            {t('webStudioPhotoAvatar.create')}
          </Button>
        )}
      </Group>
    </Stack>
  );
}
