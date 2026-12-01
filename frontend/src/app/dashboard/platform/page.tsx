'use client';

/** Super Admin → Platform Control (classic shell and a Desktop mode window). */
import { Suspense } from 'react';
import { PlatformControlCenter } from '@/components/platform-control/PlatformControlCenter';

export default function PlatformControlPage() {
  return (
    <Suspense fallback={null}>
      <PlatformControlCenter />
    </Suspense>
  );
}
