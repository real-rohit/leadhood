'use client';

import { Box, Group, Text, UnstyledButton } from '@mantine/core';
import { CAPTION_STYLES, type CaptionStyle } from '@/services/videos.service';
import { useT, type AppKey } from '@/i18n/app';

const LABEL: Record<CaptionStyle, AppKey> = {
  bold_pop: 'webVideo.cap.style.bold_pop',
  clean_line: 'webVideo.cap.style.clean_line',
  karaoke: 'webVideo.cap.style.karaoke',
};
const DESC: Record<CaptionStyle, AppKey> = {
  bold_pop: 'webVideo.cap.style.bold_popDesc',
  clean_line: 'webVideo.cap.style.clean_lineDesc',
  karaoke: 'webVideo.cap.style.karaokeDesc',
};

export const captionStyleLabel = (style: CaptionStyle): AppKey => LABEL[style];

/** A still preview of one style: the same look the video gets, drawn with the sample sentence. */
function Preview({ style }: { style: CaptionStyle }) {
  const { t } = useT();
  const sample = t('webVideo.cap.sample').split(' ');
  const active = Math.min(1, sample.length - 1);
  const word = (w: string, i: number) => {
    const on = i === active;
    if (style === 'bold_pop') {
      return (
        <Text key={i} span fw={900} fz={22} c={on ? 'warning' : 'white'} style={{ WebkitTextStroke: '3px black', paintOrder: 'stroke fill', transform: on ? 'scale(1.1)' : undefined, display: 'inline-block' }}>
          {w}{' '}
        </Text>
      );
    }
    if (style === 'clean_line') {
      return (
        <Text key={i} span fw={700} fz={15} c="white" style={{ opacity: i <= active ? 1 : 0.4 }}>
          {w}{' '}
        </Text>
      );
    }
    return (
      <Text key={i} span fw={800} fz={15} c="white" px={4} style={{ WebkitTextStroke: '2px black', paintOrder: 'stroke fill', borderRadius: 6, background: on ? 'var(--mantine-color-warning-filled)' : 'transparent' }}>
        {w}{' '}
      </Text>
    );
  };
  const shown = style === 'bold_pop' ? sample.slice(0, 3) : sample;
  return (
    <Box style={{ background: 'var(--color-overlay-media)', borderRadius: 8, aspectRatio: '16 / 10', display: 'grid', placeItems: 'end center', padding: 10, overflow: 'hidden' }}>
      <Box
        style={{
          textAlign: 'center',
          lineHeight: 1.3,
          ...(style === 'clean_line' ? { background: 'var(--mantine-color-dark-6)', borderRadius: 999, padding: '4px 12px' } : {}),
        }}
      >
        {shown.map(word)}
      </Box>
    </Box>
  );
}

/** Three style cards to pick from (radio group semantics for screen readers). */
export function CaptionStyleCards({
  value,
  onChange,
  disabled,
}: {
  value: CaptionStyle;
  onChange: (style: CaptionStyle) => void;
  disabled?: boolean;
}) {
  const { t } = useT();
  return (
    <Group gap="sm" align="stretch" role="radiogroup" aria-label={t('webVideo.cap.style')} grow preventGrowOverflow={false} wrap="wrap">
      {CAPTION_STYLES.map((s) => {
        const on = s === value;
        return (
          <UnstyledButton
            key={s}
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(s)}
            style={{
              flex: '1 1 160px',
              minWidth: 150,
              padding: 8,
              borderRadius: 12,
              border: `2px solid ${on ? 'var(--mantine-color-primary-filled)' : 'var(--mantine-color-default-border)'}`,
              opacity: disabled ? 0.6 : 1,
            }}
          >
            <Preview style={s} />
            <Text fw={600} size="sm" mt={6}>{t(LABEL[s])}</Text>
            <Text size="xs" c="dimmed">{t(DESC[s])}</Text>
          </UnstyledButton>
        );
      })}
    </Group>
  );
}
