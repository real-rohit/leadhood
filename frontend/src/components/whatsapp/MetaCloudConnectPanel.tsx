'use client';

import { Alert, Anchor, Button, Collapse, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandFacebook, IconInfoCircle } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { loadFacebookSdk as loadSdk } from '@/utils/facebook-sdk';

const META_APP_ID = process.env.NEXT_PUBLIC_META_APP_ID || '';
const META_WA_CONFIG_ID = process.env.NEXT_PUBLIC_META_WA_CONFIG_ID || '';
const META_GRAPH_VERSION = process.env.NEXT_PUBLIC_META_GRAPH_VERSION || 'v23.0';

/**
 * "WhatsApp Cloud API (official)" connect: Meta Embedded Signup popup, plus a
 * manual form for Meta's free test number while the app is in development.
 */
export function MetaCloudConnectPanel({
  organizationId,
  name,
  onConnected,
}: {
  organizationId: string;
  name: string;
  onConnected: (instance: { id: string; providerInstanceId: string }) => void;
}) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [showManual, setShowManual] = useState(!META_APP_ID || !META_WA_CONFIG_ID);
  const [wabaId, setWabaId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  // Embedded Signup (v4) sends the code (login callback) and the chosen account
  // (WA_EMBEDDED_SIGNUP message event) separately — keep both until we have the pair.
  // If the account details never arrive, the server reads them from the login itself.
  const session = useRef<{
    code?: string;
    wabaId?: string;
    phoneNumberId?: string;
    businessId?: string;
  }>({});
  const waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nameRef = useRef(name);
  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  const reset = () => {
    session.current = {};
    if (waitTimer.current) clearTimeout(waitTimer.current);
    waitTimer.current = null;
  };

  const finish = async (codeOnly = false) => {
    const { code, wabaId: w, phoneNumberId: p, businessId } = session.current;
    if (!code || (!codeOnly && (!w || !p))) return;
    reset();
    try {
      const instance = await api.post<{ id: string; providerInstanceId: string }>(
        `/organizations/${organizationId}/whatsapp-instances/meta-cloud/embedded-signup`,
        {
          code,
          wabaId: w,
          phoneNumberId: p,
          businessId,
          name: nameRef.current.trim() || undefined,
        },
      );
      onConnected(instance);
    } catch (err: any) {
      notifications.show({ title: t('webMore.whatsapp.couldNotConnect'), message: err?.message || t('app.tryAgain'), color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!event.origin.endsWith('facebook.com')) return;
      let data: any;
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
      const info = data.data || {};

      // v4 success events: FINISH, FINISH_ONLY_WABA, FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING,
      // FINISH_OBO_MIGRATION, FINISH_GRANT_ONLY_API_ACCESS.
      if (typeof data.event === 'string' && data.event.startsWith('FINISH')) {
        session.current.wabaId = info.waba_id || info.waba_ids?.[0];
        session.current.phoneNumberId = info.phone_number_id;
        session.current.businessId = info.business_id;
        if (!session.current.phoneNumberId) {
          reset();
          setBusy(false);
          notifications.show({
            title: t('webMore.whatsapp.noPhoneConnected'),
            message: t('webMore.whatsapp.noPhoneConnectedMsg'),
            color: 'caution',
          });
          return;
        }
        void finish();
        return;
      }

      // Abandoned flow → { current_step }; user-reported error → { error_message, error_code }.
      if (data.event === 'CANCEL' || data.event === 'ERROR') {
        reset();
        setBusy(false);
        if (info.error_message) {
          notifications.show({
            title: t('webMore.whatsapp.metaSignupError'),
            message: `${info.error_message}${info.error_code ? ` (${t('webMore.whatsapp.codeN', { code: info.error_code })})` : ''}`,
            color: 'danger',
          });
        } else if (data.event === 'ERROR') {
          notifications.show({ title: t('webMore.whatsapp.metaSignupError'), message: t('webMore.whatsapp.metaWindowError'), color: 'danger' });
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (waitTimer.current) clearTimeout(waitTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startEmbeddedSignup = async () => {
    setBusy(true);
    reset();
    try {
      const FB = await loadSdk(META_APP_ID, META_GRAPH_VERSION);
      FB.login(
        (res) => {
          const code = res?.authResponse?.code;
          if (!code) {
            reset();
            setBusy(false);
            return; // closed the popup
          }
          session.current.code = code;
          void finish();
          // The account details usually arrive first; if they never do, send the code alone
          // and let the server find the number from the login (the code lives 5 minutes).
          if (session.current.code) {
            waitTimer.current = setTimeout(() => {
              if (!session.current.code) return;
              void finish(true);
            }, 5_000);
          }
        },
        {
          config_id: META_WA_CONFIG_ID,
          response_type: 'code',
          override_default_response_type: true,
          // Embedded Signup v4: the version comes from the login configuration;
          // extras only carries the (empty) prefill object.
          extras: { setup: {} },
        },
      );
    } catch {
      setBusy(false);
      notifications.show({ title: t('webMore.whatsapp.fbUnavailable'), message: t('webMore.whatsapp.fbLoadFailed'), color: 'danger' });
    }
  };

  const connectManual = async () => {
    setBusy(true);
    try {
      const instance = await api.post<{ id: string; providerInstanceId: string }>(
        `/organizations/${organizationId}/whatsapp-instances/meta-cloud/manual`,
        {
          wabaId: wabaId.trim(),
          phoneNumberId: phoneNumberId.trim(),
          accessToken: accessToken.trim(),
          name: name.trim() || undefined,
        },
      );
      onConnected(instance);
    } catch (err: any) {
      notifications.show({ title: t('webMore.whatsapp.couldNotConnect'), message: err?.message || t('webMore.whatsapp.checkIds'), color: 'danger' });
    } finally {
      setBusy(false);
    }
  };

  const embeddedReady = !!META_APP_ID && !!META_WA_CONFIG_ID;

  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">
        {t('webMore.whatsapp.cloudHelp')}
      </Text>

      {embeddedReady ? (
        <Button
          onClick={startEmbeddedSignup}
          loading={busy && !showManual}
          disabled={busy}
          color="var(--color-brand-facebook)"
          size="md"
          radius="md"
          fullWidth
          leftSection={<IconBrandFacebook size={18} />}
        >
          {t('webMore.whatsapp.continueFb')}
        </Button>
      ) : (
        <Alert color="caution" variant="light" icon={<IconInfoCircle size={16} />}>
          {t('webMore.whatsapp.fbNotSetUp')}
        </Alert>
      )}

      <Anchor component="button" type="button" size="sm" onClick={() => setShowManual((v) => !v)}>
        {showManual ? t('webMore.whatsapp.hideManual') : t('webMore.whatsapp.connectManually')}
      </Anchor>

      <Collapse expanded={showManual}>
        <Stack gap="xs">
          <TextInput
            label={t('webMore.whatsapp.wabaId')}
            placeholder={t('webMore.whatsapp.egValue', { v: '102290129340398' })}
            value={wabaId}
            onChange={(e) => setWabaId(e.target.value)}
          />
          <TextInput
            label={t('webMore.whatsapp.phoneNumberId')}
            placeholder={t('webMore.whatsapp.egValue', { v: '106540352242922' })}
            value={phoneNumberId}
            onChange={(e) => setPhoneNumberId(e.target.value)}
          />
          <PasswordInput
            label={t('webMore.whatsapp.accessToken')}
            description={t('webMore.whatsapp.accessTokenHelp')}
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
          />
          <Button
            color="success.7"
            onClick={connectManual}
            loading={busy && showManual}
            disabled={busy || !wabaId.trim() || !phoneNumberId.trim() || !accessToken.trim()}
          >
            {t('webMore.whatsapp.connectNumber')}
          </Button>
        </Stack>
      </Collapse>
    </Stack>
  );
}
