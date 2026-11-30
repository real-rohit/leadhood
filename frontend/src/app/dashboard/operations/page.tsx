'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function OperationsIndexRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/operations/forms');
  }, [router]);
  return null;
}
