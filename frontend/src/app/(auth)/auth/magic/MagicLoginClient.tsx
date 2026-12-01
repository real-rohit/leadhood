'use client';

import { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader, Paper, Stack, Text, Button, Title } from '@mantine/core';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';

function safeRedirectPath(raw: string | null): string {
  if (!raw) return '/dashboard';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/dashboard';
  return raw;
}

export default function MagicLoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function run() {
      const token = searchParams.get('token');
      const redirect = safeRedirectPath(searchParams.get('redirect'));

      if (!token) {
        setError(
          'Missing login token. Open the link from your action card again.',
        );
        return;
      }

      try {
        const res = await api.post<{
          accessToken: string;
          refreshToken: string;
          /** The org the link was issued for; this tab opens in it. */
          organizationId?: string | null;
          user?: { isSuperAdmin?: boolean };
        }>('/auth/magic-login', { token });

        if (cancelled) return;

        localStorage.setItem('accessToken', res.accessToken);
        localStorage.setItem('refreshToken', res.refreshToken);
        setActiveOrgId(res.organizationId ?? null);
        await useAuthStore.getState().checkAuth();

        if (res.user?.isSuperAdmin) {
          router.replace('/admin');
        } else {
          router.replace(redirect);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const message =
          err instanceof Error
            ? err.message
            : 'Login link expired or invalid. Open the action card again.';
        setError(message);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, [router, searchParams]);

  if (error) {
    return (
      <Paper radius="lg" p="xl" withBorder>
        <Stack gap="md" align="center">
          <Title order={3} ta="center">
            Sign-in link failed
          </Title>
          <Text c="dimmed" size="sm" ta="center">
            {error}
          </Text>
          <Button component="a" href="/login" variant="light">
            Go to login
          </Button>
        </Stack>
      </Paper>
    );
  }

  return (
    <Paper radius="lg" p="xl" withBorder>
      <Stack gap="md" align="center">
        <Loader color="primary" />
        <Text size="sm" c="dimmed" ta="center">
          Signing you into Leadhood…
        </Text>
      </Stack>
    </Paper>
  );
}
