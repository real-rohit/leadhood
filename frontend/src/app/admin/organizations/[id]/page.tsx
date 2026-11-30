'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Autocomplete,
  Avatar,
  Badge,
  Breadcrumbs,
  Button,
  Card,
  CopyButton,
  Divider,
  Grid,
  Group,
  Menu,
  Modal,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import dayjs from 'dayjs';
import { notifications } from '@mantine/notifications';
import {
  IconArrowsJoin,
  IconBrandWhatsapp,
  IconCalendar,
  IconClock,
  IconCoin,
  IconDots,
  IconExternalLink,
  IconInfoCircle,
  IconKey,
  IconMessages,
  IconPuzzle,
  IconPlugConnected,
  IconReceipt,
  IconRefresh,
  IconTargetArrow,
  IconTrash,
  IconUserPlus,
  IconUsers,
  IconWorld,
} from '@tabler/icons-react';
import api from '@/utils/api';
import MergeAccountsModal from '../../MergeAccountsModal';
import { ModulesTab } from './ModulesTab';
import OrgActionsMenu from '../../components/OrgActionsMenu';
import { useInvalidateAdmin, useOpenTenant, useSubscriptionMutation } from '../../components/hooks';
import {
  PAID_PLAN_OPTIONS,
  ROLE_OPTIONS,
  STATUS_OPTIONS,
  capitalize,
  compactNum,
  dateTime,
  errorMessage,
  fromNow,
  money,
  num,
  roleColor,
  shortDate,
  subscriptionColor,
  trialNote,
} from '../../components/format';
import {
  ConfirmModal,
  EmptyState,
  ErrorBlock,
  KpiTile,
  LoadingBlock,
  ResetPasswordModal,
  ThLabel,
  TileStat,
} from '../../components/ui';
import type {
  AdminOrgDetail,
  AdminOrgMember,
  MemberRole,
  SubscriptionPlan,
  SubscriptionStatus,
  SubscriptionUpdate,
} from '../../components/types';

type FoundUser = { id: string; name: string; email: string; organizations: string[] | null };

function whatsappColor(status: string): string {
  if (status === 'CONNECTED') return 'success';
  if (status === 'CONNECTING' || status === 'QR_REQUIRED') return 'caution';
  return 'danger';
}

/* ───────────────────────── Members ───────────────────────── */

function AddPersonModal({
  orgId,
  orgName,
  opened,
  onClose,
}: {
  orgId: string;
  orgName: string;
  opened: boolean;
  onClose: () => void;
}) {
  const invalidate = useInvalidateAdmin();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('agent');
  const [debounced] = useDebouncedValue(email.trim(), 300);

  const { data: found = [] } = useQuery({
    queryKey: ['admin-user-search', debounced],
    queryFn: () => api.get<FoundUser[]>(`/admin/users/search?q=${encodeURIComponent(debounced)}`),
    enabled: opened && debounced.length >= 2,
  });

  const close = () => {
    setEmail('');
    setRole('agent');
    onClose();
  };

  const add = useMutation({
    mutationFn: () => api.post(`/admin/organizations/${orgId}/members`, { email: email.trim(), role }),
    onSuccess: () => {
      notifications.show({
        color: 'success',
        title: 'Person added',
        message: `${email.trim()} is now ${role === 'admin' || role === 'agent' ? 'an' : 'a'} ${role} in ${orgName}.`,
      });
      void invalidate();
      close();
    },
    onError: (err) =>
      notifications.show({ color: 'danger', title: 'Could not add person', message: errorMessage(err, 'Failed to add member') }),
  });

  const valid = /^\S+@\S+$/.test(email.trim());

  return (
    <Modal opened={opened} onClose={close} title={<Text fw={600}>Add person to {orgName}</Text>} centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) add.mutate();
        }}
      >
        <Stack gap="md">
          <Alert variant="light" color="info" icon={<IconInfoCircle size={18} />} p="sm">
            <Text size="xs">
              Existing logins only. The person keeps their password and gets this organization in their switcher. If they
              are already a member, their role is updated. To create a brand new login, use Onboard tenant or the tenant's
              Team page.
            </Text>
          </Alert>
          <Autocomplete
            data-autofocus
            required
            label="Email"
            placeholder="Search by name or email"
            value={email}
            onChange={setEmail}
            data={found.map((u) => ({ value: u.email, label: `${u.name} · ${u.email}` }))}
            filter={({ options }) => options}
          />
          <Select
            label="Role"
            data={ROLE_OPTIONS}
            value={role}
            onChange={(v) => setRole((v as MemberRole) || 'agent')}
            allowDeselect={false}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!valid} loading={add.isPending}>
              Add person
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function MembersTab({ org }: { org: AdminOrgDetail }) {
  const invalidate = useInvalidateAdmin();
  const [addOpen, setAddOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AdminOrgMember | null>(null);
  const [pendingRole, setPendingRole] = useState<string | null>(null);

  const ownerCount = org.members.filter((m) => m.role === 'owner').length;

  const changeRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: string; name: string }) =>
      api.patch(`/admin/organizations/${org.id}/members/${userId}`, { role }),
    onMutate: (vars) => setPendingRole(vars.userId),
    onSuccess: (_r, vars) => {
      notifications.show({ color: 'success', title: 'Role changed', message: `${vars.name} is now ${vars.role}.` });
      void invalidate();
    },
    onError: (err) => {
      notifications.show({ color: 'danger', title: 'Could not change role', message: errorMessage(err, 'Failed to change role') });
      void invalidate();
    },
    onSettled: () => setPendingRole(null),
  });

  const remove = useMutation({
    mutationFn: (m: AdminOrgMember) => api.delete(`/admin/organizations/${org.id}/members/${m.id}`),
    onSuccess: (_r, m) => {
      notifications.show({ color: 'success', title: 'Removed', message: `${m.name} was removed from ${org.name}.` });
      setRemoving(null);
      void invalidate();
    },
    onError: (err) =>
      notifications.show({ color: 'danger', title: 'Could not remove', message: errorMessage(err, 'Failed to remove member') }),
  });

  const members = useMemo(() => {
    const order: Record<string, number> = { owner: 0, admin: 1, manager: 2, agent: 3 };
    return [...org.members].sort((a, b) => (order[a.role] ?? 9) - (order[b.role] ?? 9) || a.name.localeCompare(b.name));
  }, [org.members]);

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          {org.members.length} {org.members.length === 1 ? 'person' : 'people'} · {ownerCount} {ownerCount === 1 ? 'owner' : 'owners'}
        </Text>
        <Button size="xs" leftSection={<IconUserPlus size={14} />} onClick={() => setAddOpen(true)}>
          Add person
        </Button>
      </Group>
      {members.length === 0 ? (
        <EmptyState icon={<IconUsers size={22} />} title="No members" hint="Add an existing login to this organization." />
      ) : (
        <Table.ScrollContainer minWidth={760} type="native">
          <Table verticalSpacing={8} horizontalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>
                  <ThLabel>Person</ThLabel>
                </Table.Th>
                <Table.Th w={150}>
                  <ThLabel>Role</ThLabel>
                </Table.Th>
                <Table.Th>
                  <ThLabel>Status</ThLabel>
                </Table.Th>
                <Table.Th>
                  <ThLabel>Last login</ThLabel>
                </Table.Th>
                <Table.Th>
                  <ThLabel>Other orgs</ThLabel>
                </Table.Th>
                <Table.Th w={44} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {members.map((m) => {
                const lastOwner = m.role === 'owner' && ownerCount <= 1;
                return (
                  <Table.Tr key={m.id}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        <Avatar size={30} radius="xl" name={m.name || m.email} color="initials" />
                        <div style={{ minWidth: 0 }}>
                          <Text size="sm" fw={600} truncate maw={240}>
                            {m.name}
                          </Text>
                          <Text size="xs" c="dimmed" truncate maw={240}>
                            {m.email}
                          </Text>
                        </div>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label="The last owner cannot be demoted" disabled={!lastOwner} withArrow>
                        <div>
                          <Select
                            size="xs"
                            data={ROLE_OPTIONS}
                            value={m.role}
                            allowDeselect={false}
                            disabled={lastOwner || pendingRole === m.id}
                            onChange={(v) => {
                              if (v && v !== m.role) changeRole.mutate({ userId: m.id, role: v, name: m.name });
                            }}
                            styles={{ input: { fontWeight: 600 } }}
                            leftSection={
                              <span
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: 8,
                                  background: `var(--mantine-color-${roleColor(m.role)}-6)`,
                                }}
                              />
                            }
                            leftSectionWidth={24}
                          />
                        </div>
                      </Tooltip>
                    </Table.Td>
                    <Table.Td>
                      <Badge size="sm" variant="light" color={m.status === 'suspended' ? 'danger' : 'success'}>
                        {m.status}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label={dateTime(m.lastLoginAt)} withArrow disabled={!m.lastLoginAt}>
                        <Text size="sm" c={m.lastLoginAt ? undefined : 'dimmed'} span>
                          {fromNow(m.lastLoginAt)}
                        </Text>
                      </Tooltip>
                    </Table.Td>
                    <Table.Td>
                      {m.otherOrganizations > 0 ? (
                        <Anchor component={Link} href={`/admin/users?q=${encodeURIComponent(m.email)}`} size="sm">
                          +{m.otherOrganizations}
                        </Anchor>
                      ) : (
                        <Text size="sm" c="dimmed">
                          —
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Menu position="bottom-end" shadow="md" withinPortal>
                        <Menu.Target>
                          <ActionIcon variant="subtle" color="neutral" aria-label={`Actions for ${m.name}`}>
                            <IconDots size={18} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setResetEmail(m.email)}>
                            Reset password
                          </Menu.Item>
                          <Menu.Item
                            leftSection={<IconTrash size={16} />}
                            color="danger"
                            disabled={lastOwner}
                            onClick={() => setRemoving(m)}
                          >
                            {lastOwner ? 'Last owner (cannot remove)' : 'Remove from organization'}
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}

      <AddPersonModal orgId={org.id} orgName={org.name} opened={addOpen} onClose={() => setAddOpen(false)} />
      <ResetPasswordModal email={resetEmail} onClose={() => setResetEmail(null)} />
      <ConfirmModal
        opened={removing !== null}
        title={`Remove ${removing?.name ?? ''}?`}
        confirmLabel="Remove"
        loading={remove.isPending}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
      >
        {removing?.email} loses access to {org.name}. Their login and other organizations are not affected; leads and chats
        they own stay in this organization.
      </ConfirmModal>
    </Stack>
  );
}

/* ───────────────────────── WhatsApp ───────────────────────── */

function WhatsappTab({ org }: { org: AdminOrgDetail }) {
  if (org.whatsappInstances.length === 0) {
    return <EmptyState icon={<IconBrandWhatsapp size={22} />} title="No WhatsApp numbers" hint="This organization has not connected a number yet." />;
  }
  return (
    <Table.ScrollContainer minWidth={640} type="native">
      <Table verticalSpacing={8} horizontalSpacing="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>
              <ThLabel>Name</ThLabel>
            </Table.Th>
            <Table.Th>
              <ThLabel>Number</ThLabel>
            </Table.Th>
            <Table.Th>
              <ThLabel>Status</ThLabel>
            </Table.Th>
            <Table.Th>
              <ThLabel>Provider</ThLabel>
            </Table.Th>
            <Table.Th>
              <ThLabel>Last seen</ThLabel>
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {org.whatsappInstances.map((w) => (
            <Table.Tr key={w.id}>
              <Table.Td>
                <Text size="sm" fw={600}>
                  {w.name}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="sm" ff="monospace">
                  {w.phoneNumber || '—'}
                </Text>
              </Table.Td>
              <Table.Td>
                <Badge size="sm" variant="light" color={whatsappColor(w.status)}>
                  {w.status.replace(/_/g, ' ').toLowerCase()}
                </Badge>
              </Table.Td>
              <Table.Td>
                <Text size="sm" c="dimmed">
                  {capitalize(w.provider)}
                </Text>
              </Table.Td>
              <Table.Td>
                <Tooltip label={dateTime(w.lastSeenAt)} withArrow disabled={!w.lastSeenAt}>
                  <Text size="sm" span c={w.lastSeenAt ? undefined : 'dimmed'}>
                    {fromNow(w.lastSeenAt)}
                  </Text>
                </Tooltip>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  );
}

/* ───────────────────────── Subscription ───────────────────────── */

type SubAction = 'trial' | 'activate' | 'lock';

const TRIAL_DAY_PRESETS = [7, 14, 30];

const LOCK_OPTIONS = [
  {
    value: 'pending_payment',
    label: 'Ask to pay',
    description: 'The owner sees the plans page and can pay to unlock.',
  },
  {
    value: 'suspended',
    label: 'Suspend',
    description: 'Blocked by us. Paying does not unlock it; only a super admin can.',
  },
];

/** One line that says what the workspace can do right now. */
function subscriptionHeadline(sub?: AdminOrgDetail['subscription'] | null): { title: string; detail: string } {
  const plan = capitalize(String(sub?.plan ?? ''));
  const paidUntil = typeof sub?.paidUntil === 'string' ? sub.paidUntil : null;
  switch (sub?.status) {
    case 'pending_payment':
      return {
        title: 'Locked: waiting for first payment',
        detail: 'Signed up on the website. Nothing works until the owner pays or you give a trial.',
      };
    case 'trial':
      return {
        title: `Free trial: ${trialNote(sub) ?? 'running'}`,
        detail: sub?.trialEndsAt ? `Ends ${dateTime(sub.trialEndsAt)}. All Growth plan features.` : 'All Growth plan features.',
      };
    case 'expired':
      return sub?.trialEndsAt
        ? { title: `Trial ended ${fromNow(sub.trialEndsAt)}`, detail: 'Locked until the owner pays or you give more trial days.' }
        : { title: `${plan} plan expired`, detail: 'Locked until the owner pays or you activate a plan.' };
    case 'suspended':
      return { title: 'Suspended', detail: 'Locked by a super admin. Paying does not unlock it.' };
    default:
      return {
        title: `${plan || 'Custom'} plan: active`,
        detail: paidUntil ? `Paid until ${shortDate(paidUntil)}.` : 'Switched on by hand, no end date.',
      };
  }
}

function SubscriptionTab({ org }: { org: AdminOrgDetail }) {
  const sub = org.subscription;
  const mutation = useSubscriptionMutation();
  const status = sub?.status ?? 'active';
  const trialRunning = status === 'trial' && !!sub?.trialEndsAt && dayjs(sub.trialEndsAt).isAfter(dayjs());
  const currentPlan = String(sub?.plan ?? '');
  const headline = subscriptionHeadline(sub);

  const [action, setAction] = useState<SubAction>(status === 'active' ? 'activate' : 'trial');
  const [trialDays, setTrialDays] = useState<number | string>(14);
  const [plan, setPlan] = useState<string>(currentPlan && currentPlan !== 'trial' ? currentPlan : 'growth');
  const [lockAs, setLockAs] = useState<string>(status === 'suspended' ? 'suspended' : 'pending_payment');
  const [notes, setNotes] = useState<string>(sub?.notes ?? '');

  // Keep the form in step with the server after a save or refetch.
  useEffect(() => {
    setNotes(sub?.notes ?? '');
  }, [sub?.notes]);
  useEffect(() => {
    if (currentPlan && currentPlan !== 'trial') setPlan(currentPlan);
  }, [currentPlan]);

  const days = typeof trialDays === 'number' && trialDays > 0 ? trialDays : 0;
  const trialEnd = (trialRunning ? dayjs(sub!.trialEndsAt) : dayjs()).add(days, 'day');
  const planLabel = PAID_PLAN_OPTIONS.find((p) => p.value === plan)?.label ?? capitalize(plan);
  const samePlan = status === 'active' && plan === currentPlan;
  const lockOption = LOCK_OPTIONS.find((o) => o.value === lockAs);

  const save = (body: SubscriptionUpdate, successMessage: string) =>
    mutation.mutate({ id: org.id, body, successMessage });

  return (
    <Grid gap="lg">
      <Grid.Col span={{ base: 12, md: 5 }}>
        <Card padding="md" style={{ background: 'var(--color-bg-subtle)', boxShadow: 'none' }}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" mb="xs">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700} style={{ letterSpacing: '0.06em' }}>
              Right now
            </Text>
            <Badge variant="light" color={subscriptionColor(status)}>
              {STATUS_OPTIONS.find((s) => s.value === status)?.label ?? status}
            </Badge>
          </Group>
          <Text fw={700} size="lg">
            {headline.title}
          </Text>
          <Text size="sm" c="dimmed" mt={4}>
            {headline.detail}
          </Text>
          <Divider my="sm" />
          <Text size="xs" c="dimmed" mb={4}>
            Notes (only super admins see these)
          </Text>
          <Textarea
            placeholder="Deal terms, contact, reminders…"
            autosize
            minRows={2}
            maxRows={8}
            value={notes}
            onChange={(e) => setNotes(e.currentTarget.value)}
          />
          {notes !== (sub?.notes ?? '') ? (
            <Group justify="flex-end" mt="xs">
              <Button
                size="xs"
                variant="light"
                loading={mutation.isPending}
                onClick={() => save({ notes }, `${org.name}: notes saved.`)}
              >
                Save notes
              </Button>
            </Group>
          ) : null}
        </Card>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 7 }}>
        <Stack gap="md">
          <SegmentedControl
            fullWidth
            value={action}
            onChange={(v) => setAction(v as SubAction)}
            data={[
              { value: 'trial', label: trialRunning ? 'Extend trial' : 'Give trial' },
              { value: 'activate', label: status === 'active' ? 'Change plan' : 'Activate plan' },
              { value: 'lock', label: 'Lock access' },
            ]}
          />

          {action === 'trial' ? (
            <Stack gap="sm">
              <Text size="sm" c="dimmed">
                {trialRunning
                  ? 'Adds days to the end of the running trial.'
                  : 'Opens the workspace for free with all Growth plan features, counted from today.'}
              </Text>
              <Group gap="xs" align="flex-end">
                {TRIAL_DAY_PRESETS.map((d) => (
                  <Button key={d} variant={trialDays === d ? 'filled' : 'default'} onClick={() => setTrialDays(d)}>
                    {d} days
                  </Button>
                ))}
                <NumberInput
                  aria-label="Days"
                  placeholder="Other"
                  w={110}
                  min={1}
                  max={365}
                  allowDecimal={false}
                  suffix=" days"
                  value={TRIAL_DAY_PRESETS.includes(Number(trialDays)) ? '' : trialDays}
                  onChange={setTrialDays}
                />
              </Group>
              {days ? (
                <Alert variant="light" color="info" icon={<IconCalendar size={16} />}>
                  Trial will end on <b>{trialEnd.format('D MMM YYYY, HH:mm')}</b>
                  {trialRunning ? ` (now ${dateTime(sub!.trialEndsAt)})` : ''}.
                </Alert>
              ) : null}
              <Group justify="flex-end">
                <Button
                  disabled={!days}
                  loading={mutation.isPending}
                  leftSection={<IconClock size={16} />}
                  onClick={() =>
                    save(
                      { trialDays: days },
                      `${org.name}: trial now ends ${trialEnd.format('D MMM YYYY')}.`,
                    )
                  }
                >
                  {trialRunning ? `Extend trial by ${days || '…'} days` : `Give ${days || '…'}-day trial`}
                </Button>
              </Group>
            </Stack>
          ) : null}

          {action === 'activate' ? (
            <Stack gap="sm">
              <Text size="sm" c="dimmed">
                For an owner who paid outside the website (cash, bank transfer). It stays on with no end date until you
                lock it. Online payments switch the plan on by themselves.
              </Text>
              <Select
                label="Plan"
                data={PAID_PLAN_OPTIONS}
                value={plan}
                onChange={(v) => v && setPlan(v)}
                allowDeselect={false}
              />
              <Group justify="flex-end">
                <Button
                  color="success"
                  disabled={samePlan}
                  loading={mutation.isPending}
                  leftSection={<IconReceipt size={16} />}
                  onClick={() =>
                    save(
                      { status: 'active', plan: plan as SubscriptionPlan },
                      `${org.name} is now on the ${planLabel} plan.`,
                    )
                  }
                >
                  {samePlan ? `Already on ${planLabel}` : status === 'active' ? `Switch to ${planLabel}` : `Activate ${planLabel}`}
                </Button>
              </Group>
            </Stack>
          ) : null}

          {action === 'lock' ? (
            <Stack gap="sm">
              <Select
                label="How to lock"
                data={LOCK_OPTIONS.map(({ value, label }) => ({ value, label }))}
                value={lockAs}
                onChange={(v) => v && setLockAs(v)}
                allowDeselect={false}
                description={lockOption?.description}
              />
              <Group justify="flex-end">
                <Button
                  color="danger"
                  disabled={status === lockAs}
                  loading={mutation.isPending}
                  onClick={() =>
                    save({ status: lockAs as SubscriptionStatus }, `${org.name} is locked (${lockOption?.label}).`)
                  }
                >
                  {status === lockAs ? 'Already locked this way' : 'Lock access'}
                </Button>
              </Group>
            </Stack>
          ) : null}
        </Stack>
      </Grid.Col>
      <Grid.Col span={12}>
        <CustomPlanLinkCard org={org} />
      </Grid.Col>
    </Grid>
  );
}

type BillingCurrency = 'INR' | 'USD';
type CustomPlanLink = {
  paymentLink: string | null;
  currency?: BillingCurrency;
  amountWithGst: number;
  replacesCurrentPlan: boolean;
};

const CURRENCY_OPTIONS = [
  { value: 'INR', label: 'INR: India (rupees + 18% GST)' },
  { value: 'USD', label: 'USD: outside India (US dollars, no GST)' },
];
const moneyIn = (n: number, currency: BillingCurrency) =>
  currency === 'USD' ? `$${n.toLocaleString('en-US')}` : `₹${n.toLocaleString('en-IN')}`;

/** A plan priced for this one workspace (bigger than Business, or a deal): Razorpay payment link to send the owner. */
function CustomPlanLinkCard({ org }: { org: AdminOrgDetail }) {
  const [name, setName] = useState(`${org.name} Enterprise`);
  const [price, setPrice] = useState<number | string>('');
  const [interval, setBilledInterval] = useState<string>('monthly');
  const [users, setUsers] = useState<number | string>('');
  const [numbers, setNumbers] = useState<number | string>('');
  const [result, setResult] = useState<CustomPlanLink | null>(null);
  const qc = useQueryClient();
  // The price list this workspace pays from (India = INR, every other country = USD).
  const billing = useQuery({
    queryKey: ['admin-org-billing', org.id],
    queryFn: () => api.get<{ currency?: BillingCurrency }>(`/admin/organizations/${org.id}/billing`),
  });
  const orgCurrency: BillingCurrency = billing.data?.currency === 'USD' ? 'USD' : 'INR';
  const [planCurrency, setPlanCurrency] = useState<BillingCurrency | null>(null);
  const currency = planCurrency ?? orgCurrency;
  const saveCurrency = useMutation({
    mutationFn: (next: BillingCurrency) => api.put(`/admin/organizations/${org.id}/billing/currency`, { currency: next }),
    onSuccess: () => {
      setPlanCurrency(null);
      notifications.show({ color: 'success', message: 'Billing currency saved. Plans, credits and credit packs follow it.' });
      qc.invalidateQueries({ queryKey: ['admin-org-billing', org.id] });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const create = useMutation({
    mutationFn: () =>
      api.post<CustomPlanLink>(`/admin/organizations/${org.id}/billing/custom-plan`, {
        name,
        price,
        currency,
        interval,
        users: users === '' ? null : users,
        whatsappNumbers: numbers === '' ? null : numbers,
      }),
    onSuccess: (r) => setResult(r),
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const withGst = typeof price === 'number' && currency === 'INR' ? Math.round(price * 118) / 100 : null;

  return (
    <Card padding="md">
      <Stack gap="sm">
        <div>
          <Title order={4}>Billing currency</Title>
          <Text size="sm" c="dimmed">
            The price list this workspace pays from: plan prices, monthly AI credits and credit packs. Set from the
            workspace timezone the first time its Plan &amp; Billing opens; change it here if that was wrong. A running
            plan in the other currency must be cancelled first.
          </Text>
        </div>
        <Select
          maw={360}
          aria-label="Billing currency"
          data={CURRENCY_OPTIONS}
          value={orgCurrency}
          disabled={billing.isLoading || saveCurrency.isPending}
          onChange={(v) => v && v !== orgCurrency && saveCurrency.mutate(v as BillingCurrency)}
          allowDeselect={false}
        />
        <div>
          <Title order={4}>Custom plan payment link</Title>
          <Text size="sm" c="dimmed">
            For teams bigger than Business or a negotiated price. The owner pays on Razorpay; the plan and its limits switch
            on by themselves. A running paid plan is replaced and its unused days are given back.
          </Text>
        </div>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
          <Textarea label="Plan name" autosize minRows={1} value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <Select
            label="Currency"
            data={CURRENCY_OPTIONS}
            value={currency}
            onChange={(v) => v && setPlanCurrency(v as BillingCurrency)}
            allowDeselect={false}
          />
          <NumberInput
            label={currency === 'USD' ? 'Price (US$, no GST added)' : 'Price (₹, before GST)'}
            description={
              withGst
                ? `Customer pays ₹${withGst.toLocaleString('en-IN')} with GST`
                : currency === 'USD' && typeof price === 'number'
                  ? `Customer pays ${moneyIn(price, 'USD')}`
                  : 'Per month or per year'
            }
            min={1}
            thousandSeparator=","
            value={price}
            onChange={setPrice}
          />
          <Select
            label="Billed"
            data={[
              { value: 'monthly', label: 'Monthly' },
              { value: 'yearly', label: 'Yearly' },
            ]}
            value={interval}
            onChange={(v) => v && setBilledInterval(v)}
            allowDeselect={false}
          />
          <NumberInput label="Users" description="Empty = no limit" min={1} allowDecimal={false} value={users} onChange={setUsers} />
          <NumberInput
            label="WhatsApp numbers"
            description="Empty = no limit"
            min={1}
            allowDecimal={false}
            value={numbers}
            onChange={setNumbers}
          />
        </SimpleGrid>
        <Group justify="flex-end">
          <Button
            leftSection={<IconCoin size={16} />}
            loading={create.isPending}
            disabled={!name.trim() || typeof price !== 'number' || price < 1}
            onClick={() => create.mutate()}
          >
            Create payment link
          </Button>
        </Group>
        {result?.paymentLink && (
          <Alert color="success" icon={<IconInfoCircle size={16} />}>
            <Stack gap={6}>
              <Text size="sm">
                Send this link to the owner ({moneyIn(result.amountWithGst, result.currency ?? 'INR')}
                {result.currency === 'USD' ? '' : ' with GST'}
                {result.replacesCurrentPlan ? '; replaces the running plan once paid' : ''}):
              </Text>
              <Group gap="xs">
                <Anchor href={result.paymentLink} target="_blank" rel="noopener noreferrer" size="sm">
                  {result.paymentLink}
                </Anchor>
                <CopyButton value={result.paymentLink}>
                  {({ copied, copy }) => (
                    <Button size="compact-xs" variant="light" onClick={copy}>
                      {copied ? 'Copied' : 'Copy'}
                    </Button>
                  )}
                </CopyButton>
              </Group>
            </Stack>
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

/* ───────────────────────── Page ───────────────────────── */

export default function OrganizationDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params?.id;
  const { open, openingId } = useOpenTenant();
  const invalidate = useInvalidateAdmin();
  const [mergeOpen, setMergeOpen] = useState(false);

  const { data: org, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-organization', id],
    queryFn: () => api.get<AdminOrgDetail>(`/admin/organizations/${id}`),
    enabled: !!id,
    retry: false,
  });

  const crumbs = (
    <Breadcrumbs separatorMargin={6}>
      <Anchor component={Link} href="/admin/organizations" size="sm">
        Organizations
      </Anchor>
      <Text size="sm" c="dimmed">
        {org?.name ?? '…'}
      </Text>
    </Breadcrumbs>
  );

  if (isLoading) {
    return (
      <Stack gap="lg">
        {crumbs}
        <LoadingBlock label="Loading organization…" />
      </Stack>
    );
  }
  if (error || !org) {
    return (
      <Stack gap="lg">
        {crumbs}
        <ErrorBlock error={error} onRetry={() => void refetch()} />
      </Stack>
    );
  }

  const m = org.metrics;
  const waDown = m.whatsapp.total - m.whatsapp.connected;

  return (
    <Stack gap="lg">
      {crumbs}

      <Card padding="lg">
        <Group justify="space-between" align="flex-start" gap="md">
          <Group gap="md" wrap="nowrap" align="flex-start" style={{ minWidth: 0 }}>
            <Avatar size={52} radius="md" name={org.name} color="primary" variant="filled" />
            <div style={{ minWidth: 0 }}>
              <Group gap="xs" align="center">
                <Title order={2} lh={1.2}>
                  {org.name}
                </Title>
                <Badge variant="light" color={subscriptionColor(org.subscription?.status)}>
                  {org.subscription?.status ?? 'active'}
                </Badge>
                {org.subscription?.plan && org.subscription.plan !== 'trial' ? (
                  <Badge variant="outline" color="neutral.7">
                    {capitalize(String(org.subscription.plan))}
                  </Badge>
                ) : null}
                {trialNote(org.subscription) ? (
                  <Text size="xs" c="dimmed">
                    {trialNote(org.subscription)}
                  </Text>
                ) : null}
              </Group>
              <Group gap="md" mt={6}>
                <Text size="xs" c="dimmed" ff="monospace">
                  {org.slug}
                </Text>
                <Group gap={4}>
                  <IconCalendar size={13} style={{ color: 'var(--color-text-muted)' }} />
                  <Text size="xs" c="dimmed">
                    Created {shortDate(org.createdAt)}
                  </Text>
                </Group>
                <Group gap={4}>
                  <IconWorld size={13} style={{ color: 'var(--color-text-muted)' }} />
                  <Text size="xs" c="dimmed">
                    {org.timezone || 'No timezone'}
                  </Text>
                </Group>
                <Group gap={4}>
                  <IconClock size={13} style={{ color: 'var(--color-text-muted)' }} />
                  <Text size="xs" c="dimmed">
                    Active {fromNow(m.lastActivityAt)}
                  </Text>
                </Group>
              </Group>
            </div>
          </Group>
          <Group gap="xs">
            <Tooltip label="Refresh">
              <ActionIcon variant="light" size="lg" aria-label="Refresh" loading={isFetching} onClick={() => void refetch()}>
                <IconRefresh size={18} />
              </ActionIcon>
            </Tooltip>
            <Button
              size="sm"
              variant="default"
              leftSection={<IconArrowsJoin size={16} />}
              onClick={() => setMergeOpen(true)}
            >
              Merge accounts
            </Button>
            <Button
              size="sm"
              leftSection={<IconExternalLink size={16} />}
              loading={openingId === org.id}
              onClick={() => void open(org.id)}
            >
              View tenant
            </Button>
            <OrgActionsMenu
              org={org}
              showDetails={false}
              opening={openingId === org.id}
              onViewTenant={() => void open(org.id)}
              onMerge={() => setMergeOpen(true)}
            />
          </Group>
        </Group>
      </Card>

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 6 }} spacing="md">
        <KpiTile label="Members" value={num(m.membersCount)} icon={<IconUsers size={16} />} color="info" />
        <KpiTile label="Leads" value={compactNum(m.leadsTotal)} icon={<IconTargetArrow size={16} />} color="accent">
          <TileStat value={`+${num(m.leads7d)}`} label="in 7 days" color={m.leads7d > 0 ? 'success.7' : undefined} />
        </KpiTile>
        <KpiTile label="Messages 7d" value={compactNum(m.messages7d)} icon={<IconMessages size={16} />} color="info" />
        <KpiTile
          label="WhatsApp"
          value={`${m.whatsapp.connected}/${m.whatsapp.total}`}
          icon={<IconBrandWhatsapp size={16} />}
          color="success"
          alert={waDown > 0}
        >
          {waDown > 0 ? (
            <Text size="xs" c="danger" fw={600}>
              {waDown} disconnected
            </Text>
          ) : null}
        </KpiTile>
        <KpiTile label="AI cost 30d" value={money(m.aiCost30d)} icon={<IconCoin size={16} />} color="accent" />
        <KpiTile label="MCP links" value={num(m.mcpConnections)} icon={<IconPlugConnected size={16} />} color="primary" />
      </SimpleGrid>

      <Card padding="lg">
        <Tabs defaultValue="members" keepMounted={false}>
          <Tabs.List mb="md">
            <Tabs.Tab value="members" leftSection={<IconUsers size={16} />}>
              Members <Badge size="xs" variant="light" ml={4}>{org.members.length}</Badge>
            </Tabs.Tab>
            <Tabs.Tab value="whatsapp" leftSection={<IconBrandWhatsapp size={16} />}>
              WhatsApp{' '}
              <Badge size="xs" variant="light" color={waDown > 0 ? 'danger' : 'primary'} ml={4}>
                {org.whatsappInstances.length}
              </Badge>
            </Tabs.Tab>
            <Tabs.Tab value="subscription" leftSection={<IconReceipt size={16} />}>
              Subscription
            </Tabs.Tab>
            <Tabs.Tab value="modules" leftSection={<IconPuzzle size={16} />}>
              Modules
            </Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="members">
            <MembersTab org={org} />
          </Tabs.Panel>
          <Tabs.Panel value="whatsapp">
            <WhatsappTab org={org} />
          </Tabs.Panel>
          <Tabs.Panel value="subscription">
            <SubscriptionTab org={org} />
          </Tabs.Panel>
          <Tabs.Panel value="modules">
            <ModulesTab orgId={org.id} />
          </Tabs.Panel>
        </Tabs>
      </Card>

      <MergeAccountsModal org={mergeOpen ? { id: org.id, name: org.name } : null} onClose={() => {
          setMergeOpen(false);
          void invalidate();
        }}
      />
    </Stack>
  );
}
