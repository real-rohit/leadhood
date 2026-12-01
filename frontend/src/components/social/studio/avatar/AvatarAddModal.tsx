'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { Alert, Anchor, Button, Checkbox, FileButton, Group, Loader, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft, IconCube, IconUserCircle } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { videoStudioService, type StudioConsent } from '@/services/video-studio.service';
import { PhotoAvatarSetup } from '@/components/video-studio/avatar/PhotoAvatarSetup';
import type { FaceLandmarks } from '@/components/video-studio/avatar/renderers/photo';
import { STOCK_AVATARS } from '@/components/video-studio/avatar/renderers/stock';
import { ConsentRecorder } from './ConsentRecorder';
import { HeygenTwinForm } from './HeygenTwinForm';
import { HeygenPhotoForm, useHeygenPhotoAvatars } from './HeygenPhotoForm';
import { AvatarTypeCards, AvatarUploadGuide, type AvatarAddType } from './AvatarAddGuide';
import {
  STUDIO_AVATARS_KEY,
  avatarAddProblem,
  avatarFileCheck,
  avatarPhotoMime,
  clampLandmarks,
  type AvatarAddProblem,
} from './avatar.util';

/** A photo smaller than this (shorter side) still works but gives a soft avatar. */
const PHOTO_GOOD_PX = 1000;

function imageSize(src: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * "Add an avatar", the HeyGen way: first pick the kind (video avatar = best, photo, ready-made
 * presenter, 3D model), then a short form with the upload rules (minimum length, quality, do and
 * avoid). Used on Studio → My avatars and right inside a video's Avatar step.
 */
export function AvatarAddModal({ opened, onClose, onSaved }: { opened: boolean; onClose: () => void; onSaved?: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [type, setType] = useState<AvatarAddType | null>(null);
  // "Photo" makes a real HeyGen photo avatar when HeyGen is available to this member; otherwise
  // the browser cartoon-style avatar below is the fallback (said so on screen).
  const heygenPhotos = useHeygenPhotoAvatars(opened && type === 'photo');
  const heygenPhoto = type === 'photo' && heygenPhotos.isSuccess;
  const photoChecking = type === 'photo' && heygenPhotos.isLoading;
  const photoNotAllowed =
    type === 'photo' && heygenPhotos.isError && (heygenPhotos.error as { status?: number } | null)?.status === 403;
  const kind = type === 'twin' || type === null ? 'stock' : type;
  const [name, setName] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const [stockId, setStockId] = useState<string>(STOCK_AVATARS[0].id);
  const [consent, setConsent] = useState(false);
  // FR-29: the consent record of the person in a photo / 3D avatar (saved before the avatar).
  const [consentRec, setConsentRec] = useState<StudioConsent | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [photoSrc, setPhotoSrc] = useState<string | null>(null);
  const [photoPx, setPhotoPx] = useState<{ w: number; h: number } | null>(null);
  const [marking, setMarking] = useState<string | null>(null);
  const [landmarks, setLandmarks] = useState<FaceLandmarks | null>(null);
  // Set after a Save click: from then on the dialog names what is still missing.
  const [tried, setTried] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  // Lets the same file be picked again (a file input only reports a change).
  const resetPhotoInput = useRef<() => void>(null);
  const resetVrmInput = useRef<() => void>(null);

  const clearForm = () => {
    setName('');
    setStockId(STOCK_AVATARS[0].id);
    setConsent(false);
    setConsentRec(null);
    setFile(null);
    if (photoSrc) URL.revokeObjectURL(photoSrc);
    setPhotoSrc(null);
    setPhotoPx(null);
    setMarking(null);
    setLandmarks(null);
    setTried(false);
    setAddError(null);
    resetPhotoInput.current?.();
    resetVrmInput.current?.();
  };
  const close = () => {
    clearForm();
    setType(null);
    onClose();
  };

  const add = useMutation({
    mutationFn: async (avatarName: string) => {
      if (kind === 'stock') return videoStudioService.createAvatar({ name: avatarName, kind, stockId });
      if (!file) throw new Error(t(kind === 'photo' ? 'webStudioVoice.avatars.needPhoto' : 'webStudioVoice.avatars.pickFile'));
      if (kind === 'photo' && !landmarks) throw new Error(t('webStudioVoice.avatars.markFace'));
      if (!consentRec) throw new Error(t('webStudioTrust.consent.needSave'));
      const created = await videoStudioService.createAvatar(
        kind === 'photo'
          ? { name: avatarName, kind, consent, consentId: consentRec.id, landmarks: clampLandmarks(landmarks as FaceLandmarks) }
          : { name: avatarName, kind, consent, consentId: consentRec.id },
      );
      try {
        return await videoStudioService.uploadAvatarFile(
          created.id,
          file,
          kind === 'photo' ? (avatarPhotoMime(file) ?? 'image/jpeg') : 'model/gltf-binary',
        );
      } catch (e) {
        // No half-saved avatar ("File missing") is left behind when the file did not go up.
        void videoStudioService.deleteAvatar(created.id).catch(() => undefined);
        throw e;
      }
    },
    onMutate: () => setAddError(null),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioVoice.avatar.avatarSaved') });
      void queryClient.invalidateQueries({ queryKey: STUDIO_AVATARS_KEY });
      onSaved?.();
      close();
    },
    onError: (e: Error) => {
      const message = e.message || t('webStudioVoice.avatars.saveFailed');
      setAddError(message);
      notifications.show({ color: 'danger', title: t('webStudioVoice.avatars.saveFailed'), message });
    },
  });

  const problem =
    avatarAddProblem({ kind, name, file, hasFace: !!landmarks, consent }) ??
    (kind !== 'stock' && !consentRec ? 'consent' : null);
  // A wrong file type or size is said at once; the rest after the first Save click.
  const shownProblem = problem === 'fileType' || problem === 'fileSize' || tried ? problem : null;
  const problemText = (p: AvatarAddProblem | null): string | null => {
    switch (p) {
      case 'name':
        return t('webStudioVoice.avatars.needName');
      case 'file':
        return t(kind === 'photo' ? 'webStudioVoice.avatars.needPhoto' : 'webStudioVoice.avatars.pickFile');
      case 'fileType':
        return t(kind === 'photo' ? 'webStudioVoice.avatars.photoType' : 'webStudioVoice.avatars.vrmType');
      case 'fileSize':
        return t(kind === 'photo' ? 'webStudioVoice.avatars.photoSize' : 'webStudioVoice.avatars.vrmSize');
      case 'face':
        return t('webStudioVoice.avatars.markFace');
      case 'consent':
        return consent && !consentRec ? t('webStudioTrust.consent.needSave') : t('webStudioVoice.avatars.needConsent');
      default:
        return null;
    }
  };
  const save = () => {
    setTried(true);
    // The field's own text when the state missed it (browser autofill, some phone keyboards).
    const avatarName = (name.trim() || nameRef.current?.value.trim() || '').replace(/\s+/g, ' ');
    if (avatarName !== name.trim()) setName(avatarName);
    const missing =
      avatarAddProblem({ kind, name: avatarName, file, hasFace: !!landmarks, consent }) ??
      (kind !== 'stock' && !consentRec ? 'consent' : null);
    if (missing) {
      if (missing === 'name') nameRef.current?.focus();
      if (missing === 'face' && photoSrc) setMarking(photoSrc);
      return;
    }
    add.mutate(avatarName);
  };
  const pickPhoto = (f: File | null) => {
    resetPhotoInput.current?.();
    if (!f) return;
    if (photoSrc) URL.revokeObjectURL(photoSrc);
    setFile(f);
    setLandmarks(null);
    setPhotoPx(null);
    setAddError(null);
    if (avatarFileCheck('photo', f)) {
      // Not a photo the server takes (e.g. HEIC) or too big: say so, no face marking.
      setPhotoSrc(null);
      return;
    }
    const src = URL.createObjectURL(f);
    setPhotoSrc(src);
    setMarking(src);
    void imageSize(src).then(setPhotoPx);
  };

  const title = type ? t(`webStudioTwin.add.${type}.title` as AppKey) : t('webStudioVoice.avatars.addTitle');

  return (
    <>
      <Modal
        opened={opened}
        onClose={() => !add.isPending && close()}
        title={title}
        size="lg"
        centered
        // Escape in the face-marking window must not also close (and empty) this one.
        closeOnEscape={!marking}
        closeOnClickOutside={!add.isPending}
      >
        <Stack gap="sm">
          {type === null ? (
            <AvatarTypeCards onPick={setType} />
          ) : (
            <Button
              variant="subtle"
              size="compact-sm"
              w="fit-content"
              leftSection={<IconArrowLeft size={14} />}
              disabled={add.isPending}
              onClick={() => {
                clearForm();
                setType(null);
              }}
            >
              {t('webStudioTwin.add.change')}
            </Button>
          )}
          {type === 'twin' && <HeygenTwinForm onClose={close} />}
          {heygenPhoto && <HeygenPhotoForm onClose={close} />}
          {photoChecking && (
            <Group justify="center" p="md">
              <Loader size="sm" />
            </Group>
          )}
          {type !== null && type !== 'twin' && !heygenPhoto && !photoChecking && (
            <>
              {type === 'photo' && (
                <Alert color="warning" p="xs">
                  <Text size="sm">
                    {photoNotAllowed ? t('webStudioPhotoAvatar.ownerOnly') : t('webStudioPhotoAvatar.cartoonNote')}{' '}
                    {!photoNotAllowed && (
                      <Anchor component={Link} href="/dashboard/settings/organization/connected-apps" size="sm">
                        {t('webStudioPhotoAvatar.connect')}
                      </Anchor>
                    )}
                  </Text>
                </Alert>
              )}
              {type === 'photo' && <AvatarUploadGuide type="photo" />}
              <TextInput
                label={t('webStudioVoice.list.nameLabel')}
                placeholder={t('webVideoAvatar.save.namePlaceholder')}
                ref={nameRef}
                value={name}
                maxLength={120}
                onChange={(e) => setName(e.currentTarget.value)}
                error={shownProblem === 'name' ? problemText('name') : undefined}
              />
              {kind === 'stock' && (
                <Select
                  label={t('webStudioVoice.avatars.presenter')}
                  allowDeselect={false}
                  value={stockId}
                  onChange={(v) => v && setStockId(v)}
                  data={STOCK_AVATARS.map((s) => ({ value: s.id, label: t(s.nameKey as AppKey) }))}
                />
              )}
              {kind === 'photo' && (
                <Stack gap={6}>
                  <FileButton accept="image/png,image/jpeg,image/webp" resetRef={resetPhotoInput} onChange={pickPhoto}>
                    {(p) => (
                      <Button {...p} variant="default" leftSection={<IconUserCircle size={16} />}>
                        {file ? t('webStudioVoice.avatars.otherPhoto') : t('webStudioVoice.avatars.pickPhoto')}
                      </Button>
                    )}
                  </FileButton>
                  {file && photoSrc && (
                    <Text size="xs" c={landmarks ? 'dimmed' : 'warning'}>
                      {landmarks ? t('webStudioVoice.avatars.faceMarked', { name: file.name }) : t('webStudioVoice.avatars.markFace')}
                    </Text>
                  )}
                  {photoPx && Math.min(photoPx.w, photoPx.h) < PHOTO_GOOD_PX && (
                    <Text size="xs" c="warning">{t('webStudioTwin.check.photoSmall', { w: photoPx.w, h: photoPx.h })}</Text>
                  )}
                  {file && !landmarks && photoSrc && (
                    <Button size="compact-sm" variant="subtle" onClick={() => setMarking(photoSrc)}>
                      {t('webStudioVoice.avatars.markAgain')}
                    </Button>
                  )}
                </Stack>
              )}
              {kind === 'vrm' && (
                <Stack gap={6}>
                  <FileButton
                    accept=".vrm,model/gltf-binary"
                    resetRef={resetVrmInput}
                    onChange={(f) => {
                      resetVrmInput.current?.();
                      if (!f) return;
                      setFile(f);
                      setAddError(null);
                    }}
                  >
                    {(p) => (
                      <Button {...p} variant="default" leftSection={<IconCube size={16} />}>
                        {file ? file.name : t('webStudioVoice.avatars.pickVrm')}
                      </Button>
                    )}
                  </FileButton>
                  <Text size="xs" c="dimmed">{t('webStudioVoice.avatars.vrmHelp')}</Text>
                </Stack>
              )}
              {kind !== 'stock' && <ConsentRecorder subjectKind="avatar" value={consentRec} onSaved={setConsentRec} />}
              {kind !== 'stock' && (
                <Checkbox
                  checked={consent}
                  onChange={(e) => setConsent(e.currentTarget.checked)}
                  label={t('webVideoAvatar.save.consent')}
                  error={shownProblem === 'consent' ? problemText('consent') : undefined}
                />
              )}
              {shownProblem && shownProblem !== 'name' && shownProblem !== 'consent' && (
                <Alert color="warning" p="xs">
                  <Text size="sm">{problemText(shownProblem)}</Text>
                </Alert>
              )}
              {addError && (
                <Alert color="danger" p="xs" title={t('webStudioVoice.avatars.saveFailed')}>
                  <Text size="sm">{addError}</Text>
                </Alert>
              )}
              <Group justify="flex-end" gap="xs">
                <Button variant="default" disabled={add.isPending} onClick={close}>
                  {t('webStudio.action.cancel')}
                </Button>
                {/* Never greyed out without a reason: a click says what is still missing. */}
                <Button loading={add.isPending} onClick={save}>
                  {t('webVideoAvatar.save.confirm')}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Modal>

      <PhotoAvatarSetup
        key={marking ?? 'none'}
        src={marking}
        onClose={() => setMarking(null)}
        onDone={(_src, lm) => {
          setLandmarks(lm);
          setMarking(null);
        }}
      />
    </>
  );
}
