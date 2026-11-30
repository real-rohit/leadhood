'use client';

import { useState } from 'react';
import { Stack, Text, UnstyledButton } from '@mantine/core';
import {
  isLongCallNote,
  splitCallRecordingBody,
} from '@/utils/internal-note-display';
import { useT } from '@/i18n/app';

/** Call-recording note text with the transcript collapsed until opened. */
export function ExpandableCallNote({
  body,
  color,
}: {
  body: string;
  color?: string;
}) {
  const { t } = useT();
  const { summary, transcript } = splitCallRecordingBody(body);
  const [open, setOpen] = useState(false);
  const longSummary = !transcript && isLongCallNote(summary);
  const textStyle = {
    color,
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
  };

  if (!transcript && !longSummary) {
    if (!summary) return null;
    return (
      <Text size="sm" style={textStyle} mb={4}>
        {summary}
      </Text>
    );
  }

  return (
    <Stack gap={2} mb={4}>
      {summary ? (
        <Text
          size="sm"
          lineClamp={!transcript && !open ? 3 : undefined}
          style={textStyle}
        >
          {summary}
        </Text>
      ) : null}
      {transcript && open ? (
        <Text size="sm" style={textStyle}>
          {transcript}
        </Text>
      ) : null}
      <UnstyledButton
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <Text size="xs" fw={700} style={{ color }}>
          {transcript
            ? open
              ? t('webWork.chat.hideTranscript')
              : t('webWork.chat.showTranscript')
            : open
              ? t('app.showLess')
              : t('app.showMore')}
        </Text>
      </UnstyledButton>
    </Stack>
  );
}
