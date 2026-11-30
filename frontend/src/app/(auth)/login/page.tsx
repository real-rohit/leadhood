'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  TextInput,
  PasswordInput,
  Button,
  Paper,
  Title,
  Text,
  Stack,
  Anchor,
  Group,
  Center,
  Loader,
  PinInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';
import { defaultPathForAllowedNav } from '@/utils/nav-sections';
import { BrandMark, useAppBranding } from '@/components/branding/AppBranding';
import { useT } from '@/i18n/app';
import { passkeysService } from '@/services/dev-access.service';
import { answerPasskey, passkeyCancelled, passkeysSupported } from '@/utils/passkey';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import { WhatsAppOtpFlow, type OtpSession } from '@/components/auth/WhatsAppOtpFlow';

/** Remembers the last way this browser logged in (WhatsApp code opens first next time). */
const LOGIN_METHOD_KEY = 'ventaiq.loginMethod';
function rememberMethod(method: 'whatsapp' | 'password') {
  try {
    localStorage.setItem(LOGIN_METHOD_KEY, method);
  } catch {
    // private mode
  }
}

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();
  // White-label CRM: on a business's own app domain the page shows its name and logo, and only
  // its members can log in (the API checks it too).
  const { branding, loading: brandingLoading } = useAppBranding();

  // Login with a code (personal email or username@ventaiq.si) is the main way; password is the backup.
  const [mode, setMode] = useState<'code' | 'password' | 'whatsapp'>('password');
  // WhatsApp code login (Leadhood's notifier number connected). Not on a business's own domain.
  const [waLoginOn, setWaLoginOn] = useState(false);
  // Code login is offered once our mail server is live (server says so).
  const [codeLoginOn, setCodeLoginOn] = useState(false);
  useEffect(() => {
    api
      .get<{ enabled: boolean }>('/auth/otp/status')
      .then((r) => {
        setCodeLoginOn(!!r?.enabled);
        if (r?.enabled) setMode('code');
      })
      .catch(() => undefined);
    api
      .get<{ enabled: boolean }>('/auth/whatsapp-otp/status')
      .then((r) => {
        setWaLoginOn(!!r?.enabled);
        let last: string | null = null;
        try {
          last = localStorage.getItem(LOGIN_METHOD_KEY);
        } catch {
          // private mode
        }
        // Existing users keep the password form first; a browser that last used a code opens on it.
        if (r?.enabled && last === 'whatsapp') setMode('whatsapp');
      })
      .catch(() => undefined);
  }, []);
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const form = useForm({
    initialValues: {
      email: '',
      password: '',
    },
    validate: {
      // Password login also takes a phone number (logins made from a WhatsApp invite).
      email: (val) =>
        /^\S+@\S+$/.test(val.trim()) ||
        (mode === 'password' && val.replace(/\D/g, '').length >= 10 && !/[a-z@]/i.test(val))
          ? null
          : mode === 'password'
            ? 'Enter your email or phone number'
            : 'Enter your email or username@ventaiq.si',
      password: (val) =>
        mode === 'password' && val.length < 6
          ? 'Password should include at least 6 characters'
          : null,
    },
  });

  /** Where a signed-in person lands: console, MCP consent, onboarding or their first page. */
  const goToApp = async () => {
    const profile = useAuthStore.getState().userProfile;
    if (profile?.isSuperAdmin && !profile.organizationId) {
      router.push('/admin');
      return;
    }
    const nextParam = new URLSearchParams(window.location.search).get('next');
    if (nextParam && (nextParam.startsWith('/mcp/authorize') || nextParam.startsWith('/dashboard/developer-device'))) {
      router.push(nextParam);
      return;
    }
    // A chat link opened before signing in (bot review card, alert): open that chat.
    const chatNext = nextParam && /^\/dashboard\/inbox\?conversation(Id)?=[0-9a-f-]{36}(&agent=1)?$/i.test(nextParam) ? nextParam : null;
    try {
      const { OnboardingService } =
        await import('@/services/onboarding.service');
      const status = await OnboardingService.getStatus();
      await useAuthStore.getState().checkAuth();
      const next = useAuthStore.getState().userProfile;
      if (
        next?.onboardingSummary?.locked ||
        status.subscription?.status === 'expired'
      ) {
        router.push('/dashboard');
      } else if (chatNext) {
        router.push(chatNext);
      } else if (status.needsOrgSetup) {
        // The AI Agent runs the setup in its chat (agent-led onboarding).
        router.push(next?.appConfig?.aiAgent === false ? '/dashboard/onboarding' : '/dashboard/agent');
      } else {
        router.push(defaultPathForAllowedNav(next?.allowedNavSections));
      }
    } catch {
      router.push(
        defaultPathForAllowedNav(
          useAuthStore.getState().userProfile?.allowedNavSections,
        ),
      );
    }
  };

  // Already signed in (e.g. came back from the homepage): go straight to the app.
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    if (brandingLoading) return;
    if (!localStorage.getItem('accessToken')) {
      setChecking(false);
      return;
    }
    (async () => {
      if (branding) setActiveOrgId(branding.organizationId);
      await useAuthStore.getState().checkAuth();
      const state = useAuthStore.getState();
      // A session of another workspace does not open this business's own domain.
      const otherWorkspace =
        branding &&
        !state.userProfile?.isSuperAdmin &&
        state.userProfile?.organizationId !== branding.organizationId;
      if (state.isAuthenticated && !otherWorkspace) {
        await goToApp();
      } else {
        if (otherWorkspace) {
          localStorage.removeItem('accessToken');
          localStorage.removeItem('refreshToken');
          setActiveOrgId(null);
        }
        setChecking(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [brandingLoading, branding?.organizationId]);

  const startSession = async (res: any) => {
    localStorage.setItem('accessToken', res.accessToken);
    localStorage.setItem('refreshToken', res.refreshToken);
    // The server lands a fresh login on the user's last active org (on a business's own app
    // domain: that business).
    setActiveOrgId(branding?.organizationId ?? null);

    if (res.user?.isSuperAdmin) {
      await useAuthStore.getState().checkAuth({ platformMode: true });
    } else {
      await useAuthStore.getState().checkAuth();
    }

    await goToApp();
  };

  const handleSubmit = async (values: typeof form.values) => {
    setLoading(true);
    setError(null);
    try {
      if (mode === 'password') {
        await startSession(await api.post<any>('/auth/login', values));
        rememberMethod('password');
      } else if (!codeSentTo) {
        const identifier = values.email.trim().toLowerCase();
        await api.post<any>('/auth/otp/request', { identifier });
        setCodeSentTo(identifier);
        setCode('');
      } else {
        await startSession(
          await api.post<any>('/auth/otp/verify', {
            identifier: codeSentTo,
            code,
          }),
        );
      }
    } catch (err: any) {
      setError(err.message || 'Could not sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Passkey sign-in (Leadhood domains only; a business's own app domain has no passkeys).
  const [passkeyOn, setPasskeyOn] = useState(false);
  useEffect(() => setPasskeyOn(passkeysSupported()), []);
  const signInWithPasskey = async () => {
    setLoading(true);
    setError(null);
    try {
      const opts = await passkeysService.loginOptions();
      const response = await answerPasskey(opts);
      await startSession(await passkeysService.loginVerify(opts.challengeId, response));
    } catch (err: unknown) {
      if (!passkeyCancelled(err)) setError(t('webDevAccess.login.passkeyFailed'));
    } finally {
      setLoading(false);
    }
  };

  const isVentaiqAddress = /@ventaiq\.si$/i.test(codeSentTo || '');

  if (checking) {
    return (
      <Center mih={200}>
        <Loader />
      </Center>
    );
  }

  return (
    <Paper radius="lg" p="xl" withBorder shadow="md">
      <Stack align="center" gap={10} mb="md">
        <BrandMark size={44} fontSize="1.45rem" />
      </Stack>
      <Title order={2} ta="center" mt="xs" mb={5}>
        {branding
          ? t('webAppDomain.login.title', { name: branding.name })
          : 'Welcome back'}
      </Title>
      {branding ? (
        <Text c="dimmed" size="xs" ta="center">
          {t('webAppDomain.login.membersOnly', { name: branding.name })}
        </Text>
      ) : null}
      <Text c="dimmed" size="sm" ta="center" mt={5} mb="xl">
        {mode === 'whatsapp'
          ? t('webAuthOtp.login.subtitle')
          : mode === 'password'
          ? 'Enter your email or phone number and password'
          : codeSentTo
            ? `We sent a 6-digit code to ${isVentaiqAddress ? 'your email, your Leadhood mailbox or your WhatsApp' : codeSentTo}`
            : 'Log in with your email or your username@ventaiq.si'}
      </Text>

      {error && (
        <Paper
          p="sm"
          mb="md"
          radius="md"
          style={{
            background: 'var(--mantine-color-danger-light)',
            color: 'var(--mantine-color-danger-filled)',
          }}
        >
          <Text size="sm" ta="center" fw={500}>
            {error}
          </Text>
        </Paper>
      )}

      {mode === 'whatsapp' ? (
        <Stack gap="sm">
          <WhatsAppOtpFlow
            onSession={async (res: OtpSession) => {
              rememberMethod('whatsapp');
              await startSession(res);
            }}
            onFallback={(message) => {
              setMode('password');
              setError(message || null);
            }}
          />
          <Anchor
            component="button"
            type="button"
            c="dimmed"
            size="sm"
            ta="center"
            onClick={() => {
              setMode('password');
              setError(null);
            }}
          >
            {t('webAuthOtp.usePassword')}
          </Anchor>
        </Stack>
      ) : (
      <>
      {waLoginOn && !branding && (
        <Stack gap="xs" mb="md">
          <Button
            fullWidth
            size="md"
            radius="md"
            variant="light"
            color="success"
            leftSection={<IconBrandWhatsapp size={18} />}
            onClick={() => {
              setMode('whatsapp');
              setError(null);
            }}
            data-testid="login-whatsapp"
          >
            {t('webAuthOtp.login.whatsapp')}
          </Button>
          <Text size="xs" c="dimmed" ta="center">
            {t('webAuthOtp.or')}
          </Text>
        </Stack>
      )}
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack>
          {!(mode === 'code' && codeSentTo) && (
            <TextInput
              required
              label={mode === 'code' ? 'Email or Leadhood username' : 'Email or phone number'}
              placeholder={
                mode === 'code'
                  ? 'you@gmail.com or name@ventaiq.si'
                  : 'you@company.com or 98765 43210'
              }
              value={form.values.email}
              onChange={(event) =>
                form.setFieldValue('email', event.currentTarget.value)
              }
              error={form.errors.email}
              radius="md"
              size="md"
              autoComplete="username"
            />
          )}

          {mode === 'password' && (
            <PasswordInput
              required
              label="Password"
              placeholder="Your password"
              value={form.values.password}
              onChange={(event) =>
                form.setFieldValue('password', event.currentTarget.value)
              }
              error={form.errors.password}
              radius="md"
              size="md"
            />
          )}

          {mode === 'code' && codeSentTo && (
            <Stack gap={6} align="center">
              <PinInput
                length={6}
                type="number"
                oneTimeCode
                autoFocus
                size="md"
                value={code}
                onChange={setCode}
                aria-label="Login code"
              />
              <Group gap="md">
                <Anchor
                  component="button"
                  type="button"
                  size="sm"
                  onClick={() => {
                    setCodeSentTo(null);
                    setCode('');
                    setError(null);
                  }}
                >
                  Change email
                </Anchor>
                <Anchor
                  component="button"
                  type="button"
                  size="sm"
                  onClick={async () => {
                    setError(null);
                    try {
                      await api.post<any>('/auth/otp/request', {
                        identifier: codeSentTo,
                      });
                    } catch (err: any) {
                      setError(err.message || 'Could not send a new code');
                    }
                  }}
                >
                  Send a new code
                </Anchor>
              </Group>
            </Stack>
          )}
        </Stack>

        <Group justify="space-between" mt="xl" mb="md">
          {codeLoginOn && (
            <Anchor
              component="button"
              type="button"
              c="dimmed"
              size="sm"
              onClick={() => {
                setMode(mode === 'code' ? 'password' : 'code');
                setCodeSentTo(null);
                setCode('');
                setError(null);
              }}
            >
              {mode === 'code'
                ? 'Use password instead'
                : 'Log in with a code instead'}
            </Anchor>
          )}
        </Group>

        <Button
          fullWidth
          size="md"
          radius="md"
          type="submit"
          loading={loading}
          disabled={mode === 'code' && !!codeSentTo && code.length !== 6}
        >
          {mode === 'password'
            ? 'Sign In'
            : codeSentTo
              ? 'Log in'
              : 'Send code'}
        </Button>
      </form>
      </>
      )}

      {passkeyOn && !branding ? (
        <Button
          fullWidth
          size="md"
          radius="md"
          variant="default"
          mt="sm"
          loading={loading}
          onClick={signInWithPasskey}
        >
          {t('webDevAccess.login.passkey')}
        </Button>
      ) : null}

      {branding ? (
        <Text ta="center" mt="xl" size="xs" c="dimmed">
          {t('webAppDomain.login.poweredBy')}
        </Text>
      ) : (
      <Text ta="center" mt="xl" size="sm" c="dimmed">
        Don&apos;t have an account?{' '}
        <Anchor
          component="button"
          type="button"
          fw={700}
          onClick={() => router.push('/register')}
          color="primary"
        >
          Register
        </Anchor>
      </Text>
      )}
    </Paper>
  );
}
