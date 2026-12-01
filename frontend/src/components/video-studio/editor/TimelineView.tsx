'use client';

/**
 * The tracks: A-roll, B-roll, captions, music, overlays. Drag a clip to move it, drag its
 * edges to trim, click the ruler to move the playhead. While a drag runs, `onDrag` gets the
 * edit to show live; when it ends, `onCommit` gets the final edit (one undo step per drag).
 */
import React, { memo, useEffect, useRef } from 'react';
import { Box, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { cssVar } from '@/theme/tokens.generated';
import { useT, type AppKey } from '@/i18n/app';
import {
  arollDurMs,
  timelineDurationMs,
  type Timeline,
} from './timeline.types';
import type { ClipRef, TimelineAction, TrackKind } from './timelineReducer';
import { formatMs, snapMs, snapPoints, snapRange } from './timeline.utils';
import type { EditorComment, EditorCommentDraft, MediaResolver } from './editor.types';
import { BROLL_KIND_LABEL, OVERLAY_LABEL, label } from './labels';
import { POINT_COMMENT_MS, markerLanes, rangeFromDrag } from './review.utils';
import { Waveform, usePeaks } from './Waveform';
import { cutsOf, transitionInto } from './pro/pro.utils';

const LABEL_W = 92;
const RULER_H = 26;
const EDGE_PX = 8;
/** Snap when within this many pixels of a point. */
const SNAP_PX = 8;
/** Moves under this many pixels count as a click. */
const CLICK_PX = 3;

/** Rows drawn in this order. `voice` mirrors the A-roll audio; `comments` only shows with review on. */
type RowKind = TrackKind | 'voice' | 'comments';
const ROWS: { track: RowKind; key: AppKey; h: number }[] = [
  { track: 'aroll', key: 'webVideoEditor.track.aroll', h: 44 },
  { track: 'broll', key: 'webVideoEditor.track.broll', h: 44 },
  { track: 'overlays', key: 'webVideoEditor.track.overlays', h: 32 },
  { track: 'captions', key: 'webVideoEditor.track.captions', h: 30 },
  { track: 'voice', key: 'webVideoEditor.track.voice', h: 30 },
  { track: 'music', key: 'webVideoEditor.track.music', h: 30 },
  { track: 'comments', key: 'webVideoEditor.track.comments', h: 30 },
];
const rowsFor = (review: boolean) => ROWS.filter((r) => review || r.track !== 'comments');

const TONE: Record<RowKind, { bg: string; border: string; fg: string }> = {
  aroll: cssVar.status.info,
  broll: cssVar.status.success,
  captions: cssVar.status.caution,
  music: cssVar.status.warning,
  voice: cssVar.status.info,
  comments: cssVar.status.danger,
  overlays: {
    bg: cssVar.action.primarySoft,
    border: cssVar.action.primary,
    fg: cssVar.text.primary,
  },
};

export interface TimelineViewProps {
  timeline: Timeline;
  pxPerMs: number;
  playheadMs: number;
  selection: ClipRef | null;
  snap: boolean;
  readOnly?: boolean;
  mediaResolver: MediaResolver;
  /** Keep the playhead in view (while playing). */
  follow?: boolean;
  onSeek: (ms: number) => void;
  onSelect: (ref: ClipRef | null) => void;
  onDrag: (action: TimelineAction | null) => void;
  onCommit: (action: TimelineAction) => void;
  onSelectMusic: () => void;
  onZoom: (factor: number) => void;
  /** Review comments drawn on their own row (row hidden when undefined). */
  comments?: EditorComment[];
  activeCommentId?: string | null;
  commentDraft?: EditorCommentDraft | null;
  onSelectComment?: (id: string) => void;
  onRangeComment?: (range: { startMs: number; endMs: number }) => void;
}

const sameRef = (a: ClipRef | null, b: ClipRef | null) =>
  !!a &&
  !!b &&
  a.track === b.track &&
  ('id' in a
    ? 'id' in b && a.id === b.id
    : 'index' in b && a.index === b.index);

/** Lane per item so overlapping B-roll / overlays sit one under the other. */
function lanesFor(items: Item[]): { lane: Map<Item, number>; count: number } {
  const ends: number[] = [];
  const lane = new Map<Item, number>();
  [...items]
    .sort((a, b) => a.atMs - b.atMs)
    .forEach((it) => {
      let i = ends.findIndex((end) => end <= it.atMs);
      if (i < 0) i = ends.push(0) - 1;
      ends[i] = it.atMs + it.durMs;
      lane.set(it, i);
    });
  return { lane, count: Math.max(1, ends.length) };
}

interface Item {
  ref: ClipRef;
  atMs: number;
  durMs: number;
  text: string;
  thumb?: string;
  /** For A-roll end trims. */
  maxSrcOutMs?: number;
}

/** Row heights: B-roll and overlay rows grow when items overlap. */
function rowHeights(t: Timeline, comments?: EditorComment[]): Record<RowKind, number> {
  const out = Object.fromEntries(ROWS.map((r) => [r.track, r.h])) as Record<
    RowKind,
    number
  >;
  const lanes = (spans: { atMs: number; durMs: number }[]) =>
    lanesFor(
      spans.map((x) => ({ ...x, ref: { track: 'broll', id: '' }, text: '' })),
    ).count;
  for (const r of ROWS) {
    const n =
      r.track === 'broll'
        ? lanes(t.broll)
        : r.track === 'overlays'
          ? lanes(t.overlays)
          : r.track === 'comments'
            ? markerLanes(comments ?? []).count
            : 1;
    out[r.track] = n * (r.h - 4) + 4;
    if (n === 1) out[r.track] = r.h;
  }
  return out;
}

export function TimelineView(props: TimelineViewProps) {
  const { timeline, pxPerMs, playheadMs, follow, onSeek, onZoom } = props;
  const { t } = useT();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Tracks read the playhead only when a drag starts (for snapping), so they need not redraw as it moves.
  const playheadRef = useRef(playheadMs);
  useEffect(() => {
    playheadRef.current = playheadMs;
  }, [playheadMs]);
  const durMs = timelineDurationMs(timeline);
  const heights = rowHeights(timeline, props.comments);
  const rows = rowsFor(!!props.comments);
  const widthPx = Math.max(600, (durMs + 4000) * pxPerMs);

  useEffect(() => {
    const el = scrollRef.current;
    if (!follow || !el) return;
    const x = playheadMs * pxPerMs;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 40)
      el.scrollLeft = Math.max(0, x - 60);
  }, [follow, playheadMs, pxPerMs]);

  // Ctrl / Cmd + wheel zooms (needs a non-passive listener to stop the page zoom).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      onZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onZoom]);

  const seekFromEvent = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    onSeek(Math.max(0, (e.clientX - rect.left) / pxPerMs));
  };

  return (
    <Box
      style={{
        display: 'flex',
        border: `1px solid ${cssVar.border.default}`,
        borderRadius: 8,
        overflow: 'hidden',
        background: cssVar.bg.card,
      }}
    >
      <Box
        style={{
          width: LABEL_W,
          flexShrink: 0,
          borderRight: `1px solid ${cssVar.border.default}`,
          background: cssVar.bg.subtle,
        }}
      >
        <Box
          h={RULER_H}
          px={8}
          style={{ display: 'flex', alignItems: 'center' }}
        >
          <Text size="xs" c="dimmed" ff="monospace">
            {formatMs(playheadMs)}
          </Text>
        </Box>
        {rows.map((r) => (
          <Box
            key={r.track}
            h={heights[r.track]}
            px={8}
            style={{
              display: 'flex',
              alignItems: 'center',
              borderTop: `1px solid ${cssVar.border.default}`,
            }}
          >
            <Text size="xs" fw={600} c="dimmed" truncate>
              {t(r.key)}
            </Text>
          </Box>
        ))}
      </Box>

      <Box
        ref={scrollRef}
        style={{
          overflowX: 'auto',
          overflowY: 'hidden',
          flex: 1,
          position: 'relative',
        }}
      >
        <Box style={{ width: widthPx, position: 'relative' }}>
          <Ruler
            widthPx={widthPx}
            pxPerMs={pxPerMs}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              seekFromEvent(e);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                seekFromEvent(e);
            }}
          />
          <Tracks
            timeline={timeline}
            pxPerMs={pxPerMs}
            selection={props.selection}
            snap={props.snap}
            readOnly={props.readOnly}
            mediaResolver={props.mediaResolver}
            onSelect={props.onSelect}
            onDrag={props.onDrag}
            onCommit={props.onCommit}
            onSelectMusic={props.onSelectMusic}
            durMs={durMs}
            heights={heights}
            rows={rows}
            playheadRef={playheadRef}
          />
          {props.comments && (
            <CommentsRow
              top={RULER_H + rows.filter((r) => r.track !== 'comments').reduce((n, r) => n + heights[r.track], 0)}
              height={heights.comments}
              comments={props.comments}
              activeId={props.activeCommentId ?? null}
              draft={props.commentDraft ?? null}
              pxPerMs={pxPerMs}
              durMs={durMs}
              onSelect={props.onSelectComment}
              onRange={props.onRangeComment}
            />
          )}
          <Box
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: playheadMs * pxPerMs,
              width: 2,
              marginLeft: -1,
              background: cssVar.status.danger.fg,
              pointerEvents: 'none',
              zIndex: 5,
            }}
          />
        </Box>
      </Box>
    </Box>
  );
}

/** Tick marks every 1/2/5/10… seconds, whatever fits about 80 px apart. */
function Ruler({
  widthPx,
  pxPerMs,
  onPointerDown,
  onPointerMove,
}: {
  widthPx: number;
  pxPerMs: number;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const steps = [100, 250, 500, 1000, 2000, 5000, 10000, 30000, 60000];
  const step = steps.find((s) => s * pxPerMs >= 80) ?? 60000;
  const ticks: number[] = [];
  for (let ms = 0; ms * pxPerMs <= widthPx; ms += step) ticks.push(ms);
  return (
    <Box
      h={RULER_H}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      style={{
        position: 'relative',
        cursor: 'col-resize',
        background: cssVar.bg.subtle,
        touchAction: 'none',
      }}
    >
      {ticks.map((ms) => (
        <Box
          key={ms}
          style={{
            position: 'absolute',
            left: ms * pxPerMs,
            top: 0,
            bottom: 0,
            borderLeft: `1px solid ${cssVar.border.strong}`,
            paddingLeft: 3,
          }}
        >
          <Text
            size="10px"
            c="dimmed"
            ff="monospace"
            style={{ lineHeight: `${RULER_H - 6}px` }}
          >
            {formatMs(ms, step < 1000)}
          </Text>
        </Box>
      ))}
    </Box>
  );
}

type TracksProps = Pick<
  TimelineViewProps,
  | 'timeline'
  | 'pxPerMs'
  | 'selection'
  | 'snap'
  | 'readOnly'
  | 'mediaResolver'
  | 'onSelect'
  | 'onDrag'
  | 'onCommit'
  | 'onSelectMusic'
> & {
  durMs: number;
  heights: Record<RowKind, number>;
  rows: typeof ROWS;
  playheadRef: React.RefObject<number>;
};

/** Clip rows. Memoised so the playhead moving does not redraw every clip. */
const Tracks = memo(function Tracks({
  timeline,
  pxPerMs,
  playheadRef,
  selection,
  snap,
  readOnly,
  mediaResolver,
  onSelect,
  onDrag,
  onCommit,
  onSelectMusic,
  durMs,
  heights,
  rows,
}: TracksProps) {
  const { t } = useT();
  const items: Record<TrackKind, Item[]> & Partial<Record<RowKind, Item[]>> = {
    aroll: [...timeline.aroll]
      .sort((a, b) => a.atMs - b.atMs)
      .map((c, i) => ({
        ref: { track: 'aroll', id: c.id },
        atMs: c.atMs,
        durMs: arollDurMs(c),
        text: t('webVideoEditor.clip.take', { n: i + 1 }),
        thumb: mediaResolver({ kind: 'take', key: c.takeKey })?.thumbUrl,
        maxSrcOutMs: mediaResolver({ kind: 'take', key: c.takeKey })
          ?.durationMs,
      })),
    broll: timeline.broll.map((c) => {
      const m = c.mediaKey
        ? mediaResolver({ kind: 'broll', key: c.mediaKey })
        : null;
      return {
        ref: { track: 'broll', id: c.id },
        atMs: c.atMs,
        durMs: c.durMs,
        text: c.mediaKey
          ? label(t, BROLL_KIND_LABEL, c.kind)
          : t('webVideoEditor.clip.emptySlot'),
        thumb: m?.thumbUrl ?? (m?.type === 'image' ? m.url : undefined),
      };
    }),
    captions: (timeline.captions?.words ?? []).map((w, index) => ({
      ref: { track: 'captions', index },
      atMs: w.startMs,
      durMs: Math.max(1, w.endMs - w.startMs),
      text: w.text,
    })),
    music: [],
    overlays: timeline.overlays.map((o, index) => ({
      ref: { track: 'overlays', index },
      atMs: o.atMs,
      durMs: o.durMs,
      text: label(t, OVERLAY_LABEL, o.kind),
    })),
  };

  const drag = useRef<{
    item: Item;
    mode: 'move' | 'start' | 'end';
    x0: number;
    points: number[];
    action: TimelineAction | null;
    moved: boolean;
  } | null>(null);

  const down = (e: React.PointerEvent<HTMLDivElement>, item: Item) => {
    e.stopPropagation();
    if (readOnly) {
      onSelect(item.ref);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const edges = item.ref.track !== 'captions' || rect.width > EDGE_PX * 3;
    const mode =
      edges && x < EDGE_PX
        ? 'start'
        : edges && x > rect.width - EDGE_PX
          ? 'end'
          : 'move';
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      item,
      mode,
      x0: e.clientX,
      points: snapPoints(timeline, playheadRef.current, item.ref),
      action: null,
      moved: false,
    };
  };

  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < CLICK_PX) return;
    d.moved = true;
    const dMs = dx / pxPerMs;
    const th = snap && !e.altKey ? SNAP_PX / pxPerMs : -1;
    const { item } = d;
    let action: TimelineAction;
    if (d.mode === 'move') {
      const at = Math.max(0, item.atMs + dMs);
      action = {
        type: 'move',
        ref: item.ref,
        atMs:
          item.ref.track === 'aroll'
            ? at
            : snapRange(at, item.durMs, d.points, th),
      };
    } else {
      const edge = d.mode === 'start' ? item.atMs : item.atMs + item.durMs;
      const at = snapMs(edge + dMs, d.points, th).value;
      action = {
        type: 'trim',
        ref: item.ref,
        edge: d.mode,
        atMs: at,
        maxSrcOutMs: item.maxSrcOutMs,
      };
    }
    d.action = action;
    onDrag(action);
  };

  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (!d) return;
    onDrag(null);
    if (d.moved && d.action) onCommit(d.action);
    onSelect(d.item.ref);
  };

  return (
    <>
      {rows.map((r) => {
        if (r.track === 'comments')
          return <Box key={r.track} h={heights[r.track]} style={{ borderTop: `1px solid ${cssVar.border.default}` }} />;
        if (r.track === 'voice')
          return (
            <Box key={r.track} h={heights[r.track]} style={{ position: 'relative', borderTop: `1px solid ${cssVar.border.default}` }}>
              {timeline.aroll.map((c) => (
                <VoiceClip
                  key={c.id}
                  clip={c}
                  pxPerMs={pxPerMs}
                  height={r.h - 6}
                  mediaResolver={mediaResolver}
                  selected={sameRef(selection, { track: 'aroll', id: c.id })}
                  onSelect={() => onSelect({ track: 'aroll', id: c.id })}
                />
              ))}
            </Box>
          );
        const track = r.track;
        const { lane } = lanesFor(items[track]);
        const laneH = r.h - 6;
        return (
          <Box
            key={r.track}
            h={heights[r.track]}
            onPointerDown={() => onSelect(null)}
            style={{
              position: 'relative',
              borderTop: `1px solid ${cssVar.border.default}`,
            }}
          >
            {track === 'music' ? (
              timeline.audio.music ? (
                <MusicClip
                  music={timeline.audio.music}
                  height={r.h - 6}
                  widthPx={Math.max(40, durMs * pxPerMs)}
                  durMs={durMs}
                  mediaResolver={mediaResolver}
                  onSelect={onSelectMusic}
                />
              ) : null
            ) : (
              items[track].map((it) => (
                <ClipBox
                  key={'id' in it.ref ? it.ref.id : it.ref.index}
                  top={3 + (lane.get(it) ?? 0) * (laneH + 2)}
                  height={laneH}
                  left={it.atMs * pxPerMs}
                  width={Math.max(4, it.durMs * pxPerMs)}
                  tone={TONE[track]}
                  selected={sameRef(selection, it.ref)}
                  text={
                    track === 'captions'
                      ? it.text
                      : `${it.text} · ${(it.durMs / 1000).toFixed(1)}s`
                  }
                  thumb={it.thumb}
                  compact={track === 'captions'}
                  resizable={!readOnly}
                  onPointerDown={(e) => down(e, it)}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={up}
                />
              ))
            )}
            {track === 'aroll' &&
              cutsOf(timeline).map((cut) => {
                const tr = transitionInto(timeline, cut.into);
                return (
                  <Tooltip
                    key={`cut-${cut.into.id}`}
                    label={tr ? t(`webVideoPro.tr.${tr.type}` as AppKey) : t('webVideoPro.transition.marker')}
                  >
                    <UnstyledButton
                      aria-label={t('webVideoPro.transition.marker')}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onSelect({ track: 'aroll', id: cut.into.id })}
                      style={{
                        position: 'absolute',
                        left: cut.atMs * pxPerMs - 8,
                        top: r.h / 2 - 8,
                        width: 16,
                        height: 16,
                        transform: 'rotate(45deg)',
                        borderRadius: 3,
                        zIndex: 2,
                        background: tr ? cssVar.hud.gold : cssVar.bg.card,
                        border: `1px solid ${tr ? cssVar.hud.gold : cssVar.border.default}`,
                        boxShadow: `0 1px 3px ${cssVar.overlay.scrim}`,
                      }}
                    />
                  </Tooltip>
                );
              })}
          </Box>
        );
      })}
    </>
  );
});

function ClipBox({
  top,
  height,
  left,
  width,
  tone,
  selected,
  text,
  thumb,
  compact,
  resizable,
  ...handlers
}: {
  top: number;
  height: number;
  left: number;
  width: number;
  tone: { bg: string; border: string; fg: string };
  selected: boolean;
  text: string;
  thumb?: string;
  compact?: boolean;
  resizable?: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (e: React.PointerEvent<HTMLDivElement>) => void;
}) {
  const handle: React.CSSProperties = {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: EDGE_PX,
    cursor: 'ew-resize',
  };
  return (
    <Box
      {...handlers}
      title={text}
      style={{
        position: 'absolute',
        left,
        width,
        top,
        height,
        background: tone.bg,
        border: `${selected ? 2 : 1}px solid ${selected ? cssVar.border.focus : tone.border}`,
        borderRadius: compact ? 4 : 6,
        overflow: 'hidden',
        cursor: 'grab',
        touchAction: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 4,
        paddingInline: compact ? 3 : EDGE_PX,
        zIndex: selected ? 2 : 1,
      }}
    >
      {thumb && !compact && (
        <img
          src={thumb}
          alt=""
          draggable={false}
          style={{
            height: '100%',
            aspectRatio: '1',
            objectFit: 'cover',
            borderRadius: 3,
            flexShrink: 0,
            pointerEvents: 'none',
          }}
        />
      )}
      <Text
        size={compact ? '10px' : 'xs'}
        fw={600}
        truncate
        style={{ color: tone.fg, pointerEvents: 'none' }}
      >
        {text}
      </Text>
      {resizable && !compact && (
        <>
          <Box style={{ ...handle, left: 0 }} />
          <Box style={{ ...handle, right: 0 }} />
        </>
      )}
    </Box>
  );
}

/** Voice row: the A-roll clip's own stretch of the take's waveform. Click selects the clip. */
function VoiceClip({
  clip,
  pxPerMs,
  height,
  mediaResolver,
  selected,
  onSelect,
}: {
  clip: Timeline['aroll'][number];
  pxPerMs: number;
  height: number;
  mediaResolver: MediaResolver;
  selected: boolean;
  onSelect: () => void;
}) {
  const media = mediaResolver({ kind: 'take', key: clip.takeKey });
  const data = usePeaks(media?.peaks ? undefined : media?.url || undefined, media?.peaks ?? null);
  const widthPx = Math.max(4, arollDurMs(clip) * pxPerMs);
  return (
    <Box
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      style={{
        position: 'absolute',
        left: clip.atMs * pxPerMs,
        top: 3,
        width: widthPx,
        height,
        borderRadius: 6,
        overflow: 'hidden',
        background: TONE.voice.bg,
        border: `${selected ? 2 : 1}px solid ${selected ? cssVar.border.focus : TONE.voice.border}`,
        cursor: 'pointer',
      }}
    >
      <Waveform
        data={data}
        fromMs={clip.srcInMs}
        toMs={clip.srcOutMs}
        widthPx={widthPx}
        height={height - 2}
        color={TONE.voice.fg}
      />
    </Box>
  );
}

/** Music row: the track's waveform under the whole video (it loops), with its name. */
function MusicClip({
  music,
  height,
  widthPx,
  durMs,
  mediaResolver,
  onSelect,
}: {
  music: NonNullable<Timeline['audio']['music']>;
  height: number;
  widthPx: number;
  durMs: number;
  mediaResolver: MediaResolver;
  onSelect: () => void;
}) {
  const media = mediaResolver({ kind: 'music', key: music.trackKey });
  const data = usePeaks(media?.peaks ? undefined : media?.url || undefined, media?.peaks ?? null);
  return (
    <Box
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      title={media?.label ?? music.trackKey}
      style={{
        position: 'absolute',
        left: 0,
        top: 3,
        width: widthPx,
        height,
        borderRadius: 6,
        overflow: 'hidden',
        background: TONE.music.bg,
        border: `1px solid ${TONE.music.border}`,
        cursor: 'pointer',
      }}
    >
      <Waveform data={data} fromMs={0} toMs={durMs} widthPx={widthPx} height={height - 2} color={TONE.music.fg} loop />
      <Text
        size="10px"
        fw={700}
        px={6}
        truncate
        style={{
          position: 'absolute',
          left: 4,
          top: 2,
          color: TONE.music.fg,
          background: cssVar.bg.card,
          borderRadius: 3,
          pointerEvents: 'none',
          maxWidth: '60%',
        }}
      >
        {`${media?.label ?? music.trackKey} · ${Math.round(music.volume * 100)}%`}
      </Text>
    </Box>
  );
}

/** Comments row: a marker per comment (range or moment); drag across it to start a range comment. */
function CommentsRow({
  top,
  height,
  comments,
  activeId,
  draft,
  pxPerMs,
  durMs,
  onSelect,
  onRange,
}: {
  top: number;
  height: number;
  comments: EditorComment[];
  activeId: string | null;
  draft: EditorCommentDraft | null;
  pxPerMs: number;
  durMs: number;
  onSelect?: (id: string) => void;
  onRange?: (range: { startMs: number; endMs: number }) => void;
}) {
  const { t } = useT();
  const drag = useRef<{ x0: number; ms0: number } | null>(null);
  const [live, setLive] = React.useState<{ startMs: number; endMs: number } | null>(null);
  const { lane, count } = markerLanes(comments);
  const laneH = Math.max(16, (height - 6) / count - 2);
  const msAt = (e: React.PointerEvent<HTMLDivElement>) =>
    (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerMs;
  const shown = live ?? draft;

  return (
    <Box
      data-testid="comments-row"
      onPointerDown={(e) => {
        if (!onRange) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const ms = msAt(e);
        drag.current = { x0: e.clientX, ms0: ms };
        setLive({ startMs: ms, endMs: ms });
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        setLive(rangeFromDrag(d.ms0, msAt(e), durMs, 0));
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        setLive(null);
        if (!d || !onRange) return;
        onRange(rangeFromDrag(d.ms0, msAt(e), durMs));
      }}
      onPointerCancel={() => {
        drag.current = null;
        setLive(null);
      }}
      title={t('webVideoEditor.track.commentsHint')}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top,
        height,
        cursor: onRange ? 'text' : undefined,
        touchAction: 'none',
        background: cssVar.bg.subtle,
      }}
    >
      {comments.length === 0 && !shown && (
        <Text size="10px" c="dimmed" px={8} style={{ lineHeight: `${height}px`, pointerEvents: 'none' }}>
          {t('webVideoEditor.track.commentsHint')}
        </Text>
      )}
      {shown && (
        <Box
          style={{
            position: 'absolute',
            left: shown.startMs * pxPerMs,
            width: Math.max(3, (shown.endMs - shown.startMs) * pxPerMs),
            top: 2,
            bottom: 2,
            borderRadius: 4,
            border: `2px dashed ${cssVar.action.primary}`,
            background: cssVar.action.primaryFaint,
            pointerEvents: 'none',
          }}
        />
      )}
      {comments.map((c) => {
        const point = c.endMs <= c.startMs;
        const active = c.id === activeId;
        const tone = c.status === 'resolved' ? cssVar.status.success : cssVar.status.danger;
        return (
          <Box
            key={c.id}
            role="button"
            aria-label={c.title ?? c.label}
            title={c.title}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect?.(c.id);
            }}
            style={{
              position: 'absolute',
              left: c.startMs * pxPerMs - (point ? 9 : 0),
              width: point ? 18 : Math.max(18, (c.endMs - c.startMs) * pxPerMs),
              minWidth: point ? 18 : POINT_COMMENT_MS * pxPerMs,
              top: 3 + (lane.get(c.id) ?? 0) * (laneH + 2),
              height: laneH,
              borderRadius: point ? 9 : 4,
              background: active ? tone.fg : tone.bg,
              border: `1px solid ${tone.border}`,
              color: active ? cssVar.text.onPrimary : tone.fg,
              opacity: c.status === 'resolved' && !active ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: point ? 'center' : 'flex-start',
              paddingInline: point ? 0 : 5,
              fontSize: 10,
              fontWeight: 700,
              cursor: 'pointer',
              zIndex: active ? 3 : 2,
              overflow: 'hidden',
              whiteSpace: 'nowrap',
            }}
          >
            {c.label}
          </Box>
        );
      })}
    </Box>
  );
}
