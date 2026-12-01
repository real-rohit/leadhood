'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Box, Group, Slider, Text } from '@mantine/core';
import { IconPlayerPauseFilled, IconPlayerPlayFilled, IconRefresh } from '@tabler/icons-react';
import { gsap } from 'gsap';
// Same Fontsource fonts the render page loads (OFL). Family names match core/fonts.ts.
import '@fontsource/anton/400.css';
import '@fontsource/montserrat/700.css';
import '@fontsource/montserrat/800.css';
import '@fontsource/montserrat/900.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/800.css';
import '@fontsource-variable/oswald/wght.css';
import '@fontsource-variable/noto-sans-devanagari/wght.css';
import { useT } from '@/i18n/app';
import { cssVar } from '@/theme/tokens.generated';
import { mountCaptions, resolveCaptionSpec, type CaptionTimelineInput, type GsapLike, type GsapTimeline } from './core';

export interface CaptionPreviewProps {
  timeline: CaptionTimelineInput;
  /**
   * Controlled time in seconds (the editor drives it from its video element). When set, the
   * preview only seeks and shows no controls of its own.
   */
  currentTimeSec?: number;
  /** Uncontrolled: start playing on mount, loop at the end. */
  autoPlay?: boolean;
  /** The video (or poster) under the captions; it also gets the punch-in zooms. */
  children?: ReactNode;
  /** Called with the playhead while playing uncontrolled. */
  onTime?: (sec: number) => void;
  /** Max height of the frame in px (the frame keeps its aspect). */
  maxHeight?: number;
  /** Play / scrub bar under an uncontrolled preview (off for style cards). Default on. */
  controls?: boolean;
}

/**
 * Live caption + motion preview: the SAME core runtime the render page runs (core/runtime.ts),
 * drawn at full video resolution and scaled down to fit, so what you see is what renders.
 */
export function CaptionPreview({ timeline, currentTimeSec, autoPlay = true, children, onTime, maxHeight = 640, controls = true }: CaptionPreviewProps) {
  const { t } = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<HTMLDivElement>(null);
  const tlRef = useRef<GsapTimeline | null>(null);
  const [scale, setScale] = useState(0.3);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(autoPlay);
  const controlled = typeof currentTimeSec === 'number';

  const spec = useMemo(() => resolveCaptionSpec(timeline), [timeline]);
  const duration = spec.durationMs / 1000;

  // Fit the full-size frame into the box.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const fit = () => setScale(Math.min(box.clientWidth / spec.width, maxHeight / spec.height));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    return () => ro.disconnect();
  }, [spec.width, spec.height, maxHeight]);

  // Mount the runtime; rebuild when the spec changes.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const mounted = mountCaptions(stage, spec, { gsap: gsap as unknown as GsapLike, zoomTarget: zoomRef.current });
    tlRef.current = mounted.timeline;
    // The runtime returns a real GSAP timeline; the core only types the bits it uses.
    const tl = mounted.timeline as unknown as gsap.core.Timeline;
    tl.eventCallback('onUpdate', () => {
      const now = tl.time();
      setTime(now);
      onTime?.(now);
    });
    tl.eventCallback('onComplete', () => {
      tl.seek(0);
      tl.play();
    });
    return () => {
      mounted.destroy();
      tlRef.current = null;
    };
    // onTime is a callback prop; re-mounting on its identity would restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec]);

  // Play / pause (uncontrolled) or follow the editor's time (controlled).
  useEffect(() => {
    const tl = tlRef.current;
    if (!tl) return;
    if (controlled) {
      tl.pause();
      tl.seek(Math.max(0, Math.min(duration, currentTimeSec!)), false);
    } else if (playing) tl.play();
    else tl.pause();
  }, [controlled, currentTimeSec, playing, duration, spec]);

  const seek = (sec: number) => {
    tlRef.current?.seek(sec, false);
    setTime(sec);
  };

  return (
    <Box>
      <Box ref={boxRef} style={{ width: '100%', display: 'flex', justifyContent: 'center' }}>
        <Box
          style={{
            width: spec.width * scale,
            height: spec.height * scale,
            overflow: 'hidden',
            borderRadius: 'var(--mantine-radius-md)',
            background: cssVar.video.cardInk,
            position: 'relative',
          }}
        >
          <div style={{ width: spec.width, height: spec.height, transform: `scale(${scale})`, transformOrigin: '0 0', position: 'relative' }}>
            <div ref={zoomRef} style={{ position: 'absolute', inset: 0 }}>
              {children}
            </div>
            <div ref={stageRef} style={{ position: 'absolute', inset: 0 }} />
          </div>
        </Box>
      </Box>
      {!controlled && controls && (
        <Group gap="xs" mt="sm" wrap="nowrap">
          <ActionIcon
            variant="light"
            aria-label={playing ? t('webVideoStudio.preview.pause') : t('webVideoStudio.preview.play')}
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? <IconPlayerPauseFilled size={16} /> : <IconPlayerPlayFilled size={16} />}
          </ActionIcon>
          <ActionIcon variant="subtle" aria-label={t('webVideoStudio.preview.restart')} onClick={() => seek(0)}>
            <IconRefresh size={16} />
          </ActionIcon>
          <Slider
            style={{ flex: 1 }}
            min={0}
            max={duration}
            step={0.01}
            value={Math.min(time, duration)}
            onChange={(v) => {
              setPlaying(false);
              seek(v);
            }}
            label={(v) => `${v.toFixed(1)} s`}
            aria-label={t('webVideoStudio.preview.scrub')}
          />
          <Text size="xs" c="dimmed" w={72} ta="right">
            {time.toFixed(1)} / {duration.toFixed(1)} s
          </Text>
        </Group>
      )}
    </Box>
  );
}
