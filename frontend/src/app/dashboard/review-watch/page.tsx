'use client';

import { Stack, Text, Title } from '@mantine/core';
import { useT } from '@/i18n/app';
import { ReviewWatch } from '@/components/scrapingdog-apps/ScrapingdogApps';

/** Customers → Review watch: Google reviews of your business and competitors, through Scrapingdog. */
export default function ReviewWatchPage() {
  const { t } = useT();
  return (
    <Stack gap="md" maw={1100}>
      <div>
        <Title order={2}>{t('webLeadhood.sdApps.reviews.title')}</Title>
        <Text size="sm" c="dimmed">Google Maps · Google Maps Reviews · Scrapingdog</Text>
      </div>
      <ReviewWatch />
    </Stack>
  );
}
