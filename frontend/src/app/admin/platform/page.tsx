'use client';

/** Admin console → Platform Control (same screen as /dashboard/platform). */
import { Suspense } from 'react';
import { PlatformControlCenter } from '@/components/platform-control/PlatformControlCenter';

export default function AdminPlatformControlPage() {
  return (
    <Suspense fallback={null}>
      <PlatformControlCenter />
    </Suspense>
  );
}
