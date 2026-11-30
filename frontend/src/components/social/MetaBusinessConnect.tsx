'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  Radio,
  Stack,
  Text,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconBrandMeta, IconPlugConnected, IconRefresh } from '@tabler/icons-react';
import dayjs from 'dayjs';
import {
  MetaBusinessDiscovery,
  MetaBusinessStatus,
  SocialService,
  isSocialApprover,
} from '@/services/social.service';
import { loadFacebookSdk } from '@/utils/facebook-sdk';
import { useAuthStore } from '@/store/auth.store';
import { useT, type AppT } from '@/i18n/app';
import { MetaCloudConnectPanel } from '@/components/whatsapp/MetaCloudConnectPanel';

const STATUS_KEY = ['meta-business-connection'];
/** WhatsApp is connected with its own short sign-up (Embedded Signup), not the Connect Meta popup. */
const isWhatsAppScope = (s: string) => s.startsWith('whatsapp_business_') && s !== 'whatsapp_business_manage_events';
/** Build-time config id of the "Connect Meta business" login; the server's value is the fallback. */
const UNIFIED_CONFIG_ID = process.env.NEXT_PUBLIC_META_UNIFIED_CONFIG_ID || '';

type Picks = {
  pages: Record<string, boolean>;
  instagram: Record<string, boolean>;
  adAccount: string;
  numbers: Record<string, boolean>;
  catalog: string;
  dataset: string;
};

function statusBadge(s: MetaBusinessStatus, t: AppT) {
  if (s.status === 'connected') {
    return (
      <Badge size="sm" color="green" variant="light">
        {t('webMetaConnect.statusConnected')}
      </Badge>
    );
  }
  if (s.status === 'expiring') {
    return (
      <Badge size="sm" color="orange" variant="light">
        {t('webMetaConnect.statusExpiring', { n: Math.max(s.daysLeft ?? 0, 0) })}
      </Badge>
    );
  }
  if (s.status === 'invalid') {
    return (
      <Badge size="sm" color="red" variant="light">
        {t('webMetaConnect.statusInvalid')}
      </Badge>
    );
  }
  return (
    <Badge size="sm" color="gray" variant="light">
      {t('webMetaConnect.statusNotConnected')}
    </Badge>
  );
}

/**
 * "Reconnect Meta" banner: shown wherever Meta features live when the sign-in is invalid or has
 * 7 days or less left. Renders nothing otherwise.
 */
export function MetaReconnectBanner({ href }: { href?: string }) {
  const { t } = useT();
  const { data } = useQuery({ queryKey: STATUS_KEY, queryFn: () => SocialService.metaBusiness.status() });
  if (!data?.needsReconnect) return null;
  return (
    <Alert
      color={data.status === 'invalid' ? 'red' : 'orange'}
      variant="light"
      icon={<IconAlertTriangle size={16} />}
      title={t('webMetaConnect.bannerTitle')}
    >
      {data.status === 'invalid'
        ? t('webMetaConnect.bannerInvalid')
        : t('webMetaConnect.bannerExpiring', { n: Math.max(data.daysLeft ?? 0, 0) })}
      {href && (
        <>
          {' '}
          <Anchor href={href} size="sm">
            {t('webMetaConnect.bannerOpen')}
          </Anchor>
        </>
      )}
    </Alert>
  );
}

/**
 * Compact Connect Meta status for pages that use the sign-in (Meta Ads settings): badge, business,
 * ad account, and a link to Settings → Connections to connect or manage it.
 */
export function MetaConnectStatusCard({ href = '/dashboard/settings/connections' }: { href?: string }) {
  const { t } = useT();
  const { data } = useQuery({ queryKey: STATUS_KEY, queryFn: () => SocialService.metaBusiness.status() });
  if (!data) return null;
  const adAccounts = (data.assets?.adAccounts || []).map((a) => a.name || a.id).filter(Boolean);
  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Group gap="xs" wrap="nowrap">
          <IconBrandMeta size={20} />
          <Text fw={600} size="sm">
            {t('webMetaConnect.statusCardTitle')}
          </Text>
          {statusBadge(data, t)}
        </Group>
        <Button component="a" href={href} size="xs" variant={data.connected ? 'default' : 'filled'}>
          {data.connected ? t('webMetaConnect.statusCardManage') : t('webMetaConnect.statusCardConnect')}
        </Button>
      </Group>
      <Text size="xs" c="dimmed" mt={6}>
        {data.connected
          ? [
              data.business?.name ? t('webMetaConnect.statusCardBusiness', { name: data.business.name }) : null,
              adAccounts.length ? t('webMetaConnect.statusCardAds', { list: adAccounts.join(', ') }) : null,
            ]
              .filter(Boolean)
              .join(' · ') || t('webMetaConnect.statusCardConnectedHelp')
          : t('webMetaConnect.statusCardNotConnectedHelp')}
      </Text>
    </Card>
  );
}

/**
 * Connect Meta: one sign-in for the business (ads, lead forms, Page messages, catalog, datasets,
 * WhatsApp accounts), a status card, and the asset picker. Instagram and Page publishing use the
 * sign-in below this card; a brand-new WhatsApp number is added from the WhatsApp tab.
 */
export function MetaBusinessConnect() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const organizationId = useAuthStore((s) => s.userProfile?.organizationId);
  const [newNumberOpen, setNewNumberOpen] = useState(false);
  // "connect": opened from the Connect WhatsApp button (no number yet); "add": one more number.
  const [newNumberMode, setNewNumberMode] = useState<'connect' | 'add'>('add');
  const openNewNumber = (mode: 'connect' | 'add') => {
    setNewNumberMode(mode);
    setNewNumberOpen(true);
  };
  const canManage = isSocialApprover(role);
  const { data: status } = useQuery({ queryKey: STATUS_KEY, queryFn: () => SocialService.metaBusiness.status() });
  const [discovery, setDiscovery] = useState<MetaBusinessDiscovery | null>(null);
  const [picks, setPicks] = useState<Picks>({ pages: {}, instagram: {}, adAccount: '', numbers: {}, catalog: '', dataset: '' });
  const [signingIn, setSigningIn] = useState(false);
  // WhatsApp Embedded Signup session info, when the same popup also created a number.
  const waSignup = useRef<{ wabaId: string; phoneNumberId: string; businessId?: string } | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!event.origin.endsWith('facebook.com')) return;
      let data: { type?: string; event?: string; data?: Record<string, string | string[] | undefined> };
      try {
        data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP' || typeof data.event !== 'string' || !data.event.startsWith('FINISH')) return;
      const info = data.data || {};
      const wabaId = String(info.waba_id || (Array.isArray(info.waba_ids) ? info.waba_ids[0] : '') || '');
      const phoneNumberId = String(info.phone_number_id || '');
      if (wabaId && phoneNumberId) {
        waSignup.current = { wabaId, phoneNumberId, businessId: info.business_id ? String(info.business_id) : undefined };
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    queryClient.invalidateQueries({ queryKey: ['social-channels'] });
    queryClient.invalidateQueries({ queryKey: ['social-accounts'] });
  };
  const onError = (err: Error) => notifications.show({ color: 'red', message: err.message });

  const discover = useMutation({
    mutationFn: (login: { code?: string; accessToken?: string }) =>
      SocialService.metaBusiness.discover({ ...login, ...(waSignup.current ? { whatsappSignup: waSignup.current } : {}) }),
    onSuccess: (d) => {
      setDiscovery(d);
      const firstSelected = <T extends { id: string; selected: boolean }>(list: T[]) =>
        (list.find((x) => x.selected) ?? (list.length === 1 ? list[0] : undefined))?.id ?? '';
      setPicks({
        // Pages are ticked by default (messages + lead forms); the person unticks what they don't want.
        pages: Object.fromEntries(d.pages.map((p) => [p.id, true])),
        instagram: Object.fromEntries(d.pages.filter((p) => p.instagram).map((p) => [p.instagram!.id, true])),
        adAccount: firstSelected(d.adAccounts),
        // A live WhatsApp number is never ticked for the person: only the one this popup just made.
        numbers: Object.fromEntries(
          d.whatsappAccounts.flatMap((w) => w.phoneNumbers.map((n) => [`${w.id}:${n.id}`, n.justCreated])),
        ),
        catalog: firstSelected(d.catalogs),
        dataset: firstSelected(d.datasets),
      });
    },
    onError,
  });

  const save = useMutation({
    mutationFn: () =>
      SocialService.metaBusiness.save({
        sessionId: discovery!.sessionId,
        pages: Object.entries(picks.pages).filter(([, on]) => on).map(([id]) => id),
        instagram: Object.entries(picks.instagram).filter(([, on]) => on).map(([id]) => id),
        adAccounts: picks.adAccount ? [picks.adAccount] : [],
        whatsappNumbers: Object.entries(picks.numbers)
          .filter(([, on]) => on)
          .map(([key]) => {
            const [wabaId, phoneNumberId] = key.split(':');
            return { wabaId, phoneNumberId };
          }),
        catalogs: picks.catalog ? [picks.catalog] : [],
        datasets: picks.dataset ? [picks.dataset] : [],
      }),
    onSuccess: (res) => {
      notifications.show({ color: 'green', message: t('webMetaConnect.saved') });
      for (const w of res.warnings) notifications.show({ color: 'orange', message: w, autoClose: 12000 });
      setDiscovery(null);
      waSignup.current = null;
      refresh();
    },
    onError,
  });

  const check = useMutation({
    mutationFn: () => SocialService.metaBusiness.check(),
    onSuccess: (s) => {
      queryClient.setQueryData(STATUS_KEY, s);
      notifications.show({
        color: s.needsReconnect ? 'orange' : 'green',
        message: s.needsReconnect ? t('webMetaConnect.checkBad') : t('webMetaConnect.checkGood'),
      });
    },
    onError,
  });

  const disconnect = useMutation({
    mutationFn: () => SocialService.metaBusiness.disconnect(),
    onSuccess: refresh,
    onError,
  });

  const signIn = async () => {
    if (!status?.appId) return;
    const configId = UNIFIED_CONFIG_ID || status.configId;
    if (!configId) return;
    setSigningIn(true);
    waSignup.current = null;
    try {
      const FB = await loadFacebookSdk(status.appId, status.graphVersion);
      FB.login(
        (res) => {
          setSigningIn(false);
          const auth = res?.authResponse;
          if (auth?.code) discover.mutate({ code: auth.code });
          else if (auth?.accessToken) discover.mutate({ accessToken: auth.accessToken });
          // No auth response: the popup was closed, nothing to do.
        },
        {
          config_id: configId,
          response_type: 'code',
          override_default_response_type: true,
          // Lets the same popup hand back a WhatsApp number when the login config offers it.
          extras: { setup: {} },
        },
      );
    } catch (err) {
      setSigningIn(false);
      notifications.show({ color: 'red', message: (err as Error).message || t('webMetaConnect.signInFailed') });
    }
  };

  if (!status) return null;
  const a = status.assets;
  const numbers = a.whatsappAccounts.flatMap((w) => w.phoneNumbers);
  const line = (label: string, items: { id: string; name: string }[]) =>
    items.length > 0 && (
      <Text size="xs" c="dimmed">
        <Text span fw={500} c="var(--mantine-color-text)">
          {label}:
        </Text>{' '}
        {items.map((i) => i.name).join(', ')}
      </Text>
    );
  const otherMissing = (status.missingScopes ?? []).filter((x) => !isWhatsAppScope(x));
  const hasAnything =
    a.pages.length + a.instagram.length + a.adAccounts.length + numbers.length + a.catalogs.length + a.datasets.length > 0;
  const nothingTicked =
    !Object.values(picks.pages).some(Boolean) &&
    !Object.values(picks.instagram).some(Boolean) &&
    !Object.values(picks.numbers).some(Boolean) &&
    !picks.adAccount &&
    !picks.catalog &&
    !picks.dataset;

  return (
    <Card withBorder padding="sm" radius="md">
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
            <IconBrandMeta size={20} style={{ flexShrink: 0 }} />
            <div>
              <Group gap="xs">
                <Text size="sm" fw={600}>
                  {t('webMetaConnect.title')}
                </Text>
                {statusBadge(status, t)}
              </Group>
              <Text size="xs" c="dimmed">
                {t('webMetaConnect.intro')}
              </Text>
            </div>
          </Group>
          {canManage && status.configured && (
            <Button
              size="xs"
              // The label must stay whole; the text beside it wraps instead.
              style={{ flexShrink: 0 }}
              variant={status.connected && !status.needsReconnect ? 'light' : 'filled'}
              leftSection={<IconPlugConnected size={14} />}
              loading={signingIn || discover.isPending}
              onClick={signIn}
            >
              {status.connected || status.status === 'invalid'
                ? t('webMetaConnect.reconnect')
                : t('webMetaConnect.connect')}
            </Button>
          )}
        </Group>

        {!status.configured && (
          <Alert color="orange" variant="light">
            {t('webMetaConnect.notSetUp')}
          </Alert>
        )}

        {status.needsReconnect && (
          <Alert color={status.status === 'invalid' ? 'red' : 'orange'} variant="light" icon={<IconAlertTriangle size={16} />}>
            {status.status === 'invalid'
              ? t('webMetaConnect.bannerInvalid')
              : t('webMetaConnect.bannerExpiring', { n: Math.max(status.daysLeft ?? 0, 0) })}
            {status.lastError ? ` (${status.lastError})` : ''}
          </Alert>
        )}

        {hasAnything && (
          <Stack gap={2}>
            {status.business && (
              <Text size="xs" c="dimmed">
                <Text span fw={500} c="var(--mantine-color-text)">
                  {t('webMetaConnect.business')}:
                </Text>{' '}
                {status.business.name}
              </Text>
            )}
            {line(t('webMetaConnect.pages'), a.pages)}
            {line(t('webMetaConnect.instagram'), a.instagram)}
            {line(t('webMetaConnect.adAccount'), a.adAccounts)}
            {line(t('webMetaConnect.whatsapp'), numbers)}
            {line(t('webMetaConnect.catalog'), a.catalogs)}
            {line(t('webMetaConnect.dataset'), a.datasets)}
          </Stack>
        )}

        {status.connected && otherMissing.length > 0 && (
          <Text size="xs" c="orange">
            {t('webMetaConnect.missingScopes', { list: otherMissing.join(', ') })}
          </Text>
        )}

        {status.connected && numbers.length === 0 && canManage && organizationId && (
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="xs" c="dimmed">
              <Text span fw={500} c="var(--mantine-color-text)">
                {t('webMetaConnect.whatsapp')}:
              </Text>{' '}
              {t('webMetaConnect.whatsappNotYet')}
            </Text>
            <Button size="xs" variant="light" color="green" onClick={() => openNewNumber('connect')}>
              {t('webMetaConnect.connectWhatsapp')}
            </Button>
          </Group>
        )}

        {status.connected && (
          <Group gap="md">
            <Text size="xs" c="dimmed">
              {status.expiresAt
                ? t('webMetaConnect.validUntil', { date: dayjs(status.expiresAt).format('D MMM YYYY') })
                : t('webMetaConnect.noExpiry')}
              {status.lastCheckedAt
                ? ` · ${t('webMetaConnect.lastChecked', { date: dayjs(status.lastCheckedAt).format('D MMM, h:mm A') })}`
                : ''}
            </Text>
            {canManage && (
              <>
                <Anchor size="xs" component="button" type="button" onClick={() => check.mutate()}>
                  <Group gap={4} wrap="nowrap">
                    <IconRefresh size={12} />
                    {check.isPending ? t('webMetaConnect.checking') : t('webMetaConnect.checkNow')}
                  </Group>
                </Anchor>
                <Anchor
                  size="xs"
                  component="button"
                  type="button"
                  c="red"
                  onClick={async () => {
                    if (await askConfirm(t('webMetaConnect.disconnectConfirm'), { danger: true })) disconnect.mutate();
                  }}
                >
                  {t('webMetaConnect.disconnect')}
                </Anchor>
              </>
            )}
          </Group>
        )}

        <Text size="xs" c="dimmed">
          {t('webMetaConnect.stepsHelp')}
          {canManage && organizationId && (
            <>
              {' '}
              <Anchor size="xs" component="button" type="button" onClick={() => openNewNumber('add')}>
                {t('webMetaConnect.addWhatsapp')}
              </Anchor>
            </>
          )}
        </Text>
      </Stack>

      <Modal
        opened={newNumberOpen}
        onClose={() => setNewNumberOpen(false)}
        title={newNumberMode === 'connect' ? t('webMetaConnect.connectWhatsappTitle') : t('webMetaConnect.addWhatsapp')}
        size="md"
      >
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            {newNumberMode === 'connect' ? t('webMetaConnect.connectWhatsappHelp') : t('webMetaConnect.addWhatsappHelp')}
          </Text>
          {/* Embedded Signup only works once Meta approves the app's WhatsApp permissions (App
              Review); until then Meta's popup says the business "can't onboard customers". */}
          <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={16} />}>
            <Text size="xs">{t('webMetaConnect.signupNeedsAppReview')}</Text>
          </Alert>
          {organizationId && (
            <MetaCloudConnectPanel
              organizationId={organizationId}
              name=""
              onConnected={() => {
                setNewNumberOpen(false);
                notifications.show({ color: 'green', message: t('webMetaConnect.whatsappAdded') });
                refresh();
                queryClient.invalidateQueries({ queryKey: ['whatsapp-instances'] });
              }}
            />
          )}
        </Stack>
      </Modal>

      <Modal opened={Boolean(discovery)} onClose={() => setDiscovery(null)} title={t('webMetaConnect.pickTitle')} size="lg">
        {discovery && (
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              {discovery.signedInAs
                ? t('webMetaConnect.pickHelpAs', { name: discovery.signedInAs })
                : t('webMetaConnect.pickHelp')}
            </Text>
            {discovery.missingScopes.filter((x) => !isWhatsAppScope(x)).length > 0 && (
              <Alert color="orange" variant="light">
                {t('webMetaConnect.missingScopes', { list: discovery.missingScopes.filter((x) => !isWhatsAppScope(x)).join(', ') })}
              </Alert>
            )}

            <Stack gap={6}>
              <Text size="sm" fw={600}>
                {t('webMetaConnect.pages')}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webMetaConnect.pagesHelp')}
              </Text>
              {discovery.pages.length === 0 && <Text size="sm">{t('webMetaConnect.none')}</Text>}
              {discovery.pages.map((p) => (
                <Stack key={p.id} gap={4}>
                  <Group gap="xs" wrap="nowrap">
                    <Avatar src={p.avatarUrl} size={24} radius="xl">
                      {p.name.slice(0, 1)}
                    </Avatar>
                    <Checkbox
                      checked={Boolean(picks.pages[p.id])}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        setPicks((s) => ({ ...s, pages: { ...s.pages, [p.id]: on } }));
                      }}
                      label={`${p.name} · ${t('webMetaConnect.fbPage')}`}
                    />
                  </Group>
                  {p.instagram && (
                    <Group gap="xs" pl={32} wrap="nowrap">
                      <Checkbox
                        checked={Boolean(picks.instagram[p.instagram.id])}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          const igId = p.instagram!.id;
                          setPicks((s) => ({ ...s, instagram: { ...s.instagram, [igId]: on } }));
                        }}
                        label={`${p.instagram.name} · Instagram`}
                      />
                      {p.instagram.connected && (
                        <Badge size="xs" variant="light" color="gray">
                          {t('webMetaConnect.alreadyConnected')}
                        </Badge>
                      )}
                    </Group>
                  )}
                </Stack>
              ))}
            </Stack>

            <Radio.Group
              label={t('webMetaConnect.adAccount')}
              description={t('webMetaConnect.adAccountHelp')}
              value={picks.adAccount}
              onChange={(v) => setPicks((s) => ({ ...s, adAccount: v }))}
            >
              <Stack gap={6} mt={6}>
                {discovery.adAccounts.length === 0 && <Text size="sm">{t('webMetaConnect.none')}</Text>}
                {discovery.adAccounts.map((acc) => (
                  <Radio
                    key={acc.id}
                    value={acc.id}
                    label={`${acc.name} (${acc.id.replace('act_', '')}${acc.currency ? ` · ${acc.currency}` : ''})${acc.active ? '' : ` · ${t('webMetaConnect.inactive')}`}`}
                  />
                ))}
                {discovery.adAccounts.length > 0 && <Radio value="" label={t('webMetaConnect.dontUse')} />}
              </Stack>
            </Radio.Group>

            <Stack gap={6}>
              <Text size="sm" fw={600}>
                {t('webMetaConnect.whatsapp')}
              </Text>
              <Text size="xs" c="dimmed">
                {t('webMetaConnect.whatsappHelp')}
              </Text>
              {discovery.whatsappAccounts.every((w) => w.phoneNumbers.length === 0) && (
                <Text size="sm">{t('webMetaConnect.none')}</Text>
              )}
              <div>
                <Button size="compact-xs" variant="light" onClick={() => openNewNumber('add')}>
                  {t('webMetaConnect.addWhatsapp')}
                </Button>
              </div>
              {discovery.whatsappAccounts.flatMap((w) =>
                w.phoneNumbers.map((n) => {
                  const key = `${w.id}:${n.id}`;
                  return (
                    <Group key={key} gap="xs" wrap="nowrap">
                      <Checkbox
                        checked={Boolean(picks.numbers[key])}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setPicks((s) => ({ ...s, numbers: { ...s.numbers, [key]: on } }));
                        }}
                        label={`${n.displayPhone}${n.verifiedName ? ` · ${n.verifiedName}` : ''} (${w.name})`}
                      />
                      {n.connected && (
                        <Badge size="xs" variant="light" color="gray">
                          {t('webMetaConnect.alreadyConnected')}
                        </Badge>
                      )}
                    </Group>
                  );
                }),
              )}
            </Stack>

            <Radio.Group
              label={t('webMetaConnect.catalog')}
              description={t('webMetaConnect.catalogHelp')}
              value={picks.catalog}
              onChange={(v) => setPicks((s) => ({ ...s, catalog: v }))}
            >
              <Stack gap={6} mt={6}>
                {discovery.catalogs.length === 0 && <Text size="sm">{t('webMetaConnect.none')}</Text>}
                {discovery.catalogs.map((c) => (
                  <Radio key={c.id} value={c.id} label={`${c.name} (${c.id})`} />
                ))}
                {discovery.catalogs.length > 0 && <Radio value="" label={t('webMetaConnect.dontUse')} />}
              </Stack>
            </Radio.Group>

            <Radio.Group
              label={t('webMetaConnect.dataset')}
              description={t('webMetaConnect.datasetHelp')}
              value={picks.dataset}
              onChange={(v) => setPicks((s) => ({ ...s, dataset: v }))}
            >
              <Stack gap={6} mt={6}>
                {discovery.datasets.length === 0 && <Text size="sm">{t('webMetaConnect.none')}</Text>}
                {discovery.datasets.map((d) => (
                  <Radio key={d.id} value={d.id} label={`${d.name} (${d.id})`} />
                ))}
                {discovery.datasets.length > 0 && <Radio value="" label={t('webMetaConnect.dontUse')} />}
              </Stack>
            </Radio.Group>

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDiscovery(null)}>
                {t('webMetaConnect.cancel')}
              </Button>
              <Button loading={save.isPending} disabled={nothingTicked} onClick={() => save.mutate()}>
                {t('webMetaConnect.save')}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}
