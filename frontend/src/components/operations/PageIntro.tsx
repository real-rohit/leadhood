'use client';

import React from 'react';
import { Stack, Text, Title } from '@mantine/core';

/**
 * A screen's title and one plain line: what you do here and what happens.
 * Use `title={null}` for a tab inside a page that already has its title.
 */
export function PageIntro({ title, line, order = 2 }: { title?: React.ReactNode; line: React.ReactNode; order?: 2 | 3 | 4 }) {
  return (
    <Stack gap={4}>
      {title != null && <Title order={order}>{title}</Title>}
      <Text size="sm" c="dimmed">
        {line}
      </Text>
    </Stack>
  );
}
