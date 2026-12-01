'use client';

import { useState } from 'react';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { STUDIO_MAX_TAKE_BYTES } from '@/services/video-studio.service';
import { type StudioImportResult, videoStudioTranslateService } from '@/services/video-studio-translate.service';

const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];

/** Uploads a finished video into a keep-edit project and starts its edit. */
export function useVideoFileUpload(onDone: (result: StudioImportResult) => void) {
  const { t } = useT();
  const [progress, setProgress] = useState<number | null>(null);

  const upload = async (projectId: string, file: File | null) => {
    if (!file) return;
    if (file.type && !VIDEO_TYPES.includes(file.type)) {
      notifications.show({ color: 'danger', message: t('webStudioTranslate.edit.notVideo') });
      return;
    }
    if (file.size > STUDIO_MAX_TAKE_BYTES) {
      notifications.show({ color: 'danger', message: t('webStudioTranslate.edit.tooBig') });
      return;
    }
    setProgress(0);
    try {
      const result = await videoStudioTranslateService.uploadAndStart(projectId, file, setProgress);
      onDone(result);
    } catch (e) {
      notifications.show({ color: 'danger', message: (e as Error).message });
    } finally {
      setProgress(null);
    }
  };

  return { upload, progress, busy: progress !== null };
}
