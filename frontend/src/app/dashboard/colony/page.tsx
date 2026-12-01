'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  FileButton,
  Group,
  Loader,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconPlus, IconTrash, IconUpload, IconX } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';

type Check = { key: string; ok: boolean; detail: string };
type Status = { ready: boolean; checks: Check[]; counts: { flats: number; people: number } };
type Unit = { id: string; code: string; tower: string | null; flatNo: string; unitType: string | null; areaSqft: number | null; openingDue: number; people: number };
type Contact = { id: string; name: string; phone: string; roles: string[]; trade: string | null; unit: string | null };
type BillHead = { name: string; rule: 'fixed' | 'per_sqft' | 'per_type'; amount: number; typeAmounts: Record<string, number> };
type Person = { id: string; name: string; phone: string; trade: string | null } | null;
type Handler = { category: string; primary: Person; backup: Person; responseMinutes: number; urgentResponseMinutes: number };
type Settings = {
  billingCycle: 'monthly' | 'quarterly';
  billDay: number;
  dueDays: number;
  lateFee: { enabled: boolean; amount: number };
  expenseApprovalLimit: number;
  expenseApprovers: 'secretary' | 'two_members';
  shareVendorNumbers: boolean;
  shareResidentPhone: 'after_accept' | 'before_accept';
  cashHoldDays: number;
  reminderDays: number[];
  quietHours: { start: string; end: string };
  defaulterVisibility: 'committee' | 'count_for_residents';
  upiId: string;
  complaintCategories: string[];
};

const ROLES = ['resident_owner', 'resident_tenant', 'secretary', 'president', 'treasurer', 'collector', 'staff', 'vendor'] as const;
const TABS = ['setup', 'flats', 'people', 'bills', 'handlers', 'settings', 'import'] as const;

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** Colony workspace setup: flats, people and roles, bill heads, complaint handlers, settings, Excel import. */
export default function ColonyPage() {
  const { t } = useT();
  const [tab, setTab] = useState<string>('setup');
  useMcpHintsTab(tab);

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>{t('webColony.title')}</Title>
        <Text c="dimmed" size="sm">{t('webColony.subtitle')}</Text>
      </div>
      <Tabs value={tab} onChange={(v) => setTab(v ?? 'setup')} keepMounted={false}>
        <Tabs.List style={{ overflowX: 'auto', flexWrap: 'nowrap' }}>
          {TABS.map((k) => (
            <Tabs.Tab key={k} value={k}>{t(`webColony.tab.${k}` as never)}</Tabs.Tab>
          ))}
        </Tabs.List>
        <Tabs.Panel value="setup" pt="md"><SetupTab /></Tabs.Panel>
        <Tabs.Panel value="flats" pt="md"><FlatsTab /></Tabs.Panel>
        <Tabs.Panel value="people" pt="md"><PeopleTab /></Tabs.Panel>
        <Tabs.Panel value="bills" pt="md"><BillsTab /></Tabs.Panel>
        <Tabs.Panel value="handlers" pt="md"><HandlersTab /></Tabs.Panel>
        <Tabs.Panel value="settings" pt="md"><SettingsTab /></Tabs.Panel>
        <Tabs.Panel value="import" pt="md"><ImportTab onDone={() => setTab('setup')} /></Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function useSaved() {
  const { t } = useT();
  return {
    ok: () => notifications.show({ color: 'teal', message: t('webColony.saved') }),
    fail: (e: unknown) => notifications.show({ color: 'red', message: errMsg(e) }),
  };
}

function Loading({ error }: { error?: boolean }) {
  const { t } = useT();
  if (error) return <Alert color="red">{t('webColony.loadError')}</Alert>;
  return <Group justify="center" p="lg"><Loader size="sm" /></Group>;
}

function SetupTab() {
  const { t } = useT();
  const { data, isLoading, isError } = useQuery({ queryKey: ['colony', 'status'], queryFn: () => api.get<Status>('/colony/status') });
  if (isLoading || isError || !data) return <Loading error={isError} />;
  return (
    <Stack gap="sm">
      <Alert color={data.ready ? 'teal' : 'yellow'} variant="light">
        {data.ready ? t('webColony.check.ready') : t('webColony.check.notReady')}{' '}
        {t('webColony.check.counts', { flats: data.counts?.flats ?? 0, people: data.counts?.people ?? 0 })}
      </Alert>
      {(data.checks ?? []).map((c) => (
        <Card key={c.key} withBorder padding="sm" radius="md">
          <Group justify="space-between" wrap="nowrap">
            <Group gap="sm" wrap="nowrap">
              {c.ok ? <IconCheck size={18} color="var(--mantine-color-teal-6)" /> : <IconX size={18} color="var(--mantine-color-red-6)" />}
              <Text size="sm" fw={500}>{t(`webColony.check.${c.key}` as never)}</Text>
            </Group>
            <Text size="xs" c="dimmed" ta="right">{c.detail}</Text>
          </Group>
        </Card>
      ))}
    </Stack>
  );
}

function FlatsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const saved = useSaved();
  const [q, setQ] = useState('');
  const { data, isLoading, isError } = useQuery({ queryKey: ['colony', 'units'], queryFn: () => api.get<Unit[]>('/colony/units') });
  const [form, setForm] = useState({ tower: '', flat: '', unitType: '', areaSqft: '' as number | '', openingDue: '' as number | '' });
  const save = useMutation({
    mutationFn: () =>
      api.post('/colony/units', {
        units: [
          {
            tower: form.tower || null,
            flat: form.flat,
            unitType: form.unitType || null,
            areaSqft: form.areaSqft === '' ? null : form.areaSqft,
            ...(form.openingDue === '' ? {} : { openingDue: form.openingDue }),
          },
        ],
      }),
    onSuccess: () => {
      saved.ok();
      setForm({ tower: '', flat: '', unitType: '', areaSqft: '', openingDue: '' });
      qc.invalidateQueries({ queryKey: ['colony'] });
    },
    onError: saved.fail,
  });
  const rows = (data ?? []).filter((u) => !q || u.code.includes(q.trim().toUpperCase()));
  return (
    <Stack gap="md">
      <Card withBorder padding="md" radius="md">
        <Text fw={600} size="sm" mb="xs">{t('webColony.flat.add')}</Text>
        <SimpleGrid cols={{ base: 1, xs: 2, md: 5 }} spacing="sm">
          <TextInput label={t('webColony.flat.tower')} value={form.tower} onChange={(e) => setForm({ ...form, tower: e.currentTarget.value })} />
          <TextInput label={t('webColony.flat.no')} required value={form.flat} onChange={(e) => setForm({ ...form, flat: e.currentTarget.value })} />
          <TextInput label={t('webColony.flat.type')} placeholder="2BHK" value={form.unitType} onChange={(e) => setForm({ ...form, unitType: e.currentTarget.value })} />
          <NumberInput label={t('webColony.flat.area')} min={0} value={form.areaSqft} onChange={(v) => setForm({ ...form, areaSqft: typeof v === 'number' ? v : '' })} />
          <NumberInput label={t('webColony.flat.openingDue')} min={0} value={form.openingDue} onChange={(v) => setForm({ ...form, openingDue: typeof v === 'number' ? v : '' })} />
        </SimpleGrid>
        <Group justify="flex-end" mt="sm">
          <Button leftSection={<IconPlus size={16} />} disabled={!form.flat.trim()} loading={save.isPending} onClick={() => save.mutate()}>
            {t('webColony.save')}
          </Button>
        </Group>
      </Card>
      <TextInput placeholder={t('webColony.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} maw={320} />
      {isLoading || isError ? (
        <Loading error={isError} />
      ) : !rows.length ? (
        <Text c="dimmed" size="sm">{t('webColony.empty')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={520}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webColony.flat.code')}</Table.Th>
                <Table.Th>{t('webColony.flat.type')}</Table.Th>
                <Table.Th>{t('webColony.flat.area')}</Table.Th>
                <Table.Th>{t('webColony.flat.openingDue')}</Table.Th>
                <Table.Th>{t('webColony.flat.people')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((u) => (
                <Table.Tr key={u.id}>
                  <Table.Td fw={600}>{u.code}</Table.Td>
                  <Table.Td>{u.unitType ?? '—'}</Table.Td>
                  <Table.Td>{u.areaSqft ?? '—'}</Table.Td>
                  <Table.Td>₹{u.openingDue.toLocaleString('en-IN')}</Table.Td>
                  <Table.Td>{u.people || <Badge color="yellow" variant="light">0</Badge>}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function PeopleTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const saved = useSaved();
  const [q, setQ] = useState('');
  const [role, setRole] = useState<string | null>(null);
  const { data, isLoading, isError } = useQuery({ queryKey: ['colony', 'contacts'], queryFn: () => api.get<Contact[]>('/colony/contacts') });
  const [form, setForm] = useState({ name: '', phone: '', unit: '', roles: [] as string[], trade: '' });
  const [lookup, setLookup] = useState('');
  const roleOptions = ROLES.map((r) => ({ value: r, label: t(`webColony.role.${r}` as never) }));
  const save = useMutation({
    mutationFn: () =>
      api.post('/colony/contacts', {
        contacts: [{ name: form.name, phone: form.phone, unit: form.unit || null, roles: form.roles, trade: form.trade || null }],
      }),
    onSuccess: () => {
      saved.ok();
      setForm({ name: '', phone: '', unit: '', roles: [], trade: '' });
      qc.invalidateQueries({ queryKey: ['colony'] });
    },
    onError: saved.fail,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/colony/contacts/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['colony'] }),
    onError: saved.fail,
  });
  const who = useQuery({
    queryKey: ['colony', 'lookup', lookup],
    queryFn: () => api.get<{ known: boolean; name: string | null; roles: string[]; flats: { unit: string }[] }>('/colony/lookup', { phone: lookup }),
    enabled: lookup.replace(/\D/g, '').length >= 10,
    retry: false,
  });
  const ql = q.trim().toLowerCase();
  const rows = (data ?? []).filter(
    (c) => (!role || c.roles.includes(role)) && (!ql || c.name.toLowerCase().includes(ql) || c.phone.includes(ql) || (c.unit ?? '').toLowerCase().includes(ql)),
  );
  return (
    <Stack gap="md">
      <Card withBorder padding="md" radius="md">
        <Text fw={600} size="sm" mb="xs">{t('webColony.person.add')}</Text>
        <SimpleGrid cols={{ base: 1, xs: 2, md: 5 }} spacing="sm">
          <TextInput label={t('webColony.person.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.currentTarget.value })} />
          <TextInput label={t('webColony.person.phone')} required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.currentTarget.value })} />
          <TextInput label={t('webColony.person.flat')} placeholder="A-204" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.currentTarget.value })} />
          <MultiSelect label={t('webColony.person.roles')} data={roleOptions} value={form.roles} onChange={(v) => setForm({ ...form, roles: v })} />
          <TextInput label={t('webColony.person.trade')} placeholder="plumber" value={form.trade} onChange={(e) => setForm({ ...form, trade: e.currentTarget.value })} />
        </SimpleGrid>
        <Group justify="flex-end" mt="sm">
          <Button leftSection={<IconPlus size={16} />} disabled={!form.phone.trim() || !form.roles.length} loading={save.isPending} onClick={() => save.mutate()}>
            {t('webColony.save')}
          </Button>
        </Group>
      </Card>
      <Card withBorder padding="md" radius="md">
        <Group align="flex-end" wrap="wrap">
          <TextInput label={t('webColony.person.lookup')} placeholder="98765 43210" value={lookup} onChange={(e) => setLookup(e.currentTarget.value)} maw={260} />
          {who.data && (
            <Text size="sm">
              {who.data.known
                ? `${who.data.name} · ${who.data.flats.map((f) => f.unit).join(', ') || '—'} · ${who.data.roles.map((r) => t(`webColony.role.${r}` as never)).join(', ')}`
                : t('webColony.person.unknown')}
            </Text>
          )}
        </Group>
      </Card>
      <Group gap="sm" wrap="wrap">
        <TextInput placeholder={t('webColony.search')} value={q} onChange={(e) => setQ(e.currentTarget.value)} maw={260} />
        <Select placeholder={t('webColony.person.roles')} data={roleOptions} value={role} onChange={setRole} clearable maw={220} />
      </Group>
      {isLoading || isError ? (
        <Loading error={isError} />
      ) : !rows.length ? (
        <Text c="dimmed" size="sm">{t('webColony.empty')}</Text>
      ) : (
        <Table.ScrollContainer minWidth={620}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webColony.person.name')}</Table.Th>
                <Table.Th>{t('webColony.person.phone')}</Table.Th>
                <Table.Th>{t('webColony.flat.code')}</Table.Th>
                <Table.Th>{t('webColony.person.roles')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td>{c.name}</Table.Td>
                  <Table.Td>{c.phone}</Table.Td>
                  <Table.Td>{c.unit ?? '—'}</Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      {c.roles.map((r) => (
                        <Badge key={r} variant="light" size="sm">{t(`webColony.role.${r}` as never)}</Badge>
                      ))}
                      {c.trade && <Badge variant="outline" size="sm">{c.trade}</Badge>}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t('webColony.remove')}
                      onClick={async () => {
                        if (await askConfirm(t('webColony.person.removeConfirm', { name: c.name }), { danger: true })) remove.mutate(c.id);
                      }}
                    >
                      <IconTrash size={16} />
                    </ActionIcon>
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

const typeAmountsText = (m: Record<string, number>) => Object.entries(m).map(([k, v]) => `${k}=${v}`).join(', ');
const parseTypeAmounts = (s: string) =>
  Object.fromEntries(
    s
      .split(',')
      .map((p) => p.split('=').map((x) => x.trim()))
      .filter(([k, v]) => k && v && Number.isFinite(Number(v)))
      .map(([k, v]) => [k.toUpperCase(), Number(v)]),
  );

function BillsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const saved = useSaved();
  const { data, isLoading, isError } = useQuery({ queryKey: ['colony', 'bill-heads'], queryFn: () => api.get<BillHead[]>('/colony/bill-heads') });
  const [rows, setRows] = useState<(BillHead & { typeText: string })[]>([]);
  useEffect(() => {
    if (data) setRows(data.map((h) => ({ ...h, typeText: typeAmountsText(h.typeAmounts ?? {}) })));
  }, [data]);
  const save = useMutation({
    mutationFn: () =>
      api.put('/colony/bill-heads', {
        billHeads: rows
          .filter((r) => r.name.trim())
          .map((r) => ({ name: r.name, rule: r.rule, amount: r.amount, typeAmounts: r.rule === 'per_type' ? parseTypeAmounts(r.typeText) : {} })),
      }),
    onSuccess: () => {
      saved.ok();
      qc.invalidateQueries({ queryKey: ['colony'] });
    },
    onError: saved.fail,
  });
  if (isLoading || isError) return <Loading error={isError} />;
  const set = (i: number, patch: Partial<BillHead & { typeText: string }>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webColony.bill.help')}</Text>
      {rows.map((r, i) => (
        <Card key={i} withBorder padding="sm" radius="md">
          <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="sm">
            <TextInput label={t('webColony.bill.name')} placeholder="Maintenance" value={r.name} onChange={(e) => set(i, { name: e.currentTarget.value })} />
            <Select
              label={t('webColony.bill.rule')}
              allowDeselect={false}
              value={r.rule}
              onChange={(v) => set(i, { rule: (v as BillHead['rule']) ?? 'fixed' })}
              data={[
                { value: 'fixed', label: t('webColony.bill.fixed') },
                { value: 'per_sqft', label: t('webColony.bill.perSqft') },
                { value: 'per_type', label: t('webColony.bill.perType') },
              ]}
            />
            {r.rule === 'per_type' ? (
              <TextInput label={t('webColony.bill.typeAmounts')} value={r.typeText} onChange={(e) => set(i, { typeText: e.currentTarget.value })} />
            ) : (
              <NumberInput label={t('webColony.bill.amount')} min={0} decimalScale={2} value={r.amount} onChange={(v) => set(i, { amount: Number(v) || 0 })} />
            )}
            <Group align="flex-end">
              <ActionIcon variant="subtle" color="red" aria-label={t('webColony.remove')} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          </SimpleGrid>
        </Card>
      ))}
      <Group justify="space-between">
        <Button
          variant="light"
          leftSection={<IconPlus size={16} />}
          onClick={() => setRows([...rows, { name: '', rule: 'fixed', amount: 0, typeAmounts: {}, typeText: '' }])}
        >
          {t('webColony.bill.addRow')}
        </Button>
        <Button loading={save.isPending} onClick={() => save.mutate()}>{t('webColony.save')}</Button>
      </Group>
    </Stack>
  );
}

function HandlersTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const saved = useSaved();
  const handlers = useQuery({ queryKey: ['colony', 'handlers'], queryFn: () => api.get<Handler[]>('/colony/handlers') });
  const people = useQuery({ queryKey: ['colony', 'contacts'], queryFn: () => api.get<Contact[]>('/colony/contacts') });
  const [rows, setRows] = useState<{ category: string; primary: string | null; backup: string | null; responseMinutes: number; urgentResponseMinutes: number }[]>([]);
  const [newCat, setNewCat] = useState('');
  useEffect(() => {
    if (handlers.data) {
      setRows(
        handlers.data.map((h) => ({
          category: h.category,
          primary: h.primary?.id ?? null,
          backup: h.backup?.id ?? null,
          responseMinutes: h.responseMinutes,
          urgentResponseMinutes: h.urgentResponseMinutes,
        })),
      );
    }
  }, [handlers.data]);
  const options = useMemo(() => {
    const workers = (people.data ?? []).filter((c) => c.roles.some((r) => ['vendor', 'staff', 'secretary', 'president', 'treasurer'].includes(r)));
    return workers.map((c) => ({ value: c.id, label: `${c.name}${c.trade ? ` (${c.trade})` : ''} · ${c.phone}` }));
  }, [people.data]);
  const save = useMutation({
    mutationFn: () => api.put('/colony/handlers', { handlers: rows }),
    onSuccess: () => {
      saved.ok();
      qc.invalidateQueries({ queryKey: ['colony'] });
    },
    onError: saved.fail,
  });
  if (handlers.isLoading || handlers.isError) return <Loading error={handlers.isError} />;
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webColony.handler.help')}</Text>
      {rows.map((r, i) => (
        <Card key={r.category} withBorder padding="sm" radius="md">
          <Text fw={600} size="sm" tt="capitalize" mb={4}>{r.category}</Text>
          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="sm">
            <Select label={t('webColony.handler.primary')} data={options} value={r.primary} onChange={(v) => set(i, { primary: v })} searchable clearable placeholder={t('webColony.none')} />
            <Select label={t('webColony.handler.backup')} data={options} value={r.backup} onChange={(v) => set(i, { backup: v })} searchable clearable placeholder={t('webColony.none')} />
            <NumberInput label={t('webColony.handler.minutes')} min={5} max={10080} value={r.responseMinutes} onChange={(v) => set(i, { responseMinutes: Number(v) || 120 })} />
            <NumberInput label={t('webColony.handler.urgent')} min={5} max={10080} value={r.urgentResponseMinutes} onChange={(v) => set(i, { urgentResponseMinutes: Number(v) || 30 })} />
          </SimpleGrid>
        </Card>
      ))}
      <Group justify="space-between" wrap="wrap">
        <Group gap="xs">
          <TextInput placeholder={t('webColony.handler.newCategory')} value={newCat} onChange={(e) => setNewCat(e.currentTarget.value)} />
          <Button
            variant="light"
            leftSection={<IconPlus size={16} />}
            disabled={!newCat.trim() || rows.some((r) => r.category === newCat.trim().toLowerCase())}
            onClick={() => {
              setRows([...rows, { category: newCat.trim().toLowerCase(), primary: null, backup: null, responseMinutes: 120, urgentResponseMinutes: 30 }]);
              setNewCat('');
            }}
          >
            {t('webColony.add')}
          </Button>
        </Group>
        <Button loading={save.isPending} onClick={() => save.mutate()}>{t('webColony.save')}</Button>
      </Group>
    </Stack>
  );
}

function SettingsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const saved = useSaved();
  const { data, isLoading, isError } = useQuery({ queryKey: ['colony', 'settings'], queryFn: () => api.get<Settings>('/colony/settings') });
  const [s, setS] = useState<Settings | null>(null);
  const [reminders, setReminders] = useState('');
  const [cats, setCats] = useState('');
  useEffect(() => {
    if (data) {
      setS(data);
      setReminders(data.reminderDays.join(', '));
      setCats(data.complaintCategories.join(', '));
    }
  }, [data]);
  const save = useMutation({
    mutationFn: () =>
      api.patch<Settings>('/colony/settings', {
        ...s,
        reminderDays: reminders.split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0),
        complaintCategories: cats.split(',').map((x) => x.trim()).filter(Boolean),
      }),
    onSuccess: (next) => {
      saved.ok();
      qc.setQueryData(['colony', 'settings'], next);
      qc.invalidateQueries({ queryKey: ['colony', 'status'] });
      qc.invalidateQueries({ queryKey: ['colony', 'handlers'] });
    },
    onError: saved.fail,
  });
  if (isLoading || isError || !s) return <Loading error={isError} />;
  const up = (patch: Partial<Settings>) => setS({ ...s, ...patch });
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }} spacing="md">
        <Select
          label={t('webColony.set.billingCycle')}
          allowDeselect={false}
          value={s.billingCycle}
          onChange={(v) => up({ billingCycle: (v as Settings['billingCycle']) ?? 'monthly' })}
          data={[
            { value: 'monthly', label: t('webColony.set.monthly') },
            { value: 'quarterly', label: t('webColony.set.quarterly') },
          ]}
        />
        <NumberInput label={t('webColony.set.billDay')} min={1} max={28} value={s.billDay} onChange={(v) => up({ billDay: Number(v) || 1 })} />
        <NumberInput label={t('webColony.set.dueDays')} min={0} max={60} value={s.dueDays} onChange={(v) => up({ dueDays: Number(v) || 0 })} />
        <Stack gap={4}>
          <Switch label={t('webColony.set.lateFee')} checked={s.lateFee.enabled} onChange={(e) => up({ lateFee: { ...s.lateFee, enabled: e.currentTarget.checked } })} />
          {s.lateFee.enabled && (
            <NumberInput label={t('webColony.set.lateFeeAmount')} min={0} value={s.lateFee.amount} onChange={(v) => up({ lateFee: { ...s.lateFee, amount: Number(v) || 0 } })} />
          )}
        </Stack>
        <NumberInput label={t('webColony.set.approvalLimit')} min={0} value={s.expenseApprovalLimit} onChange={(v) => up({ expenseApprovalLimit: Number(v) || 0 })} />
        <Select
          label={t('webColony.set.approvers')}
          allowDeselect={false}
          value={s.expenseApprovers}
          onChange={(v) => up({ expenseApprovers: (v as Settings['expenseApprovers']) ?? 'secretary' })}
          data={[
            { value: 'secretary', label: t('webColony.set.approverSecretary') },
            { value: 'two_members', label: t('webColony.set.approverTwo') },
          ]}
        />
        <Select
          label={t('webColony.set.residentPhone')}
          allowDeselect={false}
          value={s.shareResidentPhone}
          onChange={(v) => up({ shareResidentPhone: (v as Settings['shareResidentPhone']) ?? 'after_accept' })}
          data={[
            { value: 'after_accept', label: t('webColony.set.afterAccept') },
            { value: 'before_accept', label: t('webColony.set.beforeAccept') },
          ]}
        />
        <Switch mt="lg" label={t('webColony.set.shareVendor')} checked={s.shareVendorNumbers} onChange={(e) => up({ shareVendorNumbers: e.currentTarget.checked })} />
        <NumberInput label={t('webColony.set.cashHold')} min={1} max={30} value={s.cashHoldDays} onChange={(v) => up({ cashHoldDays: Number(v) || 3 })} />
        <TextInput label={t('webColony.set.reminders')} value={reminders} onChange={(e) => setReminders(e.currentTarget.value)} />
        <TextInput label={t('webColony.set.quietStart')} placeholder="21:00" value={s.quietHours.start} onChange={(e) => up({ quietHours: { ...s.quietHours, start: e.currentTarget.value } })} />
        <TextInput label={t('webColony.set.quietEnd')} placeholder="08:00" value={s.quietHours.end} onChange={(e) => up({ quietHours: { ...s.quietHours, end: e.currentTarget.value } })} />
        <Select
          label={t('webColony.set.defaulters')}
          allowDeselect={false}
          value={s.defaulterVisibility}
          onChange={(v) => up({ defaulterVisibility: (v as Settings['defaulterVisibility']) ?? 'committee' })}
          data={[
            { value: 'committee', label: t('webColony.set.defaultersCommittee') },
            { value: 'count_for_residents', label: t('webColony.set.defaultersCount') },
          ]}
        />
        <TextInput label={t('webColony.set.upi')} placeholder="society@okhdfcbank" value={s.upiId} onChange={(e) => up({ upiId: e.currentTarget.value })} />
      </SimpleGrid>
      <TextInput label={t('webColony.set.categories')} value={cats} onChange={(e) => setCats(e.currentTarget.value)} />
      <Group justify="flex-end">
        <Button loading={save.isPending} onClick={() => save.mutate()}>{t('webColony.save')}</Button>
      </Group>
    </Stack>
  );
}

type ImportResult = {
  dryRun: boolean;
  flats: number;
  newFlats: number;
  people: number;
  byRole: Record<string, number>;
  errors: { row: number; message: string }[];
  saved?: { flatsCreated: number; flatsUpdated: number; peopleCreated: number; peopleUpdated: number };
};

function ImportTab({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const saved = useSaved();
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const run = useMutation({
    mutationFn: (v: { dryRun: boolean; file: { name: string; data: string } }) =>
      api.post<ImportResult>('/colony/import', { fileData: v.file.data, fileName: v.file.name, dryRun: v.dryRun }),
    onSuccess: (res) => {
      if (res.dryRun) {
        setPreview(res);
        return;
      }
      notifications.show({
        color: 'teal',
        message: t('webColony.import.done', {
          flats: (res.saved?.flatsCreated ?? 0) + (res.saved?.flatsUpdated ?? 0),
          people: (res.saved?.peopleCreated ?? 0) + (res.saved?.peopleUpdated ?? 0),
        }),
      });
      setPreview(null);
      setFile(null);
      qc.invalidateQueries({ queryKey: ['colony'] });
      onDone();
    },
    onError: saved.fail,
  });
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">{t('webColony.import.help')}</Text>
      <Group>
        <FileButton
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={async (f) => {
            if (!f) return;
            const data = await toBase64(f);
            const picked = { name: f.name, data };
            setFile(picked);
            setPreview(null);
            run.mutate({ dryRun: true, file: picked });
          }}
        >
          {(props) => (
            <Button {...props} leftSection={<IconUpload size={16} />} loading={run.isPending && !preview}>
              {t('webColony.import.pick')}
            </Button>
          )}
        </FileButton>
        {file && <Text size="sm">{file.name}</Text>}
      </Group>
      {preview && (
        <Card withBorder padding="md" radius="md">
          <Stack gap="xs">
            <Text fw={600}>{t('webColony.import.preview', { flats: preview.flats, newFlats: preview.newFlats, people: preview.people })}</Text>
            <Group gap={6}>
              {Object.entries(preview.byRole).map(([r, n]) => (
                <Badge key={r} variant="light">{t(`webColony.role.${r}` as never)}: {n}</Badge>
              ))}
            </Group>
            {preview.errors.length > 0 && (
              <Alert color="yellow" variant="light">
                <Text size="sm" fw={500}>{t('webColony.import.errors', { count: preview.errors.length })}</Text>
                {preview.errors.slice(0, 20).map((e) => (
                  <Text key={e.row} size="xs">{t('webColony.import.row', { row: e.row, message: e.message })}</Text>
                ))}
              </Alert>
            )}
            <Group justify="flex-end">
              <Button disabled={!preview.flats && !preview.people} loading={run.isPending} onClick={() => file && run.mutate({ dryRun: false, file })}>
                {t('webColony.import.save')}
              </Button>
            </Group>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
