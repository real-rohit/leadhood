'use client';

import { Box, Text } from '@mantine/core';
import { formatDayLabel } from '@/utils/chat-datetime';

export function ChatDateDivider({
  date,
  variant = 'whatsapp',
}: {
  date: string | Date;
  variant?: 'whatsapp' | 'default';
}) {
  const label = formatDayLabel(date);

  if (variant === 'whatsapp') {
    return (
      <Box style={{ display: 'flex', justifyContent: 'center', margin: '10px 0 6px' }}>
        <Text
          size="xs"
          style={{
            background: 'color-mix(in srgb, var(--mantine-color-neutral-2) 92%, transparent)',
            color: 'var(--color-text-secondary)',
            padding: '5px 12px',
            borderRadius: 8,
            boxShadow: '0 1px 0.5px color-mix(in srgb, var(--mantine-color-ink-9) 13%, transparent)',
            fontWeight: 500,
            fontSize: 12,
          }}
        >
          {label}
        </Text>
      </Box>
    );
  }

  return (
    <Box style={{ display: 'flex', justifyContent: 'center', margin: '8px 0' }}>
      <Text size="xs" c="dimmed" fw={500}>
        {label}
      </Text>
    </Box>
  );
}
