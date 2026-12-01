'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Loader,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconHeartbeat, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useMcpHintsTab } from '@/components/mcp-hints/currentTab';
import { useAuthStore } from '@/store/auth.store';
import { readableApiErrorMessage } from '@/utils/api';
import {
  DQ_KEYS,
  DataQualityService,
  type DqCheck,
  type DqItem,
  type DqKind,
  type DqLeadCard,
  type DqProposal,
  type DqResolveResult,
  type DqRows,
  type DqSettings,
} from '@/services/data-quality.service';
import classes from './data-health.module.css';

const PAGE = 50;
const CHECK_ORDER: DqCheck[] = [
  'duplicate_phone',
  'likely_duplicate_name_city',
  'no_phone',
  'city_not_normalised',
  'source_not_normalised',
  'sale_unlinked',
  'sale_no_value',
  'stage_without_activity',
  'form_entry_deleted_lead',
  'name_not_a_name',
];

function useNotifyError() {
  const { t } = useT();
  return (err: unknown) =>
    notifications.show({ color: 'red', title: t('webDataHealth.error.title'), message: readableApiErrorMessage(err) });
}

function LeadLink({ lead }: { lead: DqLeadCard }) {
  return (
    <Anchor component={Link} href={`/dashboard/leads/${lead.id}`} size="sm" fw={500}>
      {lead.name}
    </Anchor>
  );
}

/** Rows of one check with the fix each offers. */
function CheckRows({ check, mergeReason }: { check: DqCheck; mergeReason: string | null }) {
  const { t } = useT();
  const qc = useQueryClient();
  const onError = useNotifyError();
  const [offset, setOffset] = useState(0);
  const rowsQ = useQuery({ queryKey: DQ_KEYS.rows(check, offset), queryFn: () => DataQualityService.rows(check, offset, PAGE), retry: false });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['data-quality'] });
  };
  const logActivity = useMutation({ mutationFn: (leadId: string) => DataQualityService.logActivity(leadId), onSuccess: refresh, onError });
  const relink = useMutation({ mutationFn: (id: string) => DataQualityService.relink(id), onSuccess: refresh, onError });
  const normalise = useMutation({
    mutationFn: (ids: string[]) => DataQualityService.resolve(check === 'city_not_normalised' ? 'city' : 'lead_source', true, ids),
    onSuccess: (r: DqResolveResult) => {
      notifications.show({ color: 'green', message: t('webDataHealth.lists.resolved', { n: r.counts.said + r.counts.inferred + r.counts.model + r.counts.derived }) });
      refresh();
    },
    onError,
  });

  if (rowsQ.isLoading) return <Loader size="sm" />;
  if (rowsQ.isError) return <Alert color="red">{readableApiErrorMessage(rowsQ.error)}</Alert>;
  const data = rowsQ.data as DqRows;
  if (!data.rows.length) return <Text size="sm" c="dimmed">{t('webDataHealth.rows.empty')}</Text>;

  const mergeButton = (
    <Tooltip label={mergeReason ?? ''} disabled={!!data.mergeAvailable} multiline w={280}>
      <span>
        <Button size="xs" variant="light" disabled={!data.mergeAvailable}>
          {t('webDataHealth.fix.merge')}
        </Button>
      </span>
    </Tooltip>
  );

  let body: React.ReactNode;
  if (check === 'duplicate_phone' || check === 'likely_duplicate_name_city') {
    body = (
      <Table verticalSpacing="xs" className={classes.table}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{check === 'duplicate_phone' ? t('webDataHealth.col.phoneKey') : t('webDataHealth.col.name')}</Table.Th>
            <Table.Th>{t('webDataHealth.col.leads')}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.rows.map((g: { groupKey: string; leads: DqLeadCard[] }) => (
            <Table.Tr key={g.groupKey}>
              <Table.Td className={classes.mono}>{g.groupKey}</Table.Td>
              <Table.Td>
                <Stack gap={2}>
                  {g.leads.map((l) => (
                    <Group key={l.id} gap={6} wrap="nowrap">
                      <LeadLink lead={l} />
                      <Text size="xs" c="dimmed">
                        {[l.stageName, l.city, l.ownerName].filter(Boolean).join(' · ')}
                      </Text>
                    </Group>
                  ))}
                </Stack>
              </Table.Td>
              <Table.Td ta="right">{mergeButton}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    );
  } else if (check === 'sale_unlinked' || check === 'sale_no_value') {
    body = (
      <Table verticalSpacing="xs" className={classes.table}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webDataHealth.col.date')}</Table.Th>
            <Table.Th>{t('webDataHealth.col.customer')}</Table.Th>
            <Table.Th>{t('webDataHealth.col.value')}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.rows.map((s: { saleId: string; saleDate: string; customerName: string | null; customerPhone: string | null; value: string | null; currency: string }) => (
            <Table.Tr key={s.saleId}>
              <Table.Td>{String(s.saleDate).slice(0, 10)}</Table.Td>
              <Table.Td>{s.customerName || s.customerPhone || '—'}</Table.Td>
              <Table.Td>{s.value ? `${s.value} ${s.currency}` : t('webDataHealth.rows.noValue')}</Table.Td>
              <Table.Td ta="right">
                <Button size="xs" variant="light" component={Link} href={`/dashboard/sales?open=${s.saleId}`}>
                  {check === 'sale_unlinked' ? t('webDataHealth.fix.link') : t('webDataHealth.fix.open')}
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    );
  } else if (check === 'form_entry_deleted_lead') {
    body = (
      <Table verticalSpacing="xs" className={classes.table}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webDataHealth.col.form')}</Table.Th>
            <Table.Th>{t('webDataHealth.col.deletedLead')}</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {data.rows.map((f: { submissionId: string; formName: string | null; deletedLeadName: string | null; liveLeadId: string | null }) => (
            <Table.Tr key={f.submissionId}>
              <Table.Td>{f.formName || '—'}</Table.Td>
              <Table.Td>{f.deletedLeadName || '—'}</Table.Td>
              <Table.Td ta="right">
                <Tooltip label={t('webDataHealth.fix.relinkNone')} disabled={!!f.liveLeadId}>
                  <span>
                    <Button size="xs" variant="light" disabled={!f.liveLeadId} loading={relink.isPending && relink.variables === f.submissionId} onClick={() => relink.mutate(f.submissionId)}>
                      {t('webDataHealth.fix.relink')}
                    </Button>
                  </span>
                </Tooltip>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    );
  } else {
    const leads = data.rows as DqLeadCard[];
    body = (
      <>
        {(check === 'city_not_normalised' || check === 'source_not_normalised') && (
          <Group justify="flex-end" mb="xs">
            <Button size="xs" variant="light" loading={normalise.isPending} onClick={() => normalise.mutate(leads.map((l) => l.id))}>
              {t('webDataHealth.fix.normaliseShown')}
            </Button>
          </Group>
        )}
        <Table verticalSpacing="xs" className={classes.table}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webDataHealth.col.lead')}</Table.Th>
              <Table.Th>{check === 'stage_without_activity' ? t('webDataHealth.col.stage') : check === 'no_phone' ? t('webDataHealth.col.source') : t('webDataHealth.col.typed')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {leads.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>
                  <LeadLink lead={l} />
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{check === 'stage_without_activity' ? l.stageName : check === 'no_phone' ? l.source : l.rawValue || '—'}</Text>
                </Table.Td>
                <Table.Td ta="right">
                  {check === 'stage_without_activity' ? (
                    <Button size="xs" variant="light" loading={logActivity.isPending && logActivity.variables === l.id} onClick={() => logActivity.mutate(l.id)}>
                      {t('webDataHealth.fix.logActivity')}
                    </Button>
                  ) : (
                    <Button size="xs" variant="subtle" component={Link} href={`/dashboard/leads/${l.id}`}>
                      {t('webDataHealth.fix.open')}
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </>
    );
  }
  return (
    <Stack gap="xs">
      <ScrollArea type="auto">{body}</ScrollArea>
      <Group justify="space-between">
        <Button size="xs" variant="default" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
          {t('webDataHealth.prev')}
        </Button>
        <Button size="xs" variant="default" disabled={data.rows.length < PAGE} onClick={() => setOffset(offset + PAGE)}>
          {t('webDataHealth.next')}
        </Button>
      </Group>
    </Stack>
  );
}

function ChecksTab() {
  const { t } = useT();
  const [open, setOpen] = useState<DqCheck | null>(null);
  const summaryQ = useQuery({ queryKey: DQ_KEYS.summary, queryFn: () => DataQualityService.summary(), retry: false });
  if (summaryQ.isLoading) return <Loader />;
  if (summaryQ.isError)
    return (
      <Alert color="red" title={t('webDataHealth.error.title')}>
        {readableApiErrorMessage(summaryQ.error)}
        <Button size="xs" variant="light" mt="sm" onClick={() => void summaryQ.refetch()}>
          {t('webDataHealth.retry')}
        </Button>
      </Alert>
    );
  const s = summaryQ.data!;
  const byCheck = new Map(s.checks.map((c) => [c.check, c]));
  const mergeReason = s.mergeAvailable ? null : t('webDataHealth.merge.needsS2');
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('webDataHealth.summary.total', { n: s.totalLeads.toLocaleString() })}
      </Text>
      <div className={classes.list}>
        {CHECK_ORDER.map((check) => {
          const c = byCheck.get(check);
          const n = c?.rows ?? 0;
          const isOpen = open === check;
          return (
            <div key={check} className={classes.row}>
              <button type="button" className={classes.rowHead} onClick={() => setOpen(isOpen ? null : check)} aria-expanded={isOpen}>
                <Stack gap={0} style={{ minWidth: 0 }}>
                  <Text size="sm" fw={600}>
                    {t(`webDataHealth.check.${check}`)}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {t(`webDataHealth.checkHelp.${check}`)}
                  </Text>
                </Stack>
                <Group gap="xs" wrap="nowrap">
                  {n < 0 ? (
                    <Badge color="red" variant="light">
                      {t('webDataHealth.summary.failed')}
                    </Badge>
                  ) : n === 0 ? (
                    <Badge color="green" variant="light" leftSection={<IconCheck size={12} />}>
                      {t('webDataHealth.summary.clean')}
                    </Badge>
                  ) : (
                    <Badge color="yellow" variant="light">
                      {n.toLocaleString()}
                    </Badge>
                  )}
                </Group>
              </button>
              {isOpen && n !== 0 && (
                <div className={classes.rowBody}>
                  <CheckRows check={check} mergeReason={mergeReason} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!s.mergeAvailable && (
        <Text size="xs" c="dimmed">
          {t('webDataHealth.merge.needsS2')}
        </Text>
      )}
    </Stack>
  );
}

function ListsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const onError = useNotifyError();
  const [kind, setKind] = useState<DqKind>('city');
  const [label, setLabel] = useState('');
  const [preview, setPreview] = useState<DqResolveResult | null>(null);
  const listQ = useQuery({ queryKey: DQ_KEYS.list(kind), queryFn: () => DataQualityService.list(kind), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['data-quality'] });
  const status = useMutation({ mutationFn: (p: { key: string; status: 'active' | 'retired' }) => DataQualityService.setItemStatus(kind, p.key, p.status), onSuccess: refresh, onError });
  const add = useMutation({
    mutationFn: () => DataQualityService.saveItem(kind, { label: label.trim() }),
    onSuccess: () => {
      setLabel('');
      refresh();
    },
    onError,
  });
  const propose = useMutation({
    mutationFn: () => DataQualityService.propose(kind, true),
    onSuccess: (r) => {
      notifications.show({ message: t('webDataHealth.lists.proposedDone', { n: r.proposed.length }) });
      refresh();
    },
    onError,
  });
  const dry = useMutation({ mutationFn: () => DataQualityService.resolve(kind, false), onSuccess: (r) => setPreview(r), onError });
  const apply = useMutation({
    mutationFn: () => DataQualityService.resolve(kind, true),
    onSuccess: (r) => {
      setPreview(null);
      notifications.show({ color: 'green', message: t('webDataHealth.lists.resolved', { n: r.counts.said + r.counts.inferred + r.counts.model + r.counts.derived }) });
      refresh();
    },
    onError,
  });

  const items = (listQ.data ?? []) as DqItem[];
  const proposed = items.filter((i) => i.status === 'proposed');
  const active = items.filter((i) => i.status !== 'proposed');
  return (
    <Stack gap="md">
      <SegmentedControl
        value={kind}
        onChange={(v) => {
          setKind(v as DqKind);
          setPreview(null);
        }}
        data={[
          { value: 'city', label: t('webDataHealth.kind.city') },
          { value: 'customer_type', label: t('webDataHealth.kind.customer_type') },
          { value: 'lead_source', label: t('webDataHealth.kind.lead_source') },
        ]}
      />
      <Text size="sm" c="dimmed">
        {t('webDataHealth.lists.help')}
      </Text>
      <Group gap="xs" wrap="wrap">
        <Button size="xs" variant="default" loading={dry.isPending} onClick={() => dry.mutate()}>
          {t('webDataHealth.lists.dryRun')}
        </Button>
        {kind !== 'lead_source' && (
          <Button size="xs" variant="default" loading={propose.isPending} onClick={() => propose.mutate()}>
            {t('webDataHealth.lists.propose')}
          </Button>
        )}
      </Group>
      {preview && (
        <Alert color="blue" title={t('webDataHealth.lists.previewTitle')}>
          <Text size="sm">
            {t('webDataHealth.lists.preview', {
              said: preview.counts.said,
              inferred: preview.counts.inferred + preview.counts.derived,
              left: preview.counts.withText - preview.counts.said - preview.counts.inferred,
              kept: preview.counts.kept,
            })}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            {t('webDataHealth.lists.applyNote')}
          </Text>
          <Button size="xs" mt="sm" loading={apply.isPending} onClick={() => apply.mutate()}>
            {t('webDataHealth.lists.apply')}
          </Button>
        </Alert>
      )}
      {listQ.isLoading && <Loader size="sm" />}
      {listQ.isError && <Alert color="red">{readableApiErrorMessage(listQ.error)}</Alert>}
      {proposed.length > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t('webDataHealth.lists.waiting', { n: proposed.length })}
          </Text>
          <div className={classes.list}>
            {proposed.slice(0, 100).map((i) => (
              <Group key={i.key} justify="space-between" className={classes.itemRow} wrap="nowrap">
                <Stack gap={0} style={{ minWidth: 0 }}>
                  <Text size="sm">{i.label}</Text>
                  <Text size="xs" c="dimmed" truncate>
                    {[i.region, i.country, i.aliases.slice(0, 4).join(', ')].filter(Boolean).join(' · ')}
                  </Text>
                </Stack>
                <Group gap={4} wrap="nowrap">
                  <Button size="xs" variant="light" leftSection={<IconCheck size={14} />} onClick={() => status.mutate({ key: i.key, status: 'active' })}>
                    {t('webDataHealth.lists.accept')}
                  </Button>
                  <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} onClick={() => status.mutate({ key: i.key, status: 'retired' })}>
                    {t('webDataHealth.lists.retire')}
                  </Button>
                </Group>
              </Group>
            ))}
          </div>
        </Stack>
      )}
      <Group gap="xs" align="flex-end">
        <TextInput size="xs" label={t('webDataHealth.lists.addLabel')} value={label} onChange={(e) => setLabel(e.currentTarget.value)} style={{ flex: 1, maxWidth: 320 }} />
        <Button size="xs" disabled={!label.trim()} loading={add.isPending} onClick={() => add.mutate()}>
          {t('webDataHealth.lists.add')}
        </Button>
      </Group>
      {!listQ.isLoading && active.length === 0 && <Text size="sm" c="dimmed">{t('webDataHealth.lists.empty')}</Text>}
      {active.length > 0 && (
        <ScrollArea type="auto">
          <Table verticalSpacing={6} className={classes.table}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webDataHealth.col.item')}</Table.Th>
                <Table.Th>{t('webDataHealth.col.variants')}</Table.Th>
                <Table.Th ta="right">{t('webDataHealth.col.leads')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {active.map((i) => (
                <Table.Tr key={i.key} className={i.status === 'retired' ? classes.retired : undefined}>
                  <Table.Td>
                    <Text size="sm">{i.isOther ? t('webDataHealth.lists.other') : i.label}</Text>
                    {(i.region || i.country) && (
                      <Text size="xs" c="dimmed">
                        {[i.region, i.country].filter(Boolean).join(', ')}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed" lineClamp={2}>
                      {i.aliases.join(', ')}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">{i.leadCount ?? 0}</Table.Td>
                  <Table.Td ta="right">
                    {!i.isOther && (
                      <Button size="xs" variant="subtle" color="gray" onClick={() => status.mutate({ key: i.key, status: i.status === 'retired' ? 'active' : 'retired' })}>
                        {i.status === 'retired' ? t('webDataHealth.lists.restore') : t('webDataHealth.lists.retire')}
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}
    </Stack>
  );
}

function ProposalsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const onError = useNotifyError();
  const [status, setStatus] = useState('pending');
  const [dryResult, setDryResult] = useState<Record<string, number> | null>(null);
  const q = useQuery({ queryKey: DQ_KEYS.proposals(status), queryFn: () => DataQualityService.proposals(status), retry: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['data-quality'] });
  const confirm = useMutation({ mutationFn: (id: string) => DataQualityService.confirm(id), onSuccess: refresh, onError });
  const reject = useMutation({ mutationFn: (id: string) => DataQualityService.reject(id), onSuccess: refresh, onError });
  const dry = useMutation({ mutationFn: () => DataQualityService.runStructuring(false), onSuccess: (r) => setDryResult(r.counts), onError });

  const rows = (q.data?.rows ?? []) as DqProposal[];
  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        {t('webDataHealth.proposals.help')}
      </Text>
      <Group justify="space-between" wrap="wrap">
        <SegmentedControl
          size="xs"
          value={status}
          onChange={setStatus}
          data={[
            { value: 'pending', label: t('webDataHealth.proposals.pending') },
            { value: 'confirmed', label: t('webDataHealth.proposals.confirmed') },
            { value: 'rejected', label: t('webDataHealth.proposals.rejected') },
          ]}
        />
        <Button size="xs" variant="default" loading={dry.isPending} onClick={() => dry.mutate()}>
          {t('webDataHealth.proposals.check')}
        </Button>
      </Group>
      {dryResult && (
        <Alert color="blue">
          {t('webDataHealth.proposals.checkResult', { texts: dryResult.texts ?? 0, candidates: dryResult.candidates ?? 0 })}
        </Alert>
      )}
      {q.isLoading && <Loader size="sm" />}
      {q.isError && <Alert color="red">{readableApiErrorMessage(q.error)}</Alert>}
      {!q.isLoading && !q.isError && rows.length === 0 && <Text size="sm" c="dimmed">{t('webDataHealth.proposals.empty')}</Text>}
      <div className={rows.length ? classes.list : undefined}>
        {rows.map((p) => (
          <div key={p.id} className={classes.itemRow}>
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              <Stack gap={2} style={{ minWidth: 0 }}>
                <Group gap={6}>
                  <Badge size="sm" variant="light">
                    {t(`webDataHealth.kindOf.${p.kind}`)}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    {t(`webDataHealth.source.${p.sourceType}`)} · {new Date(p.createdAt).toLocaleDateString()}
                  </Text>
                </Group>
                <Text size="sm">{p.summary}</Text>
                {p.evidence && (
                  <Text size="xs" c="dimmed" fs="italic">
                    “{p.evidence}”
                  </Text>
                )}
                <Text size="xs" c="dimmed">
                  {p.leadId ? (
                    <Anchor component={Link} href={`/dashboard/leads/${p.leadId}`} size="xs">
                      {p.leadName || p.customerName}
                    </Anchor>
                  ) : (
                    t('webDataHealth.proposals.noLead')
                  )}
                  {p.payload.amount ? ` · ${p.payload.amount} ${p.payload.currency ?? ''}` : ''}
                </Text>
              </Stack>
              {status === 'pending' && (
                <Group gap={4} wrap="nowrap">
                  <Tooltip label={t('webDataHealth.proposals.needsLead')} disabled={!!p.leadId || p.kind === 'sale'}>
                    <span>
                      <Button size="xs" disabled={!p.leadId && p.kind !== 'sale'} loading={confirm.isPending && confirm.variables === p.id} onClick={() => confirm.mutate(p.id)}>
                        {t('webDataHealth.proposals.confirm')}
                      </Button>
                    </span>
                  </Tooltip>
                  <Button size="xs" variant="subtle" color="gray" loading={reject.isPending && reject.variables === p.id} onClick={() => reject.mutate(p.id)}>
                    {t('webDataHealth.proposals.reject')}
                  </Button>
                </Group>
              )}
            </Group>
          </div>
        ))}
      </div>
    </Stack>
  );
}

function SettingsTab() {
  const { t } = useT();
  const qc = useQueryClient();
  const onError = useNotifyError();
  const q = useQuery({ queryKey: DQ_KEYS.settings, queryFn: () => DataQualityService.settings(), retry: false });
  const save = useMutation({
    mutationFn: (patch: Parameters<typeof DataQualityService.updateSettings>[0]) => DataQualityService.updateSettings(patch),
    onSuccess: (s) => qc.setQueryData(DQ_KEYS.settings, s),
    onError,
  });
  if (q.isLoading) return <Loader size="sm" />;
  if (q.isError) return <Alert color="red">{readableApiErrorMessage(q.error)}</Alert>;
  const s = q.data as DqSettings;
  const src = (k: keyof DqSettings['structuringSources'], label: string) => (
    <Switch size="sm" label={label} checked={s.structuringSources[k]} onChange={(e) => save.mutate({ structuringSources: { [k]: e.currentTarget.checked } })} />
  );
  return (
    <Stack gap="lg" maw={560}>
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t('webDataHealth.settings.jobTitle')}
        </Text>
        <Switch label={t('webDataHealth.settings.job')} description={t('webDataHealth.settings.jobHelp')} checked={s.structuringJob} onChange={(e) => save.mutate({ structuringJob: e.currentTarget.checked })} />
        <Group gap="md">
          <NumberInput
            size="xs"
            w={160}
            label={t('webDataHealth.settings.lookback')}
            min={1}
            max={30}
            value={s.structuringLookbackDays}
            onBlur={(e) => {
              const n = Number(e.currentTarget.value);
              if (Number.isInteger(n) && n !== s.structuringLookbackDays) save.mutate({ structuringLookbackDays: n });
            }}
          />
          <NumberInput
            size="xs"
            w={160}
            label={t('webDataHealth.settings.maxItems')}
            min={10}
            max={2000}
            step={50}
            value={s.structuringMaxItems}
            onBlur={(e) => {
              const n = Number(e.currentTarget.value);
              if (Number.isInteger(n) && n !== s.structuringMaxItems) save.mutate({ structuringMaxItems: n });
            }}
          />
        </Group>
        <Text size="xs" c="dimmed">
          {t('webDataHealth.settings.sources')}
        </Text>
        {src('leadNotes', t('webDataHealth.source.lead_note'))}
        {src('callSummaries', t('webDataHealth.source.call_summary'))}
        {src('groupMessages', t('webDataHealth.source.group_message'))}
        {src('voiceNotes', t('webDataHealth.source.voice_note'))}
        {src('photos', t('webDataHealth.settings.photos'))}
      </Stack>
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t('webDataHealth.settings.listsTitle')}
        </Text>
        <Switch label={t('webDataHealth.settings.useModel')} description={t('webDataHealth.settings.useModelHelp')} checked={s.resolverUseModel} onChange={(e) => save.mutate({ resolverUseModel: e.currentTarget.checked })} />
        <Switch label={t('webDataHealth.settings.nightly')} description={t('webDataHealth.settings.nightlyHelp')} checked={s.resolverNightly} onChange={(e) => save.mutate({ resolverNightly: e.currentTarget.checked })} />
      </Stack>
    </Stack>
  );
}

/** Data health (S4): what is wrong with the org's data, and the fix for each row. Owner / admin. */
export default function DataHealthPage() {
  const { t } = useT();
  const role = useAuthStore((s) => s.userProfile?.role);
  const isSuperAdmin = useAuthStore((s) => !!s.userProfile?.isSuperAdmin);
  const canAdmin = isSuperAdmin || role === 'owner' || role === 'admin';
  const [tab, setTab] = useState<string | null>('checks');
  useMcpHintsTab(tab);

  return (
    <Stack gap="md" p={{ base: 'sm', sm: 'md' }} className={classes.page}>
      <Stack gap={2}>
        <Group gap="sm">
          <IconHeartbeat size={22} />
          <Title order={3}>{t('webDataHealth.title')}</Title>
        </Group>
        <Text size="sm" c="dimmed">
          {t('webDataHealth.subtitle')}
        </Text>
      </Stack>
      {!canAdmin ? (
        <Alert color="gray">{t('webDataHealth.noAccess')}</Alert>
      ) : (
        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List>
            <Tabs.Tab value="checks">{t('webDataHealth.tab.checks')}</Tabs.Tab>
            <Tabs.Tab value="lists">{t('webDataHealth.tab.lists')}</Tabs.Tab>
            <Tabs.Tab value="proposals">{t('webDataHealth.tab.proposals')}</Tabs.Tab>
            <Tabs.Tab value="settings">{t('webDataHealth.tab.settings')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="checks" pt="md">
            <ChecksTab />
          </Tabs.Panel>
          <Tabs.Panel value="lists" pt="md">
            <ListsTab />
          </Tabs.Panel>
          <Tabs.Panel value="proposals" pt="md">
            <ProposalsTab />
          </Tabs.Panel>
          <Tabs.Panel value="settings" pt="md">
            <SettingsTab />
          </Tabs.Panel>
        </Tabs>
      )}
    </Stack>
  );
}
