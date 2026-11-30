'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Center, Loader } from '@mantine/core';

/**
 * My work now lives on the Tasks page (docs/task-engine-unified-tasks-plan.md).
 * Old links — bookmarks, WhatsApp `?task=` / `?help=` — land there unchanged.
 */
export default function MyWorkRedirect() {
  const router = useRouter();
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    q.set('view', 'my');
    router.replace(`/dashboard/tasks?${q.toString()}`);
  }, [router]);
  return (
    <Center h={300}>
      <Loader />
    </Center>
  );
}
