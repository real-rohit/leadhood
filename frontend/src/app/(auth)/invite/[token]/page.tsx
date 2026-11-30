'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Anchor,
  Button,
  Paper,
  PasswordInput,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';
import { defaultPathForAllowedNav } from '@/utils/nav-sections';
import { BrandMark, useAppBranding } from '@/components/branding/AppBranding';
import { useT } from '@/i18n/app';

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || '';
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();
  // White-label CRM: the invite opens on the business's own app domain with its name and logo.
  const { branding } = useAppBranding();

  const [invite, setInvite] = useState<{
    organizationName?: string;
    name?: string | null;
    phone?: string | null;
    hasLogin?: boolean;
  } | null>(null);
  const form = useForm({
    initialValues: { name: '', password: '' },
    validate: {
      name: (val) => (!invite?.hasLogin && val.trim().length < 2 ? 'Enter your name' : null),
      password: (val) =>
        !invite?.hasLogin && val.length < 8 ? 'Password must be at least 8 characters' : null,
    },
  });

  useEffect(() => {
    if (!token) return;
    api
      .get<typeof invite>(`/team/invites/${token}`)
      .then((info) => {
        setInvite(info);
        if (info?.name && !form.values.name) form.setFieldValue('name', info.name);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleSubmit = async (values: typeof form.values) => {
    setLoading(true);
    setError(null);
    try {
      const accepted = await api.post<{ email?: string }>('/team/invites/accept', {
        token,
        name: values.name.trim(),
        password: values.password,
      });
      if (accepted?.email) {
        try {
          const res = await api.post<any>('/auth/login', {
            email: accepted.email,
            password: values.password,
          });
          localStorage.setItem('accessToken', res.accessToken);
          localStorage.setItem('refreshToken', res.refreshToken);
          setActiveOrgId(branding?.organizationId ?? null);
          await useAuthStore.getState().checkAuth();
          const profile = useAuthStore.getState().userProfile;
          router.push(defaultPathForAllowedNav(profile?.allowedNavSections));
          return;
        } catch {
          router.push('/login');
          return;
        }
      }
      router.push('/login');
    } catch (err: any) {
      setError(err.message || 'Could not accept invitation');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Paper
      radius="lg"
      p="xl"
      withBorder
      shadow="md"
    >
      {branding ? (
        <Stack align="center" gap={10}>
          <BrandMark size={44} fontSize="1.45rem" />
        </Stack>
      ) : null}
      <Title order={2} ta="center" mt="md" mb={5}>
        {branding
          ? t('webAppDomain.invite.title', { name: branding.name })
          : invite?.organizationName
            ? `Join ${invite.organizationName}`
            : 'Join your team'}
      </Title>
      <Text c="dimmed" size="sm" ta="center" mb="xl">
        {invite?.hasLogin
          ? 'You already have a Leadhood login. Enter its current password to join.'
          : invite?.phone
            ? `Create your Leadhood password. Then log in to the app with your phone number (+${invite.phone}) and this password.`
            : branding
              ? t('webAppDomain.invite.subtitle', { name: branding.name })
              : 'Create your Leadhood password to accept this invite.'}
      </Text>

      {error && (
        <Paper p="sm" mb="md" radius="md" style={{ background: 'var(--mantine-color-danger-light)' }}>
          <Text size="sm" ta="center" c="danger">{error}</Text>
        </Paper>
      )}

      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack>
          {!invite?.hasLogin && (
          <TextInput
            required
            label="Your name"
            placeholder="Jane Doe"
            {...form.getInputProps('name')}
          />
          )}
          <PasswordInput
            required
            label={invite?.hasLogin ? 'Current password' : 'Password'}
            placeholder={invite?.hasLogin ? 'Your Leadhood password' : 'At least 8 characters'}
            {...form.getInputProps('password')}
          />
          <Button type="submit" loading={loading} color="primary">
            Accept invite
          </Button>
        </Stack>
      </form>

      <Text ta="center" mt="xl" size="sm" c="dimmed">
        Already have an account?{' '}
        <Anchor component="button" type="button" fw={700} onClick={() => router.push('/login')}>
          Sign in
        </Anchor>
      </Text>
    </Paper>
  );
}
