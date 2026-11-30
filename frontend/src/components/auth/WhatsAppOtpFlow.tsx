'use client';

import { useEffect, useState } from 'react';
import { Anchor, Button, Group, PinInput, Stack, Text, TextInput } from '@mantine/core';
import { IconBrandWhatsapp } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';

/** Tokens the server returns on login or sign-up (same shape as /auth/login). */
export type OtpSession = { accessToken: string; refreshToken: string; user?: { isSuperAdmin?: boolean }; isNewAccount?: boolean };

type Step = 'phone' | 'code' | 'details';

/** Did the server say the code cannot go out on WhatsApp (no notifier number, send failed)? */
export function isOtpUnavailable(err: any): boolean {
  return err?.response?.data?.code === 'otp_unavailable' || err?.status === 503;
}

/**
 * Mobile number → 6-digit code on WhatsApp → session. A number without an account gets a short
 * form (name, business, optional email) and a new workspace; no password is asked.
 * `onFallback` runs when WhatsApp codes can't be sent: the page shows its password form.
 */
export function WhatsAppOtpFlow({
  onSession,
  onFallback,
  plan,
  language,
}: {
  onSession: (res: OtpSession) => Promise<void> | void;
  onFallback: (message: string) => void;
  plan?: string;
  language?: string | null;
}) {
  const { t } = useT();
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [signupToken, setSignupToken] = useState('');
  const [name, setName] = useState('');
  const [business, setBusiness] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<Partial<Record<'phone' | 'name' | 'business', string>>>({});
  const [loading, setLoading] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const digits = phone.replace(/\D/g, '');

  const fail = (err: any) => {
    if (isOtpUnavailable(err)) {
      onFallback(t('webAuthOtp.fallback'));
      return;
    }
    setError(err?.message || t('webAuthOtp.error.generic'));
  };

  const send = async () => {
    if (digits.length < 10 || digits.length > 15) {
      setFieldError({ phone: t('webAuthOtp.phone.invalid') });
      return;
    }
    setFieldError({});
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{ to: string; resendAfterSeconds?: number }>('/auth/whatsapp-otp/request', { phone });
      setSentTo(res?.to || phone);
      setCode('');
      setWait(res?.resendAfterSeconds ?? 30);
      setStep('code');
    } catch (err) {
      fail(err);
    } finally {
      setLoading(false);
    }
  };

  const verify = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<OtpSession & { needsSignup?: boolean; signupToken?: string }>('/auth/whatsapp-otp/verify', {
        phone,
        code,
      });
      if (res?.needsSignup && res.signupToken) {
        setSignupToken(res.signupToken);
        setStep('details');
      } else {
        await onSession(res);
      }
    } catch (err) {
      fail(err);
    } finally {
      setLoading(false);
    }
  };

  const create = async () => {
    const errs: typeof fieldError = {};
    if (name.trim().length < 2) errs.name = t('webAuthOtp.signup.nameInvalid');
    if (business.trim().length < 2) errs.business = t('webAuthOtp.signup.businessInvalid');
    setFieldError(errs);
    if (Object.keys(errs).length) return;
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<OtpSession>('/auth/whatsapp-otp/register', {
        signupToken,
        name: name.trim(),
        organizationName: business.trim(),
        ...(email.trim() && { email: email.trim() }),
        ...(plan && { plan }),
        ...(language && { language }),
      });
      await onSession(res);
    } catch (err) {
      fail(err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Stack gap="md" data-testid="wa-otp-flow">
      {error && (
        <Text size="sm" c="danger" ta="center" fw={500} role="alert">
          {error}
        </Text>
      )}

      {step === 'phone' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          noValidate
        >
          <Stack gap="md">
            <TextInput
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              label={t('webAuthOtp.phone.label')}
              description={t('webAuthOtp.phone.description')}
              placeholder="+91 98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.currentTarget.value)}
              error={fieldError.phone}
              radius="md"
              size="md"
              data-testid="wa-otp-phone"
            />
            <Button type="submit" fullWidth size="md" radius="md" loading={loading} color="success" leftSection={<IconBrandWhatsapp size={18} />}>
              {t('webAuthOtp.sendCode')}
            </Button>
          </Stack>
        </form>
      )}

      {step === 'code' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (code.length === 6) void verify();
          }}
        >
          <Stack gap="md" align="center">
            <Text size="sm" c="dimmed" ta="center">
              {t('webAuthOtp.code.sent', { to: sentTo })}
            </Text>
            <PinInput
              length={6}
              type="number"
              oneTimeCode
              autoFocus
              size="md"
              value={code}
              onChange={setCode}
              aria-label={t('webAuthOtp.code.label')}
              data-testid="wa-otp-code"
            />
            <Button type="submit" fullWidth size="md" radius="md" loading={loading} disabled={code.length !== 6}>
              {t('webAuthOtp.code.continue')}
            </Button>
            <Group gap="md" justify="center" wrap="wrap">
              <Anchor
                component="button"
                type="button"
                size="sm"
                onClick={() => {
                  setStep('phone');
                  setCode('');
                  setError(null);
                }}
              >
                {t('webAuthOtp.code.changeNumber')}
              </Anchor>
              {wait > 0 ? (
                <Text size="sm" c="dimmed">
                  {t('webAuthOtp.code.resendIn', { n: wait })}
                </Text>
              ) : (
                <Anchor component="button" type="button" size="sm" onClick={() => void send()}>
                  {t('webAuthOtp.code.resend')}
                </Anchor>
              )}
            </Group>
            {wait <= 0 && (
              <Anchor component="button" type="button" size="sm" c="dimmed" onClick={() => onFallback('')}>
                {t('webAuthOtp.code.notReceived')}
              </Anchor>
            )}
          </Stack>
        </form>
      )}

      {step === 'details' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          noValidate
        >
          <Stack gap="md">
            <div>
              <Text fw={700}>{t('webAuthOtp.signup.title')}</Text>
              <Text size="sm" c="dimmed">
                {t('webAuthOtp.signup.body')}
              </Text>
            </div>
            <TextInput
              label={t('webAuthOtp.signup.name')}
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.currentTarget.value)}
              error={fieldError.name}
              radius="md"
              size="md"
              data-testid="wa-otp-name"
            />
            <TextInput
              label={t('webAuthOtp.signup.business')}
              autoComplete="organization"
              value={business}
              onChange={(e) => setBusiness(e.currentTarget.value)}
              error={fieldError.business}
              radius="md"
              size="md"
              data-testid="wa-otp-business"
            />
            <TextInput
              type="email"
              label={t('webAuthOtp.signup.email')}
              description={t('webAuthOtp.signup.emailHelp')}
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
              radius="md"
              size="md"
            />
            <Text size="xs" c="dimmed">
              {t('webAuthOtp.signup.noPassword')}
            </Text>
            <Button type="submit" fullWidth size="md" radius="md" loading={loading}>
              {t('webAuthOtp.signup.create')}
            </Button>
          </Stack>
        </form>
      )}
    </Stack>
  );
}
