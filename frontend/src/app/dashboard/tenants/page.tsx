'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Loader,
  Modal,
  NumberInput,
  SegmentedControl,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconBrandWhatsapp, IconChartLine, IconSearch } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { tenantsService, type TenantRequestRow, type TenantRow } from '@/services/tenants.service';
import type { BillingInterval } from '@/services/billing.service';
import { tenantsUsageService } from '@/services/tenants-usage.service';

const TENANTS_KEY = ['tenants'];
const REQUESTS_KEY = ['tenants', 'requests'];

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const waLink = (phone: string | null | undefined) => {
  const d = String(phone || '').replace(/\D/g, '');
  return d ? `https://wa.me/${d.length === 10 ? `91${d}` : d}` : null;
};
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: TENANTS_KEY });
    qc.invalidateQueries({ queryKey: REQUESTS_KEY });
  };
}

function ExtendTrialModal({ tenant, onClose }: { tenant: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useT();
  const refresh = useRefresh();
  const [days, setDays] = useState<number | string>(1);
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => tenantsService.extendTrial(tenant!.id, Number(days), note.trim() || undefined),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webTenants.extend.done') });
      refresh();
      onClose();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  return (
    <Modal opened={!!tenant} onClose={onClose} title={t('webTenants.extend.title', { name: tenant?.name ?? '' })}>
      <Stack>
        <NumberInput label={t('webTenants.extend.days')} min={0.5} max={90} step={0.5} decimalScale={1} value={days} onChange={setDays} />
        <Textarea label={t('webTenants.extend.note')} autosize minRows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webTenants.cancel')}</Button>
          <Button loading={save.isPending} disabled={!(Number(days) > 0)} onClick={() => save.mutate()}>
            {t('webTenants.extend.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CustomPlanModal({ tenant, onClose }: { tenant: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useT();
  const refresh = useRefresh();
  const [name, setName] = useState('');
  const [price, setPrice] = useState<number | string>('');
  const [interval, setInterval] = useState<BillingInterval>('monthly');
  const [users, setUsers] = useState<number | string>('');
  const [numbers, setNumbers] = useState<number | string>('');
  const save = useMutation({
    mutationFn: () =>
      tenantsService.customPlan(tenant!.id, {
        name: name.trim(),
        price: Number(price),
        interval,
        users: users === '' ? null : Number(users),
        whatsappNumbers: numbers === '' ? null : Number(numbers),
      }),
    onSuccess: (r) => {
      notifications.show({ color: 'success', autoClose: false, message: t('webTenants.custom.done', { link: r.paymentLink ?? '—' }) });
      refresh();
      onClose();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  return (
    <Modal opened={!!tenant} onClose={onClose} title={t('webTenants.custom.title', { name: tenant?.name ?? '' })}>
      <Stack>
        <Text size="sm" c="dimmed">{t('webTenants.custom.help')}</Text>
        <TextInput label={t('webTenants.custom.name')} value={name} onChange={(e) => setName(e.currentTarget.value)} required />
        <NumberInput label={t('webTenants.custom.price')} min={1} value={price} onChange={setPrice} required thousandSeparator="," />
        <SegmentedControl
          value={interval}
          onChange={(v) => setInterval(v as BillingInterval)}
          data={[
            { value: 'monthly', label: t('webTenants.custom.monthly') },
            { value: 'yearly', label: t('webTenants.custom.yearly') },
          ]}
        />
        <NumberInput label={t('webTenants.custom.users')} min={1} allowDecimal={false} value={users} onChange={setUsers} />
        <NumberInput label={t('webTenants.custom.numbers')} min={1} allowDecimal={false} value={numbers} onChange={setNumbers} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webTenants.cancel')}</Button>
          <Button loading={save.isPending} disabled={!name.trim() || !(Number(price) >= 1)} onClick={() => save.mutate()}>
            {t('webTenants.custom.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CloseRequestModal({ request, onClose }: { request: TenantRequestRow | null; onClose: () => void }) {
  const { t } = useT();
  const refresh = useRefresh();
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => tenantsService.closeRequest(request!.id, note.trim() || undefined),
    onSuccess: () => {
      refresh();
      onClose();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  return (
    <Modal opened={!!request} onClose={onClose} title={t('webTenants.close.title')}>
      <Stack>
        <Textarea label={t('webTenants.close.note')} autosize minRows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webTenants.cancel')}</Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>{t('webTenants.action.close')}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function StatusBadge({ tenant }: { tenant: TenantRow }) {
  const { t } = useT();
  const sub = tenant.subscription;
  if (sub.status === 'trial') return <Badge color="caution" variant="light">{t('webTenants.status.trial', { date: fmtDate(sub.trialEndsAt) })}</Badge>;
  if (tenant.locked) return <Badge color="danger" variant="light">{t('webTenants.status.locked', { status: sub.status })}</Badge>;
  return <Badge color="success" variant="light">{t('webTenants.status.active', { plan: tenant.billing?.customPlanName || sub.plan })}</Badge>;
}

function EndTrialModal({ tenant, onClose }: { tenant: { id: string; name: string } | null; onClose: () => void }) {
  const { t } = useT();
  const refresh = useRefresh();
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () => tenantsService.endTrial(tenant!.id, note.trim() || undefined),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webTenants.endTrial.done') });
      refresh();
      onClose();
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });
  return (
    <Modal opened={!!tenant} onClose={onClose} title={t('webTenants.endTrial.title', { name: tenant?.name ?? '' })}>
      <Stack>
        <Text size="sm">{t('webTenants.endTrial.help')}</Text>
        <Textarea label={t('webTenants.extend.note')} autosize minRows={2} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('webTenants.cancel')}</Button>
          <Button color="danger" loading={save.isPending} onClick={() => save.mutate()}>
            {t('webTenants.endTrial.save')}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default function TenantsPage() {
  const { t } = useT();
  const [tab, setTab] = useState<string | null>('requests');
  const [reqStatus, setReqStatus] = useState<'open' | 'done'>('open');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [extendFor, setExtendFor] = useState<{ id: string; name: string } | null>(null);
  const [customFor, setCustomFor] = useState<{ id: string; name: string } | null>(null);
  const [endTrialFor, setEndTrialFor] = useState<{ id: string; name: string } | null>(null);
  const [closing, setClosing] = useState<TenantRequestRow | null>(null);

  const access = useQuery({ queryKey: ['tenants', 'access'], queryFn: tenantsService.access });
  const allowed = access.data?.allowed === true;
  // AI usage and margin: only inside the Leadhood workspace (owner / admin), so it has its own check.
  const usageAccess = useQuery({ queryKey: ['tenants-usage', 'access'], queryFn: tenantsUsageService.access, enabled: allowed });
  const tenants = useQuery({ queryKey: TENANTS_KEY, queryFn: tenantsService.list, enabled: allowed });
  const requests = useQuery({
    queryKey: [...REQUESTS_KEY, reqStatus],
    queryFn: () => tenantsService.requests(reqStatus),
    enabled: allowed,
  });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (tenants.data?.tenants ?? []).filter((x) => {
      if (filter === 'trial' && x.subscription.status !== 'trial') return false;
      if (filter === 'locked' && !x.locked) return false;
      if (filter === 'active' && (x.locked || x.subscription.status === 'trial')) return false;
      if (!needle) return true;
      return [x.name, x.slug, x.owner?.name, x.owner?.email, x.owner?.phone].some((v) => String(v ?? '').toLowerCase().includes(needle));
    });
  }, [tenants.data, filter, q]);

  if (access.isLoading) return <Center h={300}><Loader /></Center>;
  if (!allowed) return <Alert color="caution" m="md">{t('webTenants.noAccess')}</Alert>;

  return (
    <Stack p="md" gap="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div>
          <Title order={2}>{t('webTenants.title')}</Title>
          <Text c="dimmed" size="sm">{t('webTenants.subtitle')}</Text>
        </div>
        {usageAccess.data?.allowed === true && (
          <Button component={Link} href="/dashboard/tenants/usage" variant="light" leftSection={<IconChartLine size={16} />}>
            {t('webTenantsUsage.open')}
          </Button>
        )}
      </Group>

      <Tabs value={tab} onChange={setTab}>
        <Tabs.List>
          <Tabs.Tab value="requests">{t('webTenants.tab.requests')}</Tabs.Tab>
          <Tabs.Tab value="workspaces">{t('webTenants.tab.workspaces')}</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="requests" pt="md">
          <Stack>
            <SegmentedControl
              w="fit-content"
              value={reqStatus}
              onChange={(v) => setReqStatus(v as 'open' | 'done')}
              data={[
                { value: 'open', label: t('webTenants.filter.open') },
                { value: 'done', label: t('webTenants.filter.done') },
              ]}
            />
            {requests.isLoading && <Loader />}
            {requests.error && <Alert color="danger">{errMsg(requests.error)}</Alert>}
            {requests.data?.requests.length === 0 && <Text c="dimmed">{t('webTenants.empty')}</Text>}
            {requests.data?.requests.map((r) => {
              const wa = waLink(r.from?.phone);
              return (
                <Card key={r.id} withBorder radius="md">
                  <Stack gap={6}>
                    <Group justify="space-between" wrap="wrap">
                      <Text fw={700}>{r.organizationName}</Text>
                      <Text size="xs" c="dimmed">{fmtDate(r.createdAt)}</Text>
                    </Group>
                    {r.from && (
                      <Group gap="xs" wrap="wrap">
                        <Text size="sm">{t('webTenants.req.from')}: {r.from.name}{r.from.email ? ` · ${r.from.email}` : ''}{r.from.phone ? ` · ${r.from.phone}` : ''}</Text>
                        {wa && (
                          <Anchor href={wa} target="_blank" rel="noopener noreferrer" size="sm">
                            <Group gap={4}><IconBrandWhatsapp size={14} />{t('webTenants.req.whatsapp')}</Group>
                          </Anchor>
                        )}
                      </Group>
                    )}
                    <Text size="sm" c={r.message ? undefined : 'dimmed'}>{r.message || t('webTenants.req.noMessage')}</Text>
                    {r.status === 'done' ? (
                      <Text size="xs" c="dimmed">
                        {t('webTenants.req.handled', { name: r.handledBy ?? '—', date: fmtDate(r.handledAt) })}
                        {r.note ? ` — ${r.note}` : ''}
                      </Text>
                    ) : (
                      <Group gap="xs" wrap="wrap">
                        <Button size="xs" onClick={() => setExtendFor({ id: r.organizationId, name: r.organizationName })}>{t('webTenants.action.extend')}</Button>
                        <Button size="xs" variant="light" onClick={() => setCustomFor({ id: r.organizationId, name: r.organizationName })}>{t('webTenants.action.custom')}</Button>
                        <Button size="xs" variant="default" onClick={() => setClosing(r)}>{t('webTenants.action.close')}</Button>
                      </Group>
                    )}
                  </Stack>
                </Card>
              );
            })}
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="workspaces" pt="md">
          <Stack>
            <Group wrap="wrap">
              <TextInput leftSection={<IconSearch size={14} />} placeholder={t('webTenants.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} w={320} maw="100%" />
              <SegmentedControl
                value={filter}
                onChange={setFilter}
                data={[
                  { value: 'all', label: t('webTenants.filter.all') },
                  { value: 'trial', label: t('webTenants.filter.trial') },
                  { value: 'locked', label: t('webTenants.filter.locked') },
                  { value: 'active', label: t('webTenants.filter.active') },
                ]}
              />
            </Group>
            {tenants.isLoading && <Loader />}
            {tenants.error && <Alert color="danger">{t('webTenants.loadFailed')}</Alert>}
            {tenants.data && rows.length === 0 && <Text c="dimmed">{t('webTenants.empty')}</Text>}
            {rows.length > 0 && (
              <Table.ScrollContainer minWidth={760}>
                <Table striped highlightOnHover verticalSpacing="sm">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>{t('webTenants.col.workspace')}</Table.Th>
                      <Table.Th>{t('webTenants.col.owner')}</Table.Th>
                      <Table.Th>{t('webTenants.col.status')}</Table.Th>
                      <Table.Th>{t('webTenants.col.signedUp')}</Table.Th>
                      <Table.Th>{t('webTenants.col.actions')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {rows.map((x) => {
                      const wa = waLink(x.owner?.phone);
                      const canTrial = x.subscription.status !== 'active';
                      const canEndTrial = x.subscription.status === 'trial' || x.subscription.status === 'expired';
                      return (
                        <Table.Tr key={x.id}>
                          <Table.Td>
                            <Text fw={600} size="sm">{x.name}</Text>
                            {x.openRequests > 0 && <Badge size="xs" color="danger">{t('webTenants.openRequests', { n: x.openRequests })}</Badge>}
                            {x.billing?.customPlanWaiting && (
                              <Text size="xs" c="dimmed">{t('webTenants.customWaiting', { name: x.billing.customPlanName ?? '' })}</Text>
                            )}
                          </Table.Td>
                          <Table.Td>
                            <Text size="sm">{x.owner?.name ?? '—'}</Text>
                            <Text size="xs" c="dimmed">{x.owner?.email}</Text>
                            {wa && (
                              <Anchor href={wa} target="_blank" rel="noopener noreferrer" size="xs">{x.owner?.phone}</Anchor>
                            )}
                          </Table.Td>
                          <Table.Td><StatusBadge tenant={x} /></Table.Td>
                          <Table.Td><Text size="sm">{fmtDate(x.createdAt)}</Text></Table.Td>
                          <Table.Td>
                            <Group gap={6} wrap="nowrap">
                              {canTrial && (
                                <Button size="xs" variant="light" onClick={() => setExtendFor({ id: x.id, name: x.name })}>{t('webTenants.action.extend')}</Button>
                              )}
                              <Button size="xs" variant="default" onClick={() => setCustomFor({ id: x.id, name: x.name })}>{t('webTenants.action.custom')}</Button>
                              {canEndTrial && (
                                <Button size="xs" variant="subtle" color="danger" onClick={() => setEndTrialFor({ id: x.id, name: x.name })}>{t('webTenants.action.endTrial')}</Button>
                              )}
                            </Group>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Stack>
        </Tabs.Panel>
      </Tabs>

      <ExtendTrialModal key={extendFor?.id ?? 'x'} tenant={extendFor} onClose={() => setExtendFor(null)} />
      <EndTrialModal key={endTrialFor?.id ?? 'e'} tenant={endTrialFor} onClose={() => setEndTrialFor(null)} />
      <CustomPlanModal key={customFor?.id ?? 'c'} tenant={customFor} onClose={() => setCustomFor(null)} />
      <CloseRequestModal key={closing?.id ?? 'r'} request={closing} onClose={() => setClosing(null)} />
    </Stack>
  );
}
