'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  FileButton,
  Group,
  Modal,
  Progress,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowRight, IconDownload, IconPlayerPlay, IconTrash, IconUpload } from '@tabler/icons-react';
import { fileName, saveFile } from '../process/VideoActions';
import { useT } from '@/i18n/app';
import {
  STUDIO_MAX_TAKES,
  STUDIO_MAX_TAKE_BYTES,
  STUDIO_MAX_TAKE_SECONDS,
  videoStudioService,
  type StudioConfig,
  type StudioProjectDetail,
  type StudioRecordingChecks,
  type StudioTake,
  type StudioTakeStatus,
} from '@/services/video-studio.service';
import {
  StudioUploadError,
  resumeTake,
  uploadTake,
  type StudioUploadProgress,
  type StudioUploadSession,
} from '@/utils/studio-upload';
import { StudioRecorderPort, type StudioRecorderTake } from './component-ports';

const MAX_MB = Math.round(STUDIO_MAX_TAKE_BYTES / (1024 * 1024));

const STATUS_COLOR: Record<StudioTakeStatus, string> = {
  uploading: 'gray',
  uploaded: 'primary',
  transcribing: 'primary',
  ready: 'success',
  failed: 'danger',
};

/** One upload the step is running or that stopped part-way (the file stays in memory as a `Blob` handle only). */
interface ActiveUpload {
  name: string;
  blob: Blob;
  mimeType: string;
  checks: StudioRecordingChecks;
  fraction: number;
  retrying: boolean;
  error: string | null;
  session: StudioUploadSession | null;
}

/**
 * Record step: the script as teleprompter lines, the recorder (or its upload stand-in), the takes
 * recorded so far (play, delete) and "Upload a file instead". Takes go up in parts and can be
 * continued after a dropped connection.
 */
export function RecordStep({
  detail,
  config,
  onChanged,
  onContinue,
  command,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  /** Reload the project (takes changed). */
  onChanged: () => void;
  /** Open the next step (AI edit). */
  onContinue?: () => void;
  /**
   * A button outside the step ("Record now" / "Upload a video" on the No take yet card): `n` goes
   * up on every press. Record starts a take in the recorder; upload opens the file picker.
   */
  command?: { kind: 'record' | 'upload'; n: number } | null;
}) {
  const { t } = useT();
  const { project, takes } = detail;
  const script = project.script;

  const maxTakes = Math.max(
    1,
    Math.min(STUDIO_MAX_TAKES, Number(project.settings.maxTakes ?? config.settings.maxTakes) || STUDIO_MAX_TAKES),
  );
  const teleprompter = useMemo(
    () => ({ ...config.settings.teleprompter, ...(project.settings.teleprompter ?? {}) }),
    [config.settings.teleprompter, project.settings.teleprompter],
  );
  const recorderScript = useMemo(
    () => ({
      lines: (script?.lines ?? []).map((line) => ({ id: line.id, text: line.text })),
      title: script?.title,
      language: script?.language,
    }),
    [script],
  );

  const [upload, setUpload] = useState<ActiveUpload | null>(null);
  const [playing, setPlaying] = useState<{ takeId: string; url: string } | null>(null);
  const [loadingPlay, setLoadingPlay] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<StudioTake | null>(null);
  const [deleting, setDeleting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Leaving the step stops the transfer; the parts already sent stay on the server for a day.
      abortRef.current?.abort();
    };
  }, []);

  // "Record now" from outside: the signal belongs to the recorder that was showing when it was
  // pressed, so the fresh recorder after a round of takes does not start again by itself.
  const [startAt, setStartAt] = useState<{ n: number; takes: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastCommand = useRef(0);
  useEffect(() => {
    if (!command || command.n === lastCommand.current) return;
    lastCommand.current = command.n;
    if (command.kind === 'upload') fileRef.current?.click();
    else setStartAt({ n: command.n, takes: takes.length });
  }, [command, takes.length]);
  const startSignal = startAt && startAt.takes === takes.length ? startAt.n : 0;

  const uploading = !!upload && !upload.error;
  const takesLeft = Math.max(0, maxTakes - takes.length);
  const canAdd = takesLeft > 0 && !uploading;

  /** Runs a new upload or continues a stopped one; resolves when the server holds the file. */
  const run = useCallback(
    async (
      job: Pick<ActiveUpload, 'name' | 'blob' | 'mimeType' | 'checks'>,
      session: StudioUploadSession | null,
      onFraction?: (fraction: number) => void,
    ): Promise<void> => {
      const controller = new AbortController();
      abortRef.current = controller;
      let live = session;
      const base: ActiveUpload = { ...job, fraction: 0, retrying: false, error: null, session };
      setUpload(base);
      const onProgress = (p: StudioUploadProgress) => {
        onFraction?.(p.fraction);
        if (mounted.current) setUpload((u) => (u ? { ...u, fraction: p.fraction, retrying: p.retrying } : u));
      };
      const options = {
        signal: controller.signal,
        onSession: (s: StudioUploadSession) => {
          live = s;
        },
      };
      try {
        if (session) await resumeTake(session, job.blob, onProgress, options);
        else await uploadTake(project.id, job.blob, job.mimeType, job.checks, onProgress, options);
        if (!mounted.current) return;
        setUpload(null);
        notifications.show({ color: 'success', message: t('webStudioSteps.record.uploaded') });
        onChanged();
      } catch (err) {
        const e = err as StudioUploadError;
        if (mounted.current && !e.aborted) {
          // Keep the session only when the server can still take the rest.
          const resumable = e instanceof StudioUploadError ? e.session : live;
          setUpload({ ...base, error: e.message || 'The upload failed.', session: resumable });
          // A take row may exist now (status "uploading"), so the list is refreshed either way.
          onChanged();
        } else if (e.aborted) {
          // Cancelled, or the step was left: the file handle is gone, so the half-sent take is
          // removed (with its parts) instead of counting toward the take limit.
          if (mounted.current) setUpload(null);
          const takeId = (e.session ?? live)?.take.id;
          if (takeId) {
            videoStudioService
              .deleteTake(takeId)
              .catch(() => undefined)
              .then(() => {
                if (mounted.current) onChanged();
              });
          }
        }
        throw err;
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [onChanged, project.id, t],
  );

  const pickFile = (file: File | null) => {
    if (!file) return;
    const looksVideo = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name);
    if (!looksVideo) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.notVideo') });
      return;
    }
    if (file.size <= 0) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.emptyFile') });
      return;
    }
    if (file.size > STUDIO_MAX_TAKE_BYTES) {
      notifications.show({ color: 'danger', message: t('webStudioSteps.record.tooLarge', { mb: MAX_MB }) });
      return;
    }
    run({ name: file.name, blob: file, mimeType: file.type, checks: {} }, null).catch(() => undefined);
  };

  /** Handed to the recorder: one take up, progress as 0..1. */
  const uploadFromRecorder = useCallback(
    (take: StudioRecorderTake, onProgress: (fraction: number) => void) =>
      run(
        {
          name: (take.blob as File).name || t('webStudioSteps.record.take', { n: takes.length + 1 }),
          blob: take.blob,
          mimeType: take.mimeType,
          checks: take.checks ?? {},
        },
        null,
        onProgress,
      ),
    [run, t, takes.length],
  );

  /**
   * "Use these takes" in the recorder (every kept take is uploaded): reload and go on to the AI
   * edit, where the person starts the edit. Before, the step stayed on the recorder with no way
   * forward (the on-camera Record step had no Continue), so the takes were never processed.
   */
  const takesSent = useCallback(() => {
    onChanged();
    onContinue?.();
  }, [onChanged, onContinue]);

  const resume = () => {
    if (!upload) return;
    run(upload, upload.session).catch(() => undefined);
  };

  const discard = async () => {
    const takeId = upload?.session?.take.id;
    setUpload(null);
    if (!takeId) return;
    // Removes the half-sent take and its parts so it does not count toward the take limit.
    try {
      await videoStudioService.deleteTake(takeId);
    } catch {
      // Already gone or expired: nothing to clean up.
    }
    onChanged();
  };

  const togglePlay = async (take: StudioTake) => {
    if (playing?.takeId === take.id) {
      setPlaying(null);
      return;
    }
    setLoadingPlay(take.id);
    try {
      const url = await videoStudioService.takeUrl(take.id);
      if (mounted.current) setPlaying({ takeId: take.id, url });
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    } finally {
      if (mounted.current) setLoadingPlay(null);
    }
  };

  // Save a recorded take to the device (the raw recording, before any AI edit).
  const [saving, setSaving] = useState<string | null>(null);
  const download = async (take: StudioTake) => {
    setSaving(take.id);
    try {
      const url = await videoStudioService.takeUrl(take.id);
      await saveFile(url, fileName(`${detail.project.title || 'video'} take ${take.takeNumber}`));
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    } finally {
      if (mounted.current) setSaving(null);
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await videoStudioService.deleteTake(toDelete.id);
      if (playing?.takeId === toDelete.id) setPlaying(null);
      if (upload?.session?.take.id === toDelete.id) setUpload(null);
      notifications.show({ color: 'success', message: t('webStudioSteps.record.deleted') });
      setToDelete(null);
      onChanged();
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error).message });
    } finally {
      setDeleting(false);
    }
  };

  if (!script || project.status === 'draft') {
    return <Alert color="primary">{t('webStudioSteps.record.noScript')}</Alert>;
  }

  const finishedTakes = takes.filter((take) => take.status !== 'uploading' && take.status !== 'failed');

  return (
    <Stack gap="md">
      <div>
        <Title order={4}>{t('webStudioSteps.record.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webStudioSteps.record.intro', { max: maxTakes })}
        </Text>
      </div>

      {takesLeft > 0 ? (
        <StudioRecorderPort
          // A fresh recorder after each round of takes (it locks once its takes are sent).
          key={takes.length}
          projectId={project.id}
          script={recorderScript}
          maxTakes={takesLeft}
          settings={{ teleprompter }}
          onTakesReady={takesSent}
          uploadTake={uploadFromRecorder}
          startSignal={startSignal}
          portrait={project.aspect === '9:16'}
        />
      ) : (
        <Alert color="primary">{t('webStudioSteps.record.maxReached', { max: maxTakes })}</Alert>
      )}

      {upload && (
        <Card withBorder padding="sm">
          <Stack gap="xs">
            {upload.error ? (
              <>
                <Text size="sm" c="danger">
                  {t('webStudioSteps.record.uploadFailed', { error: upload.error })}
                </Text>
                <Group gap="xs">
                  <Button size="xs" onClick={resume}>
                    {upload.session ? t('webStudioSteps.record.uploadResume') : t('webStudioSteps.tryAgain')}
                  </Button>
                  <Button size="xs" variant="default" onClick={discard}>
                    {t('webStudioSteps.record.uploadDiscard')}
                  </Button>
                </Group>
              </>
            ) : (
              <>
                <Text size="sm">
                  {upload.retrying
                    ? t('webStudioSteps.record.uploadRetrying')
                    : t('webStudioSteps.record.uploading', {
                        name: upload.name,
                        pct: Math.floor(upload.fraction * 100),
                      })}
                </Text>
                <Progress value={upload.fraction * 100} animated={upload.retrying} />
                <Group>
                  <Button size="xs" variant="default" onClick={() => abortRef.current?.abort()}>
                    {t('webStudioSteps.cancel')}
                  </Button>
                </Group>
              </>
            )}
          </Stack>
        </Card>
      )}

      <input
        ref={fileRef}
        type="file"
        hidden
        accept="video/*,.mp4,.mov,.m4v,.webm,.mkv"
        onChange={(e) => {
          if (canAdd) pickFile(e.currentTarget.files?.[0] ?? null);
          e.currentTarget.value = '';
        }}
        data-testid="studio-record-file"
      />
      <Group gap="xs" align="center">
        <FileButton onChange={pickFile} accept="video/*,.mp4,.mov,.m4v,.webm,.mkv" disabled={!canAdd}>
          {(props) => (
            <Button {...props} variant="default" size="xs" leftSection={<IconUpload size={14} />} disabled={!canAdd}>
              {t('webStudioSteps.record.uploadInstead')}
            </Button>
          )}
        </FileButton>
        <Text size="xs" c="dimmed">
          {t('webStudioSteps.record.uploadHint', { mb: MAX_MB, min: Math.round(STUDIO_MAX_TAKE_SECONDS / 60) })}
        </Text>
      </Group>

      <Card withBorder padding="sm">
        <Stack gap="xs">
          <Text fw={600} size="sm">
            {t('webStudioSteps.record.takesTitle', { count: takes.length, max: maxTakes })}
          </Text>
          {takes.length === 0 && (
            <Text size="sm" c="dimmed">
              {t('webStudioSteps.record.noTakes')}
            </Text>
          )}
          {takes.map((take) => {
            const seconds = Math.round(Number(take.durationSec) || 0);
            const isPlaying = playing?.takeId === take.id;
            const canPlay = take.status !== 'uploading' && take.status !== 'failed';
            return (
              <Stack key={take.id} gap={6}>
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Group gap="xs">
                    <Text size="sm" fw={500}>
                      {t('webStudioSteps.record.take', { n: take.takeNumber })}
                    </Text>
                    <Badge size="sm" variant="light" color={STATUS_COLOR[take.status] ?? 'gray'}>
                      {t(`webStudioSteps.record.status.${take.status}`)}
                    </Badge>
                    {seconds > 0 && (
                      <Text size="xs" c="dimmed">
                        {t('webStudioSteps.record.seconds', { n: seconds })}
                      </Text>
                    )}
                    {take.sizeBytes ? (
                      <Text size="xs" c="dimmed">
                        {(take.sizeBytes / (1024 * 1024)).toFixed(1)} MB
                      </Text>
                    ) : null}
                    {take.score && (
                      <Badge size="sm" variant="outline">
                        {t('webStudioSteps.record.score', { n: Math.round(take.score.overall) })}
                      </Badge>
                    )}
                  </Group>
                  <Group gap="xs">
                    <Button
                      size="compact-xs"
                      variant="light"
                      leftSection={<IconPlayerPlay size={12} />}
                      disabled={!canPlay}
                      loading={loadingPlay === take.id}
                      onClick={() => togglePlay(take)}
                    >
                      {isPlaying ? t('webStudioSteps.record.hide') : t('webStudioSteps.record.play')}
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      leftSection={<IconDownload size={12} />}
                      disabled={!canPlay}
                      loading={saving === take.id}
                      onClick={() => void download(take)}
                      data-testid="studio-take-download"
                    >
                      {t('webStudioProcess.download')}
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="danger"
                      leftSection={<IconTrash size={12} />}
                      // The take being sent right now is stopped with Cancel, not deleted under the upload.
                      disabled={uploading && upload?.session?.take.id === take.id}
                      onClick={() => setToDelete(take)}
                    >
                      {t('webStudioSteps.record.delete')}
                    </Button>
                  </Group>
                </Group>
                {take.error && (
                  <Text size="xs" c="danger">
                    {take.error}
                  </Text>
                )}
                {isPlaying && (
                  <video
                    src={playing.url}
                    controls
                    autoPlay
                    playsInline
                    // A signed link that ran out: close the player so Play fetches a fresh one.
                    onError={() => setPlaying(null)}
                    style={{ width: '100%', maxWidth: 360, maxHeight: 480, borderRadius: 8 }}
                  />
                )}
              </Stack>
            );
          })}
        </Stack>
      </Card>

      <Card withBorder padding="sm">
        <Stack gap={6}>
          <Text fw={600} size="sm">
            {t('webStudioSteps.record.scriptTitle')}
          </Text>
          {script.lines.map((line, i) => (
            <Group key={line.id} gap="xs" align="flex-start" wrap="nowrap">
              <Text size="sm" c="dimmed" w={20} ta="right">
                {i + 1}
              </Text>
              <Text size="sm" style={{ flex: 1 }}>
                {line.text}
              </Text>
            </Group>
          ))}
        </Stack>
      </Card>

      {onContinue && (
        <Group justify="flex-end">
          <Button
            rightSection={<IconArrowRight size={16} />}
            disabled={finishedTakes.length === 0 || uploading}
            onClick={onContinue}
          >
            {t('webStudioSteps.record.continue')}
          </Button>
        </Group>
      )}

      <Modal
        opened={!!toDelete}
        onClose={() => (deleting ? undefined : setToDelete(null))}
        title={t('webStudioSteps.record.deleteConfirmTitle')}
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">{t('webStudioSteps.record.deleteConfirmBody', { n: toDelete?.takeNumber ?? '' })}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setToDelete(null)} disabled={deleting}>
              {t('webStudioSteps.cancel')}
            </Button>
            <Button color="danger" onClick={confirmDelete} loading={deleting}>
              {t('webStudioSteps.record.delete')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
