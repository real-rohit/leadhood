'use client';

/**
 * Plays a Timeline v1 in the browser: the A-roll take under the playhead, B-roll layers with
 * Ken Burns / pan motion and their transitions, captions and overlays drawn on top, and the
 * music track with ducking. The editor owns the clock (`timeMs`); this keeps the media in sync.
 * It is a close preview, not the final render (grade, denoise and loudness are done by the renderer).
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { Box, Text } from '@mantine/core';
import { IconPhoto, IconSparkles, IconVideo } from '@tabler/icons-react';
import { cssVar } from '@/theme/tokens.generated';
import { useT } from '@/i18n/app';
import { clipSpeed, type BrollClip, type Overlay, type Timeline } from './timeline.types';
import {
  effectsCss,
  transitionAt,
  transitionLook,
  vignetteCss,
  zoomAt,
} from './pro/pro.utils';
import { CaptionOverlay } from '../captions/CaptionOverlay';
import type { CaptionTimelineInput } from '../captions/core';
import type { MediaResolver } from './editor.types';
import {
  arollAt,
  brollAt,
  brollStyle,
  captionLineAt,
  captionLines,
  facePosition,
  lookFilter,
  overlaysAt,
  type CaptionLine,
} from './timeline.utils';
import { framePoint, safeZones } from './review.utils';

const RATIO: Record<Timeline['aspect'], number> = {
  '9:16': 9 / 16,
  '1:1': 1,
  '16:9': 16 / 9,
};
/** Seek a playing element only when it drifts more than this from the timeline clock. */
const DRIFT_MS = 250;
/** Music level while someone is talking, when "duck" is on. */
const DUCK_LEVEL = 0.35;

export interface PreviewPlayerProps {
  timeline: Timeline;
  timeMs: number;
  playing: boolean;
  mediaResolver: MediaResolver;
  /** Frame height in px for tall / square shapes (the width follows the shape). */
  height?: number;
  onTogglePlay?: () => void;
  /** Draw the parts of the frame phone apps cover (top bar, bottom 220 px, buttons column). */
  safeZone?: boolean;
  /** Comment pins on the frame (0–1 positions). */
  pins?: PreviewPin[];
  /** When set, a click on the frame drops a pin here instead of play / pause. */
  onFrameClick?: (pt: { x: number; y: number }) => void;
  onPinClick?: (id: string) => void;
}

export interface PreviewPin {
  id: string;
  x: number;
  y: number;
  label: string;
  active?: boolean;
  /** Not saved yet (dashed). */
  draft?: boolean;
  resolved?: boolean;
}

function syncMedia(
  el: HTMLMediaElement | null,
  srcMs: number,
  playing: boolean,
) {
  if (!el) return;
  const want = srcMs / 1000;
  if (playing) {
    if (Math.abs(el.currentTime - want) * 1000 > DRIFT_MS)
      el.currentTime = want;
    if (el.paused) void el.play().catch(() => undefined);
  } else {
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - want) > 0.03) el.currentTime = want;
  }
}

export function PreviewPlayer({
  timeline,
  timeMs,
  playing,
  mediaResolver,
  height = 480,
  onTogglePlay,
  safeZone,
  pins,
  onFrameClick,
  onPinClick,
}: PreviewPlayerProps) {
  const { t } = useT();
  const ratio = RATIO[timeline.aspect];
  const active = arollAt(timeline, timeMs);
  const takes = useMemo(
    () => [...new Set(timeline.aroll.map((c) => c.takeKey))],
    [timeline.aroll],
  );
  const brolls = brollAt(timeline, timeMs);
  const overlays = overlaysAt(timeline, timeMs);
  const lines = useMemo(
    () => captionLines(timeline.captions?.words ?? []),
    [timeline.captions?.words],
  );
  const line = captionLineAt(lines, timeMs);
  const animated = Boolean(
    (timeline.captions as { options?: unknown } | undefined)?.options,
  );
  // The caption runtime gets what the render's caption overlay gets: logos, stickers and shapes are
  // drawn here (like the engine draws them), so a corner logo is never read as a full-screen sting
  // that hides the captions for the whole video.
  const captionInput = useMemo(
    () =>
      ({
        ...timeline,
        overlays: (timeline.overlays ?? []).filter((o) => !ENGINE_DRAWN.has(o.kind)),
      }) as unknown as CaptionTimelineInput,
    [timeline],
  );
  const filter = [lookFilter(timeline.look.preset, timeline.look.intensity), effectsCss(timeline.effects)]
    .filter(Boolean)
    .join(' ');
  const globalVignette = vignetteCss(timeline.effects);
  // Pro preview: the active clip's own effects, zoom and the cut transition playing now.
  const clipFx = active ? effectsCss(active.clip.effects) : '';
  const clipVignette = active ? vignetteCss(active.clip.effects) : null;
  const zoom = active ? zoomAt(active.clip.zoom, timeMs - active.clip.atMs) : null;
  const tr = transitionAt(timeline, timeMs);
  const trLook = tr ? transitionLook(tr.type, tr.p) : null;

  const takeRefs = useRef(new Map<string, HTMLVideoElement>());
  useEffect(() => {
    for (const [key, el] of takeRefs.current) {
      if (active && key === active.clip.takeKey) {
        el.muted = false;
        const rate = clipSpeed(active.clip);
        if (el.playbackRate !== rate) el.playbackRate = rate;
        syncMedia(el, active.srcMs, playing);
      } else if (!el.paused) el.pause();
    }
  }, [active, playing]);

  const music = timeline.audio.music;
  const musicMedia = music
    ? mediaResolver({ kind: 'music', key: music.trackKey })
    : null;
  const musicRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const el = musicRef.current;
    if (!el || !music) return;
    el.volume = Math.max(
      0,
      Math.min(1, music.volume * (music.duck && active ? DUCK_LEVEL : 1)),
    );
    const len =
      el.duration && Number.isFinite(el.duration) ? el.duration * 1000 : 0;
    syncMedia(el, len ? timeMs % len : timeMs, playing);
  }, [music, active, timeMs, playing]);

  return (
    <Box
      onClick={(e) => {
        if (onFrameClick) onFrameClick(framePoint(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect()));
        else onTogglePlay?.();
      }}
      data-testid="studio-preview"
      style={{
        position: 'relative',
        width:
          ratio < 1.01 ? `min(100%, ${Math.round(height * ratio)}px)` : '100%',
        aspectRatio: String(ratio),
        margin: '0 auto',
        overflow: 'hidden',
        borderRadius: 12,
        background: cssVar.bg.inverse,
        containerType: 'size',
        cursor: onFrameClick ? 'crosshair' : onTogglePlay ? 'pointer' : undefined,
        userSelect: 'none',
      }}
    >
      {/* A-roll: one element per take so switching clips does not reload */}
      <Box style={{ position: 'absolute', inset: 0, filter: filter || undefined }}>
        <Box
          style={{
            position: 'absolute',
            inset: 0,
            overflow: 'hidden',
            transform: trLook?.transform,
            clipPath: trLook?.clipPath,
            opacity: trLook?.opacity,
            filter: [clipFx, trLook?.filter].filter(Boolean).join(' ') || undefined,
          }}
        >
        {takes.map((key) => {
          const media = mediaResolver({ kind: 'take', key });
          const isActive = active?.clip.takeKey === key;
          return media?.url ? (
            <video
              key={key}
              ref={(el) => {
                if (el) takeRefs.current.set(key, el);
                else takeRefs.current.delete(key);
              }}
              src={media.url}
              poster={media.thumbUrl}
              playsInline
              preload="auto"
              muted={!isActive}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition:
                  isActive && active ? facePosition(active.clip) : '50% 50%',
                visibility: isActive ? 'visible' : 'hidden',
                transform: isActive && zoom && zoom.scale > 1.001 ? `scale(${zoom.scale.toFixed(3)})` : undefined,
                transformOrigin: zoom ? `${(zoom.x * 100).toFixed(1)}% ${(zoom.y * 100).toFixed(1)}%` : undefined,
              }}
            />
          ) : null;
        })}
        {clipVignette && (
          <Box aria-hidden style={{ position: 'absolute', inset: 0, background: clipVignette, pointerEvents: 'none' }} />
        )}
        </Box>
        {trLook?.wash && (
          <Box
            aria-hidden
            style={{
              position: 'absolute',
              inset: 0,
              background: trLook.wash.color === 'black' ? cssVar.bg.inverse : cssVar.overlay.onMedia,
              opacity: trLook.wash.opacity,
              pointerEvents: 'none',
            }}
          />
        )}
        {!active && (
          <EmptyFrame
            label={
              timeline.aroll.length ? '' : t('webVideoEditor.preview.noAroll')
            }
          />
        )}
        {active &&
          !mediaResolver({ kind: 'take', key: active.clip.takeKey })?.url && (
            <EmptyFrame label={t('webVideoEditor.preview.loading')} />
          )}

        {brolls.map((c) => (
          <BrollLayer
            key={c.id}
            clip={c}
            ratio={ratio}
            timeMs={timeMs}
            playing={playing}
            mediaResolver={mediaResolver}
          />
        ))}
        {globalVignette && (
          <Box aria-hidden style={{ position: 'absolute', inset: 0, background: globalVignette, pointerEvents: 'none' }} />
        )}
      </Box>

      {/* Animated captions (captions.options set): the vs-captions runtime draws the captions,
          lower thirds, CTA card and text, exactly like the render overlay. */}
      {animated && (
        <CaptionOverlay
          timeline={captionInput}
          timeMs={timeMs}
        />
      )}

      {overlays.filter(({ overlay }) => !animated || ENGINE_DRAWN.has(overlay.kind)).map(({ overlay, index }) => (
        <OverlayLayer
          key={index}
          overlay={overlay}
          timeMs={timeMs}
          mediaResolver={mediaResolver}
          logoText={t('webVideoEditor.preview.logo')}
        />
      ))}

      {line && !animated && (
        <CaptionLayer
          line={line}
          timeMs={timeMs}
          styleId={timeline.captions?.styleId ?? 'bold_pop'}
        />
      )}

      {safeZone && <SafeZoneLayer aspect={timeline.aspect} />}

      {pins?.map((p) => (
        <PinLayer key={p.id} pin={p} onClick={onPinClick} />
      ))}

      {music && musicMedia?.url && (
        <audio ref={musicRef} src={musicMedia.url} preload="auto" loop />
      )}
    </Box>
  );
}

/** Overlays the render engine draws itself (shown here even when the caption runtime draws the rest). */
const ENGINE_DRAWN = new Set<string>(['logo', 'sticker', 'shape']);

const ZONE_LABEL = {
  top: 'webVideoEditor.safe.top',
  bottom: 'webVideoEditor.safe.bottom',
  side: 'webVideoEditor.safe.side',
} as const;

/** Hatched areas that app UI covers on a phone: keep text, faces and the logo out of them. */
function SafeZoneLayer({ aspect }: { aspect: Timeline['aspect'] }) {
  const { t } = useT();
  return (
    <Box aria-hidden style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {safeZones(aspect).map((z) => (
        <Box
          key={z.key}
          style={{
            position: 'absolute',
            left: `${z.x * 100}%`,
            top: `${z.y * 100}%`,
            width: `${z.w * 100}%`,
            height: `${z.h * 100}%`,
            background: `repeating-linear-gradient(135deg, ${cssVar.overlay.scrim} 0 6px, transparent 6px 12px)`,
            outline: `1px dashed ${cssVar.status.warning.border}`,
            outlineOffset: -1,
            display: 'flex',
            alignItems: z.key === 'side' ? 'flex-start' : 'center',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          <Text
            size="10px"
            fw={700}
            px={4}
            style={{
              color: cssVar.overlay.onMedia,
              background: cssVar.overlay.scrimStrong,
              borderRadius: 4,
              writingMode: z.key === 'side' ? 'vertical-rl' : undefined,
              marginTop: z.key === 'side' ? 6 : 0,
            }}
          >
            {t(ZONE_LABEL[z.key])}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

function PinLayer({ pin, onClick }: { pin: PreviewPin; onClick?: (id: string) => void }) {
  const bg = pin.resolved ? cssVar.status.success.fg : cssVar.action.primary;
  return (
    <Box
      role={onClick && !pin.draft ? 'button' : undefined}
      aria-label={pin.label}
      onClick={(e) => {
        if (!onClick || pin.draft) return;
        e.stopPropagation();
        onClick(pin.id);
      }}
      style={{
        position: 'absolute',
        left: `${pin.x * 100}%`,
        top: `${pin.y * 100}%`,
        transform: 'translate(-50%, -100%)',
        minWidth: 26,
        height: 26,
        padding: '0 6px',
        borderRadius: '13px 13px 13px 2px',
        display: 'grid',
        placeItems: 'center',
        background: pin.draft ? cssVar.overlay.scrimStrong : bg,
        color: cssVar.text.onPrimary,
        border: `2px ${pin.draft ? 'dashed' : 'solid'} ${pin.active ? cssVar.overlay.onMedia : 'transparent'}`,
        boxShadow: `0 2px 6px ${cssVar.overlay.scrimStrong}`,
        cursor: onClick && !pin.draft ? 'pointer' : 'default',
        zIndex: pin.active ? 4 : 3,
        fontSize: 12,
        fontWeight: 700,
      }}
    >
      {pin.label}
    </Box>
  );
}

function EmptyFrame({ label }: { label: string }) {
  return (
    <Box
      style={{
        position: 'absolute',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        color: cssVar.overlay.onMediaMuted,
      }}
    >
      <Text size="sm" ta="center" px="md">
        {label}
      </Text>
    </Box>
  );
}

function BrollLayer({
  clip,
  ratio,
  timeMs,
  playing,
  mediaResolver,
}: {
  clip: BrollClip;
  ratio: number;
  timeMs: number;
  playing: boolean;
  mediaResolver: MediaResolver;
}) {
  const { t } = useT();
  const media = clip.mediaKey
    ? mediaResolver({ kind: 'broll', key: clip.mediaKey })
    : null;
  const ref = useRef<HTMLVideoElement | null>(null);
  const { transform, opacity } = brollStyle(clip, timeMs);
  const speed = clipSpeed(clip);
  useEffect(() => {
    if (media?.type !== 'video') return;
    if (ref.current && ref.current.playbackRate !== speed) ref.current.playbackRate = speed;
    syncMedia(ref.current, (timeMs - clip.atMs) * speed, playing);
  }, [media?.type, timeMs, clip.atMs, playing, speed]);

  const pip = clip.layout === 'pip';
  const fx = effectsCss(clip.effects);
  const box: React.CSSProperties = pip && clip.pip
    ? {
        position: 'absolute',
        left: `${clip.pip.x * 100}%`,
        top: `${clip.pip.y * 100}%`,
        width: `${clip.pip.w * 100}%`,
        aspectRatio: ratio < 1 ? '4 / 5' : ratio > 1.01 ? '16 / 9' : '1',
        borderRadius: '4cqmin',
        boxShadow: `0 1cqmin 4cqmin ${cssVar.overlay.scrimStrong}`,
        border: `0.6cqmin solid ${cssVar.overlay.onMedia}`,
      }
    : pip
    ? {
        position: 'absolute',
        right: '5%',
        top: '10%',
        width: ratio > 1 ? '30%' : '42%',
        aspectRatio: String(ratio),
        borderRadius: '4cqmin',
        boxShadow: `0 1cqmin 4cqmin ${cssVar.overlay.scrimStrong}`,
        border: `0.6cqmin solid ${cssVar.overlay.onMedia}`,
      }
    : { position: 'absolute', inset: 0 };
  const fill: React.CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    transform,
    transformOrigin: 'center',
  };

  return (
    <Box
      style={{
        ...box,
        overflow: 'hidden',
        opacity,
        background: cssVar.overlay.mediaSurface,
      }}
    >
      <Box style={{ position: 'absolute', inset: 0, filter: fx || undefined }}>
        {media?.url && media.type === 'video' ? (
          <video
            ref={ref}
            src={media.url}
            muted
            playsInline
            preload="auto"
            style={{ ...fill, position: 'absolute', inset: 0 }}
          />
        ) : media?.url ? (
          <img
            src={media.url}
            alt=""
            draggable={false}
            style={{ ...fill, position: 'absolute', inset: 0 }}
          />
        ) : (
          <Box
            style={{
              position: 'absolute',
              inset: 0,
              display: 'grid',
              placeItems: 'center',
              color: cssVar.overlay.onMediaMuted,
              textAlign: 'center',
              padding: '4cqmin',
            }}
          >
            <div>
              {clip.kind.startsWith('ai_') ? (
                <IconSparkles size={28} />
              ) : clip.kind.endsWith('video') ? (
                <IconVideo size={28} />
              ) : (
                <IconPhoto size={28} />
              )}
              <Text size="xs" mt={4}>
                {clip.mediaKey
                  ? t('webVideoEditor.preview.loading')
                  : t('webVideoEditor.preview.emptySlot')}
              </Text>
            </div>
          </Box>
        )}
      </Box>
    </Box>
  );
}

/** Fade in over the first 250 ms of an overlay. */
const fadeIn = (o: Overlay, ms: number) =>
  Math.min(1, Math.max(0, (ms - o.atMs) / 250));
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function OverlayLayer({
  overlay: o,
  timeMs,
  mediaResolver,
  logoText,
}: {
  overlay: Overlay;
  timeMs: number;
  mediaResolver: MediaResolver;
  logoText: string;
}) {
  const opacity = fadeIn(o, timeMs);
  const shadow = `0 0.4cqmin 1.6cqmin ${cssVar.overlay.scrimStrong}`;
  if (o.kind === 'sticker') return <StickerLayer overlay={o} timeMs={timeMs} mediaResolver={mediaResolver} />;
  if (o.kind === 'shape') return <ShapeLayer overlay={o} opacity={opacity} />;
  if (o.kind === 'logo') {
    const pos = str(o.props.position) || 'top_right';
    const media = str(o.props.mediaKey)
      ? mediaResolver({ kind: 'overlay', key: str(o.props.mediaKey) })
      : null;
    const place: React.CSSProperties = {
      top: pos.startsWith('top') ? '4%' : undefined,
      bottom: pos.startsWith('bottom') ? '4%' : undefined,
      left: pos.endsWith('left') ? '4%' : undefined,
      right: pos.endsWith('right') ? '4%' : undefined,
    };
    return (
      <Box
        style={{ position: 'absolute', ...place, width: '16cqmin', opacity }}
      >
        {media?.url ? (
          <img
            src={media.url}
            alt=""
            draggable={false}
            style={{
              width: '100%',
              maxHeight: '16cqmin',
              objectFit: 'contain',
              display: 'block',
              borderRadius: '1.5cqmin',
            }}
          />
        ) : (
          <Box
            style={{
              aspectRatio: '1',
              borderRadius: '2cqmin',
              border: `0.4cqmin dashed ${cssVar.overlay.onMediaMuted}`,
              display: 'grid',
              placeItems: 'center',
              color: cssVar.overlay.onMediaMuted,
              fontSize: '3cqmin',
              fontWeight: 700,
            }}
          >
            {logoText}
          </Box>
        )}
      </Box>
    );
  }
  if (o.kind === 'lower_third') {
    const slide = (1 - opacity) * -8;
    return (
      <Box
        style={{
          position: 'absolute',
          left: '5%',
          bottom: '30%',
          maxWidth: '80%',
          opacity,
          transform: `translateX(${slide}cqmin)`,
          background: cssVar.overlay.mediaSurface,
          borderLeft: `1.2cqmin solid ${cssVar.action.primary}`,
          borderRadius: '1.5cqmin',
          padding: '2cqmin 3cqmin',
          boxShadow: shadow,
          color: cssVar.overlay.onMedia,
        }}
      >
        <div
          style={{ fontWeight: 800, fontSize: '4.6cqmin', lineHeight: 1.15 }}
        >
          {str(o.props.title)}
        </div>
        {str(o.props.subtitle) && (
          <div
            style={{ fontSize: '3.2cqmin', color: cssVar.overlay.onMediaMuted }}
          >
            {str(o.props.subtitle)}
          </div>
        )}
      </Box>
    );
  }
  if (o.kind === 'cta') {
    return (
      <Box
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: '8%',
          display: 'grid',
          placeItems: 'center',
          opacity,
          transform: `scale(${0.9 + 0.1 * opacity})`,
        }}
      >
        <Box
          style={{
            background: cssVar.action.primary,
            color: cssVar.text.onPrimary,
            borderRadius: '10cqmin',
            padding: '2.4cqmin 6cqmin',
            textAlign: 'center',
            boxShadow: shadow,
            maxWidth: '86%',
          }}
        >
          <div style={{ fontWeight: 800, fontSize: '4.8cqmin' }}>
            {str(o.props.text)}
          </div>
          {str(o.props.subtext) && (
            <div
              style={{
                fontSize: '3.2cqmin',
                color: cssVar.text.onPrimaryMuted,
              }}
            >
              {str(o.props.subtext)}
            </div>
          )}
        </Box>
      </Box>
    );
  }
  const pos = str(o.props.position) || 'top';
  return (
    <Box
      style={{
        position: 'absolute',
        left: '6%',
        right: '6%',
        top: pos === 'top' ? '12%' : pos === 'center' ? '45%' : undefined,
        bottom: pos === 'bottom' ? '12%' : undefined,
        textAlign: 'center',
        opacity,
        color: cssVar.overlay.onMedia,
        fontWeight: 800,
        fontSize: '6cqmin',
        textShadow: shadow,
      }}
    >
      {str(o.props.text)}
    </Box>
  );
}

const pnum = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Emoji / picture sticker, animated like the render (pop, fade, bounce, spin). */
function StickerLayer({
  overlay: o,
  timeMs,
  mediaResolver,
}: {
  overlay: Overlay;
  timeMs: number;
  mediaResolver: MediaResolver;
}) {
  const p = o.props;
  const local = (timeMs - o.atMs) / 1000;
  const anim = str(p.animation) || 'pop';
  const size = pnum(p.size, 0.22);
  const end = o.durMs / 1000 - local;
  const opacity = anim === 'none' ? 1 : Math.min(1, local / 0.18, Math.max(0, end / 0.2));
  let dy = 0;
  if (anim === 'pop') {
    const q = Math.min(1, Math.max(0, local / 0.35));
    dy = 4 * (1 - q) * Math.cos(q * 4.7);
  } else if (anim === 'bounce') dy = -2.5 * Math.abs(Math.sin(local * 3.6));
  const rot = anim === 'spin' ? (local * 120) % 360 : pnum(p.rotation, 0);
  const media = str(p.mediaKey) ? mediaResolver({ kind: 'overlay', key: str(p.mediaKey) }) : null;
  return (
    <Box
      aria-hidden
      style={{
        position: 'absolute',
        left: `${pnum(p.x, 0.5) * 100}%`,
        top: `${pnum(p.y, 0.3) * 100}%`,
        width: `${size * 100}cqw`,
        transform: `translate(-50%, -50%) translateY(${dy.toFixed(2)}cqh) rotate(${rot.toFixed(1)}deg)`,
        opacity,
        pointerEvents: 'none',
        textAlign: 'center',
        lineHeight: 1,
        fontSize: `${size * 80}cqw`,
      }}
    >
      {media?.url ? (
        <img src={media.url} alt="" draggable={false} style={{ width: '100%', display: 'block' }} />
      ) : (
        str(p.emoji)
      )}
    </Box>
  );
}

/** Box, rounded box, circle, line or arrow (same props as the render's ASS drawing). */
function ShapeLayer({ overlay: o, opacity }: { overlay: Overlay; opacity: number }) {
  const p = o.props;
  const shape = str(p.shape) || 'rect';
  const color = /^#?[0-9a-f]{6}$/i.test(str(p.color)) ? `#${str(p.color).replace('#', '')}` : cssVar.hud.gold;
  const w = pnum(p.w, 0.3);
  const h = shape === 'line' ? pnum(p.h, 0.006) : pnum(p.h, shape === 'circle' ? 0.3 : 0.12);
  const filled = p.filled !== false || shape === 'line' || shape === 'arrow';
  const style: React.CSSProperties = {
    position: 'absolute',
    left: `${pnum(p.x, 0.1) * 100}%`,
    top: `${pnum(p.y, 0.1) * 100}%`,
    width: `${w * 100}%`,
    height: shape === 'circle' && p.h === undefined ? undefined : `${h * 100}%`,
    aspectRatio: shape === 'circle' && p.h === undefined ? '1' : undefined,
    transform: `rotate(${-pnum(p.rotation, 0)}deg)`,
    opacity: opacity * pnum(p.opacity, 1),
    pointerEvents: 'none',
  };
  if (shape === 'arrow')
    return (
      <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" style={style}>
        <polygon points="0,30 65,30 65,0 100,50 65,100 65,70 0,70" fill={color} />
      </svg>
    );
  return (
    <Box
      aria-hidden
      style={{
        ...style,
        background: filled ? color : undefined,
        border: filled ? undefined : `max(2px, 0.8cqmin) solid ${color}`,
        borderRadius: shape === 'circle' ? '50%' : shape === 'rounded' ? '18%' : 0,
      }}
    />
  );
}

function CaptionLayer({
  line,
  timeMs,
  styleId,
}: {
  line: CaptionLine;
  timeMs: number;
  styleId: string;
}) {
  const shadow = `0 0.4cqmin 1.2cqmin ${cssVar.overlay.scrimStrong}`;
  const boxed = styleId === 'boxed';
  const bold = styleId === 'bold_pop' || styleId === 'karaoke';
  return (
    <Box
      style={{
        position: 'absolute',
        left: '6%',
        right: '6%',
        bottom: '18%',
        textAlign: 'center',
        pointerEvents: 'none',
      }}
    >
      <span
        style={{
          display: 'inline',
          padding: boxed ? '0.8cqmin 2cqmin' : undefined,
          background: boxed ? cssVar.overlay.media : undefined,
          borderRadius: boxed ? '1.5cqmin' : undefined,
          boxDecorationBreak: 'clone',
          WebkitBoxDecorationBreak: 'clone',
          fontSize: bold ? '7cqmin' : '5.6cqmin',
          fontWeight: bold ? 900 : 600,
          textTransform: styleId === 'bold_pop' ? 'uppercase' : undefined,
          lineHeight: 1.35,
          textShadow: boxed ? undefined : shadow,
        }}
      >
        {line.words.map(({ word, index }) => {
          const now = timeMs >= word.startMs && timeMs < word.endMs;
          const said = timeMs >= word.endMs;
          let color: string = cssVar.overlay.onMedia;
          if (styleId === 'bold_pop' && now) color = cssVar.hud.gold;
          if (styleId === 'karaoke')
            color = now || said ? cssVar.hud.gold : cssVar.overlay.onMediaMuted;
          return (
            <span
              key={index}
              style={{
                color,
                display: 'inline-block',
                margin: '0 0.22em',
                transform:
                  styleId === 'bold_pop' && now ? 'scale(1.12)' : undefined,
              }}
            >
              {word.text}
            </span>
          );
        })}
      </span>
    </Box>
  );
}
