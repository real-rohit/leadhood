'use client';

/**
 * Agent-led onboarding: connect WhatsApp inside the agent chat (`whatsapp_connect` block).
 * - qr: live QR for an unofficial number the agent made (refreshes, polls the status), or a
 *   pairing code for the phone number when the owner is on the same phone.
 * - doubletick: the official API form; the key goes straight to the API, never into the chat.
 * When connected the card sends "WhatsApp connected" / "DoubleTick connected" as the member's message.
 */
import { useEffect, useRef, useState } from 'react';
import { Box, Button, Center, Group, Loader, PasswordInput, Stack, Text, TextInput, ThemeIcon, UnstyledButton } from '@mantine/core';
import { IconBrandWhatsapp, IconCheck, IconRefresh } from '@tabler/icons-react';
import { useQueryClient } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';

const POLL_MS = 3000;
const QR_REFRESH_MS = 30000;

function pairingDigits(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  if (d.length === 11 && d.startsWith('0')) return `91${d.slice(1)}`;
  return d;
}

export function WhatsappConnectCard({
  mode,
  instanceId,
  name,
  onSend,
}: {
  mode: 'qr' | 'doubletick';
  instanceId?: string;
  name?: string;
  onSend: (text: string) => void;
}) {
  return mode === 'doubletick' ? (
    <DoubleTickForm name={name} onSend={onSend} />
  ) : instanceId ? (
    <QrConnect instanceId={instanceId} name={name} onSend={onSend} />
  ) : null;
}

function QrConnect({ instanceId, name, onSend }: { instanceId: string; name?: string; onSend: (text: string) => void }) {
  const { t } = useT();
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const queryClient = useQueryClient();
  const [qr, setQr] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [failed, setFailed] = useState(false);
  const [phoneMode, setPhoneMode] = useState(false);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeMissing, setCodeMissing] = useState(false);
  const sent = useRef(false);
  /** Saw it not connected in this mount: only then the card tells the agent (a reload of an old card stays quiet). */
  const sawPending = useRef(false);
  const base = `/organizations/${orgId}/whatsapp-instances/${instanceId}`;

  const markConnected = () => {
    setConnected(true);
    void queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
    if (!sent.current && sawPending.current) {
      sent.current = true;
      onSend(t('webAgent.wa.connectedSend'));
    }
  };

  const fetchQr = async () => {
    if (!orgId) return;
    try {
      const data = await api.get<{ qrcode?: string | null; status?: string }>(`${base}/qr`);
      setFailed(false);
      if (data.status === 'CONNECTED') return markConnected();
      sawPending.current = true;
      if (data.qrcode) setQr(data.qrcode);
    } catch {
      setFailed(true);
    }
  };

  useEffect(() => {
    if (!orgId || connected) return;
    if (!phoneMode) void fetchQr();
    const refresh = phoneMode ? null : setInterval(() => void fetchQr(), QR_REFRESH_MS);
    const poll = setInterval(async () => {
      try {
        const data = await api.get<{ status?: string }>(`${base}/status`);
        if (data.status === 'CONNECTED') markConnected();
        else sawPending.current = true;
      } catch {
        /* next poll */
      }
    }, POLL_MS);
    return () => {
      if (refresh) clearInterval(refresh);
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, instanceId, connected, phoneMode]);

  const getCode = async () => {
    const digits = pairingDigits(phone);
    if (digits.length < 11) return;
    setCodeBusy(true);
    setCodeMissing(false);
    try {
      const data = await api.get<{ pairingCode?: string | null; status?: string }>(`${base}/qr`, { number: digits });
      if (data.status === 'CONNECTED') return markConnected();
      if (data.pairingCode) setCode(data.pairingCode);
      else setCodeMissing(true);
    } catch {
      setCodeMissing(true);
    } finally {
      setCodeBusy(false);
    }
  };

  const title = t('webAgent.wa.qrTitle', { name: name || t('webAgent.wa.defaultName') });
  if (connected) {
    return (
      <Box className="vq-card">
        <Group gap={8}>
          <ThemeIcon color="success" radius="xl" size="md">
            <IconCheck size={16} />
          </ThemeIcon>
          <Text fw={700} size="sm">
            {t('webAgent.wa.connected')}
          </Text>
        </Group>
      </Box>
    );
  }
  return (
    <Box className="vq-card">
      <Stack gap={8}>
        <Group gap={8}>
          <IconBrandWhatsapp size={18} />
          <Text fw={700} size="sm">
            {title}
          </Text>
        </Group>
        {phoneMode ? (
          <Stack gap={6}>
            <Group gap={6} align="flex-end" wrap="nowrap">
              <TextInput
                label={t('webAgent.wa.phoneLabel')}
                value={phone}
                onChange={(e) => setPhone(e.currentTarget.value)}
                inputMode="tel"
                style={{ flex: 1 }}
              />
              <Button onClick={() => void getCode()} loading={codeBusy}>
                {t('webAgent.wa.getCode')}
              </Button>
            </Group>
            {code ? (
              <>
                <Text size="xl" fw={800} ta="center" style={{ letterSpacing: 4 }}>
                  {code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code}
                </Text>
                <Text size="xs" c="dimmed">
                  {t('webAgent.wa.codeSteps')}
                </Text>
              </>
            ) : null}
            {codeMissing ? (
              <Text size="xs" c="danger">
                {t('webAgent.wa.noCode')}
              </Text>
            ) : null}
          </Stack>
        ) : (
          <>
            <Center p={8} style={{ background: 'var(--color-overlay-on-media)', borderRadius: 8 }}>
              {qr ? (
                qr.startsWith('data:') ? (
                  <img src={qr} alt="" style={{ width: 220, height: 220, display: 'block' }} />
                ) : (
                  <QRCodeSVG value={qr} size={220} />
                )
              ) : (
                <Stack align="center" gap={6} h={220} justify="center">
                  <Loader size="sm" />
                  <Text size="xs" c="dimmed">
                    {t('webAgent.wa.qrLoading')}
                  </Text>
                </Stack>
              )}
            </Center>
            <Text size="xs" c="dimmed">
              {t('webAgent.wa.qrSteps')}
            </Text>
            {failed ? (
              <Text size="xs" c="danger">
                {t('webAgent.wa.failed')}
              </Text>
            ) : null}
            <Group gap={6}>
              <Button size="xs" variant="light" leftSection={<IconRefresh size={14} />} onClick={() => void fetchQr()}>
                {t('webAgent.wa.refresh')}
              </Button>
            </Group>
          </>
        )}
        <UnstyledButton onClick={() => setPhoneMode((v) => !v)}>
          <Text size="xs" c="primary">
            {phoneMode ? t('webAgent.wa.useQr') : t('webAgent.wa.usePhone')}
          </Text>
        </UnstyledButton>
      </Stack>
    </Box>
  );
}

function DoubleTickForm({ name: initialName, onSend }: { name?: string; onSend: (text: string) => void }) {
  const { t } = useT();
  const orgId = useAuthStore((s) => s.userProfile?.organizationId);
  const queryClient = useQueryClient();
  const [name, setName] = useState(initialName || '');
  const [apiKey, setApiKey] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [done, setDone] = useState(false);

  const connect = async () => {
    if (!orgId || !apiKey.trim() || pairingDigits(phone).length < 11) return;
    setBusy(true);
    setError(false);
    try {
      await api.post(`/organizations/${orgId}/whatsapp-instances`, {
        name: name.trim() || 'WhatsApp',
        provider: 'doubletick',
        apiKey: apiKey.trim(),
        phoneNumber: pairingDigits(phone),
      });
      setDone(true);
      setApiKey('');
      void queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
      onSend(t('webAgent.wa.dtConnectedSend'));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Box className="vq-card">
        <Group gap={8}>
          <ThemeIcon color="success" radius="xl" size="md">
            <IconCheck size={16} />
          </ThemeIcon>
          <Text fw={700} size="sm">
            {t('webAgent.wa.connected')}
          </Text>
        </Group>
      </Box>
    );
  }
  return (
    <Box className="vq-card">
      <Stack gap={8}>
        <Group gap={8}>
          <IconBrandWhatsapp size={18} />
          <Text fw={700} size="sm">
            {t('webAgent.wa.dtTitle')}
          </Text>
        </Group>
        <Text size="xs" c="dimmed">
          {t('webAgent.wa.dtHelp')}
        </Text>
        <TextInput label={t('webAgent.wa.dtName')} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <PasswordInput label={t('webAgent.wa.dtKey')} value={apiKey} onChange={(e) => setApiKey(e.currentTarget.value)} autoComplete="off" />
        <TextInput label={t('webAgent.wa.phoneLabel')} value={phone} onChange={(e) => setPhone(e.currentTarget.value)} inputMode="tel" />
        {error ? (
          <Text size="xs" c="danger">
            {t('webAgent.wa.dtFailed')}
          </Text>
        ) : null}
        <Button onClick={() => void connect()} loading={busy} disabled={!apiKey.trim() || pairingDigits(phone).length < 11}>
          {t('webAgent.wa.dtConnect')}
        </Button>
      </Stack>
    </Box>
  );
}
