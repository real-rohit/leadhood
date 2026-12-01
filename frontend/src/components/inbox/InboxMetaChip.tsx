'use client';

import { Badge, Tooltip } from '@mantine/core';

export function InboxMetaChip({
  label,
  color = 'neutral',
  tooltip,
}: {
  label: string;
  color?: string;
  tooltip?: string;
}) {
  const chip = (
    <Badge
      size="xs"
      variant="light"
      color={color}
      radius="sm"
      tt="none"
      fw={700}
      styles={{
        root: {
          paddingInline: 6,
          height: 18,
          fontSize: 10,
          letterSpacing: '0.01em',
        },
        label: { overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 140 },
      }}
    >
      {label}
    </Badge>
  );

  if (!tooltip) return chip;
  return (
    <Tooltip label={tooltip} withArrow position="right">
      <span style={{ display: 'inline-flex', cursor: 'help' }}>{chip}</span>
    </Tooltip>
  );
}
