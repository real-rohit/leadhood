'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Card, FileButton, Group, Stack, Text, TextInput, Textarea, ThemeIcon } from '@mantine/core';
import { IconCheck, IconMicrophone, IconPaperclip, IconPlayerStop } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { videoStudioService, type StudioConsent } from '@/services/video-studio.service';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_RECORD_MS = 60_000;

/**
 * FR-29: records the consent of the real person shown in an avatar / digital twin before it is
 * made: their name, the purpose, and a photo of the signed form, a PDF, a video or a voice note
 * (recorded here with the microphone). Calls `onSaved` with the consent record; the avatar is then
 * created with its id (the server refuses a photo / 3D avatar or twin without one).
 */
export function ConsentRecorder({
  subjectKind,
  value,
  onSaved,
  defaultName,
}: {
  subjectKind: 'avatar' | 'twin';
  /** The saved record (shown as done, with "Change"). */
  value: StudioConsent | null;
  onSaved: (consent: StudioConsent | null) => void;
  defaultName?: string;
}) {
  const { t } = useT();
  const [personName, setPersonName] = useState(defaultName ?? '');
  const [purpose, setPurpose] = useState('');
  const [file, setFile] = useState<Blob | null>(null);
  const [fileLabel, setFileLabel] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (stopTimer.current) clearTimeout(stopTimer.current);
      recorder.current?.stream.getTracks().forEach((tr) => tr.stop());
    },
    [],
  );

  const startRecording = async () => {
    setProblem(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(chunks.current, { type: rec.mimeType || 'audio/webm' });
        const sec = Math.max(1, Math.round((Date.now() - startedAt.current) / 1000));
        setFile(blob);
        setFileLabel(t('webStudioTrust.consent.voiceNote', { sec }));
        setRecording(false);
      };
      recorder.current = rec;
      startedAt.current = Date.now();
      rec.start();
      setRecording(true);
      stopTimer.current = setTimeout(() => rec.state === 'recording' && rec.stop(), MAX_RECORD_MS);
    } catch {
      setProblem(t('webStudioTrust.consent.micDenied'));
    }
  };
  const stopRecording = () => {
    if (stopTimer.current) clearTimeout(stopTimer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  const save = useMutation({
    mutationFn: async () => {
      const created = await videoStudioService.createConsent({
        personName: personName.trim(),
        purpose: purpose.trim(),
        subjectKind,
      });
      const mime = (file as Blob).type.split(';')[0] || 'application/octet-stream';
      return videoStudioService.uploadConsentFile(created.id, file as Blob, mime);
    },
    onSuccess: (c) => onSaved(c),
    onError: (e: Error) => setProblem(e.message || t('webStudioTrust.consent.failed')),
  });

  if (value) {
    return (
      <Card withBorder radius="md" p="xs" data-testid="studio-consent-saved">
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Group gap="xs" wrap="nowrap">
            <ThemeIcon color="success" radius="xl" size={22}>
              <IconCheck size={14} />
            </ThemeIcon>
            <Text size="sm">{t('webStudioTrust.consent.saved', { name: value.personName })}</Text>
          </Group>
          <Button size="compact-sm" variant="subtle" onClick={() => onSaved(null)}>
            {t('webStudioTrust.consent.change')}
          </Button>
        </Group>
      </Card>
    );
  }

  const submit = () => {
    if (personName.trim().length < 2 || purpose.trim().length < 3) return setProblem(t('webStudioTrust.consent.needName'));
    if (!file) return setProblem(t('webStudioTrust.consent.needFile'));
    setProblem(null);
    save.mutate();
  };

  return (
    <Card withBorder radius="md" p="sm" data-testid="studio-consent-recorder">
      <Stack gap="xs">
        <Text fw={600} size="sm">{t('webStudioTrust.consent.title')}</Text>
        <Text size="xs" c="dimmed">{t('webStudioTrust.consent.help')}</Text>
        <TextInput
          size="sm"
          label={t('webStudioTrust.consent.personName')}
          value={personName}
          maxLength={120}
          onChange={(e) => setPersonName(e.currentTarget.value)}
        />
        <Textarea
          size="sm"
          label={t('webStudioTrust.consent.purpose')}
          placeholder={t('webStudioTrust.consent.purposePlaceholder')}
          value={purpose}
          maxLength={500}
          autosize
          minRows={1}
          onChange={(e) => setPurpose(e.currentTarget.value)}
        />
        <Group gap="xs" wrap="wrap">
          <FileButton
            accept="image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/webm,video/quicktime,audio/*"
            onChange={(f) => {
              if (!f) return;
              if (f.size > MAX_BYTES) return setProblem(t('webStudioTrust.consent.needFile'));
              setFile(f);
              setFileLabel(t('webStudioTrust.consent.fileChosen', { name: f.name }));
              setProblem(null);
            }}
          >
            {(p) => (
              <Button {...p} size="xs" variant="default" leftSection={<IconPaperclip size={14} />} disabled={recording}>
                {t('webStudioTrust.consent.pickFile')}
              </Button>
            )}
          </FileButton>
          {recording ? (
            <Button size="xs" color="danger" variant="light" leftSection={<IconPlayerStop size={14} />} onClick={stopRecording}>
              {t('webStudioTrust.consent.stop')}
            </Button>
          ) : (
            <Button size="xs" variant="default" leftSection={<IconMicrophone size={14} />} onClick={startRecording}>
              {t('webStudioTrust.consent.record')}
            </Button>
          )}
        </Group>
        {recording && (
          <Text size="xs" c="warning">
            {t('webStudioTrust.consent.recordingSay', { name: personName.trim() || '…', purpose: purpose.trim() || '…' })}
          </Text>
        )}
        {fileLabel && !recording && <Text size="xs" c="dimmed">{fileLabel}</Text>}
        {problem && (
          <Alert color="warning" p="xs">
            <Text size="sm">{problem}</Text>
          </Alert>
        )}
        <Group justify="flex-end">
          <Button size="xs" loading={save.isPending} disabled={recording} onClick={submit} data-testid="studio-consent-save">
            {t('webStudioTrust.consent.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
