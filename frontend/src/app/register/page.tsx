'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Anchor, Button, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useForm } from '@mantine/form';
import { IconCheck } from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { setActiveOrgId } from '@/utils/active-org';
import { flushSiteEvents, trackSiteEvent } from '@/components/marketing/analytics';
import './register.css';
import { landingLanguage } from '@/i18n/languages';
import { useT } from '@/i18n/app';
import { WhatsAppOtpFlow, type OtpSession } from '@/components/auth/WhatsAppOtpFlow';

/** Plan picked on the website pricing section (/register?plan=growth): shown first on the plan screen. */
function pickedPlanFromUrl() {
  const plan = new URLSearchParams(window.location.search).get('plan');
  return plan === 'starter' || plan === 'growth' || plan === 'business' ? plan : undefined;
}

const POINTS = [
  'An AI agent that hunts live Google data through Scrapingdog',
  'A 0–100 score where every point links to its source',
  'A first message that offers a fix for a real gap',
  'Nothing is sent until you approve it',
];

export default function RegisterPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();
  // WhatsApp code sign-up first when Leadhood's notifier number is connected; email form otherwise.
  const [waOn, setWaOn] = useState(false);
  const [useEmail, setUseEmail] = useState(false);
  const [trialDays, setTrialDays] = useState(7);
  useEffect(() => {
    api
      .get<{ enabled: boolean; trialDays?: number }>('/auth/whatsapp-otp/status')
      .then((r) => {
        setWaOn(!!r?.enabled);
        if (r?.trialDays) setTrialDays(r.trialDays);
      })
      .catch(() => undefined);
  }, []);
  const showWhatsApp = waOn && !useEmail;

  /** Tokens in, auth synced, funnel event, then the AI Agent runs the setup in its chat. */
  const afterSignup = async (res: { accessToken: string; refreshToken: string }, pickedPlan?: string) => {
    localStorage.setItem('accessToken', res.accessToken);
    localStorage.setItem('refreshToken', res.refreshToken);
    setActiveOrgId(null);
    // Sync auth state before redirecting to avoid layout redirecting back to login
    await useAuthStore.getState().checkAuth();
    // Website analytics: the last step of the funnel (anonymous visitor id only).
    trackSiteEvent({ type: 'register', detail: pickedPlan || undefined });
    flushSiteEvents();
    router.push('/dashboard/prospecting');
  };

  const onOtpSession = async (res: OtpSession) => {
    try {
      localStorage.setItem('ventaiq.loginMethod', 'whatsapp');
    } catch {
      // private mode
    }
    if (res.isNewAccount === false) {
      // The number already had an account: it just logged in.
      localStorage.setItem('accessToken', res.accessToken);
      localStorage.setItem('refreshToken', res.refreshToken);
      setActiveOrgId(null);
      await useAuthStore.getState().checkAuth();
      router.push('/dashboard');
      return;
    }
    await afterSignup(res, pickedPlanFromUrl());
  };

  const form = useForm({
    initialValues: {
      name: '',
      email: '',
      password: '',
      organizationName: '',
    },
    validate: {
      name: (val) => (val.length < 2 ? 'Name should include at least 2 characters' : null),
      email: (val) => (/^\S+@\S+$/.test(val) ? null : 'Invalid email'),
      password: (val) => (val.length < 8 ? 'Password should include at least 8 characters' : null),
      organizationName: (val) => (val.length < 2 ? 'Business name is required' : null),
    },
  });

  const handleSubmit = async (values: typeof form.values) => {
    setLoading(true);
    setError(null);
    try {
      const pickedPlan = pickedPlanFromUrl();
      if (pickedPlan) {
        try {
          sessionStorage.setItem('ventaiq.signupPlan', pickedPlan);
        } catch {
          // private mode: the plan screen just shows all plans
        }
      }
      // The language picked on the website becomes the new org's default.
      const language = landingLanguage();
      const res = await api.post<any>('/auth/register', {
        ...values,
        ...(pickedPlan && { plan: pickedPlan }),
        ...(language && { language }),
      });
      await afterSignup(res, pickedPlan);
    } catch (err: any) {
      setError(err.message || 'Failed to register');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="reg">
      <aside className="reg-aside" aria-label="About Leadhood">
        <Link href="/" className="reg-brand">
          <span className="app-brand-mark">
            <img src="/brand/leadhood-logo.svg" alt="" width={34} height={34} />
          </span>
          <span className="app-brand-text">
            Lead<em>hood</em>
          </span>
        </Link>

        <div className="reg-aside-copy">
          <h2 className="reg-aside-title">
            Find businesses ready to grow, <em>and show them how.</em>
          </h2>
          <ul className="reg-points">
            {POINTS.map((point) => (
              <li key={point}>
                <IconCheck size={16} stroke={2.4} aria-hidden />
                <span>{point}</span>
              </li>
            ))}
          </ul>
        </div>

        <figure className="reg-shot">
          <img
            src="/marketing/leadhood-brief.webp"
            alt="Leadhood research brief: a Pune dental clinic scored 43, with each gap, its source and a first message that offers the fix"
            width={900}
            height={886}
            loading="eager"
            decoding="async"
          />
          <figcaption>Real product screen · live demo hunt</figcaption>
        </figure>
      </aside>

      <main className="reg-main">
        <div className="reg-card">
          <Paper radius="lg" p="xl" withBorder shadow="md">
            <Stack align="center" gap={10} mb="md" className="reg-mobile-brand">
              <span className="app-brand-mark" style={{ width: 44, height: 44, borderRadius: 12 }}>
                <img src="/brand/leadhood-logo.svg" alt="Leadhood" width={44} height={44} />
              </span>
              <span className="app-brand-text" style={{ fontSize: '1.45rem' }}>
                Lead<em>hood</em>
              </span>
            </Stack>
            <Title order={2} ta="center" mt="xs" mb={5}>
              Create your Leadhood workspace
            </Title>
            <Text c="dimmed" size="sm" ta="center" mt={5} mb="xl">
              {t('webAuthOtp.register.trial', { days: trialDays })}
            </Text>

            {error && (
              <Paper
                p="sm"
                mb="md"
                radius="md"
                role="alert"
                style={{ background: 'var(--mantine-color-danger-light)', color: 'var(--mantine-color-danger-filled)' }}
              >
                <Text size="sm" ta="center" fw={500}>
                  {error}
                </Text>
              </Paper>
            )}

            {showWhatsApp ? (
              <Stack gap="sm">
                <WhatsAppOtpFlow
                  onSession={onOtpSession}
                  plan={typeof window !== 'undefined' ? pickedPlanFromUrl() : undefined}
                  language={landingLanguage()}
                  onFallback={(message) => {
                    setUseEmail(true);
                    setError(message || null);
                  }}
                />
                <Anchor component="button" type="button" size="sm" c="dimmed" ta="center" onClick={() => setUseEmail(true)}>
                  {t('webAuthOtp.register.useEmail')}
                </Anchor>
              </Stack>
            ) : (
            <>
            <form onSubmit={form.onSubmit(handleSubmit)} noValidate>
              <Stack>
                <TextInput
                  required
                  label="Full name"
                  placeholder="John Doe"
                  autoComplete="name"
                  radius="md"
                  size="md"
                  {...form.getInputProps('name')}
                />
                <TextInput
                  required
                  type="email"
                  label="Email"
                  placeholder="hello@example.com"
                  autoComplete="email"
                  radius="md"
                  size="md"
                  {...form.getInputProps('email')}
                />
                <PasswordInput
                  required
                  label="Password"
                  placeholder="Your password"
                  autoComplete="new-password"
                  radius="md"
                  size="md"
                  {...form.getInputProps('password')}
                />
                <TextInput
                  required
                  label="Business name"
                  placeholder="Your agency or company"
                  autoComplete="organization"
                  radius="md"
                  size="md"
                  {...form.getInputProps('organizationName')}
                />
              </Stack>

              <Button fullWidth size="md" radius="md" type="submit" mt="xl" loading={loading}>
                Create workspace
              </Button>
            </form>
            {waOn && (
              <Anchor
                component="button"
                type="button"
                size="sm"
                c="dimmed"
                display="block"
                mx="auto"
                mt="sm"
                onClick={() => {
                  setUseEmail(false);
                  setError(null);
                }}
              >
                {t('webAuthOtp.register.useWhatsapp')}
              </Anchor>
            )}
            </>
            )}

            <Text size="sm" ta="center" mt="lg">
              Already have an account?{' '}
              <Anchor component={Link} href="/login" size="sm" fw={600}>
                Log in
              </Anchor>
            </Text>
            <Text size="xs" c="dimmed" ta="center" mt="md">
              By creating a workspace you agree to our{' '}
              <Anchor component={Link} href="/terms" size="xs">
                Terms of service
              </Anchor>{' '}
              and{' '}
              <Anchor component={Link} href="/privacy" size="xs">
                Privacy policy
              </Anchor>
              .
            </Text>
          </Paper>
        </div>
      </main>
    </div>
  );
}
