'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, FileButton, Group, Progress, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMicrophone, IconPlayerStop, IconTrash, IconUpload } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { askConfirm } from '@/components/common/ConfirmHost';
import { videoStudioService } from '@/services/video-studio.service';

/** File types the server takes for a recording (same as a voice sample). */
const ACCEPT = 'audio/mpeg,audio/mp4,audio/m4a,audio/x-m4a,audio/wav,audio/x-wav,audio/webm,audio/ogg,.mp3,.m4a,.wav,.webm,.ogg';
const MAX_BYTES = 25 * 1024 * 1024;

/** The server's name for a file's type (a phone's .m4a often comes without one). */
function mimeOf(file: Blob & { name?: string }): string {
  const t = (file.type || '').split(';')[0].trim().toLowerCase();
  if (t) return t === 'audio/mp3' ? 'audio/mpeg' : t;
  const ext = (file.name || '').split('.').pop()?.toLowerCase();
  return ext === 'm4a' ? 'audio/mp4' : ext === 'wav' ? 'audio/wav' : ext === 'webm' ? 'audio/webm' : ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg';
}

/**
 * "The AI voice says it wrong": the person uploads (or records) the script in their own voice. From
 * then on Listen, the 5/10 s test and the full clip use it, and the avatar lip-syncs to it. One
 * click goes back to the AI voice.
 */
export function OwnVoiceCard({ projectId, onChanged }: { projectId: string; onChanged?: () => void }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const key = ['video-studio', 'own-voice', projectId];
  const own = useQuery({ queryKey: key, queryFn: () => videoStudioService.getOwnVoice(projectId), retry: false, staleTime: 30_000 });
  const current = own.data?.ownVoice ?? null;
  const [progress, setProgress] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const [secs, setSecs] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
      recRef.current?.stream.getTracks().forEach((tr) => tr.stop());
    },
    [],
  );

  const done = () => {
    void queryClient.invalidateQueries({ queryKey: key });
    onChanged?.();
  };
  const upload = useMutation({
    mutationFn: (file: Blob & { name?: string }) => {
      if (file.size > MAX_BYTES) throw new Error(t('webStudioWizard.own.tooBig'));
      setProgress(0);
      return videoStudioService.uploadOwnVoice(projectId, file, mimeOf(file), setProgress);
    },
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webStudioWizard.own.saved') });
      done();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
    onSettled: () => setProgress(null),
  });
  const remove = useMutation({
    mutationFn: () => videoStudioService.removeOwnVoice(projectId),
    onSuccess: done,
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        if (timer.current) clearInterval(timer.current);
        setRecording(false);
        const blob = new Blob(parts, { type: (rec.mimeType || type || 'audio/webm').split(';')[0] });
        if (blob.size) upload.mutate(blob);
      };
      recRef.current = rec;
      rec.start();
      setSecs(0);
      setRecording(true);
      timer.current = setInterval(() => setSecs((s) => s + 1), 1000);
    } catch {
      notifications.show({ color: 'danger', message: t('webStudioWizard.own.micBlocked') });
    }
  };

  return (
    <Card withBorder padding="sm" data-testid="studio-own-voice">
      <Stack gap="xs">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Text size="sm" fw={600}>{t('webStudioWizard.own.title')}</Text>
          {current && <Badge color="success" variant="light">{t('webStudioWizard.own.inUse')}</Badge>}
        </Group>
        <Text size="xs" c="dimmed">{current ? t('webStudioWizard.own.usingHelp') : t('webStudioWizard.own.help')}</Text>
        {current?.url && <audio key={current.url} src={current.url} controls style={{ width: '100%' }} />}
        {progress !== null && <Progress value={Math.round(progress * 100)} size="sm" animated />}
        <Group gap="xs" wrap="wrap">
          <FileButton onChange={(f) => f && upload.mutate(f)} accept={ACCEPT}>
            {(props) => (
              <Button {...props} size="compact-sm" variant={current ? 'default' : 'light'} leftSection={<IconUpload size={14} />} loading={upload.isPending && !recording} disabled={recording}>
                {current ? t('webStudioWizard.own.replace') : t('webStudioWizard.own.upload')}
              </Button>
            )}
          </FileButton>
          {recording ? (
            <Button size="compact-sm" color="danger" leftSection={<IconPlayerStop size={14} />} onClick={() => recRef.current?.stop()}>
              {t('webStudioWizard.own.stop', { n: secs })}
            </Button>
          ) : (
            <Button size="compact-sm" variant="default" leftSection={<IconMicrophone size={14} />} disabled={upload.isPending} onClick={() => void startRecording()}>
              {t('webStudioWizard.own.record')}
            </Button>
          )}
          {current && (
            <Button
              size="compact-sm"
              variant="subtle"
              color="neutral"
              leftSection={<IconTrash size={14} />}
              loading={remove.isPending}
              onClick={async () => {
                if (await askConfirm(t('webStudioWizard.own.removeAsk'))) remove.mutate();
              }}
            >
              {t('webStudioWizard.own.useAi')}
            </Button>
          )}
        </Group>
      </Stack>
    </Card>
  );
}
