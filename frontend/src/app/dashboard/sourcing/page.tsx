'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Loader, Center } from '@mantine/core';

/** Old Sourcing Queue URL — redirects to Enquiries board. */
export default function SourcingRedirectPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/enquiries');
  }, [router]);
  return (
    <Center py="xl">
      <Loader />
    </Center>
  );
}
