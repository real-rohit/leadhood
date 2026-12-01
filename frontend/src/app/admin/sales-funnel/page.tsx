'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Card, Group, NumberInput, Select, SimpleGrid, Stack, Switch, Text, Title } from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { IconChartFunnel, IconInfoCircle } from '@tabler/icons-react';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { PageHeader } from '../components/ui';
import type { AdminOrgRow } from '../components/types';
import { SignupTrialCard } from './SignupTrialCard';

type SignupWatch = {
  stuckTaskEnabled: boolean;
  stuckHours: number;
  trialEndingHours: number;
  milestoneNotes: boolean;
  stepPopupHours: number;
  stepWhatsappHours: number;
  stepProductsHours: number;
  stepTrialEndHours: number;
  defaultTelecallerUserId: string | null;
  dailySummaryEnabled: boolean;
  dailySummaryHour: number;
  stepRulesFrom?: string | null;
};
type FunnelSettings = { organizationId: string | null; organizationName: string | null; signupWatch?: SignupWatch };

/** Which workspace receives Leadhood's own sales leads: website sign-ups. */
export default function SalesFunnelPage() {
  const queryClient = useQueryClient();
  const { data: settings, isLoading } = useQuery({
    queryKey: ['admin-sales-funnel'],
    queryFn: () => api.get<FunnelSettings>('/admin/sales-funnel'),
  });
  const { data: orgs } = useQuery({
    queryKey: ['admin-organizations'],
    queryFn: () => api.get<{ organizations: AdminOrgRow[] }>('/admin/organizations'),
  });
  const [orgId, setOrgId] = useState<string | null>(null);
  useEffect(() => {
    if (settings) setOrgId(settings.organizationId);
  }, [settings]);

  const save = useMutation({
    mutationFn: (organizationId: string | null) => api.put<FunnelSettings>('/admin/sales-funnel', { organizationId }),
    onSuccess: (next) => {
      queryClient.setQueryData(['admin-sales-funnel'], next);
      notifications.show({
        color: 'success',
        message: next.organizationId ? `Sales leads now go to ${next.organizationName}.` : 'Sales leads switched off.',
      });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });

  const options = (orgs?.organizations ?? []).map((o) => ({ value: o.id, label: `${o.name} (${o.slug})` }));
  const dirty = orgId !== (settings?.organizationId ?? null);

  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconChartFunnel size={22} />}
        title="Sales funnel"
        description="Leadhood's own leads: every website sign-up becomes a lead in this workspace."
      />
      <Card padding="lg">
        <Stack gap="sm">
          <Select
            label="Workspace for Leadhood sales leads"
            description="Pick Leadhood's own workspace — never a customer's. Empty = no leads are made."
            placeholder={isLoading ? 'Loading…' : 'Not set'}
            data={options}
            value={orgId}
            onChange={setOrgId}
            searchable
            clearable
          />
          <Alert color="primary" variant="light" icon={<IconInfoCircle size={16} />}>
            <Text size="sm">
              Sign-ups arrive with source Website and lead details funnelStage = signed_up (paid after the first plan
              payment, with plan and date). The landing page has no demo form any more; older demo requests keep
              funnelStage = demo_requested.
            </Text>
          </Alert>
          <Group justify="flex-end">
            <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(orgId)}>
              Save
            </Button>
          </Group>
        </Stack>
      </Card>
      <SignupTrialCard />
      {settings?.signupWatch && <SignupWatchCard saved={settings.signupWatch} salesOrgId={settings.organizationId} />}
    </Stack>
  );
}

type OrgMember = { id: string; name: string; email: string; role: string };

/** Sign-up onboarding watch: step tasks (what to say), default telecaller, milestone notes, daily summary. */
function SignupWatchCard({ saved, salesOrgId }: { saved: SignupWatch; salesOrgId: string | null }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SignupWatch>(saved);
  useEffect(() => setForm(saved), [saved]);
  const { data: members } = useQuery({
    queryKey: ['admin-org-members', salesOrgId],
    queryFn: () => api.get<OrgMember[]>(`/admin/organizations/${salesOrgId}/members`),
    enabled: Boolean(salesOrgId),
  });
  /** What the form may save (stepRulesFrom is the watch's own). */
  const editable = (f: SignupWatch): Omit<SignupWatch, 'stepRulesFrom'> => {
    const rest = { ...f };
    delete rest.stepRulesFrom;
    return rest;
  };
  const dirty = JSON.stringify(editable(form)) !== JSON.stringify(editable(saved));
  const save = useMutation({
    mutationFn: (body: SignupWatch) => api.put<FunnelSettings>('/admin/sales-funnel/signup-watch', editable(body)),
    onSuccess: (next) => {
      queryClient.setQueryData(['admin-sales-funnel'], next);
      notifications.show({ color: 'success', message: t('webSignupWatch.saved') });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', message: e.message }),
  });
  const set = <K extends keyof SignupWatch>(k: K, v: SignupWatch[K]) => setForm((f) => ({ ...f, [k]: v }));
  const hours = (k: 'stepPopupHours' | 'stepWhatsappHours' | 'stepProductsHours' | 'stepTrialEndHours', label: string, max: number) => (
    <NumberInput
      label={label}
      min={1}
      max={max}
      value={form[k]}
      onChange={(v) => set(k, Number(v) || 1)}
      disabled={!form.stuckTaskEnabled}
    />
  );
  const people = (members ?? []).map((m) => ({ value: m.id, label: `${m.name} (${m.email})` }));

  return (
    <Card padding="lg">
      <Stack gap="sm">
        <div>
          <Title order={5}>{t('webSignupWatch.title')}</Title>
          <Text size="sm" c="dimmed">
            {t('webSignupWatch.intro')}
          </Text>
        </div>
        <Switch
          label={t('webSignupWatch.taskSwitch')}
          description={t('webSignupWatch.taskSwitchHelp')}
          checked={form.stuckTaskEnabled}
          onChange={(e) => set('stuckTaskEnabled', e.currentTarget.checked)}
        />
        <Text size="sm" fw={600}>
          {t('webSignupWatch.stepsTitle')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
          {hours('stepPopupHours', t('webSignupWatch.popupHours'), 48)}
          {hours('stepWhatsappHours', t('webSignupWatch.whatsappHours'), 168)}
          {hours('stepProductsHours', t('webSignupWatch.productsHours'), 336)}
          {hours('stepTrialEndHours', t('webSignupWatch.trialEndHours'), 168)}
        </SimpleGrid>
        <Select
          label={t('webSignupWatch.telecaller')}
          description={t('webSignupWatch.telecallerHelp')}
          data={people}
          value={form.defaultTelecallerUserId}
          onChange={(v) => set('defaultTelecallerUserId', v)}
          searchable
          clearable
          disabled={!form.stuckTaskEnabled}
        />
        <Text size="sm" fw={600}>
          {t('webSignupWatch.olderTitle')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput
            label={t('webSignupWatch.stuckHours')}
            min={1}
            max={168}
            value={form.stuckHours}
            onChange={(v) => set('stuckHours', Number(v) || 1)}
            disabled={!form.stuckTaskEnabled}
          />
          <NumberInput
            label={t('webSignupWatch.trialEndingHours')}
            min={1}
            max={72}
            value={form.trialEndingHours}
            onChange={(v) => set('trialEndingHours', Number(v) || 1)}
            disabled={!form.stuckTaskEnabled}
          />
        </SimpleGrid>
        <Switch
          label={t('webSignupWatch.notesSwitch')}
          description={t('webSignupWatch.notesHelp')}
          checked={form.milestoneNotes}
          onChange={(e) => set('milestoneNotes', e.currentTarget.checked)}
        />
        <Switch
          label={t('webSignupWatch.summarySwitch')}
          description={t('webSignupWatch.summaryHelp')}
          checked={form.dailySummaryEnabled}
          onChange={(e) => set('dailySummaryEnabled', e.currentTarget.checked)}
        />
        <NumberInput
          label={t('webSignupWatch.summaryHour')}
          min={0}
          max={23}
          maw={260}
          value={form.dailySummaryHour}
          onChange={(v) => set('dailySummaryHour', Math.min(23, Math.max(0, Math.round(Number(v) || 0))))}
          disabled={!form.dailySummaryEnabled}
        />
        <Group justify="flex-end">
          <Button disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(form)}>
            {t('webSignupWatch.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
