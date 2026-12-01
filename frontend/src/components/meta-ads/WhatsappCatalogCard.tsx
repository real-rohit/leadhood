'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, CopyButton, Group, Paper, Stack, Switch, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { CommerceService, type CommerceNumber, type CommerceStatus } from '@/services/commerce.service';
import { useT } from '@/i18n/app';

const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });

/**
 * Meta Ads settings → WhatsApp catalog: link the Meta product catalog to each WhatsApp Cloud API
 * number so the team and the AI can send product cards and customers can order in chat.
 */
export function WhatsappCatalogCard() {
  const { t } = useT();
  const qc = useQueryClient();
  const key = ['whatsapp-commerce'];
  const { data } = useQuery({ queryKey: key, queryFn: () => CommerceService.status() });
  const put = (n: CommerceNumber) =>
    qc.setQueryData<CommerceStatus>(key, (prev) =>
      prev ? { ...prev, numbers: prev.numbers.map((x) => (x.instanceId === n.instanceId ? n : x)) } : prev,
    );
  const connect = useMutation({
    mutationFn: (v: { id: string; cartEnabled?: boolean; catalogVisible?: boolean }) =>
      CommerceService.connect(v.id, { cartEnabled: v.cartEnabled, catalogVisible: v.catalogVisible }),
    onSuccess: (n) => {
      put(n);
      notifications.show({ color: 'success', message: t('app.saved') });
    },
    onError: (e: Error) => {
      onError(e);
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const disconnect = useMutation({ mutationFn: (id: string) => CommerceService.disconnect(id), onSuccess: put, onError });
  if (!data) return null;
  const busy = connect.isPending || disconnect.isPending;

  return (
    <Paper withBorder p="lg" radius="md">
      <Title order={4} mb={4}>{t('webCommerce.settings.title')}</Title>
      <Text size="sm" c="dimmed" mb="sm">{t('webCommerce.settings.help')}</Text>
      {!data.catalogId && <Alert color="warning" mb="sm">{t('webCommerce.settings.noCatalog')}</Alert>}
      {data.numbers.length === 0 ? (
        <Text size="sm" c="dimmed">{t('webCommerce.settings.noNumbers')}</Text>
      ) : (
        <Stack gap="sm">
          {data.numbers.map((n) => (
            <Paper key={n.instanceId} withBorder p="sm" radius="md">
              <Group justify="space-between" align="flex-start">
                <div>
                  <Group gap="xs">
                    <Text fw={600} size="sm">{n.name}</Text>
                    <Badge size="sm" variant="light" color={n.commerce.connected ? 'success' : 'neutral'}>
                      {t(n.commerce.connected ? 'webCommerce.settings.connected' : 'webCommerce.settings.notConnected')}
                    </Badge>
                  </Group>
                  <Text size="xs" c="dimmed">{n.phoneNumber || '—'}</Text>
                </div>
                {n.commerce.connected ? (
                  <Button size="xs" variant="default" disabled={busy} onClick={() => disconnect.mutate(n.instanceId)}>
                    {t('webCommerce.settings.disconnect')}
                  </Button>
                ) : (
                  <Button size="xs" disabled={busy || !data.catalogId} loading={connect.isPending && connect.variables?.id === n.instanceId} onClick={() => connect.mutate({ id: n.instanceId })}>
                    {t('webCommerce.settings.connect')}
                  </Button>
                )}
              </Group>
              {n.commerce.lastError && <Alert color="danger" mt="xs">{n.commerce.lastError}</Alert>}
              {n.commerce.connected && (
                <Stack gap={6} mt="sm">
                  <Switch
                    size="sm"
                    checked={n.commerce.cartEnabled}
                    disabled={busy}
                    onChange={(e) => connect.mutate({ id: n.instanceId, cartEnabled: e.currentTarget.checked })}
                    label={t('webCommerce.settings.cart')}
                    description={t('webCommerce.settings.cartHelp')}
                  />
                  <Switch
                    size="sm"
                    checked={n.commerce.catalogVisible}
                    disabled={busy}
                    onChange={(e) => connect.mutate({ id: n.instanceId, catalogVisible: e.currentTarget.checked })}
                    label={t('webCommerce.settings.visible')}
                    description={t('webCommerce.settings.visibleHelp')}
                  />
                  {n.shopLink && (
                    <Group gap="xs">
                      <Text size="xs" c="dimmed">{t('webCommerce.settings.shopLink')}: {n.shopLink}</Text>
                      <CopyButton value={n.shopLink}>
                        {({ copied, copy }) => (
                          <Button size="compact-xs" variant="subtle" onClick={copy}>{t(copied ? 'webCommerce.settings.copied' : 'webCommerce.settings.copy')}</Button>
                        )}
                      </CopyButton>
                    </Group>
                  )}
                </Stack>
              )}
            </Paper>
          ))}
        </Stack>
      )}
    </Paper>
  );
}
