'use client';

/**
 * Phone review bar: the whole video fits the width, comment markers sit on it, drag or tap
 * to move the playhead, tap a marker to open its comment. Editing stays on the web timeline.
 */
import React, { useRef } from 'react';
import { Box } from '@mantine/core';
import { cssVar } from '@/theme/tokens.generated';
import type { EditorComment } from './editor.types';

export function ReviewScrubber({
  durMs,
  playheadMs,
  comments,
  activeId,
  onSeek,
  onSelect,
  label,
}: {
  durMs: number;
  playheadMs: number;
  comments: EditorComment[];
  activeId?: string | null;
  onSeek: (ms: number) => void;
  onSelect?: (id: string) => void;
  /** aria-label of the slider. */
  label: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pct = (ms: number) => `${durMs > 0 ? Math.min(100, Math.max(0, (ms / durMs) * 100)) : 0}%`;
  const seekAt = (clientX: number) => {
    const el = ref.current;
    if (!el || durMs <= 0) return;
    const r = el.getBoundingClientRect();
    onSeek(Math.min(durMs, Math.max(0, ((clientX - r.left) / r.width) * durMs)));
  };
  return (
    <Box
      ref={ref}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.round(durMs)}
      aria-valuenow={Math.round(playheadMs)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onSeek(Math.max(0, playheadMs - 1000));
        if (e.key === 'ArrowRight') onSeek(Math.min(durMs, playheadMs + 1000));
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seekAt(e.clientX);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) seekAt(e.clientX);
      }}
      style={{ position: 'relative', height: 40, touchAction: 'none', cursor: 'pointer' }}
    >
      <Box
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 22,
          height: 6,
          borderRadius: 3,
          background: cssVar.border.default,
        }}
      />
      <Box
        style={{
          position: 'absolute',
          left: 0,
          width: pct(playheadMs),
          top: 22,
          height: 6,
          borderRadius: 3,
          background: cssVar.action.primary,
        }}
      />
      {comments.map((c) => {
        const tone = c.status === 'resolved' ? cssVar.status.success : cssVar.status.danger;
        const active = c.id === activeId;
        return (
          <Box
            key={c.id}
            role="button"
            aria-label={c.title ?? c.label}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelect?.(c.id);
            }}
            style={{
              position: 'absolute',
              left: pct(c.startMs),
              top: 0,
              transform: 'translateX(-50%)',
              minWidth: 20,
              height: 18,
              padding: '0 4px',
              borderRadius: 9,
              fontSize: 10,
              fontWeight: 700,
              display: 'grid',
              placeItems: 'center',
              background: active ? tone.fg : tone.bg,
              color: active ? cssVar.text.onPrimary : tone.fg,
              border: `1px solid ${tone.border}`,
              zIndex: active ? 3 : 2,
            }}
          >
            {c.label}
          </Box>
        );
      })}
      <Box
        style={{
          position: 'absolute',
          left: pct(playheadMs),
          top: 17,
          width: 16,
          height: 16,
          marginLeft: -8,
          borderRadius: 8,
          background: cssVar.action.primary,
          border: `2px solid ${cssVar.bg.card}`,
          pointerEvents: 'none',
        }}
      />
    </Box>
  );
}
