'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, FileButton, Group, Image, Modal, SimpleGrid, Stack, Text } from '@mantine/core';
import { IconUpload } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { StudioEditor } from '@/components/video-studio/editor';
import type {
  BrollClip,
  MediaRef,
  PickedMedia,
  ResolvedMedia,
  StudioEditorActions as EditorActions,
  Timeline,
} from '@/components/video-studio/editor';
import { useT } from '@/i18n/app';
import { STUDIO_CAPTION_PRESETS, type StudioAsset, type TimelineV1 } from '@/services/video-studio.service';
import { STUDIO_MEDIA_URL_TTL_MS } from '@/utils/studio-media-resolver';
import { StudioReview } from '../review/StudioReview';
import type { StudioEditorProps } from './component-ports';

const IMAGE_KINDS = new Set(['product_photo', 'ai_image']);
/** Asset kinds the swap API accepts. */
const SWAP_KINDS = new Set(['product_photo', 'product_video', 'showcase', 'ai_image', 'ai_video']);
/** How often expiring media links are checked (they are fetched again before the TTL ends). */
const LINK_CHECK_MS = 5 * 60 * 1000;

/**
 * CTA end card: the core / render engine name its lines title, subtitle and button; the editor
 * edits text and subtext. Both spellings are filled on the way in and folded back on the way out.
 */
function toEditor(t: TimelineV1): Timeline {
  return {
    ...t,
    overlays: t.overlays.map((o) =>
      o.kind === 'cta'
        ? { ...o, props: { ...o.props, text: o.props.text ?? o.props.title, subtext: o.props.subtext ?? o.props.subtitle } }
        : o,
    ),
  } as unknown as Timeline;
}

function fromEditor(t: Timeline): TimelineV1 {
  const next = t as unknown as TimelineV1;
  return {
    ...next,
    overlays: next.overlays.map((o) =>
      o.kind === 'cta' ? { ...o, props: { ...o.props, title: o.props.text, subtitle: o.props.subtext } } : o,
    ),
  };
}

function mediaType(ref: MediaRef, timeline: TimelineV1): ResolvedMedia['type'] {
  if (ref.kind === 'music') return 'audio';
  if (ref.kind === 'overlay') return 'image';
  if (ref.kind === 'broll') {
    const clip = timeline.broll.find((b) => b.mediaKey === ref.key);
    return clip && IMAGE_KINDS.has(clip.kind) ? 'image' : 'video';
  }
  return 'video';
}

/** Every media key the editor may ask for, so signed links are fetched before it plays. */
function keysOf(t: TimelineV1): string[] {
  const keys = new Set<string>();
  t.aroll.forEach((c) => c.takeKey && keys.add(c.takeKey));
  t.broll.forEach((b) => b.mediaKey && keys.add(b.mediaKey));
  if (t.audio.music?.trackKey) keys.add(t.audio.music.trackKey);
  t.overlays.forEach((o) => {
    const key = o.props.mediaKey ?? o.props.key;
    if (typeof key === 'string' && key) keys.add(key);
  });
  return [...keys];
}

/**
 * The vs-editor timeline editor wired to the Studio: its synchronous media resolver reads links
 * fetched ahead (one request per key), swapping B-roll opens a picker of this video's ready clips,
 * and regenerate / preview go through the Edit step's actions (which ask before any paid clip).
 */
export default function EditorAdapter({
  timeline,
  onChange,
  mediaResolver,
  actions,
  assets = [],
  review,
  captionsExtra,
  captionDisplay,
}: StudioEditorProps) {
  const { t } = useT();
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  /** When each key's link was fetched; signed links expire, so they are fetched again in time. */
  const asked = useRef(new Map<string, number>());
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), LINK_CHECK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let live = true;
    const now = Date.now();
    for (const key of keysOf(timeline)) {
      const at = asked.current.get(key);
      if (at !== undefined && now - at < STUDIO_MEDIA_URL_TTL_MS) continue;
      asked.current.set(key, now);
      mediaResolver(key).then(
        (url) => live && setUrls((u) => (u[key] === url ? u : { ...u, [key]: url })),
        () => asked.current.delete(key), // asked again on the next change
      );
    }
    return () => {
      live = false;
    };
  }, [timeline, mediaResolver, tick]);

  const resolve = useCallback(
    (ref: MediaRef): ResolvedMedia | null => {
      const url = urls[ref.key];
      if (!url) return null;
      // A storage path means nothing to a person: the music lane says "Background music".
      return ref.kind === 'music'
        ? { url, type: mediaType(ref, timeline), label: t('webStudio.edit.musicLabel') }
        : { url, type: mediaType(ref, timeline) };
    },
    [urls, timeline, t],
  );

  // ---- B-roll swap picker ----
  const [picking, setPicking] = useState<{ slot: BrollClip | null; done: (m: PickedMedia | null) => void } | null>(
    null,
  );
  // Only kinds the server can put on a slot (a stock clip cannot be swapped in).
  const ready = useMemo(
    () => assets.filter((a) => a.status === 'ready' && a.previewUrl && SWAP_KINDS.has(a.kind)),
    [assets],
  );

  const choose = async (asset: StudioAsset | null) => {
    const req = picking;
    setPicking(null);
    if (!req) return;
    if (!asset || !req.slot) return req.done(null);
    try {
      const server = await actions.swapBroll(req.slot.id, { kind: asset.kind, assetId: asset.id });
      const clip = server?.broll.find((b) => b.id === req.slot!.id);
      req.done(clip ? { mediaKey: clip.mediaKey, kind: clip.kind } : null);
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error)?.message || t('webStudioSteps.edit.pick.failed') });
      req.done(null);
    }
  };

  // "Import from Flow": a downloaded Flow clip goes straight onto the slot being swapped.
  const [importing, setImporting] = useState(false);
  const importFlow = async (file: File | null) => {
    const req = picking;
    if (!file || !req?.slot || !actions.importFlowClip) return;
    setImporting(true);
    try {
      const server = await actions.importFlowClip(req.slot.id, file);
      setPicking(null);
      const clip = server?.broll.find((b) => b.id === req.slot!.id);
      req.done(clip ? { mediaKey: clip.mediaKey, kind: clip.kind } : null);
    } catch (err) {
      notifications.show({ color: 'danger', message: (err as Error)?.message || t('webStudioFlow.import.failed') });
    } finally {
      setImporting(false);
    }
  };

  const editorActions: EditorActions = useMemo(
    () => ({
      pickMedia: ({ slot }) => new Promise<PickedMedia | null>((done) => setPicking({ slot, done })),
      regenerateBroll: async (slot, prompt) => {
        await actions.regenerateBroll(slot.id, { prompt });
      },
      previewRender: async () => {
        // Shown in the page: a popup opened after the render finished would be blocked.
        setPreviewUrl(await actions.renderPreview());
      },
      swapTool: actions.openGenerateWith ? (slot) => actions.openGenerateWith?.(slot.id) : undefined,
    }),
    [actions],
  );

  const editorTimeline = useMemo(() => toEditor(timeline), [timeline]);

  const editor = (extra: Partial<React.ComponentProps<typeof StudioEditor>> = {}) => (
    <StudioEditor
      timeline={editorTimeline}
      onChange={(next) => onChange(fromEditor(next))}
      mediaResolver={resolve}
      actions={editorActions}
      captionStyles={timeline.captions && 'options' in timeline.captions ? STUDIO_CAPTION_PRESETS : undefined}
      musicOptions={
        timeline.audio.music ? [{ trackKey: timeline.audio.music.trackKey, label: t('webStudio.edit.musicLabel') }] : []
      }
      captionsExtra={captionsExtra}
      captionDisplay={captionDisplay}
      {...extra}
    />
  );

  return (
    <>
      {review ? (
        <StudioReview
          api={review.api}
          projectId={review.projectId}
          skillIds={review.skillIds}
          currentUserId={review.currentUserId}
          timeline={timeline}
          onPost={review.onPost}
          onTimelineChanged={review.onTimelineChanged}
          flush={review.flush}
          renderEditor={(rv, handleRef) => editor({ review: rv, handleRef })}
        />
      ) : (
        editor()
      )}
      <Modal opened={!!picking} onClose={() => choose(null)} title={t('webStudioSteps.edit.pick.title')} size="lg">
        {actions.importFlowClip && picking?.slot && (
          <Group justify="space-between" mb="sm" wrap="wrap" gap="xs">
            <Text size="xs" c="dimmed" maw={420}>
              {t('webStudioFlow.import.hint')}
            </Text>
            <FileButton onChange={importFlow} accept="video/mp4,video/webm,video/quicktime">
              {(props) => (
                <Button {...props} size="xs" variant="light" loading={importing} leftSection={<IconUpload size={14} />}>
                  {t('webStudioFlow.import.button')}
                </Button>
              )}
            </FileButton>
          </Group>
        )}
        {ready.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webStudioSteps.edit.pick.empty')}
          </Text>
        ) : (
          <SimpleGrid cols={{ base: 2, sm: 3 }}>
            {ready.map((asset) => (
              <Card key={asset.id} withBorder padding="xs">
                <Stack gap={6}>
                  {IMAGE_KINDS.has(asset.kind) ? (
                    <Image src={asset.previewUrl} alt="" h={90} fit="cover" radius="sm" />
                  ) : (
                    <video src={asset.previewUrl ?? undefined} muted playsInline style={{ height: 90, width: '100%', objectFit: 'cover' }} />
                  )}
                  <Group justify="space-between" gap={4}>
                    <Text size="xs">{t(`webStudioSteps.edit.kind.${asset.kind}`)}</Text>
                    <Button size="compact-xs" onClick={() => choose(asset)}>
                      {t('webStudioSteps.edit.pick.use')}
                    </Button>
                  </Group>
                </Stack>
              </Card>
            ))}
          </SimpleGrid>
        )}
      </Modal>
      <Modal
        opened={!!previewUrl}
        onClose={() => setPreviewUrl(null)}
        title={t('webStudioSteps.edit.previewTitle')}
        size="lg"
      >
        {previewUrl && (
          <video src={previewUrl} controls autoPlay playsInline style={{ width: '100%', maxHeight: '70vh' }} />
        )}
      </Modal>
    </>
  );
}
