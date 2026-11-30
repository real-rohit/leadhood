'use client';

import { Badge as MantineBadge, type BadgeProps } from '@mantine/core';
import type { ReactNode } from 'react';

/**
 * Mantine's Badge with a label that wraps instead of an ellipsis (words are never cut, the
 * design-polish rule). Same props and look; a long label just takes a second line.
 */
export function Badge(props: BadgeProps & { children?: ReactNode; leftSection?: ReactNode }) {
  return (
    <MantineBadge
      {...props}
      styles={{
        root: { height: 'auto', minHeight: 'var(--badge-height)', maxWidth: '100%', paddingBlock: 2 },
        label: { whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', lineHeight: 1.25, textAlign: 'center' },
      }}
    />
  );
}
