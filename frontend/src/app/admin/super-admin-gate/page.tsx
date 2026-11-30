'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  NumberInput,
  PinInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IconAlertTriangle, IconBrandWhatsapp, IconInfoCircle, IconShieldLock } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  SuperAdminGateService,
  type GateMethod,
  type GateSettingsView,
} from '@/services/super-admin-gate.service';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/ui';
import type { AdminOrgRow } from '../components/types';

const QUERY = ['admin-super-admin-gate'];
const AUDIT_QUERY = ['admin-super-admin-gate-audit'];
const EVENTS = [
  'unlock_ok',
  'unlock_failed',
  'locked_out',
  'otp_sent',
  'otp_failed',
  'exit',
  'action',
  'pin_set',
  'pin_cleared',
  'settings_changed',
] as const;

type Draft = Pick<
  GateSettingsView,
  'enabled' | 'method' | 'organizationId' | 'roles' | 'sessionMinutes' | 'otpTemplateName' | 'otpTemplateLanguage'
>;

const draftOf = (s: GateSettingsView): Draft => ({
  enabled: s.enabled,
  method: s.method,
  organizationId: s.organizationId,
  roles: s.roles,
  sessionMinutes: s.sessionMinutes,
  otpTemplateName: s.otpTemplateName,
  otpTemplateLanguage: s.otpTemplateLanguage,
});

/** System Console → Super Admin gate (plan 9.3): PIN, method, who sees the button, OTP, sessions, audit. */
export default function SuperAdminGatePage() {
  const { t, locale } = useT();
  const queryClient = useQueryClient();
  const elevated = Boolean(useAuthStore((s) => s.userProfile?.superAdminElevation));
  const { data, isLoading, error, refetch } = useQuery({ queryKey: QUERY, queryFn: () => SuperAdminGateService.settings() });
  const { data: orgs } = useQuery({
    queryKey: ['admin-organizations'],
    queryFn: () => api.get<{ organizations: AdminOrgRow[] }>('/admin/organizations'),
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (data) setDraft(draftOf(data));
  }, [data]);

  const fmt = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const onError = (e: any) =>
    notifications.show({ color: 'danger', message: e?.response?.data?.message || e?.message || t('app.failed') });
  const apply = (next: GateSettingsView) => {
    queryClient.setQueryData(QUERY, next);
    void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY });
  };

  const save = useMutation({
    mutationFn: (patch: Draft) => SuperAdminGateService.updateSettings(patch),
    onSuccess: (next) => {
      apply(next);
      notifications.show({ color: 'success', message: t('webSuperAdminGate.saved') });
    },
    onError,
  });

  const dirty = useMemo(() => {
    if (!data || !draft) return false;
    return JSON.stringify(draftOf(data)) !== JSON.stringify(draft);
  }, [data, draft]);

  if (isLoading || !draft) return error ? <ErrorBlock error={error} onRetry={() => refetch()} /> : <LoadingBlock />;
  if (!data) return <ErrorBlock error={error} onRetry={() => refetch()} />;

  const orgOptions = [
    { value: '', label: t('webSuperAdminGate.orgDefault') },
    ...(orgs?.organizations ?? []).map((o) => ({ value: o.id, label: `${o.name} (${o.slug})` })),
  ];
  const methodData: Array<{ value: GateMethod; label: string }> = [
    { value: 'pin', label: t('webSuperAdminGate.methodPin') },
    { value: 'otp', label: t('webSuperAdminGate.methodOtp') },
    { value: 'pin_otp', label: t('webSuperAdminGate.methodPinOtp') },
  ];
  const roleLabel: Record<string, string> = {
    owner: t('webSuperAdminGate.roleOwner'),
    admin: t('webSuperAdminGate.roleAdmin'),
    manager: t('webSuperAdminGate.roleManager'),
  };

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconShieldLock size={22} />}
        title={t('webSuperAdminGate.pageTitle')}
        description={t('webSuperAdminGate.pageDesc')}
      />
      {elevated ? (
        <Alert color="info" icon={<IconInfoCircle size={16} />}>
          {t('webSuperAdminGate.elevatedReadOnly')}
        </Alert>
      ) : null}

      <Card padding="lg">
        <Stack gap="md">
          <Switch
            checked={draft.enabled}
            onChange={(e) => setDraft({ ...draft, enabled: e.currentTarget.checked })}
            label={t('webSuperAdminGate.enabled')}
            description={t('webSuperAdminGate.enabledHelp')}
            disabled={elevated}
          />
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webSuperAdminGate.method')}
            </Text>
            <SegmentedControl
              data={methodData}
              value={draft.method}
              onChange={(v) => setDraft({ ...draft, method: v as GateMethod })}
              disabled={elevated}
            />
          </Stack>
          <Select
            label={t('webSuperAdminGate.org')}
            description={
              data.gateOrganization
                ? t('webSuperAdminGate.orgNow', { name: data.gateOrganization.name || data.gateOrganization.id })
                : undefined
            }
            data={orgOptions}
            value={draft.organizationId || ''}
            onChange={(v) => setDraft({ ...draft, organizationId: v || null })}
            searchable
            disabled={elevated}
          />
          {!data.gateOrganization ? (
            <Alert color="caution" icon={<IconAlertTriangle size={16} />}>
              {t('webSuperAdminGate.orgMissing')}
            </Alert>
          ) : null}
          <Checkbox.Group
            label={t('webSuperAdminGate.roles')}
            value={draft.roles}
            onChange={(roles) => setDraft({ ...draft, roles })}
          >
            <Group mt={6}>
              {data.roleOptions.map((r) => (
                <Checkbox key={r} value={r} label={roleLabel[r] || r} disabled={elevated} />
              ))}
            </Group>
          </Checkbox.Group>
          <NumberInput
            label={t('webSuperAdminGate.minutes')}
            min={5}
            max={240}
            value={draft.sessionMinutes}
            onChange={(v) => setDraft({ ...draft, sessionMinutes: Number(v) || 30 })}
            maw={240}
            disabled={elevated}
          />
          <Text size="xs" c="dimmed">
            {t('webSuperAdminGate.narrowWarn')}
          </Text>
          <Group justify="flex-end">
            <Button
              disabled={!dirty || elevated || draft.roles.length === 0}
              loading={save.isPending}
              onClick={() => save.mutate(draft)}
            >
              {t('webSuperAdminGate.save')}
            </Button>
          </Group>
        </Stack>
      </Card>

      <PinCard data={data} disabled={elevated} fmt={fmt} onSaved={apply} onError={onError} />

      <Card padding="lg">
        <Stack gap="md">
          <Group gap="xs">
            <IconBrandWhatsapp size={18} />
            <Title order={4}>{t('webSuperAdminGate.otpTitle')}</Title>
          </Group>
          <Text size="sm" c="dimmed">
            {t('webSuperAdminGate.otpIntro')}
          </Text>
          <Group gap="xs">
            <Text size="sm" fw={600}>
              {t('webSuperAdminGate.otpSender')}:
            </Text>
            {data.otpSender ? (
              <>
                <Text size="sm">{data.otpSender.name}</Text>
                <Badge variant="light">{data.otpSender.provider}</Badge>
                <Badge color={data.otpSender.status === 'CONNECTED' ? 'success' : 'danger'} variant="light">
                  {data.otpSender.status}
                </Badge>
              </>
            ) : (
              <Text size="sm" c="dimmed">
                {t('webSuperAdminGate.otpSenderNone')}
              </Text>
            )}
          </Group>
          <Group grow align="flex-end">
            <TextInput
              label={t('webSuperAdminGate.template')}
              description={t('webSuperAdminGate.templateHelp', { code: '{{1}}' })}
              value={draft.otpTemplateName}
              onChange={(e) => setDraft({ ...draft, otpTemplateName: e.currentTarget.value })}
              disabled={elevated}
            />
            <TextInput
              label={t('webSuperAdminGate.templateLang')}
              value={draft.otpTemplateLanguage}
              onChange={(e) => setDraft({ ...draft, otpTemplateLanguage: e.currentTarget.value })}
              maw={160}
              disabled={elevated}
            />
          </Group>
          <PeopleTable data={data} disabled={elevated} onSaved={apply} onError={onError} />
          <Group justify="flex-end">
            <Button variant="light" disabled={!dirty || elevated} loading={save.isPending} onClick={() => save.mutate(draft)}>
              {t('webSuperAdminGate.save')}
            </Button>
          </Group>
        </Stack>
      </Card>

      <SessionsCard data={data} disabled={elevated} fmt={fmt} onError={onError} />
      <AuditCard fmt={fmt} />
    </Stack>
  );
}

function PinCard({
  data,
  disabled,
  fmt,
  onSaved,
  onError,
}: {
  data: GateSettingsView;
  disabled: boolean;
  fmt: (iso: string | null) => string;
  onSaved: (s: GateSettingsView) => void;
  onError: (e: unknown) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const refresh = async () => {
    const next = await SuperAdminGateService.settings();
    onSaved(next);
  };
  const setPinM = useMutation({
    mutationFn: () => SuperAdminGateService.setPin(pin),
    onSuccess: async () => {
      setPin('');
      setAgain('');
      notifications.show({ color: 'success', message: t('webSuperAdminGate.pinSaved') });
      await refresh();
    },
    onError,
  });
  const clearM = useMutation({
    mutationFn: () => SuperAdminGateService.clearPin(),
    onSuccess: async () => {
      notifications.show({ color: 'success', message: t('webSuperAdminGate.pinCleared') });
      await refresh();
      void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY });
    },
    onError,
  });
  const mismatch = pin.length === 4 && again.length === 4 && pin !== again;
  return (
    <Card padding="lg">
      <Stack gap="sm">
        <Title order={4}>{t('webSuperAdminGate.pinTitle')}</Title>
        <Text size="sm" c={data.pinSet ? undefined : 'dimmed'}>
          {data.pinSet ? t('webSuperAdminGate.pinSet', { date: fmt(data.pinSetAt) }) : t('webSuperAdminGate.pinNotSet')}
        </Text>
        <Group align="flex-end" gap="lg">
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webSuperAdminGate.newPin')}
            </Text>
            <PinInput length={4} type="number" mask value={pin} onChange={setPin} disabled={disabled} />
          </Stack>
          <Stack gap={4}>
            <Text size="sm" fw={500}>
              {t('webSuperAdminGate.confirmPin')}
            </Text>
            <PinInput length={4} type="number" mask value={again} onChange={setAgain} disabled={disabled} error={mismatch} />
          </Stack>
          <Button
            onClick={() => setPinM.mutate()}
            loading={setPinM.isPending}
            disabled={disabled || pin.length !== 4 || pin !== again}
          >
            {data.pinSet ? t('webSuperAdminGate.changePin') : t('webSuperAdminGate.setPin')}
          </Button>
          {data.pinSet ? (
            <Button variant="subtle" color="danger" onClick={() => clearM.mutate()} loading={clearM.isPending} disabled={disabled}>
              {t('webSuperAdminGate.clearPin')}
            </Button>
          ) : null}
        </Group>
        {mismatch ? (
          <Text size="xs" c="danger">
            {t('webSuperAdminGate.pinMismatch')}
          </Text>
        ) : null}
        <Text size="xs" c="dimmed">
          {t('webSuperAdminGate.pinRules')}
        </Text>
      </Stack>
    </Card>
  );
}

function PeopleTable({
  data,
  disabled,
  onSaved,
  onError,
}: {
  data: GateSettingsView;
  disabled: boolean;
  onSaved: (s: GateSettingsView) => void;
  onError: (e: unknown) => void;
}) {
  const { t } = useT();
  const phoneM = useMutation({
    mutationFn: (v: { userId: string; phone: string | null }) => SuperAdminGateService.setPhone(v.userId, v.phone),
    onSuccess: onSaved,
    onError,
  });
  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t('webSuperAdminGate.people')}
      </Text>
      {data.people.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webSuperAdminGate.peopleNone')}
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={560}>
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webSuperAdminGate.auditWho')}</Table.Th>
                <Table.Th>{t('webSuperAdminGate.profilePhone')}</Table.Th>
                <Table.Th>{t('webSuperAdminGate.verifiedPhone')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.people.map((p) => (
                <Table.Tr key={p.userId}>
                  <Table.Td>
                    <Text size="sm" fw={500}>
                      {p.name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {p.email} · {p.role}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm">{p.profilePhone ? `+${p.profilePhone}` : t('webSuperAdminGate.noPhone')}</Text>
                  </Table.Td>
                  <Table.Td>
                    {p.verifiedPhone ? (
                      <Group gap={6}>
                        <Text size="sm">+{p.verifiedPhone}</Text>
                        {p.otpReady ? null : (
                          <Badge color="caution" variant="light">
                            {t('webSuperAdminGate.phoneChanged')}
                          </Badge>
                        )}
                      </Group>
                    ) : (
                      <Text size="sm" c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap="xs" justify="flex-end">
                      {p.profilePhone && !p.otpReady ? (
                        <Button
                          size="xs"
                          variant="light"
                          disabled={disabled}
                          loading={phoneM.isPending}
                          onClick={() => phoneM.mutate({ userId: p.userId, phone: p.profilePhone })}
                        >
                          {t('webSuperAdminGate.verifyPhone')}
                        </Button>
                      ) : null}
                      {p.verifiedPhone ? (
                        <Button
                          size="xs"
                          variant="subtle"
                          color="danger"
                          disabled={disabled}
                          onClick={() => phoneM.mutate({ userId: p.userId, phone: null })}
                        >
                          {t('webSuperAdminGate.unverifyPhone')}
                        </Button>
                      ) : null}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function SessionsCard({
  data,
  disabled,
  fmt,
  onError,
}: {
  data: GateSettingsView;
  disabled: boolean;
  fmt: (iso: string | null) => string;
  onError: (e: unknown) => void;
}) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: (id: string | null) => SuperAdminGateService.revoke(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: QUERY });
      void queryClient.invalidateQueries({ queryKey: AUDIT_QUERY });
    },
    onError,
  });
  return (
    <Card padding="lg">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={4}>{t('webSuperAdminGate.sessions')}</Title>
          {data.activeSessions.length > 1 ? (
            <Button size="xs" variant="light" color="danger" disabled={disabled} onClick={() => revoke.mutate(null)}>
              {t('webSuperAdminGate.endAll')}
            </Button>
          ) : null}
        </Group>
        {data.activeSessions.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t('webSuperAdminGate.sessionsNone')}
          </Text>
        ) : (
          data.activeSessions.map((s) => (
            <Group key={s.id} justify="space-between" wrap="nowrap">
              <Group gap="xs">
                <Text size="sm" fw={500}>
                  {s.name}
                </Text>
                <Badge variant="light">
                  {s.channel === 'mcp' ? t('webSuperAdminGate.channelMcp') : t('webSuperAdminGate.channelWeb')}
                </Badge>
                <Text size="xs" c="dimmed">
                  {t('webSuperAdminGate.until', { time: fmt(s.expiresAt) })}
                </Text>
              </Group>
              <Button size="xs" variant="subtle" color="danger" disabled={disabled} onClick={() => revoke.mutate(s.id)}>
                {t('webSuperAdminGate.endSession')}
              </Button>
            </Group>
          ))
        )}
      </Stack>
    </Card>
  );
}

function auditDetail(row: { httpMethod: string | null; path: string | null; detail: Record<string, unknown> }) {
  if (row.path) return `${row.httpMethod || ''} ${row.path}`.trim();
  const keys = Object.keys(row.detail || {});
  return keys.length ? JSON.stringify(row.detail).slice(0, 160) : '';
}

function AuditCard({ fmt }: { fmt: (iso: string | null) => string }) {
  const { t } = useT();
  const [event, setEvent] = useState<string | null>(null);
  const audit = useInfiniteQuery({
    queryKey: [...AUDIT_QUERY, event],
    queryFn: ({ pageParam }) =>
      SuperAdminGateService.audit({ limit: 50, before: pageParam || undefined, event: event || undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const rows = audit.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card padding="lg">
      <Stack gap="sm">
        <Group justify="space-between">
          <Title order={4}>{t('webSuperAdminGate.audit')}</Title>
          <Select
            size="xs"
            placeholder={t('webSuperAdminGate.auditAllEvents')}
            clearable
            value={event}
            onChange={setEvent}
            data={EVENTS.map((e) => ({ value: e, label: t(`webSuperAdminGate.ev.${e}` as any) }))}
            w={220}
          />
        </Group>
        {rows.length === 0 && !audit.isLoading ? (
          <Text size="sm" c="dimmed">
            {t('webSuperAdminGate.auditNone')}
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={640}>
            <Table verticalSpacing={6} striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webSuperAdminGate.auditWhen')}</Table.Th>
                  <Table.Th>{t('webSuperAdminGate.auditWho')}</Table.Th>
                  <Table.Th>{t('webSuperAdminGate.auditWhat')}</Table.Th>
                  <Table.Th>{t('webSuperAdminGate.auditDetail')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.id}>
                    <Table.Td>
                      <Text size="xs">{fmt(r.createdAt)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.userName || '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600} c={r.ok ? undefined : 'danger'} style={{ whiteSpace: 'nowrap' }}>
                        {t(`webSuperAdminGate.ev.${r.event}` as any)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" ff="monospace" style={{ wordBreak: 'break-all' }}>
                        {auditDetail(r)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
        {audit.hasNextPage ? (
          <Group justify="center">
            <Button size="xs" variant="subtle" onClick={() => audit.fetchNextPage()} loading={audit.isFetchingNextPage}>
              {t('webSuperAdminGate.loadMore')}
            </Button>
          </Group>
        ) : null}
      </Stack>
    </Card>
  );
}
