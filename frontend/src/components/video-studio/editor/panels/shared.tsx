'use client';

import React from 'react';
import { NumberInput, Stack, Text } from '@mantine/core';
import type { TimelineAction } from '../timelineReducer';
import type { MediaResolver, StudioEditorActions } from '../editor.types';
import type { Timeline } from '../timeline.types';

/** What every panel gets from the editor. */
export interface PanelProps {
  timeline: Timeline;
  dispatch: (action: TimelineAction) => void;
  mediaResolver: MediaResolver;
  actions: StudioEditorActions;
  playheadMs: number;
  readOnly?: boolean;
}

/** A time in seconds (one decimal) stored as milliseconds. */
export function SecondsInput({
  label,
  valueMs,
  onChangeMs,
  minMs = 0,
  disabled,
}: {
  label: string;
  valueMs: number;
  onChangeMs: (ms: number) => void;
  minMs?: number;
  disabled?: boolean;
}) {
  return (
    <NumberInput
      label={label}
      size="xs"
      value={+(valueMs / 1000).toFixed(1)}
      min={minMs / 1000}
      step={0.1}
      decimalScale={1}
      suffix=" s"
      disabled={disabled}
      onChange={(v) => {
        const n = typeof v === 'number' ? v : parseFloat(v);
        if (Number.isFinite(n))
          onChangeMs(Math.max(minMs, Math.round(n * 1000)));
      }}
    />
  );
}

export function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <Stack gap={6}>
      <div>
        <Text size="sm" fw={600}>
          {title}
        </Text>
        {hint && (
          <Text size="xs" c="dimmed">
            {hint}
          </Text>
        )}
      </div>
      {children}
    </Stack>
  );
}
