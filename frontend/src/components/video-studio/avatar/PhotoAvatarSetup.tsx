'use client';

import { useRef, useState } from 'react';
import { Alert, Button, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { detectFaceLandmarks, landmarksFromClicks, type FaceLandmarks, type Point } from './renderers/photo';
import classes from './AvatarStudio.module.css';

const STEP_KEYS = ['webVideoAvatar.photo.clickLeftEye', 'webVideoAvatar.photo.clickRightEye', 'webVideoAvatar.photo.clickMouth'] as const;

/**
 * Finds the eyes and mouth in a selfie (MediaPipe). When the model can't load or sees no face, the
 * person marks them with three clicks instead. Mount it with `key={src}` so a new photo starts fresh.
 */
export function PhotoAvatarSetup(props: {
  src: string | null;
  onDone: (src: string, landmarks: FaceLandmarks) => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const { src, onDone, onClose } = props;
  const imgRef = useRef<HTMLImageElement>(null);
  const [state, setState] = useState<'detecting' | 'found' | 'manual' | 'broken'>('detecting');
  const [found, setFound] = useState<FaceLandmarks | null>(null);
  const [clicks, setClicks] = useState<Point[]>([]);
  // Natural and shown size of the photo, read on load (markers are placed from these).
  const [dims, setDims] = useState<{ nw: number; nh: number; cw: number; ch: number } | null>(null);

  const detect = async () => {
    const img = imgRef.current;
    if (!img) return;
    setDims({ nw: img.naturalWidth, nh: img.naturalHeight, cw: img.clientWidth, ch: img.clientHeight });
    const lm = await detectFaceLandmarks(img);
    if (lm) {
      setFound(lm);
      setState('found');
    } else setState('manual');
  };

  const markers: Point[] = found ? [found.leftEye, found.rightEye, found.mouth] : clicks;
  const toScreen = (p: Point) =>
    dims && dims.nw ? { left: (p.x / dims.nw) * dims.cw, top: (p.y / dims.nh) * dims.ch } : { left: 0, top: 0 };

  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const img = imgRef.current;
    if (state !== 'manual' || !img || clicks.length >= 3) return;
    const box = img.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // A click beside the photo (the box is wider than a portrait photo) lands on its edge.
    const clamp = (v: number, max: number) => Math.min(Math.max(0, v), max);
    const p = {
      x: clamp(((e.clientX - box.left) / box.width) * img.naturalWidth, img.naturalWidth),
      y: clamp(((e.clientY - box.top) / box.height) * img.naturalHeight, img.naturalHeight),
    };
    setClicks((c) => [...c, p]);
  };

  const ready = found ?? (clicks.length === 3 ? landmarksFromClicks(clicks[0], clicks[1], clicks[2]) : null);

  return (
    <Modal opened={Boolean(src)} onClose={onClose} title={t('webVideoAvatar.photo.title')} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t('webVideoAvatar.photo.help')}
        </Text>
        {state === 'detecting' && (
          <Group gap="xs">
            <Loader size="xs" />
            <Text size="sm">{t('webVideoAvatar.photo.detecting')}</Text>
          </Group>
        )}
        {state === 'broken' && <Alert color="danger">{t('webVideoAvatar.photo.loadFailed')}</Alert>}
        {state === 'found' && <Alert color="green">{t('webVideoAvatar.photo.found')}</Alert>}
        {state === 'manual' && (
          <Alert color="yellow">
            {clicks.length < 3 ? t(STEP_KEYS[clicks.length]) : t('webVideoAvatar.photo.marked')}
          </Alert>
        )}
        {src && (
          <div className={classes.photoBox} onClick={onClick} role="presentation">
            <img ref={imgRef} src={src} alt={t('webVideoAvatar.photo.alt')} className={classes.photo} onLoad={() => void detect()} onError={() => setState('broken')} />
            {markers.map((p, i) => (
              <span key={i} className={classes.marker} style={toScreen(p)} />
            ))}
          </div>
        )}
        <Group justify="space-between">
          <Button
            variant="subtle"
            disabled={state === 'broken'}
            onClick={() => {
              setFound(null);
              setClicks([]);
              setState('manual');
            }}
          >
            {t('webVideoAvatar.photo.markMyself')}
          </Button>
          <Button disabled={!ready || !src} onClick={() => src && ready && onDone(src, ready)}>
            {t('webVideoAvatar.photo.use')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
