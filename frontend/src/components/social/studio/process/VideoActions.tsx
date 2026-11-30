'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Badge, Button, Group, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCircleCheck, IconDownload, IconSparkles } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { askConfirm } from '@/components/common/ConfirmHost';
import { useCreditText } from '@/utils/ai-credits-rate';
import { videoStudioService, type StudioProject } from '@/services/video-studio.service';

/** Saves the file under a readable name; when the browser cannot (another site), opens it to save. */
export async function saveFile(url: string, name: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

export const fileName = (title: string) =>
  `${(title || 'video').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'video'}.mp4`;

/**
 * Under a finished video: Download, and the "Made by ventaiq.ai" mark with its paid removal (the
 * price shows first; nothing is charged without the yes; a failed render gives the credits back).
 */
export function VideoActions({ project, url, onChanged }: { project: StudioProject; url: string | null; onChanged: () => void }) {
  const { t } = useT();
  const { cost } = useCreditText();
  const [saving, setSaving] = useState(false);
  const mark = project.watermark;
  const busy = project.status === 'rendering' || project.status === 'processing';
  const remove = useMutation({
    mutationFn: async () => {
      const usd = mark?.removeUsd ?? 0;
      if (!(await askConfirm(t('webStudioProcess.watermark.confirm', { cost: cost(usd) })))) return null;
      return videoStudioService.removeWatermark(project.id, { confirmCostUsd: usd, idempotencyKey: `wm-${project.id}-${Date.now()}` });
    },
    onSuccess: (r) => {
      if (!r) return;
      notifications.show({ color: 'success', message: t('webStudioProcess.watermark.started') });
      onChanged();
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  return (
    <Group gap="xs" wrap="wrap" data-testid="studio-video-actions">
      <Button
        size="xs"
        variant="light"
        leftSection={<IconDownload size={14} />}
        disabled={!url}
        loading={saving}
        onClick={async () => {
          if (!url) return;
          setSaving(true);
          await saveFile(url, fileName(project.title));
          setSaving(false);
        }}
        data-testid="studio-video-download"
      >
        {t('webStudioProcess.download')}
      </Button>
      {mark && !mark.removed && mark.removable !== false && (
        <Button
          size="xs"
          variant="default"
          leftSection={<IconSparkles size={14} />}
          disabled={busy}
          loading={remove.isPending}
          onClick={() => remove.mutate()}
          data-testid="studio-remove-watermark"
        >
          {t('webStudioProcess.watermark.remove', { cost: cost(mark.removeUsd) })}
        </Button>
      )}
      {mark?.removed && (
        <Badge variant="light" color="success" leftSection={<IconCircleCheck size={12} />}>{t('webStudioProcess.watermark.removed')}</Badge>
      )}
      {mark && !mark.removed && mark.removable !== false && <Text size="xs" c="dimmed">{t('webStudioProcess.watermark.note')}</Text>}
    </Group>
  );
}
