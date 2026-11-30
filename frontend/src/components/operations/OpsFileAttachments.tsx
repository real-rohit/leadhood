'use client';

import { ActionIcon, Button, FileButton, Group, Stack, Text } from '@mantine/core';
import { IconPaperclip, IconTrash, IconFile } from '@tabler/icons-react';
import { createContext, useContext, useState } from 'react';
import { OperationsService } from '@/services/operations.service';
import { compressImageFile, fileToBase64 } from '@/utils/file';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import type { OpsFileAccept, OpsFileRef } from './ops-field-types';
import { usePhotoViewer } from '@/components/media/usePhotoViewer';
import { ZoomableImage } from '@/components/media/ZoomableImage';
import { useT } from '@/i18n/app';

/**
 * When true, image fields open the phone camera instead of the gallery (Task
 * Engine rule "camera proof"). Desktop browsers ignore it and show the file picker.
 */
export const OpsCameraCaptureContext = createContext(false);

function acceptAttr(accept?: OpsFileAccept): string | undefined {
  if (accept === 'image') return 'image/*';
  if (accept === 'video') return 'video/*';
  if (accept === 'audio') return 'audio/*';
  return undefined;
}

function OpsMediaThumb({ file }: { file: OpsFileRef }) {
  const { t } = useT();
  const { open: openPhoto, viewer: photoViewer } = usePhotoViewer();
  const { url, loading } = useResolvedMediaUrl(null, file.storageKey);
  if (file.mimeType.startsWith('image/') && url) {
    return (
      <>
      {photoViewer}
      <ZoomableImage
        onZoom={() => openPhoto([{ url, type: 'image', storageKey: file.storageKey, fileName: file.fileName }])}
        src={url}
        alt={file.fileName}
        h={72}
        w={72}
        radius="sm"
        fit="cover"
      />
      </>
    );
  }
  if (file.mimeType.startsWith('audio/') && url) {
    return <audio src={url} controls preload="metadata" style={{ height: 36, width: 240 }} />;
  }
  if (file.mimeType.startsWith('video/') && url) {
    return (
      <video
        src={url}
        controls
        style={{ height: 72, maxWidth: 140, borderRadius: 4 }}
      />
    );
  }
  return (
    <Group gap={6} wrap="nowrap">
      <IconFile size={16} />
      <Text size="xs" lineClamp={1} maw={160}>
        {loading ? t('app.loading') : file.fileName}
      </Text>
    </Group>
  );
}

export function OpsFileAttachments({
  files,
  onChange,
  disabled,
  accept,
  maxFiles = 3,
  contextId = 'draft',
  addLabel,
}: {
  files: OpsFileRef[];
  onChange: (next: OpsFileRef[]) => void;
  disabled?: boolean;
  accept?: OpsFileAccept;
  maxFiles?: number;
  contextId?: string;
  addLabel?: string;
}) {
  const { t } = useT();
  const cameraOnly = useContext(OpsCameraCaptureContext);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cap = Math.min(Math.max(maxFiles, 1), 10);
  const canAdd = !disabled && files.length < cap;

  const upload = async (picked: File | null) => {
    if (!picked) return;
    setError(null);
    const isImage = picked.type.startsWith('image/');
    const isVideo = picked.type.startsWith('video/');
    if (accept === 'image' && !isImage) {
      setError(t('webWork.opsUi.onlyImages'));
      return;
    }
    if (accept === 'video' && !isVideo) {
      setError(t('webWork.opsUi.onlyVideos'));
      return;
    }
    if (accept === 'audio' && !picked.type.startsWith('audio/')) {
      setError(t('webWork.opsUi.onlyAudio'));
      return;
    }
    const maxBytes = isImage ? 8 * 1024 * 1024 : 25 * 1024 * 1024;
    let file = picked;
    if (isImage) {
      file = await compressImageFile(picked);
    }
    if (file.size > maxBytes) {
      setError(isImage ? t('webWork.opsUi.imageTooBig') : t('webWork.opsUi.fileTooBig'));
      return;
    }
    setUploading(true);
    try {
      const fileData = await fileToBase64(file);
      const saved = await OperationsService.uploadOpsMedia({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileData,
        contextId,
      });
      onChange([...files, saved]);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('webWork.opsUi.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Stack gap={6}>
      {files.length > 0 && (
        <Group gap="sm">
          {files.map((file, i) => (
            <Group key={`${file.storageKey}-${i}`} gap={4} wrap="nowrap" align="flex-start">
              <OpsMediaThumb file={file} />
              {!disabled && (
                <ActionIcon
                  size="sm"
                  color="danger"
                  variant="subtle"
                  aria-label={t('webWork.opsUi.removeFile')}
                  onClick={() => onChange(files.filter((_, idx) => idx !== i))}
                >
                  <IconTrash size={14} />
                </ActionIcon>
              )}
            </Group>
          ))}
        </Group>
      )}
      {canAdd && (
        <FileButton
          onChange={upload}
          accept={acceptAttr(accept)}
          capture={cameraOnly && accept === 'image' ? 'environment' : undefined}
        >
          {(props) => (
            <Button
              {...props}
              size="xs"
              variant="light"
              leftSection={<IconPaperclip size={14} />}
              loading={uploading}
            >
              {addLabel ?? t('webWork.opsUi.addFile')}
            </Button>
          )}
        </FileButton>
      )}
      {error && (
        <Text size="xs" c="danger">
          {error}
        </Text>
      )}
    </Stack>
  );
}
