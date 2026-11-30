'use client';

import { useQuery } from '@tanstack/react-query';
import { videoStudioService } from '@/services/video-studio.service';

/** Same cache as StudioShell's STUDIO_CONFIG_KEY (not imported: StudioShell imports the panels). */
const CONFIG_KEY = ['video-studio', 'config'] as const;

/** The PRD v2 customer screens are on for this org (Super Admin module studioV2, off by default). */
export function useStudioV2(): boolean {
  const q = useQuery({
    queryKey: CONFIG_KEY,
    queryFn: () => videoStudioService.config(),
    staleTime: 60_000,
    retry: false,
  });
  return q.data?.studioV2 === true;
}
