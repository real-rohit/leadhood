'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/store/auth.store';

/**
 * Someone still signed in who opens the homepage goes back to the app. A stale
 * token is checked first, so a signed-out visitor stays on the page.
 * `/?home` shows the homepage anyway.
 */
export default function SignedInRedirect() {
  const router = useRouter();
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('home')) return;
    if (!localStorage.getItem('accessToken')) return;
    (async () => {
      await useAuthStore.getState().checkAuth();
      const { isAuthenticated, userProfile } = useAuthStore.getState();
      if (!isAuthenticated) return;
      router.replace(userProfile?.isSuperAdmin && !userProfile.organizationId ? '/admin' : '/dashboard/prospecting');
    })();
  }, [router]);
  return null;
}
