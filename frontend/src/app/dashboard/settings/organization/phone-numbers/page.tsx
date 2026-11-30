'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Loader,
  Modal,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { IconEraser, IconInfoCircle, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT, type AppKey, type AppT } from '@/i18n/app';

type TeamPhone = { userId: string; name: string; role: string; phone: string };
type WhatsappPhone = { id: string; name: string; phone: string };
type ExtraPhone = { phone: string; label: string | null; addedAt?: string };
type PhoneNumbersResponse = {
  team: TeamPhone[];
  whatsappNumbers: WhatsappPhone[];
  extra: ExtraPhone[];
  howItWorks: string;
};
type SaveResponse = {
  extra: ExtraPhone[];
  /** Existing chats / leads with numbers newly added to the list — hidden like Block contact. */
  hidden?: { conversations: number; leads: number };
};

type CleanupResponse = { dryRun: boolean; numbers: number; conversations: number; leads: number };

const QUERY_KEY = ['organization-phone-numbers'];

const digitsOf = (raw: string) => raw.replace(/\D/g, '');
const showPhone = (raw: string) => {
  const digits = digitsOf(raw);
  return digits ? `+${digits}` : raw;
};
const showDate = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const KNOWN_ROLES = ['owner', 'admin', 'manager', 'agent'];
const roleLabel = (t: AppT, role: string) =>
  KNOWN_ROLES.includes(role)
    ? t(`webSettings.role.${role}` as AppKey)
    : role
      ? role.charAt(0).toUpperCase() + role.slice(1)
      : '—';

export default function OrganizationPhoneNumbersPage() {
  const queryClient = useQueryClient();
  const { t } = useT();
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  /** The ADD waiting for the "existing chats will be hidden" confirmation. */
  const [pendingAdd, setPendingAdd] = useState<{ phone: string; label?: string } | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<PhoneNumbersResponse>('/organizations/phone-numbers'),
  });

  const save = useMutation({
    mutationFn: (numbers: { phone: string; label?: string }[]) =>
      api.put<SaveResponse>('/organizations/phone-numbers', { numbers }),
    onSuccess: (res, numbers) => {
      queryClient.setQueryData<PhoneNumbersResponse>(QUERY_KEY, (prev) =>
        prev ? { ...prev, extra: res.extra } : prev,
      );
      notifications.show({
        title: t('webSettings.phoneNumbers.saved'),
        message: t('webSettings.phoneNumbers.savedBody', { n: numbers.length }),
        color: 'success',
      });
      const hiddenChats = res.hidden?.conversations ?? 0;
      const hiddenLeads = res.hidden?.leads ?? 0;
      if (hiddenChats > 0 || hiddenLeads > 0) {
        notifications.show({
          title: t('webSettings.phoneNumbers.hiddenTitle'),
          message: t('webSettings.phoneNumbers.hiddenBody', { chats: hiddenChats, leads: hiddenLeads }),
          color: 'info',
        });
      }
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webSettings.phoneNumbers.saveFailed'), message: err.message, color: 'danger' }),
  });

  /** Dry-run counts waiting for the "hide them" confirmation. */
  const [cleanupPreview, setCleanupPreview] = useState<CleanupResponse | null>(null);
  const cleanup = useMutation({
    mutationFn: (dryRun: boolean) =>
      api.post<CleanupResponse>('/organizations/phone-numbers/cleanup', { dryRun }),
    onSuccess: (res) => {
      if (res.dryRun) {
        setCleanupPreview(res);
        return;
      }
      setCleanupPreview(null);
      notifications.show({
        title: t('webSettings.phoneNumbers.cleanupDoneTitle'),
        message: t('webSettings.phoneNumbers.cleanupDoneBody', {
          chats: res.conversations,
          leads: res.leads,
        }),
        color: 'success',
      });
    },
    onError: (err: Error) =>
      notifications.show({ title: t('webSettings.phoneNumbers.cleanupFailed'), message: err.message, color: 'danger' }),
  });
  const cleanupHasWork = !!cleanupPreview && (cleanupPreview.conversations > 0 || cleanupPreview.leads > 0);

  const extra = data?.extra ?? [];
  const toPayload = (list: ExtraPhone[]) =>
    list.map((n) => (n.label ? { phone: n.phone, label: n.label } : { phone: n.phone }));

  const addNumber = () => {
    const digits = digitsOf(phone);
    if (digits.length < 10 || digits.length > 13) {
      setPhoneError(t('webSettings.phoneNumbers.digitsError'));
      return;
    }
    if (extra.some((n) => digitsOf(n.phone) === digits)) {
      setPhoneError(t('webSettings.phoneNumbers.dupError'));
      return;
    }
    setPhoneError(null);
    const trimmedLabel = label.trim();
    setPendingAdd(trimmedLabel ? { phone: digits, label: trimmedLabel } : { phone: digits });
  };

  const confirmAdd = () => {
    if (!pendingAdd) return;
    save.mutate([...toPayload(extra), pendingAdd], {
      onSuccess: () => {
        setPhone('');
        setLabel('');
        setPendingAdd(null);
      },
    });
  };

  const removeNumber = (target: string) => {
    save.mutate(toPayload(extra.filter((n) => n.phone !== target)));
  };

  if (isLoading) {
    return (
      <Group justify="center" py="xl">
        <Loader />
      </Group>
    );
  }

  if (error || !data) {
    return (
      <Alert color="danger" title={t('webSettings.phoneNumbers.loadFailed')}>
        {(error as Error | null)?.message ?? t('app.tryAgain')}
      </Alert>
    );
  }

  return (
    <Stack gap="lg" maw={900}>
      <div>
        <Title order={3}>{t('webSettings.phoneNumbers.title')}</Title>
        <Text size="sm" c="dimmed">
          {t('webSettings.phoneNumbers.subtitle')}
        </Text>
      </div>

      <Alert color="info" icon={<IconInfoCircle size={18} />} title={t('webSettings.phoneNumbers.howItWorks')}>
        {data.howItWorks || t('webSettings.phoneNumbers.explainer')}
      </Alert>

      <Card withBorder radius="md" p="lg">
        <Group justify="space-between" align="flex-start" gap="md" wrap="wrap">
          <div style={{ flex: '1 1 320px' }}>
            <Text fw={600} mb={4}>
              {t('webSettings.phoneNumbers.cleanupTitle')}
            </Text>
            <Text size="sm" c="dimmed">
              {t('webSettings.phoneNumbers.cleanupHelp')}
            </Text>
          </div>
          <Button
            variant="light"
            leftSection={<IconEraser size={16} />}
            loading={cleanup.isPending && !cleanupPreview}
            onClick={() => cleanup.mutate(true)}
          >
            {t('webSettings.phoneNumbers.cleanupButton')}
          </Button>
        </Group>
      </Card>

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb={4}>
          {t('webSettings.phoneNumbers.teamMembers')}
        </Text>
        <Text size="sm" c="dimmed" mb="md">
          {t('webSettings.phoneNumbers.teamHelp')}
        </Text>
        {data.team.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSettings.phoneNumbers.noTeam')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={480}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('app.name')}</Table.Th>
                  <Table.Th>{t('webSettings.phoneNumbers.role')}</Table.Th>
                  <Table.Th>{t('app.phone')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.team.map((m) => (
                  <Table.Tr key={m.userId}>
                    <Table.Td>{m.name || '—'}</Table.Td>
                    <Table.Td>{roleLabel(t, m.role)}</Table.Td>
                    <Table.Td>
                      {m.phone ? (
                        showPhone(m.phone)
                      ) : (
                        <Group gap={8}>
                          <Text size="sm" c="warning">
                            {t('webSettings.phoneNumbers.noNumber')}
                          </Text>
                          <Anchor component={Link} href="/dashboard/settings/organization/team" size="sm">
                            {t('webSettings.phoneNumbers.addOnTeam')}
                          </Anchor>
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Card>

      {data.whatsappNumbers.length > 0 && (
        <Card withBorder radius="md" p="lg">
          <Text fw={600} mb={4}>
            {t('webSettings.phoneNumbers.waNumbers')}
          </Text>
          <Text size="sm" c="dimmed" mb="md">
            {t('webSettings.phoneNumbers.waHelp')}
          </Text>
          <Table.ScrollContainer minWidth={360}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('app.name')}</Table.Th>
                  <Table.Th>{t('app.phone')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.whatsappNumbers.map((w) => (
                  <Table.Tr key={w.id}>
                    <Table.Td>{w.name || '—'}</Table.Td>
                    <Table.Td>{w.phone ? showPhone(w.phone) : '—'}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Card>
      )}

      <Card withBorder radius="md" p="lg">
        <Text fw={600} mb={4}>
{t('webSettings.phoneNumbers.other')}        </Text>
        <Text size="sm" c="dimmed" mb="md">
          {t('webSettings.phoneNumbers.otherHelp')}
        </Text>

        {extra.length === 0 ? (
          <Text size="sm" c="dimmed" mb="md">
            {t('webSettings.phoneNumbers.noExtra')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={520} mb="md">
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('app.phone')}</Table.Th>
                  <Table.Th>{t('webSettings.phoneNumbers.label')}</Table.Th>
                  <Table.Th>{t('webSettings.phoneNumbers.added')}</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {extra.map((n) => (
                  <Table.Tr key={n.phone}>
                    <Table.Td>{showPhone(n.phone)}</Table.Td>
                    <Table.Td>{n.label || <Text span c="dimmed" size="sm">—</Text>}</Table.Td>
                    <Table.Td>{showDate(n.addedAt)}</Table.Td>
                    <Table.Td align="right">
                      <Button
                        size="xs"
                        variant="subtle"
                        color="danger"
                        leftSection={<IconTrash size={14} />}
                        disabled={save.isPending}
                        onClick={() => removeNumber(n.phone)}
                      >
                        {t('app.remove')}
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            addNumber();
          }}
        >
          <Group align="flex-start" gap="sm" wrap="wrap">
            <TextInput
              label={t('app.phone')}
              placeholder={t('webSettings.phoneNumbers.phonePh')}
              value={phone}
              onChange={(e) => {
                setPhone(e.currentTarget.value);
                if (phoneError) setPhoneError(null);
              }}
              error={phoneError}
              inputMode="tel"
              style={{ flex: '1 1 240px' }}
            />
            <TextInput
              label={t('webSettings.phoneNumbers.label')}
              placeholder={t('webSettings.phoneNumbers.labelPh')}
              value={label}
              onChange={(e) => setLabel(e.currentTarget.value)}
              maxLength={80}
              style={{ flex: '1 1 200px' }}
            />
            <Button type="submit" mt={25} loading={save.isPending} disabled={!phone.trim()}>
{t('webSettings.phoneNumbers.add')}            </Button>
          </Group>
        </form>
      </Card>

      <Modal
        opened={!!cleanupPreview}
        onClose={() => {
          if (!cleanup.isPending) setCleanupPreview(null);
        }}
        title={t('webSettings.phoneNumbers.cleanupConfirmTitle')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {cleanupHasWork
              ? t('webSettings.phoneNumbers.cleanupConfirmBody', {
                  chats: cleanupPreview?.conversations ?? 0,
                  leads: cleanupPreview?.leads ?? 0,
                })
              : t('webSettings.phoneNumbers.cleanupNothing')}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setCleanupPreview(null)} disabled={cleanup.isPending}>
              {cleanupHasWork ? t('app.cancel') : t('app.close')}
            </Button>
            {cleanupHasWork && (
              <Button color="danger" onClick={() => cleanup.mutate(false)} loading={cleanup.isPending}>
                {t('webSettings.phoneNumbers.cleanupConfirm')}
              </Button>
            )}
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={!!pendingAdd}
        onClose={() => {
          if (!save.isPending) setPendingAdd(null);
        }}
        title={pendingAdd ? t('webSettings.phoneNumbers.addConfirm', { phone: showPhone(pendingAdd.phone) }) : t('webSettings.phoneNumbers.addConfirmGeneric')}
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            {t('webSettings.phoneNumbers.addWarn')}
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPendingAdd(null)} disabled={save.isPending}>
              {t('app.cancel')}
            </Button>
            <Button onClick={confirmAdd} loading={save.isPending}>
              {t('webSettings.phoneNumbers.addHide')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
