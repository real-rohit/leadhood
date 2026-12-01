'use client';

/**
 * Super Admin gate (plan 9.3): the "Super Admin access" header button with its PIN / WhatsApp
 * code dialog, and the banner shown while the tab is unlocked ("Exit Super Admin").
 */
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  PinInput,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconLock, IconShieldLock, IconShieldCheck } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useT } from '@/i18n/app';
import { resetOrgScopedClientState, useAuthStore } from '@/store/auth.store';
import { getActiveOrgId, setActiveOrgId } from '@/utils/active-org';
import { SuperAdminGateService, type GateStatus } from '@/services/super-admin-gate.service';
import { getElevation, setElevation } from '@/utils/super-admin-elevation';

const RETURN_ORG_KEY = 'superAdminElevationReturnOrg';
export const GATE_STATUS_QUERY = ['super-admin-gate-status'];

const timeOf = (iso: string | null | undefined, locale: string) =>
  iso ? new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '';

function readReturnOrg(): string | null {
  try {
    return window.sessionStorage.getItem(RETURN_ORG_KEY);
  } catch {
    return null;
  }
}

function writeReturnOrg(orgId: string | null) {
  try {
    if (orgId) window.sessionStorage.setItem(RETURN_ORG_KEY, orgId);
    else window.sessionStorage.removeItem(RETURN_ORG_KEY);
  } catch {
    // Storage blocked: exit goes back to the default org.
  }
}

/**
 * The gate status when this person may open Super Admin access now, else null. Shared by the
 * header button and the Desktop mode menu, so both show the same thing to the same people.
 */
export function useSuperAdminGate(): GateStatus | null {
  const userProfile = useAuthStore((s) => s.userProfile);
  const enabled = Boolean(userProfile && !userProfile.isSuperAdmin && userProfile.organizationId);
  const { data: status } = useQuery({
    queryKey: [...GATE_STATUS_QUERY, userProfile?.organizationId],
    queryFn: () => SuperAdminGateService.status(),
    enabled,
    staleTime: 60_000,
    retry: false,
  });
  if (!enabled || !status?.available || status.reason === 'elevated') return null;
  return status;
}

/** The PIN / WhatsApp code dialog, for callers that draw their own trigger (Desktop mode menu). */
export function SuperAdminUnlockModal({ status, onClose }: { status: GateStatus; onClose: () => void }) {
  return <UnlockModal status={status} onClose={onClose} />;
}

/** Header button; shown only to people the gate lets in, in the gate organization. */
export function SuperAdminAccessButton({ compact = false }: { compact?: boolean }) {
  const { t } = useT();
  const [opened, setOpened] = useState(false);
  const status = useSuperAdminGate();
  if (!status) return null;
  return (
    <>
      <Button
        size="xs"
        variant="light"
        color="primary"
        leftSection={<IconShieldLock size={14} />}
        onClick={() => setOpened(true)}
        fullWidth={compact}
        visibleFrom={compact ? undefined : 'sm'}
      >
        {t('webSuperAdminGate.button')}
      </Button>
      {opened ? <UnlockModal status={status} onClose={() => setOpened(false)} /> : null}
    </>
  );
}

function UnlockModal({ status, onClose }: { status: GateStatus; onClose: () => void }) {
  const { t, locale } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const checkAuth = useAuthStore((s) => s.checkAuth);
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [alsoMcp, setAlsoMcp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    status.lockedUntil ? t('webSuperAdminGate.locked', { time: timeOf(status.lockedUntil, locale) }) : null,
  );
  const needsPin = Boolean(status.needsPin);
  const needsOtp = Boolean(status.needsOtp);
  const ready = (!needsPin || pin.length === 4) && (!needsOtp || code.length === 6);

  const sendCode = async () => {
    setSending(true);
    setError(null);
    try {
      const res = await SuperAdminGateService.requestOtp();
      setSentTo(res.to);
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || t('webSuperAdminGate.failed'));
    } finally {
      setSending(false);
    }
  };

  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await SuperAdminGateService.unlock({
        ...(needsPin ? { pin } : {}),
        ...(needsOtp ? { code } : {}),
        alsoMcp,
      });
      writeReturnOrg(getActiveOrgId());
      setElevation({ token: res.token, expiresAt: res.expiresAt });
      notifications.show({
        color: 'success',
        message: t('webSuperAdminGate.unlocked', { time: timeOf(res.expiresAt, locale) }),
      });
      onClose();
      // Same path as the Super Admin's own "System Console" button.
      setActiveOrgId(null);
      await checkAuth({ platformMode: true });
      resetOrgScopedClientState();
      void queryClient.invalidateQueries({ queryKey: GATE_STATUS_QUERY });
      router.push('/admin');
    } catch (e: any) {
      const data = e?.response?.data || {};
      if (data.code === 'locked' && data.state) {
        setError(t('webSuperAdminGate.locked', { time: timeOf(data.state, locale) }));
      } else if (data.code === 'wrong_pin' || data.code === 'wrong_code') {
        setError(
          t(data.code === 'wrong_code' ? 'webSuperAdminGate.wrongCode' : 'webSuperAdminGate.wrongPin', {
            left: data.state,
          }),
        );
      } else {
        setError(data.message || e?.message || t('webSuperAdminGate.failed'));
      }
      setPin('');
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title={t('webSuperAdminGate.dialogTitle')} centered>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t('webSuperAdminGate.dialogIntro', { minutes: status.sessionMinutes })}
        </Text>
        {needsPin ? (
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webSuperAdminGate.pinLabel')}
            </Text>
            <PinInput
              length={4}
              type="number"
              mask
              autoFocus
              value={pin}
              onChange={setPin}
              aria-label={t('webSuperAdminGate.pinLabel')}
            />
          </Stack>
        ) : null}
        {needsOtp ? (
          <Stack gap={6}>
            <Text size="sm" fw={600}>
              {t('webSuperAdminGate.codeLabel')}
            </Text>
            <Text size="xs" c="dimmed">
              {sentTo
                ? t('webSuperAdminGate.codeSent', { to: sentTo })
                : t('webSuperAdminGate.codeTo', { to: status.otp?.phoneHint || '' })}
            </Text>
            <Group gap="sm">
              <Button
                size="xs"
                variant="light"
                leftSection={<IconBrandWhatsapp size={14} />}
                onClick={sendCode}
                loading={sending}
              >
                {sentTo ? t('webSuperAdminGate.resendCode') : t('webSuperAdminGate.sendCode')}
              </Button>
            </Group>
            {sentTo ? (
              <PinInput
                length={6}
                type="number"
                oneTimeCode
                value={code}
                onChange={setCode}
                aria-label={t('webSuperAdminGate.codeLabel')}
              />
            ) : null}
          </Stack>
        ) : null}
        <Checkbox
          checked={alsoMcp}
          onChange={(e) => setAlsoMcp(e.currentTarget.checked)}
          label={t('webSuperAdminGate.alsoMcp')}
          description={t('webSuperAdminGate.alsoMcpHelp')}
        />
        {error ? (
          <Alert color="danger" icon={<IconLock size={16} />}>
            {error}
          </Alert>
        ) : null}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {t('app.cancel')}
          </Button>
          <Button onClick={unlock} loading={busy} disabled={!ready} leftSection={<IconShieldCheck size={16} />}>
            {t('webSuperAdminGate.unlock')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Shown on every page while this tab is unlocked: time left, MCP note, Exit Super Admin. */
export function SuperAdminElevationBanner({ showConsoleLink = false }: { showConsoleLink?: boolean }) {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const userProfile = useAuthStore((s) => s.userProfile);
  const checkAuth = useAuthStore((s) => s.checkAuth);
  const elevation = userProfile?.superAdminElevation || null;
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const { data: status } = useQuery({
    queryKey: [...GATE_STATUS_QUERY, 'elevated', elevation?.id],
    queryFn: () => SuperAdminGateService.status(),
    enabled: Boolean(elevation),
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!elevation) return;
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [elevation]);

  // A profile loaded after the token was saved does not show the session: the server stopped
  // accepting it (expired, gate off, PIN changed). Drop it. Only on a new profile: right after
  // unlock the old profile is still loaded until checkAuth brings the elevated one.
  useEffect(() => {
    if (userProfile && !userProfile.superAdminElevation && getElevation()) setElevation(null);
  }, [userProfile]);

  const leave = async (message: string) => {
    setElevation(null);
    const back = readReturnOrg();
    writeReturnOrg(null);
    if (back) setActiveOrgId(back);
    await checkAuth(back ? { organizationId: back } : undefined);
    resetOrgScopedClientState();
    void queryClient.invalidateQueries({ queryKey: GATE_STATUS_QUERY });
    notifications.show({ color: 'info', message });
    router.push('/dashboard');
  };

  const expiresAt = elevation ? new Date(elevation.expiresAt).getTime() : 0;
  const minutesLeft = Math.max(0, Math.ceil((expiresAt - now) / 60_000));

  useEffect(() => {
    if (elevation && expiresAt <= now) void leave(t('webSuperAdminGate.ended'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elevation, expiresAt, now]);

  if (!elevation) return null;

  const exit = async () => {
    setBusy(true);
    try {
      await SuperAdminGateService.exit();
    } catch {
      // The session ends on the server anyway when it expires; leave locally now.
    }
    await leave(t('webSuperAdminGate.exited'));
    setBusy(false);
  };

  return (
    <Alert
      color="caution"
      variant="filled"
      radius={0}
      icon={<IconShieldLock size={18} />}
      // Below the header (100), modals (200) and menus / popovers (300): at 300 it covered the
      // organization switcher, so a super admin could not switch organizations.
      styles={{ root: { position: 'sticky', top: 0, zIndex: 99 } }}
    >
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Text size="sm" fw={600}>
          {t('webSuperAdminGate.bannerTitle')} · {t('webSuperAdminGate.bannerLeft', { minutes: minutesLeft })}
          {status?.mcpElevation ? ` ${t('webSuperAdminGate.bannerMcp')}` : ''}
        </Text>
        <Group gap="xs">
          {showConsoleLink ? (
            <Button size="xs" variant="white" color="ink" onClick={() => router.push('/admin')}>
              {t('webSuperAdminGate.openConsole')}
            </Button>
          ) : null}
          <Button size="xs" variant="white" color="danger" onClick={exit} loading={busy}>
            {t('webSuperAdminGate.exit')}
          </Button>
        </Group>
      </Group>
    </Alert>
  );
}
