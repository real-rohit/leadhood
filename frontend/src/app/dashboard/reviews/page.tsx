'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Center, Loader, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';

/** Process Diagnostics retired — stuck leads live in Escalations. */
export default function ReviewsRedirectPage() {
  const { t } = useT();
  const router = useRouter();

  useEffect(() => {
    router.replace('/dashboard/escalations');
  }, [router]);

  return (
    <Center mih={240}>
      <Stack align="center" gap="sm">
        <Loader size="sm" />
        <Text size="sm" c="dimmed">
          {t('webMore.reviews.redirecting')}
        </Text>
      </Stack>
    </Center>
  );
}
