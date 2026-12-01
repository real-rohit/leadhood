'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Group, NumberInput, SimpleGrid, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconInfoCircle, IconTags } from '@tabler/icons-react';
import api from '@/utils/api';
import { ConfirmModal, ErrorBlock, LoadingBlock, PageHeader } from '../components/ui';

type PlanId = 'starter' | 'growth' | 'business';
type PlanNumbers = { monthly: number; yearly: number; monthlyUsd: number; yearlyUsd: number; users: number; whatsappNumbers: number };
type PublicPlan = {
  id: PlanId;
  name: string;
  users: number;
  whatsappNumbers: number;
  monthly: { price: number; withGst: number };
  yearly: { price: number; withGst: number };
  /** AI credits each month (set in AI platform → Credits). */
  aiCredits?: number;
};
type PlansResponse = { plans: PublicPlan[]; plansUsd: PublicPlan[]; defaults: Record<PlanId, PlanNumbers & { name: string }>; customized: boolean };

const FIELDS: { key: keyof PlanNumbers; label: string; prefix?: string; hint?: string }[] = [
  { key: 'monthly', label: 'India: price per month', prefix: '₹', hint: 'Before 18% GST' },
  { key: 'yearly', label: 'India: price per year', prefix: '₹', hint: 'Before 18% GST' },
  { key: 'monthlyUsd', label: 'Outside India: price per month', prefix: '$', hint: 'US dollars, no GST added' },
  { key: 'yearlyUsd', label: 'Outside India: price per year', prefix: '$', hint: 'US dollars, no GST added' },
  { key: 'users', label: 'Users' },
  { key: 'whatsappNumbers', label: 'WhatsApp numbers' },
];

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const dollars = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const withGst = (n: number) => Math.round(n * 1.18 * 100) / 100;

function toForm(plans: PublicPlan[], plansUsd: PublicPlan[]): Record<PlanId, PlanNumbers> {
  return Object.fromEntries(
    plans.map((p) => {
      const usd = plansUsd.find((u) => u.id === p.id);
      return [
        p.id,
        {
          monthly: p.monthly.price,
          yearly: p.yearly.price,
          monthlyUsd: usd?.monthly.price ?? 0,
          yearlyUsd: usd?.yearly.price ?? 0,
          users: p.users,
          whatsappNumbers: p.whatsappNumbers,
        },
      ];
    }),
  ) as Record<PlanId, PlanNumbers>;
}

/** Yearly price as months free against paying monthly ("2 months free"), or null when it saves nothing. */
function monthsFree(p: PlanNumbers): number | null {
  if (!p.monthly || !p.yearly) return null;
  const months = Math.round((12 - p.yearly / p.monthly) * 10) / 10;
  return months >= 0.5 ? months : null;
}

/** Starter / Growth / Business prices and limits: the website, Plan & Billing, Razorpay and limits all read these. */
export default function PlansPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['admin-billing-plans'],
    queryFn: () => api.get<PlansResponse>('/admin/billing/plans'),
  });
  const [form, setForm] = useState<Record<PlanId, PlanNumbers> | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (data) setForm(toForm(data.plans, data.plansUsd ?? []));
  }, [data]);

  const onSaved = (res: PlansResponse, message: string) => {
    qc.setQueryData(['admin-billing-plans'], res);
    notifications.show({ color: 'success', title: 'Plans saved', message });
  };
  const save = useMutation({
    mutationFn: (plans: Record<PlanId, PlanNumbers>) => api.put<PlansResponse>('/admin/billing/plans', { plans }),
    onSuccess: (res) => onSaved(res, 'The website and new payments use the new numbers now.'),
    onError: (e: Error) => notifications.show({ color: 'danger', title: 'Could not save plans', message: e.message }),
  });
  const reset = useMutation({
    mutationFn: () => api.delete<PlansResponse>('/admin/billing/plans'),
    onSuccess: (res) => {
      setConfirmReset(false);
      onSaved(res, 'Back to the shipped prices and limits.');
    },
    onError: (e: Error) => notifications.show({ color: 'danger', title: 'Could not reset plans', message: e.message }),
  });

  if (isLoading || (data && !form)) return <LoadingBlock />;
  if (error || !data || !form) return <ErrorBlock error={error} onRetry={() => refetch()} />;

  const saved = toForm(data.plans, data.plansUsd ?? []);
  const changed = (id: PlanId) => FIELDS.some(({ key }) => form[id][key] !== saved[id][key]);
  const dirty = data.plans.some((p) => changed(p.id));
  const valid = data.plans.every((p) => FIELDS.every(({ key }) => Number.isInteger(form[p.id][key]) && form[p.id][key] > 0));
  const setField = (id: PlanId, key: keyof PlanNumbers, v: number | string) =>
    setForm((f) => (f ? { ...f, [id]: { ...f[id], [key]: typeof v === 'number' ? v : 0 } } : f));

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconTags size={22} />}
        title="Plans"
        description="Prices and limits of the plans sold online. The website pricing, Plan & Billing, Razorpay and the users / numbers limits all use these."
        actions={
          data.customized ? (
            <Button variant="default" onClick={() => setConfirmReset(true)}>
              Reset to defaults
            </Button>
          ) : null
        }
      />
      <Alert variant="light" color="info" icon={<IconInfoCircle size={18} />}>
        Workspaces in India pay the rupee price plus 18% GST; workspaces in every other country pay the US dollar price
        with no GST added (each workspace&apos;s currency is on its System Console page). A plan is refused when its
        monthly AI credits would cost more than 60% of what it brings in. A new price applies to new payments and plan
        changes. Workspaces already paying keep their Razorpay price until
        they change plan. Users and WhatsApp number limits apply to every workspace on that plan (and to trials, which run
        at Growth size) right away.
      </Alert>
      <SimpleGrid cols={{ base: 1, md: 3 }} spacing="lg">
        {data.plans.map((p) => {
          const f = form[p.id];
          const free = monthsFree(f);
          const d = data.defaults[p.id];
          return (
            <Card key={p.id} padding="lg">
              <Group justify="space-between" mb="sm">
                <Text fw={700} size="lg">
                  {p.name}
                </Text>
                {changed(p.id) ? (
                  <Badge variant="light" color="caution">
                    Not saved
                  </Badge>
                ) : null}
              </Group>
              <Stack gap="sm">
                {FIELDS.map(({ key, label, prefix, hint }) => (
                  <NumberInput
                    key={key}
                    label={label}
                    description={
                      key === 'monthly' || key === 'yearly' ? `${hint}. With GST: ${rupees(withGst(f[key]))}` : hint
                    }
                    prefix={prefix}
                    thousandSeparator=","
                    min={1}
                    allowDecimal={false}
                    allowNegative={false}
                    value={f[key]}
                    onChange={(v) => setField(p.id, key, v)}
                  />
                ))}
                <Text size="xs" c="dimmed">
                  Website shows: {rupees(f.monthly)} a month, or {rupees(f.yearly)} a year
                  {free ? ` (${free} months free)` : ''} · {f.users} users · {f.whatsappNumbers} WhatsApp{' '}
                  {f.whatsappNumbers === 1 ? 'number' : 'numbers'}
                </Text>
                <Text size="xs" c="dimmed">
                  Outside India the website shows: {dollars(f.monthlyUsd)} a month, or {dollars(f.yearlyUsd)} a year
                </Text>
                <Text size="xs" c="dimmed">
                  AI credits a month: {(p.aiCredits ?? 0).toLocaleString('en-IN')} in India ·{' '}
                  {(data.plansUsd?.find((u) => u.id === p.id)?.aiCredits ?? 0).toLocaleString('en-IN')} outside India
                  (change in AI platform → Credits)
                </Text>
                <Text size="xs" c="dimmed">
                  Default: {rupees(d.monthly)} / {rupees(d.yearly)} · {dollars(d.monthlyUsd)} / {dollars(d.yearlyUsd)} ·{' '}
                  {d.users} users · {d.whatsappNumbers} numbers
                </Text>
              </Stack>
            </Card>
          );
        })}
      </SimpleGrid>
      <Group justify="flex-end">
        <Button variant="default" disabled={!dirty} onClick={() => setForm(saved)}>
          Undo changes
        </Button>
        <Button disabled={!dirty || !valid} loading={save.isPending} onClick={() => save.mutate(form)}>
          Save plans
        </Button>
      </Group>
      <ConfirmModal
        opened={confirmReset}
        onClose={() => setConfirmReset(false)}
        title="Reset plans to defaults?"
        confirmLabel="Reset"
        loading={reset.isPending}
        onConfirm={() => reset.mutate()}
      >
        <Text size="sm">Prices and limits go back to the shipped numbers on the website and for new payments.</Text>
      </ConfirmModal>
    </Stack>
  );
}
