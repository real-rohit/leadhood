'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, Group, Image, Modal, Stack, Text, TextInput } from '@mantine/core';
import { IconCamera, IconPhotoUp, IconSend, IconX } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { compressImageFile, fileToBase64 } from '@/utils/file';

export type CameraRequest = {
  purpose: 'form' | 'photo';
  formId?: string | null;
  formName?: string | null;
  hint: string;
};

/**
 * Take a photo (phone camera), upload or paste one, compress it and hand it
 * to the agent with a short note (ChatRequest.image).
 */
export function CameraModal({
  request,
  opened,
  onClose,
  onSend,
  busy = false,
}: {
  request: CameraRequest | null;
  opened: boolean;
  onClose: () => void;
  /** false = not taken (the agent is busy): the sheet stays open with the photo. */
  onSend: (image: { base64: string; mimeType: string; previewUrl: string }, text: string) => Promise<boolean> | boolean;
  /** The agent is still answering: Send waits. */
  busy?: boolean;
}) {
  const { t } = useT();
  const cameraRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState(false);

  const defaultText =
    request?.purpose === 'form'
      ? request.formName
        ? t('webAgent.camera.textForm', { form: request.formName })
        : t('webAgent.camera.textFormAny')
      : t('webAgent.camera.textPhoto');

  useEffect(() => {
    if (!opened) return;
    setFile(null);
    setPreview(null);
    setText(defaultText);
    setSending(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, request?.formId, request?.purpose]);

  // Free a preview that was dropped; one sent to the thread stays alive there.
  const handedOff = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (preview && handedOff.current !== preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const take = async (picked: File | null | undefined) => {
    if (!picked) return;
    if (!picked.type.startsWith('image/')) {
      notifications.show({ color: 'warning', message: t('webAgent.camera.notImage') });
      return;
    }
    const small = await compressImageFile(picked, 1600, 0.8);
    setFile(small);
    setPreview(URL.createObjectURL(small));
  };

  // Paste a screenshot / copied photo while the sheet is open.
  useEffect(() => {
    if (!opened) return;
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'));
      const f = item?.getAsFile();
      if (f) {
        e.preventDefault();
        void take(f);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const send = async () => {
    if (!file || !preview) return;
    if (busy) {
      notifications.show({ color: 'warning', message: t('webAgent.camera.busy') });
      return;
    }
    setSending(true);
    try {
      const base64 = await fileToBase64(file);
      const taken = await onSend(
        { base64, mimeType: file.type || 'image/jpeg', previewUrl: preview },
        text.trim() || defaultText,
      );
      if (!taken) {
        // Keep the sheet, the photo and the note so nothing is lost.
        notifications.show({ color: 'warning', message: t('webAgent.camera.busy') });
        return;
      }
      handedOff.current = preview; // the thread owns the preview URL now
      setFile(null);
      setPreview(null);
      onClose();
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      centered
      radius="lg"
      size="md"
      title={request?.purpose === 'form' ? t('webAgent.camera.titleForm') : t('webAgent.camera.titlePhoto')}
    >
      <Stack gap="md">
        {request?.hint ? (
          <Text size="sm" c="dimmed">
            {request.hint}
          </Text>
        ) : null}

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          onChange={(e) => {
            void take(e.currentTarget.files?.[0]);
            e.currentTarget.value = '';
          }}
        />
        <input
          ref={uploadRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void take(e.currentTarget.files?.[0]);
            e.currentTarget.value = '';
          }}
        />

        {preview ? (
          <div style={{ position: 'relative' }} className="vq-rise">
            <Image src={preview} alt="" radius="md" mah={360} fit="contain" />
            <Button
              size="compact-xs"
              variant="white"
              color="neutral"
              leftSection={<IconX size={12} />}
              style={{ position: 'absolute', top: 8, right: 8 }}
              onClick={() => {
                setFile(null);
                setPreview(null);
              }}
            >
              {t('webAgent.camera.retake')}
            </Button>
          </div>
        ) : (
          <div
            className={over ? 'vq-drop is-over' : 'vq-drop'}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              void take(e.dataTransfer.files?.[0]);
            }}
          >
            <Stack gap="sm" align="center">
              <Group gap="sm" justify="center">
                <Button size="md" radius="xl" leftSection={<IconCamera size={18} />} onClick={() => cameraRef.current?.click()}>
                  {t('webAgent.camera.take')}
                </Button>
                <Button
                  size="md"
                  radius="xl"
                  variant="light"
                  leftSection={<IconPhotoUp size={18} />}
                  onClick={() => uploadRef.current?.click()}
                >
                  {t('webAgent.camera.upload')}
                </Button>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webAgent.camera.dropOrPaste')}
              </Text>
            </Stack>
          </div>
        )}

        <TextInput
          label={t('webAgent.camera.noteLabel')}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
        />

        <Group justify="flex-end">
          <Button variant="default" onClick={onClose} disabled={sending}>
            {t('app.cancel')}
          </Button>
          <Button leftSection={<IconSend size={16} />} disabled={!file || busy} loading={sending} onClick={() => void send()}>
            {t('webAgent.camera.send')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
