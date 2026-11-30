import { Modal, TextInput, Button, Stack, Text, Center, Loader, ThemeIcon, Group, Paper, Transition, Badge, SegmentedControl, ActionIcon } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useState, useEffect } from 'react';
import { useMediaQuery } from '@mantine/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/auth.store';
import { QRCodeSVG } from 'qrcode.react';
import { IconBrandWhatsapp, IconCheck, IconCopy, IconRefresh } from '@tabler/icons-react';
import api from '@/utils/api';
import { UNOFFICIAL_WHATSAPP_API_LABEL } from '@/utils/whatsapp-provider-label';
import { MetaCloudConnectPanel } from './MetaCloudConnectPanel';
import { useT } from '@/i18n/app';

/** Official-API providers: connected on create, no QR / pairing. */
const isWabaProvider = (p: string) => p === 'doubletick' || p === 'meta_cloud';

const PAIRING_CODE_TTL_SECONDS = 60;

/** When a pairing code fetched now stops working (called from the request handler). */
function pairingCodeExpiry(): number {
  return Date.now() + PAIRING_CODE_TTL_SECONDS * 1000;
}

function normalizePairingPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

function formatPairingCode(code: string): string {
  const raw = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (raw.length === 8) return `${raw.slice(0, 4)}-${raw.slice(4)}`;
  return code;
}

export function ConnectWhatsAppModal({
  opened,
  onClose,
  reconnectInstance = null
}: {
  opened: boolean;
  onClose: () => void;
  reconnectInstance?: { id: string; providerInstanceId: string; name: string; provider: string } | null;
}) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('evolution');
  // "Status only": the CRM only posts WhatsApp Status from this number (no reading, no replies).
  const [purpose, setPurpose] = useState<'full' | 'status_only'>('full');
  const [apiKey, setApiKey] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [step, setStep] = useState(1);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [providerInstanceId, setProviderInstanceId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [webhookConfigured, setWebhookConfigured] = useState<boolean>(false);
  const { userProfile } = useAuthStore();
  const queryClient = useQueryClient();
  const [isLoading, setIsLoading] = useState(false);
  // Three provider options fit side by side on desktop; stack them on phones.
  const isMobile = useMediaQuery('(max-width: 36em)');
  const [connectMethod, setConnectMethod] = useState<'qr' | 'pairing'>('qr');
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingExpiresAt, setPairingExpiresAt] = useState<number | null>(null);
  const [pairingSecondsLeft, setPairingSecondsLeft] = useState(0);
  const [pairingLoading, setPairingLoading] = useState(false);
  const pairingExpired = !!pairingCode && pairingSecondsLeft <= 0;

  useEffect(() => {
    if (opened) {
      if (reconnectInstance) {
        setName(reconnectInstance.name);
        setProvider(reconnectInstance.provider);
        setInstanceId(reconnectInstance.id);
        setProviderInstanceId(reconnectInstance.providerInstanceId);
        setStep(2);
        setQrCode(null);
        setStatus(null);
        setConnectMethod('pairing');
        setPairingPhone('');
        setPairingCode(null);
        setPairingExpiresAt(null);
        if (isWabaProvider(reconnectInstance.provider)) {
          setStatus('CONNECTED');
        }
      } else {
        setName('');
        setProvider('evolution');
        setApiKey('');
        setPhoneNumber('');
        setStep(1);
        setInstanceId(null);
        setProviderInstanceId(null);
        setQrCode(null);
        setStatus(null);
        setWebhookConfigured(false);
        setConnectMethod('qr');
        setPairingPhone('');
        setPairingCode(null);
        setPairingExpiresAt(null);
      }
    }
  }, [opened, reconnectInstance]);

  useEffect(() => {
    if (!pairingExpiresAt || !pairingCode) {
      setPairingSecondsLeft(0);
      return;
    }
    const tick = () => {
      setPairingSecondsLeft(
        Math.max(0, Math.ceil((pairingExpiresAt - Date.now()) / 1000)),
      );
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [pairingExpiresAt, pairingCode]);

  const handleCreate = async () => {
    setIsLoading(true);
    try {
      const data = await api.post<{id: string; providerInstanceId: string; webhookConfigured?: boolean}>(`/organizations/${userProfile?.organizationId}/whatsapp-instances`, { name, provider, apiKey, phoneNumber, purpose: provider === 'evolution' ? purpose : 'full' });
      setInstanceId(data.id);
      setProviderInstanceId(data.providerInstanceId);
      if (data.webhookConfigured) {
        setWebhookConfigured(data.webhookConfigured);
      }
      setStep(2);
      setConnectMethod('pairing');
      setPairingCode(null);
      setPairingExpiresAt(null);
      if (provider === 'doubletick') {
        setStatus('CONNECTED');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchQr = async (id: string) => {
    try {
      const data = await api.get<{qrcode?: string; status?: string}>(`/organizations/${userProfile?.organizationId}/whatsapp-instances/${id}/qr`);
      if (data.qrcode) {
        setQrCode(data.qrcode);
      }
      if (data.status) {
        setStatus(data.status);
        if (data.status === 'CONNECTED') {
          queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchStatus = async (id: string) => {
    try {
      const data = await api.get<{ status?: string }>(
        `/organizations/${userProfile?.organizationId}/whatsapp-instances/${id}/status`,
      );
      if (data.status) {
        setStatus(data.status);
        if (data.status === 'CONNECTED') {
          queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const requestPairingCode = async (id: string, number: string) => {
    const digits = normalizePairingPhone(number);
    if (digits.length < 11) {
      notifications.show({
        title: t('webMore.whatsapp.invalidNumber'),
        message: t('webMore.whatsapp.invalidNumberMsg'),
        color: 'danger',
      });
      return;
    }
    if (digits !== number.replace(/\D/g, '')) {
      setPairingPhone(digits);
    }

    setPairingLoading(true);
    try {
      const data = await api.get<{
        qrcode?: string | null;
        pairingCode?: string | null;
        status?: string;
      }>(
        `/organizations/${userProfile?.organizationId}/whatsapp-instances/${id}/qr`,
        { number: digits },
      );

      if (data.status) {
        setStatus(data.status);
        if (data.status === 'CONNECTED') {
          queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
          return;
        }
      }

      if (data.pairingCode) {
        setPairingCode(data.pairingCode);
        setPairingExpiresAt(pairingCodeExpiry());
      } else {
        setPairingCode(null);
        setPairingExpiresAt(null);
        notifications.show({
          title: t('webMore.whatsapp.noPairingCode'),
          message: t('webMore.whatsapp.noPairingCodeMsg', { api: UNOFFICIAL_WHATSAPP_API_LABEL }),
          color: 'caution',
        });
      }
    } catch (err) {
      console.error(err);
      notifications.show({
        title: t('app.failed'),
        message: t('webMore.whatsapp.pairingFailed'),
        color: 'danger',
      });
    } finally {
      setPairingLoading(false);
    }
  };

  const handleConnectMethodChange = (value: string) => {
    const method = value as 'qr' | 'pairing';
    setConnectMethod(method);
    setPairingCode(null);
    setPairingExpiresAt(null);
    if (method === 'qr' && instanceId && status !== 'CONNECTED') {
      setQrCode(null);
      fetchQr(instanceId);
    } else if (method === 'pairing') {
      // Drop QR UI; backend will logout the connecting session when pairing is requested.
      setQrCode(null);
    }
  };

  // QR mode: poll connect/QR. Pairing mode: status-only (do not refresh code).
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (step === 2 && instanceId && status !== 'CONNECTED' && !isWabaProvider(provider)) {
      interval = setInterval(() => {
        if (connectMethod === 'qr') {
          fetchQr(instanceId);
        } else {
          fetchStatus(instanceId);
        }
      }, 5000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [step, instanceId, status, provider, connectMethod]);

  return (
    <Modal 
      opened={opened} 
      onClose={onClose} 
      title={
        <Group gap="xs">
          <ThemeIcon color="success.7" size="lg" radius="xl">
            <IconBrandWhatsapp size={20} />
          </ThemeIcon>
          <Text fw={600} size="lg">{t('webMore.whatsapp.connectTitle')}</Text>
        </Group>
      }
      centered 
      size="lg"
      overlayProps={{ blur: 3, opacity: 0.55 }}
      radius="md"
      padding="xl"
    >
      <Transition mounted={step === 1} transition="fade" duration={300} timingFunction="ease">
        {(styles) => (
          <div style={styles}>
            <Stack gap="lg">
              <Text c="dimmed" size="sm">
                {t('webMore.whatsapp.nameHelp')}
              </Text>
              <TextInput
                label={t('webMore.whatsapp.instanceName')}
                placeholder={t('webMore.whatsapp.instanceNamePh')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                variant="filled"
                size="md"
                data-autofocus
              />
              
              <Text fw={500} size="sm" mt="sm" mb="-xs">{t('webMore.whatsapp.provider')}</Text>
              <SegmentedControl
                data={[
                  { label: t('webMore.broadcasts.tabUnofficial'), value: 'evolution' },
                  { label: 'DoubleTick.io', value: 'doubletick' },
                  { label: 'WhatsApp Cloud API', value: 'meta_cloud' },
                ]}
                value={provider}
                onChange={setProvider}
                orientation={isMobile ? 'vertical' : 'horizontal'}
                fullWidth
              />

              {provider === 'evolution' && (
                <Stack gap={4}>
                  <Text fw={500} size="sm" mt="xs">{t('webMore.whatsapp.purposeLabel')}</Text>
                  <SegmentedControl
                    data={[
                      { label: t('webMore.whatsapp.purposeFull'), value: 'full' },
                      { label: t('webMore.whatsapp.purposeStatusOnly'), value: 'status_only' },
                    ]}
                    value={purpose}
                    onChange={(v) => setPurpose(v as 'full' | 'status_only')}
                    orientation={isMobile ? 'vertical' : 'horizontal'}
                    fullWidth
                  />
                  <Text size="xs" c="dimmed">
                    {purpose === 'status_only' ? t('webMore.whatsapp.statusOnlyInfo') : t('webMore.whatsapp.purposeFullHelp')}
                  </Text>
                </Stack>
              )}

              {provider === 'doubletick' && (
                <Stack gap="sm">
                  <TextInput
                    label={t('webMore.whatsapp.dtPhone')}
                    placeholder={t('webMore.whatsapp.dtPhonePh')}
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    required
                  />
                  <TextInput
                    label={t('webMore.whatsapp.dtKey')}
                    placeholder={t('webMore.whatsapp.dtKeyPh')}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    required
                    type="password"
                  />
                </Stack>
              )}

              {provider === 'meta_cloud' && userProfile?.organizationId ? (
                <MetaCloudConnectPanel
                  organizationId={userProfile.organizationId}
                  name={name}
                  onConnected={(instance) => {
                    setInstanceId(instance.id);
                    setProviderInstanceId(instance.providerInstanceId);
                    setStatus('CONNECTED');
                    setStep(2);
                    queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
                  }}
                />
              ) : (
              <Button 
                onClick={handleCreate} 
                loading={isLoading} 
                disabled={!name.trim() || (provider === 'doubletick' && (!apiKey.trim() || !phoneNumber.trim()))}
                color="success.7"
                size="md"
                radius="md"
                fullWidth
                leftSection={<IconBrandWhatsapp size={18} />}
              >
                {t('webMore.whatsapp.createInstance')}
              </Button>
              )}
            </Stack>
          </div>
        )}
      </Transition>

      <Transition mounted={step === 2} transition="slide-up" duration={400} timingFunction="ease">
        {(styles) => (
          <div style={styles}>
            <Stack align="center" gap="xl" mt="md">
              {status === 'CONNECTED' ? (
                <Stack align="center" gap="sm">
                  <ThemeIcon color="success" size={64} radius="xl" variant="light">
                    <IconCheck size={40} />
                  </ThemeIcon>
                  <Text c="success.7" fw={600} size="xl">{t('webMore.whatsapp.connected')}</Text>
                  <Text c="dimmed" ta="center">{t('webMore.whatsapp.connectedMsg')}</Text>
                  
                  {provider === 'doubletick' && providerInstanceId && (
                    <Paper withBorder p="md" radius="md" mt="md">
                      <Stack gap="xs">
                        <Text fw={600} size="sm">{t('webMore.whatsapp.webhookRequired')}</Text>
                        {webhookConfigured && (
                          <Badge color="caution" variant="light" mb="xs">
                            {t('webMore.whatsapp.verifyInDt')}
                          </Badge>
                        )}
                        <Text size="sm" c="dimmed">
                          {t('webMore.whatsapp.webhookHelp')}
                        </Text>
                        <TextInput 
                          readOnly 
                          value={`${window.location.origin}/api/webhooks/doubletick/${providerInstanceId}`} 
                          size="sm"
                          rightSection={
                            <ActionIcon onClick={() => {
                              navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/doubletick/${providerInstanceId}`);
                              notifications.show({ title: t('app.copied'), message: t('webMore.whatsapp.webhookCopied'), color: 'success' });
                            }} aria-label={t('app.copy')}>
                              <IconCheck size={16} />
                            </ActionIcon>
                          }
                        />
                      </Stack>
                    </Paper>
                  )}
                </Stack>
              ) : (
                <>
                  {!isWabaProvider(provider) && (
                    <SegmentedControl
                      data={[
                        { label: t('webMore.whatsapp.scanQr'), value: 'qr' },
                        { label: t('webMore.whatsapp.pairingCode'), value: 'pairing' },
                      ]}
                      value={connectMethod}
                      onChange={handleConnectMethodChange}
                      fullWidth
                    />
                  )}

                  {connectMethod === 'qr' ? (
                    <>
                      <Text ta="center" fw={500}>{t('webMore.whatsapp.scanHelp')}</Text>
                      
                      <Paper 
                        withBorder 
                        p="xl" 
                        radius="lg" 
                        shadow="sm"
                        style={{ background: 'var(--color-overlay-on-media)' }}
                      >
                        {qrCode ? (
                          qrCode.startsWith('data:') ? (
                            <img 
                              src={qrCode} 
                              alt={t('webMore.whatsapp.qrAlt')}
                              style={{ width: 220, height: 220, display: 'block' }} 
                            />
                          ) : (
                            <QRCodeSVG value={qrCode} size={220} />
                          )
                        ) : (
                          <Center h={220} w={220}>
                            <Stack align="center" gap="xs">
                              <Loader color="success.7" type="bars" />
                              <Text size="sm" c="dimmed">{t('webMore.whatsapp.generatingQr')}</Text>
                            </Stack>
                          </Center>
                        )}
                      </Paper>
                    </>
                  ) : (
                    <Stack w="100%" gap="md">
                      <Text ta="center" fw={500}>
                        {t('webMore.whatsapp.pairingHelp')}
                      </Text>
                      <Text size="sm" c="dimmed" ta="center">
                        {t('webMore.whatsapp.pairingPath')}
                      </Text>
                      <TextInput
                        label={t('webMore.whatsapp.phoneNumber')}
                        description={t('webMore.whatsapp.phoneNumberHelp')}
                        placeholder={t('webMore.whatsapp.phonePh')}
                        value={pairingPhone}
                        onChange={(e) => setPairingPhone(e.target.value)}
                        variant="filled"
                        size="md"
                      />
                      <Button
                        color="success.7"
                        loading={pairingLoading}
                        disabled={!pairingPhone.trim()}
                        onClick={() => {
                          if (instanceId) {
                            requestPairingCode(instanceId, pairingPhone);
                          }
                        }}
                        leftSection={pairingCode ? <IconRefresh size={16} /> : undefined}
                      >
                        {pairingCode ? t('webMore.whatsapp.getNewCode') : t('webMore.whatsapp.getPairingCode')}
                      </Button>

                      {pairingCode && (
                        <Paper withBorder p="lg" radius="md">
                          <Stack align="center" gap="sm">
                            <Text size="sm" c="dimmed" ta="center">
                              {t('webMore.whatsapp.openOnPhone')}
                            </Text>
                            <Group gap="xs" justify="center">
                              <Text
                                fw={700}
                                style={{
                                  fontSize: 28,
                                  letterSpacing: '0.2em',
                                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                  opacity: pairingExpired ? 0.4 : 1,
                                  textDecoration: pairingExpired ? 'line-through' : 'none',
                                }}
                              >
                                {formatPairingCode(pairingCode)}
                              </Text>
                              {!pairingExpired && (
                                <ActionIcon
                                  variant="subtle"
                                  color="success"
                                  aria-label={t('app.copy')}
                                  onClick={() => {
                                    navigator.clipboard.writeText(
                                      pairingCode.replace(/[^A-Za-z0-9]/g, ''),
                                    );
                                    notifications.show({
                                      title: t('app.copied'),
                                      message: t('webMore.whatsapp.pairingCopied'),
                                      color: 'success',
                                    });
                                  }}
                                >
                                  <IconCopy size={18} />
                                </ActionIcon>
                              )}
                            </Group>
                            {pairingExpired ? (
                              <Badge color="danger" variant="light">{t('webMore.whatsapp.codeExpired')}</Badge>
                            ) : (
                              <Text size="sm" c="dimmed">
                                {t('webMore.whatsapp.expiresIn', { n: pairingSecondsLeft })}
                              </Text>
                            )}
                          </Stack>
                        </Paper>
                      )}
                    </Stack>
                  )}

                  <Group gap="xs">
                    <Loader size="xs" color="success.7" />
                    <Text size="sm" c="dimmed" fw={500} component="span">
                      {t('webMore.whatsapp.statusColon')} <Badge color={status === 'CONNECTING' ? 'caution' : 'neutral'} variant="light">{status || 'INITIALIZING'}</Badge>
                    </Text>
                  </Group>
                </>
              )}
            </Stack>
          </div>
        )}
      </Transition>
    </Modal>
  );
}
