'use client';

import { useState } from 'react';
import { Button } from '@mantine/core';
import { IconSchool } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { GuideVideoPlayerModal } from './GuideVideosButton';

/**
 * "How it works" button for one part of a page (a panel, a settings block), by its own feature key
 * (e.g. `trading-negotiation`). Hidden until a web video exists for that key, so slots can ship
 * before the videos are uploaded (Super Admin → Guide videos).
 */
export function GuideVideoSlot({ featureKey, size = 'xs' }: { featureKey: string; size?: 'xs' | 'sm' }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  // Same cache as the header button (one request for every slot on the page).
  const { data: pages } = useQuery({
    queryKey: ['guide-videos-available', 'web'],
    queryFn: async () => {
      const data = await api.get<{ features: { featureKey: string }[] }>('/guide-videos/available', { platform: 'web' });
      return new Set((data?.features ?? []).map((f) => f.featureKey));
    },
    staleTime: 10 * 60_000,
    retry: false,
  });
  if (!pages?.has(featureKey)) return null;
  return (
    <>
      <Button size={size} variant="subtle" color="neutral" leftSection={<IconSchool size={14} />} onClick={() => setOpen(true)}>
        {t('guideVideos.button')}
      </Button>
      {open ? <GuideVideoPlayerModal featureKey={featureKey} platform="web" onClose={() => setOpen(false)} /> : null}
    </>
  );
}
