'use client';

import { Badge } from '@mantine/core';

/** The small "AI" chip next to the assistant's name ("Leadhood · Your AI Employee"), everywhere it shows. */
export function AiBadge({ size = 'xs' }: { size?: 'xs' | 'sm' }) {
  return (
    <Badge size={size} variant="filled" color="primary" radius="sm" style={{ flex: 'none' }} data-testid="studio-ai-badge">
      AI
    </Badge>
  );
}
