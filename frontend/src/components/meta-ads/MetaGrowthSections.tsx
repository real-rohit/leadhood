'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Accordion,
  Alert,
  Badge,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';
import { useT } from '@/i18n/app';
import { LeadFormSettingsCard } from './LeadFormSettingsCard';
import { WhatsappCatalogCard } from './WhatsappCatalogCard';
import { MetaAudiencesCard } from './MetaAudiencesCard';

const onError = (e: Error) => notifications.show({ color: 'danger', message: e.message });
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '—');

/** Meta Ads → Meta audiences (package M2, MetaAudiencesCard), cost warnings, leads from forms, lead forms, catalog. */
export function MetaGrowthSections({ organizationId }: { organizationId: string }) {
  return (
    <>
      <MetaAudiencesCard organizationId={organizationId} />
      <CostAlertsCard organizationId={organizationId} />
      <LeadFormSettingsCard organizationId={organizationId} />
      <LeadFormsCard organizationId={organizationId} />
      <CatalogCard organizationId={organizationId} />
      <WhatsappCatalogCard />
    </>
  );
}

// ---------------------------------------------------------------- cost alerts

type CostAlerts = {
  settings: { enabled: boolean; maxCostPerLead: number | null; maxCostPerQualified: number | null; windowDays: number; minSpend: number };
  warnings: { adId: string; adName: string; spend: number; leads: number; qualified: number; costPerLead: number | null; costPerQualified: number | null; reason: string }[];
};

function CostAlertsCard({ organizationId }: { organizationId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/cost-alerts`;
  const { data } = useQuery({ queryKey: ['meta-cost-alerts', organizationId], queryFn: () => api.get<CostAlerts>(base) });
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.patch(base, patch),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['meta-cost-alerts', organizationId] }),
    onError,
  });
  const pause = useMutation({
    mutationFn: (adId: string) => api.post(`/organizations/${organizationId}/meta-ads/ads/${adId}/pause`, {}),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webSettings.metaGrowth.paused') });
      qc.invalidateQueries({ queryKey: ['meta-cost-alerts', organizationId] });
    },
    onError,
  });
  if (!data) return null;
  const s = data.settings;
  const money = (n: number | null) => (n == null ? '—' : `₹${n.toLocaleString('en-IN')}`);
  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" mb={4}>
        <Title order={4}>{t('webSettings.metaGrowth.costTitle')}</Title>
        <Switch checked={s.enabled} onChange={(e) => save.mutate({ enabled: e.currentTarget.checked })} label={t('webSettings.metaGrowth.costOn')} />
      </Group>
      <Text size="sm" c="dimmed" mb="md">{t('webSettings.metaGrowth.costHelp')}</Text>
      <Group grow align="flex-start">
        <NumberInput label={t('webSettings.metaGrowth.maxCpl')} prefix="₹" min={0} defaultValue={s.maxCostPerLead ?? undefined}
          onBlur={(e) => save.mutate({ maxCostPerLead: Number(e.currentTarget.value.replace(/[^\d]/g, '')) || null })} />
        <NumberInput label={t('webSettings.metaGrowth.maxCpq')} prefix="₹" min={0} defaultValue={s.maxCostPerQualified ?? undefined}
          onBlur={(e) => save.mutate({ maxCostPerQualified: Number(e.currentTarget.value.replace(/[^\d]/g, '')) || null })} />
        <Select label={t('webSettings.metaGrowth.window')} data={['1', '3', '7'].map((v) => ({ value: v, label: t('webSettings.metaGrowth.days', { n: v }) }))}
          value={String(s.windowDays)} onChange={(v) => v && save.mutate({ windowDays: Number(v) })} />
        <NumberInput label={t('webSettings.metaGrowth.minSpend')} prefix="₹" min={0} defaultValue={s.minSpend}
          onBlur={(e) => save.mutate({ minSpend: Number(e.currentTarget.value.replace(/[^\d]/g, '')) || 500 })} />
      </Group>
      <Text size="sm" fw={500} mt="md" mb={4}>{t('webSettings.metaGrowth.overNow', { n: data.warnings.length })}</Text>
      {data.warnings.length === 0 ? (
        <Text size="sm" c="dimmed">{s.maxCostPerLead || s.maxCostPerQualified ? t('webSettings.metaGrowth.noneOver') : t('webSettings.metaGrowth.setLimit')}</Text>
      ) : (
        <Table withTableBorder>
          <Table.Tbody>
            {data.warnings.map((w) => (
              <Table.Tr key={w.adId}>
                <Table.Td>
                  <Text size="sm" fw={500}>{w.adName}</Text>
                  <Text size="xs" c="dimmed">
                    {t('webSettings.metaGrowth.warnLine', { spend: money(w.spend), leads: w.leads, cpl: money(w.costPerLead), cpq: money(w.costPerQualified) })}
                  </Text>
                </Table.Td>
                <Table.Td w={120}>
                  <Button size="xs" color="danger" variant="light" loading={pause.isPending && pause.variables === w.adId}
                    onClick={() => void askConfirm(t('webSettings.metaGrowth.pauseConfirm', { name: w.adName })).then((ok) => ok && pause.mutate(w.adId))}>
                    {t('webSettings.metaGrowth.pause')}
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Paper>
  );
}

// ---------------------------------------------------------------- lead forms

type FormsView = {
  fields: { key: string; label: string }[];
  forms: {
    formId: string;
    name: string;
    leads: number;
    matched: number;
    lastAt: string | null;
    questions: {
      question: string;
      label: string;
      field: string | null;
      autoField: string | null;
      savedAs: string | null;
      answers: { value: string; count: number; label: string | null; savedAs: string }[];
      moreAnswers: number;
    }[];
  }[];
};

function LeadFormsCard({ organizationId }: { organizationId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/lead-forms`;
  const { data } = useQuery({ queryKey: ['meta-lead-forms', organizationId], queryFn: () => api.get<FormsView>(base) });
  const [draft, setDraft] = useState<Record<string, Record<string, { field?: string; answers?: Record<string, string> }>>>({});
  useEffect(() => setDraft({}), [data]);
  const save = useMutation({
    mutationFn: (formId: string) => {
      const form = data!.forms.find((f) => f.formId === formId)!;
      const mapping: Record<string, { field?: string; answers?: Record<string, string> }> = {};
      for (const q of form.questions) {
        const d = draft[formId]?.[q.question];
        const field = d?.field ?? q.field ?? undefined;
        const answers = { ...Object.fromEntries(q.answers.filter((a) => a.label).map((a) => [a.value, a.label!])), ...(d?.answers ?? {}) };
        mapping[q.question] = { ...(field ? { field } : {}), ...(Object.keys(answers).length ? { answers } : {}) };
      }
      return api.patch<FormsView>(`${base}/${formId}`, { mapping });
    },
    onSuccess: (v) => {
      qc.setQueryData(['meta-lead-forms', organizationId], v);
      notifications.show({ color: 'success', message: t('webSettings.metaGrowth.formSaved') });
    },
    onError,
  });
  if (!data || !data.forms.length) return null;
  const fieldOptions = [
    { value: '', label: t('webSettings.metaGrowth.fieldAuto') },
    ...data.fields.map((f) => ({ value: f.key, label: f.label })),
    { value: 'ignore', label: t('webSettings.metaGrowth.fieldIgnore') },
  ];
  const labelOf = (key: string | null) => data.fields.find((f) => f.key === key)?.label ?? t('webSettings.metaGrowth.notSaved');
  const setQ = (formId: string, q: string, patch: { field?: string; answer?: [string, string] }) =>
    setDraft((d) => {
      const cur = d[formId]?.[q] ?? {};
      const next = {
        ...cur,
        ...(patch.field !== undefined ? { field: patch.field } : {}),
        ...(patch.answer ? { answers: { ...(cur.answers ?? {}), [patch.answer[0]]: patch.answer[1] } } : {}),
      };
      return { ...d, [formId]: { ...(d[formId] ?? {}), [q]: next } };
    });
  return (
    <Paper withBorder p="lg" radius="md">
      <Title order={4} mb={4}>{t('webSettings.metaGrowth.formsTitle')}</Title>
      <Text size="sm" c="dimmed" mb="md">{t('webSettings.metaGrowth.formsHelp')}</Text>
      <Accordion variant="separated">
        {data.forms.map((f) => (
          <Accordion.Item key={f.formId} value={f.formId}>
            <Accordion.Control>
              <Group gap="xs">
                <Text fw={500}>{f.name}</Text>
                <Badge variant="light">{t('webSettings.metaGrowth.formLeads', { n: f.leads, matched: f.matched })}</Badge>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <Stack gap="md">
                {f.questions.map((q) => {
                  const d = draft[f.formId]?.[q.question];
                  const field = d?.field ?? q.field ?? '';
                  return (
                    <div key={q.question}>
                      <Group justify="space-between" align="flex-end" wrap="wrap">
                        <div style={{ flex: 1, minWidth: 220 }}>
                          <Text size="sm" fw={500}>{q.label}</Text>
                          <Text size="xs" c="dimmed">
                            {t('webSettings.metaGrowth.savedTo', { field: labelOf(field === 'ignore' ? null : field || q.autoField) })}
                          </Text>
                        </div>
                        <Select data={fieldOptions} value={field} onChange={(v) => setQ(f.formId, q.question, { field: v ?? '' })} w={220} allowDeselect={false} />
                      </Group>
                      {field !== 'ignore' && q.answers.length > 0 && q.answers.length <= 12 && (
                        <Table mt={6} withRowBorders={false}>
                          <Table.Tbody>
                            {q.answers.map((a) => (
                              <Table.Tr key={a.value}>
                                <Table.Td><Text size="xs" c="dimmed">{a.value} ({a.count})</Text></Table.Td>
                                <Table.Td>
                                  <TextInput size="xs" placeholder={a.savedAs} defaultValue={a.label ?? ''}
                                    onChange={(e) => setQ(f.formId, q.question, { answer: [a.value, e.currentTarget.value] })} />
                                </Table.Td>
                              </Table.Tr>
                            ))}
                          </Table.Tbody>
                        </Table>
                      )}
                    </div>
                  );
                })}
                <Group justify="flex-end">
                  <Button loading={save.isPending} onClick={() => save.mutate(f.formId)}>{t('app.save')}</Button>
                </Group>
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </Paper>
  );
}

// ---------------------------------------------------------------- catalog

type CatalogView = {
  connected: boolean;
  products?: number;
  state: {
    enabled: boolean;
    catalogId: string | null;
    lastSyncAt: string | null;
    lastError: string | null;
    synced: number;
    skipped: number;
    outOfStock?: number;
    currencies?: string[];
    sets?: Record<string, { id: string; name: string; products: number }>;
    setsError?: string | null;
  };
};

function CatalogCard({ organizationId }: { organizationId: string }) {
  const { t } = useT();
  const qc = useQueryClient();
  const base = `/organizations/${organizationId}/meta-ads/catalog`;
  const { data } = useQuery({ queryKey: ['meta-catalog', organizationId], queryFn: () => api.get<CatalogView>(base) });
  const set = (v: CatalogView) => qc.setQueryData(['meta-catalog', organizationId], v);
  // The WhatsApp catalog card reads the catalog id too: refresh it once a sync or switch made one.
  const done = (v: CatalogView) => {
    set(v);
    void qc.invalidateQueries({ queryKey: ['whatsapp-commerce'] });
  };
  const toggle = useMutation({ mutationFn: (enabled: boolean) => api.patch<CatalogView>(base, { enabled }), onSuccess: done, onError });
  const sync = useMutation({ mutationFn: () => api.post<CatalogView>(`${base}/sync`, {}), onSuccess: done, onError });
  if (!data?.connected) return null;
  const s = data.state;
  return (
    <Paper withBorder p="lg" radius="md">
      <Group justify="space-between" mb={4}>
        <Title order={4}>{t('webSettings.metaGrowth.catalogTitle')}</Title>
        <Switch checked={s.enabled} disabled={toggle.isPending} onChange={(e) => toggle.mutate(e.currentTarget.checked)} label={t('webSettings.metaGrowth.catalogOn')} />
      </Group>
      <Text size="sm" c="dimmed" mb="sm">{t('webSettings.metaGrowth.catalogHelp')}</Text>
      {s.lastError && <Alert color="danger" mb="sm">{s.lastError}</Alert>}
      <Text size="sm">
        {t('webSettings.metaGrowth.catalogCounts', { synced: s.synced, skipped: s.skipped, total: data.products ?? 0 })}
      </Text>
      {s.catalogId && (
        <Text size="sm">
          {t('webCommerce.settings.catalogExtra', {
            sets: Object.values(s.sets ?? {}).filter((x) => x.products > 0).length,
            outOfStock: s.outOfStock ?? 0,
            currencies: (s.currencies ?? []).join(', ') || '—',
          })}
        </Text>
      )}
      {s.setsError && <Alert color="warning" my="xs">{s.setsError}</Alert>}
      <Text size="xs" c="dimmed" mb="sm">{t('webSettings.metaGrowth.lastSync', { when: when(s.lastSyncAt) })}</Text>
      <Button variant="light" loading={sync.isPending} onClick={() => sync.mutate()}>{t('webSettings.metaGrowth.syncNow')}</Button>
    </Paper>
  );
}
