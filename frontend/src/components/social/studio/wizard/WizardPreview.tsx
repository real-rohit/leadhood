'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Box, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { resolvePublicMediaUrl } from '@/utils/product-media';
import { VideosService, aspectRatioCss, type MarketingVideo } from '@/services/videos.service';
import { videoStudioService, type StudioAspect, type StudioProjectDetail } from '@/services/video-studio.service';
import { fromTokens } from '@/services/video-studio-library.service';
import { DirectorFace } from '../agent/DirectorFace';
import { StudioRunProgress } from '../credits/StudioRunProgress';
import { createStudioMediaResolver } from '@/utils/studio-media-resolver';

const VIDEOS_KEY = ['marketing-videos'];

/**
 * The live preview (canvas rule 3): the newest rendered video when there is one; otherwise a
 * phone-shaped card that plays the script line by line as captions, so every step shows how
 * the video will look.
 */
export function WizardPreview({ detail, aspect, lines }: { detail?: StudioProjectDetail | null; aspect?: StudioAspect; lines?: string[] }) {
  const { t } = useT();
  const project = detail?.project ?? null;
  const shape = aspect ?? project?.aspect ?? '9:16';
  const videosQuery = useQuery({
    queryKey: VIDEOS_KEY,
    queryFn: () => VideosService.list(),
    enabled: !!project?.videoId,
    staleTime: 15_000,
  });
  const video: MarketingVideo | undefined = project?.videoId ? (videosQuery.data ?? []).find((v) => v.id === project.videoId) : undefined;
  const finalSrc = video?.status === 'done' && video.url ? resolvePublicMediaUrl(video.url) : null;
  // Before the final video: the preview render the AI edit made (free), so "watch it once" works.
  const previewKey = (() => {
    const meta = (project?.timelineMeta ?? {}) as unknown as Record<string, unknown>;
    return typeof meta.previewKey === 'string' && meta.previewKey ? meta.previewKey : null;
  })();
  const projectId = project?.id ?? null;
  const previewQuery = useQuery({
    queryKey: ['studio-wizard-preview', project?.id, previewKey],
    queryFn: () => createStudioMediaResolver(projectId!)(previewKey!),
    enabled: !finalSrc && !!previewKey && !!projectId,
    staleTime: 10 * 60_000,
  });
  // Before any edit: the person's own uploaded or recorded video, so they see what they gave.
  const take = detail ? [...detail.takes].reverse().find((t) => t.device !== 'tts' && t.device !== 'avatar' && t.status !== 'uploading' && t.status !== 'failed') : undefined;
  const takeQuery = useQuery({
    queryKey: ['studio-wizard-take', take?.id],
    queryFn: () => videoStudioService.takeUrl(take!.id),
    enabled: !finalSrc && !previewKey && !!take,
    staleTime: 10 * 60_000,
  });
  const rendered = finalSrc ?? previewQuery.data ?? null;
  const src = rendered ?? takeQuery.data ?? null;
  const busy = project?.status === 'processing' || project?.status === 'rendering';
  const text = (lines ?? project?.script?.lines.map((l) => fromTokens(l.text).text) ?? []).filter(Boolean);

  // Captions cycle through the script so the preview "plays".
  const [i, setI] = useState(0);
  useEffect(() => {
    if (rendered || text.length < 2) return;
    const timer = setInterval(() => setI((n) => (n + 1) % text.length), 2600);
    return () => clearInterval(timer);
  }, [rendered, text.length]);
  const caption = text.length ? text[i % text.length] : '';

  const maxH = shape === '9:16' ? '100%' : undefined;
  return (
    <Box
      style={{
        aspectRatio: aspectRatioCss(shape),
        maxHeight: maxH,
        width: shape === '9:16' ? 'auto' : '100%',
        height: shape === '9:16' ? '100%' : 'auto',
        maxWidth: '100%',
        minHeight: 160,
        borderRadius: 14,
        overflow: 'hidden',
        position: 'relative',
        background: 'var(--mantine-color-dark-7)',
      }}
      data-testid="studio-wizard-preview-box"
    >
      {src ? (
        <video key={src} src={src} controls playsInline preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
      ) : (
        <Stack align="center" justify="center" h="100%" gap="xs" p="sm">
          <DirectorFace state={busy ? 'rendering' : 'idle'} size={48} progress={busy ? (project?.progress || 0) / 100 : null} />
          {!caption && (
            <Text size="xs" c="gray.4" ta="center">
              {t('webStudioWizard.previewEmpty')}
            </Text>
          )}
          {busy && project && <StudioRunProgress project={project} />}
        </Stack>
      )}
      {!rendered && caption && (
        <Text
          size="sm"
          fw={700}
          c="white"
          ta="center"
          style={{ position: 'absolute', left: 8, right: 8, bottom: '14%', background: 'color-mix(in srgb, var(--mantine-color-black) 55%, transparent)', borderRadius: 6, padding: '4px 6px', lineHeight: 1.3 }}
          data-testid="studio-wizard-preview-caption"
        >
          {caption}
        </Text>
      )}
    </Box>
  );
}
