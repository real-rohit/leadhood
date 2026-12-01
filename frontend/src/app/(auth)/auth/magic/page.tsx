'use client';

import { Suspense } from 'react';
import { Loader, Paper, Stack, Text } from '@mantine/core';
import MagicLoginPage from './MagicLoginClient';

function MagicLoginFallback() {
  return (
    <Paper radius="lg" p="xl" withBorder>
      <Stack gap="md" align="center">
        <Loader color="primary" />
        <Text size="sm" c="dimmed" ta="center">
          Signing you into Leadhood…
        </Text>
      </Stack>
    </Paper>
  );
}

export default function MagicLoginRoute() {
  return (
    <Suspense fallback={<MagicLoginFallback />}>
      <MagicLoginPage />
    </Suspense>
  );
}
