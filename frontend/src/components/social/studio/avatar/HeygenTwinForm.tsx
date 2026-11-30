'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Anchor, Badge, Button, Checkbox, CopyButton, FileButton, Group, Progress, Stack, Text, TextInput } from '@mantine/core';
import { IconCheck, IconCopy, IconDownload, IconExternalLink, IconVideo } from '@tabler/icons-react';
import api, { readableApiErrorMessage } from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';
import type { StudioConsent } from '@/services/video-studio.service';
import { ConsentRecorder } from './ConsentRecorder';
import { AvatarUploadGuide } from './AvatarAddGuide';

/**
 * HeyGen trains a twin from 15 s – 10 min of one person talking to the camera (about 2 min trains
 * best; developers.heygen.com/docs/avatar-from-video). We ask for 30 s so the twin moves naturally.
 */
export const TWIN_MIN_SECONDS = 30;
export const TWIN_MAX_SECONDS = 600;
/** HeyGen refuses footage whose long side is under 640 px. */
const TWIN_MIN_LONG_PX = 640;
const TWIN_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** The server's raw-body limit for the fallback upload through the API. */
const API_UPLOAD_MAX_BYTES = 140 * 1024 * 1024;

export interface HeygenTwin {
  name: string;
  groupId: string | null;
  consentUrl: string | null;
  consentExpiresAt: string | null;
  createdAt: string;
  /** HeyGen's training state (the server reads it again while a twin is being made). */
  status?: 'processing' | 'pending_consent' | 'completed' | 'failed';
  /** HeyGen's reason when training failed. */
  error?: string | null;
  /** A failed twin's footage (24 h link), to make it in the HeyGen app instead. */
  footageUrl?: string | null;
}

/** Where a twin is made by hand when HeyGen's API cannot train it. */
const HEYGEN_AVATARS_URL = 'https://app.heygen.com/avatars';

const TWIN_STATUS_COLOR: Record<string, string> = {
  processing: 'blue',
  pending_consent: 'yellow',
  completed: 'green',
  failed: 'red',
};

export const HEYGEN_TWINS_KEY = ['heygen-twins'];

/** Video avatars (digital twins) started from Leadhood, with HeyGen's training state. */
export function useHeygenTwins(enabled = true) {
  return useQuery({
    queryKey: HEYGEN_TWINS_KEY,
    queryFn: () => api.get<{ twins: HeygenTwin[] }>('heygen-videos/twins'),
    enabled,
    retry: false,
    // Follow training while a twin is still being made.
    refetchInterval: (q) =>
      (q.state.data?.twins ?? []).some((x) => x.status === 'processing' || x.status === 'pending_consent') ? 30_000 : false,
  });
}

/**
 * One row per video avatar: name, HeyGen's status, the consent link while it is open, and what to
 * do when HeyGen could not train it. Used in "Add an avatar → Video avatar" and the Avatar step.
 */
export function TwinStatusRows({ twins, title = true }: { twins: HeygenTwin[]; title?: boolean }) {
  const { t } = useT();
  if (!twins.length) return null;
  const consentOpen = (x: HeygenTwin) =>
    !!x.consentUrl &&
    !!x.consentExpiresAt &&
    stillOpen(x.consentExpiresAt) &&
    x.status !== 'completed' &&
    x.status !== 'failed';
  return (
    <Stack gap={4}>
      {title && <Text size="sm" fw={600}>{t('webStudioTwin.listTitle')}</Text>}
      {twins.map((x) => (
        <Stack key={`${x.groupId}-${x.createdAt}`} gap={2}>
          <Group gap="xs" justify="space-between" wrap="nowrap">
            <Text size="sm" truncate>{x.name}</Text>
            <Group gap={6} wrap="nowrap">
              {consentOpen(x) && (
                <Anchor href={x.consentUrl!} target="_blank" rel="noopener noreferrer" size="sm">
                  {t('webStudioTwin.openConsent')}
                </Anchor>
              )}
              {x.status && (
                <Badge size="sm" variant="light" color={TWIN_STATUS_COLOR[x.status] ?? 'gray'} title={x.error ?? undefined}>
                  {t(`webStudioPhotoAvatar.status.${x.status}` as AppKey)}
                </Badge>
              )}
            </Group>
          </Group>
          {x.status === 'failed' && (
            <Stack gap={4}>
              <Text size="xs" c="danger">{t('webStudioTwin.failedHelp', { name: x.name })}</Text>
              <Group gap="xs" wrap="wrap">
                {x.footageUrl && (
                  <Button component="a" href={x.footageUrl} download size="compact-xs" variant="light" leftSection={<IconDownload size={12} />}>
                    {t('webStudioTwin.downloadVideo')}
                  </Button>
                )}
                <Button component="a" href={HEYGEN_AVATARS_URL} target="_blank" rel="noopener noreferrer" size="compact-xs" variant="default" rightSection={<IconExternalLink size={12} />}>
                  {t('webStudioTwin.openHeygen')}
                </Button>
              </Group>
            </Stack>
          )}
        </Stack>
      ))}
    </Stack>
  );
}

/** Under this many seconds the twin works but moves less naturally (HeyGen suggests 2 min+). */
const TWIN_GOOD_SECONDS = 120;
/** The shorter side of a sharp source (1080p). */
const TWIN_GOOD_PX = 1080;

/** Length (seconds) and size of a local video file (nulls when the browser cannot read it). */
function videoInfo(file: File): Promise<{ s: number | null; px: number | null; long: number | null }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    const done = (s: number | null, px: number | null, long: number | null) => {
      URL.revokeObjectURL(url);
      resolve({ s, px, long });
    };
    v.onloadedmetadata = () =>
      done(
        Number.isFinite(v.duration) ? v.duration : null,
        v.videoWidth && v.videoHeight ? Math.min(v.videoWidth, v.videoHeight) : null,
        v.videoWidth && v.videoHeight ? Math.max(v.videoWidth, v.videoHeight) : null,
      );
    v.onerror = () => done(null, null, null);
    v.src = url;
  });
}

/** PUT the file straight to storage with progress (fetch has no upload progress). */
function putFile(url: string, file: File, onProgress: (f: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)));
    xhr.onerror = () => reject(new Error('network'));
    xhr.send(file);
  });
}

/**
 * "Add an avatar → Video": a real-looking HeyGen digital twin (face, gestures and own voice) from
 * 30 s – 10 min (about 2 min is best) of video of the person talking. Needs HeyGen connected; owner / admin only. The
 * person in the video opens HeyGen's consent link and agrees; HeyGen trains it in a few hours and
 * the ready avatar shows in the HeyGen avatar list.
 */
/** A consent link that has not run out yet (a plain helper: the clock is read outside render). */
function stillOpen(iso: string): boolean {
  return new Date(iso).getTime() > Date.now();
}


export function HeygenTwinForm({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [px, setPx] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  // FR-29: the consent record of the person in the video (saved before the twin is asked for).
  const [consentRec, setConsentRec] = useState<StudioConsent | null>(null);
  const [progress, setProgress] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [made, setMade] = useState<HeygenTwin | null>(null);

  const twins = useHeygenTwins();
  const notConnected = twins.isError;

  const pick = async (f: File | null) => {
    setProblem(null);
    setFile(null);
    setSeconds(null);
    setPx(null);
    if (!f) return;
    if (!TWIN_TYPES.includes(f.type)) return setProblem(t('webStudioTwin.badType'));
    if (f.size > MAX_BYTES) return setProblem(t('webStudioTwin.tooBig'));
    const { s, px: size, long } = await videoInfo(f);
    if (s != null && s < TWIN_MIN_SECONDS) return setProblem(t('webStudioTwin.tooShort', { n: Math.round(s) }));
    if (s != null && s > TWIN_MAX_SECONDS + 5) return setProblem(t('webStudioPhotoAvatar.twin.tooLong', { n: Math.round(s) }));
    if (long != null && size != null && long < TWIN_MIN_LONG_PX) {
      return setProblem(t('webStudioPhotoAvatar.twin.tooLowRes', { res: size }));
    }
    setFile(f);
    setSeconds(s);
    setPx(size);
  };

  const create = useMutation({
    mutationFn: async () => {
      if (!name.trim()) throw new Error(t('webStudioTwin.needName'));
      if (!file) throw new Error(t('webStudioTwin.needVideo'));
      if (!consentRec) throw new Error(t('webStudioTrust.consent.needSave'));
      if (!consent) throw new Error(t('webStudioTwin.needConsent'));
      const link = await api.post<{ key: string; uploadUrl: string | null }>('heygen-videos/twins/upload-link', {
        contentType: file.type,
        sizeBytes: file.size,
      });
      setProgress(0.01);
      let sent = false;
      if (link.uploadUrl) {
        try {
          await putFile(link.uploadUrl, file, setProgress);
          sent = true;
        } catch {
          /* the bucket refused the browser: send it through the API instead */
        }
      }
      if (!sent) {
        if (file.size > API_UPLOAD_MAX_BYTES) throw new Error(t('webStudioTwin.uploadFailed'));
        try {
          await api.put(`heygen-videos/twins/upload?key=${encodeURIComponent(link.key)}`, file, {
            headers: { 'Content-Type': 'application/octet-stream' },
            timeout: 20 * 60_000,
            onUploadProgress: (e: { loaded: number; total?: number }) => e.total && setProgress(e.loaded / e.total),
          });
        } catch {
          throw new Error(t('webStudioTwin.uploadFailed'));
        }
      }
      return api.post<HeygenTwin>('heygen-videos/twins', {
        name: name.trim(),
        key: link.key,
        consent: true,
        consentId: consentRec.id,
      });
    },
    onSuccess: (twin) => {
      setMade(twin);
      setProgress(0);
      void queryClient.invalidateQueries({ queryKey: HEYGEN_TWINS_KEY });
    },
    onError: (e) => {
      setProgress(0);
      setProblem(e instanceof Error && e.message ? e.message : readableApiErrorMessage(e));
    },
  });

  if (made) {
    return (
      <Stack gap="sm">
        <Alert color="success" title={t('webStudioTwin.madeTitle')}>
          <Text size="sm">{t('webStudioTwin.madeBody')}</Text>
        </Alert>
        {made.consentUrl ? (
          <Stack gap={6}>
            <Text size="sm" fw={600}>{t('webStudioTwin.consentStep')}</Text>
            <Group gap="xs" wrap="wrap">
              <Button component="a" href={made.consentUrl} target="_blank" rel="noopener noreferrer" rightSection={<IconExternalLink size={14} />}>
                {t('webStudioTwin.openConsent')}
              </Button>
              <CopyButton value={made.consentUrl}>
                {({ copied, copy }) => (
                  <Button variant="default" onClick={copy} leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}>
                    {copied ? t('webStudioTwin.copied') : t('webStudioTwin.copyConsent')}
                  </Button>
                )}
              </CopyButton>
            </Group>
            <Text size="xs" c="dimmed">{t('webStudioTwin.consentHelp')}</Text>
          </Stack>
        ) : (
          <Text size="sm">{t('webStudioTwin.consentInHeygen')}</Text>
        )}
        <Group justify="flex-end">
          <Button onClick={onClose}>{t('webStudioTwin.done')}</Button>
        </Group>
      </Stack>
    );
  }

  const madeList = (twins.data?.twins ?? []).slice(0, 6);

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webStudioTwin.intro')}</Text>
      {notConnected && (
        <Alert color="warning" p="xs">
          <Text size="sm">
            {readableApiErrorMessage(twins.error)}{' '}
            <Anchor component={Link} href="/dashboard/settings/organization/connected-apps" size="sm">
              {t('webStudioTwin.openConnectedApps')}
            </Anchor>
          </Text>
        </Alert>
      )}
      <TextInput
        label={t('webStudioVoice.list.nameLabel')}
        placeholder={t('webVideoAvatar.save.namePlaceholder')}
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.currentTarget.value)}
      />
      <AvatarUploadGuide type="twin" />
      <Stack gap={6}>
        <FileButton accept={TWIN_TYPES.join(',')} onChange={(f) => void pick(f)}>
          {(p) => (
            <Button {...p} variant="default" leftSection={<IconVideo size={16} />} disabled={create.isPending}>
              {file ? file.name : t('webStudioTwin.pickVideo')}
            </Button>
          )}
        </FileButton>
        {file && seconds != null && (
          <Text size="xs" c="dimmed">{t('webStudioTwin.videoLength', { n: Math.round(seconds) })}</Text>
        )}
        {file && px != null && px < TWIN_GOOD_PX && (
          <Text size="xs" c="warning">{t('webStudioTwin.check.lowRes', { res: px })}</Text>
        )}
        {file && seconds != null && seconds < TWIN_GOOD_SECONDS && (
          <Text size="xs" c="warning">{t('webStudioTwin.check.short')}</Text>
        )}
        {file && px != null && px >= TWIN_GOOD_PX && (seconds == null || seconds >= TWIN_GOOD_SECONDS) && (
          <Text size="xs" c="success">{t('webStudioTwin.check.good', { res: px })}</Text>
        )}
      </Stack>
      <ConsentRecorder subjectKind="twin" value={consentRec} onSaved={setConsentRec} />
      <Checkbox
        checked={consent}
        onChange={(e) => setConsent(e.currentTarget.checked)}
        label={t('webVideoAvatar.save.consent')}
      />
      {progress > 0 && (
        <Stack gap={4}>
          <Progress value={Math.round(progress * 100)} animated />
          <Text size="xs" c="dimmed">{t('webStudioTwin.uploading', { pct: Math.round(progress * 100) })}</Text>
        </Stack>
      )}
      {problem && (
        <Alert color="danger" p="xs">
          <Text size="sm">{problem}</Text>
        </Alert>
      )}
      <Text size="xs" c="dimmed">{t('webStudioTwin.costNote')}</Text>
      <TwinStatusRows twins={madeList} />
      <Group justify="flex-end" gap="xs">
        <Button variant="default" disabled={create.isPending} onClick={onClose}>
          {t('webStudio.action.cancel')}
        </Button>
        <Button loading={create.isPending} disabled={notConnected} onClick={() => create.mutate()}>
          {t('webStudioTwin.submit')}
        </Button>
      </Group>
    </Stack>
  );
}
