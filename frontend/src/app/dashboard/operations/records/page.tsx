'use client';

import { askConfirm } from '@/components/common/ConfirmHost';
import { ActionButtonsBar } from '@/components/action-buttons/ActionButtonsBar';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  Badge,
  Button,
  Card,
  Drawer,
  Group,
  Loader,
  NumberInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { IconCheck, IconSearch, IconX } from '@tabler/icons-react';
import { OpsPageTitle } from '@/components/operations/opsNav';
import { OpsFormsService } from '@/services/operations.service';
import {
  TaskEngineAdmin,
  type RecordPage,
  type RecordsRow,
} from '@/services/task-engine.service';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';

/** The form fill page, with this record's link question filled in (and locked). */
const fillHref = (formId: string, prefill?: Record<string, string>) =>
  `/dashboard/operations/forms/${formId}?mode=fill${
    prefill
      ? `&prefill=${encodeURIComponent(JSON.stringify(prefill))}&locked=${encodeURIComponent(Object.keys(prefill).join(','))}`
      : ''
  }`;

const PAGE = 50;
const STATUSES = ['running', 'done', 'stopped', 'all'] as const;

function show(v: unknown, na: string): string {
  if (v === null || v === undefined || v === '') return na;
  if (typeof v === 'object' && !Array.isArray(v)) {
    const rec = v as { value?: unknown; label?: unknown };
    if (rec.value != null && rec.value !== '') return String(rec.value);
    if (rec.label != null && rec.label !== '') return String(rec.label);
    return na;
  }
  if (Array.isArray(v)) return v.length ? `${v.length} ✓` : na;
  return typeof v === 'number' ? v.toLocaleString('en-IN') : String(v);
}

const when = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';

function RecordsPageInner() {
  const { t } = useT();
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const chainId = params.get('chain');
  const openId = params.get('record');
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('running');
  const [stepKey, setStepKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(timer);
  }, [q]);

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace(`?${next.toString()}`);
  };

  const { data: chains, isLoading: chainsLoading } = useQuery({
    queryKey: ['task-engine-templates'],
    queryFn: () => TaskEngineAdmin.templates(),
    retry: false,
  });
  const fms = (chains ?? []).filter((c) => c.kind === 'fms');
  const chain = fms.find((c) => c.id === chainId) ?? fms[0];

  const { data: board, isFetching } = useQuery({
    queryKey: ['records-board', chain?.id, search, status, stepKey, limit],
    queryFn: () =>
      TaskEngineAdmin.records(chain!.id, {
        q: search,
        status,
        stepKey: stepKey ?? undefined,
        limit,
      }),
    enabled: !!chain,
    placeholderData: keepPreviousData,
  });
  const na = t('webRecords.notAvailable');
  const role = useAuthStore((st) => st.userProfile?.role);
  const isManager = ['owner', 'admin', 'manager'].includes(String(role ?? ''));

  return (
    <Stack gap="md">
      <OpsPageTitle>{t('webRecords.title')}</OpsPageTitle>
      <Text size="sm" c="dimmed">
        {t('webRecords.intro')}
      </Text>
      {!chainsLoading && (!fms.length || isManager) && (
        <StarterCard
          compact={fms.length > 0}
          onDone={() =>
            void queryClient.invalidateQueries({
              queryKey: ['task-engine-templates'],
            })
          }
        />
      )}
      {chain && (
        <>
          <Group gap="sm" align="flex-end" wrap="wrap">
            <Select
              label={t('webRecords.chain')}
              data={fms.map((c) => ({ value: c.id, label: c.name }))}
              value={chain.id}
              onChange={(v) => {
                setStepKey(null);
                setParam('chain', v);
              }}
              allowDeselect={false}
              w={240}
            />
            <TextInput
              label={t('webRecords.search')}
              leftSection={<IconSearch size={14} />}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              w={260}
            />
            <Select
              label={t('webRecords.status')}
              data={STATUSES.map((s) => ({
                value: s,
                label: t(`webRecords.status.${s}`),
              }))}
              value={status}
              onChange={(v) =>
                setStatus((v as (typeof STATUSES)[number]) ?? 'running')
              }
              allowDeselect={false}
              w={140}
            />
            {board?.chain.startFormId && (
              <Button
                onClick={() => router.push(fillHref(board.chain.startFormId!))}
              >
                {t('webRecords.newRecord', {
                  label: board.chain.subjectLabel || board.chain.name,
                })}
              </Button>
            )}
            {isFetching && <Loader size="xs" />}
          </Group>
          <ActionButtonsBar place="records" ctx={{ chainId: chain.id }} />
          <SimpleGrid cols={{ base: 2, sm: 4, md: 6 }} spacing="xs">
            <StepCard
              label={t('webRecords.allSteps')}
              n={null}
              active={!stepKey}
              onClick={() => setStepKey(null)}
            />
            {(board?.steps ?? []).map((s) => (
              <StepCard
                key={s.key}
                label={s.name}
                n={s.pending}
                active={stepKey === s.key}
                onClick={() => setStepKey(stepKey === s.key ? null : s.key)}
              />
            ))}
          </SimpleGrid>
          <Card withBorder p={0} radius="md">
            <ScrollArea>
              <Table striped highlightOnHover verticalSpacing="xs" miw={900}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t('webRecords.number')}</Table.Th>
                    {(board?.columns ?? []).map((c) => (
                      <Table.Th key={c.key}>{c.label}</Table.Th>
                    ))}
                    <Table.Th>{t('webRecords.step')}</Table.Th>
                    <Table.Th>{t('webRecords.doer')}</Table.Th>
                    <Table.Th>{t('webRecords.since')}</Table.Th>
                    <Table.Th>{t('webRecords.next')}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(board?.rows ?? []).map((r) => (
                    <Row
                      key={r.id}
                      row={r}
                      columns={board!.columns.map((c) => c.key)}
                      na={na}
                      onOpen={() => setParam('record', r.id)}
                    />
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            {board && !board.rows.length && (
              <Text p="md" c="dimmed" size="sm">
                {t('webRecords.empty')}
              </Text>
            )}
          </Card>
          {board && board.total > board.rows.length && (
            <Button
              variant="light"
              w="fit-content"
              onClick={() => setLimit((n) => n + PAGE)}
            >
              {t('webRecords.more')}
            </Button>
          )}
        </>
      )}
      <Drawer
        opened={!!openId}
        onClose={() => setParam('record', null)}
        position="right"
        size="xl"
        title={t('webRecords.title')}
      >
        {openId && (
          <Stack gap="sm">
            <ActionButtonsBar place="records" ctx={{ chainId: chain?.id ?? null, recordId: openId }} />
            <RecordDetail id={openId} />
          </Stack>
        )}
      </Drawer>
    </Stack>
  );
}

function StepCard({
  label,
  n,
  active,
  onClick,
}: {
  label: string;
  n: number | null;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <UnstyledButton onClick={onClick}>
      <Card
        withBorder
        p="xs"
        radius="md"
        bg={active ? 'var(--mantine-color-primary-light)' : undefined}
      >
        <Text size="xs" c="dimmed" lineClamp={1}>
          {label}
        </Text>
        {n != null && (
          <Text fw={700} size="lg">
            {n}
          </Text>
        )}
      </Card>
    </UnstyledButton>
  );
}

function Row({
  row,
  columns,
  na,
  onOpen,
}: {
  row: RecordsRow;
  columns: string[];
  na: string;
  onOpen: () => void;
}) {
  return (
    <Table.Tr style={{ cursor: 'pointer' }} onClick={onOpen}>
      <Table.Td fw={600}>{row.number ?? na}</Table.Td>
      {columns.map((k) => (
        <Table.Td key={k}>{show(row.values[k], na)}</Table.Td>
      ))}
      <Table.Td>
        {row.currentStep?.name ?? <Badge variant="light">{row.status}</Badge>}
      </Table.Td>
      <Table.Td>{row.doers.join(', ') || na}</Table.Td>
      <Table.Td>{when(row.pendingSince) || na}</Table.Td>
      <Table.Td>
        {row.nextAction
          ? `${row.nextAction.step}${row.nextAction.doers.length ? ` · ${row.nextAction.doers.join(', ')}` : ''}`
          : na}
      </Table.Td>
    </Table.Tr>
  );
}

function RecordDetail({ id }: { id: string }) {
  const { t } = useT();
  const na = t('webRecords.notAvailable');
  const { data: rec, refetch } = useQuery({
    queryKey: ['record-page', id],
    queryFn: () => TaskEngineAdmin.record(id),
  });
  if (!rec) return <Loader />;
  const fieldLabel = new Map<string, string>();
  const walk = (list: any[]) => {
    for (const f of list ?? []) {
      if (f.key && !['heading', 'description', 'divider'].includes(f.type))
        fieldLabel.set(f.key, f.label || f.key);
      if (f.type === 'group' && f.fields) walk(f.fields);
    }
  };
  walk(rec.record?.fields ?? []);
  const answers = [...fieldLabel.entries()];
  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Title order={4}>
          {rec.chain.subjectLabel ? `${rec.chain.subjectLabel} ` : ''}
          {rec.number ?? ''}
        </Title>
        <Badge>{rec.currentStep?.name ?? rec.status}</Badge>
      </Group>
      {rec.parent && (
        <Text size="sm">
          {t('webRecords.parent')}: {rec.parent.chain} {rec.parent.number ?? ''}
        </Text>
      )}
      {rec.status === 'running' && rec.record && rec.actions.length > 0 && (
        <Card withBorder p="sm">
          <Text fw={600} size="sm" mb={4}>
            {t('webRecords.fillFor')}
          </Text>
          <Group gap="xs">
            {rec.actions.map((a) => (
              <Button
                key={a.formId}
                size="xs"
                variant={a.currentStep ? 'filled' : 'light'}
                component="a"
                href={fillHref(a.formId, { [a.linkKey]: rec.record!.id })}
              >
                {a.formName}
              </Button>
            ))}
          </Group>
        </Card>
      )}
      {rec.currentStep?.verify && (
        <Alert color="info" p="xs">
          {t('webRecords.verifyStep')}
        </Alert>
      )}
      {!!rec.currentStep?.doneWhen.length && (
        <Card withBorder p="sm">
          <Text fw={600} size="sm" mb={4}>
            {t('webRecords.doneWhen')}
          </Text>
          {rec.currentStep.doneWhen.map((d, i) => (
            <Group key={i} gap={6}>
              {d.met ? (
                <IconCheck size={14} color="var(--mantine-color-green-6)" />
              ) : (
                <IconX size={14} color="var(--mantine-color-red-6)" />
              )}
              <Text size="sm">{d.text}</Text>
            </Group>
          ))}
        </Card>
      )}
      <Card withBorder p="sm">
        <Text fw={600} size="sm" mb={4}>
          {t('webRecords.answers')}
        </Text>
        <SimpleGrid cols={2} spacing={4}>
          {answers.map(([k, label]) => (
            <Text key={k} size="sm">
              <Text span c="dimmed">
                {label}:
              </Text>{' '}
              {show(rec.record?.payload[k], na)}
            </Text>
          ))}
        </SimpleGrid>
      </Card>
      <StockHolds rec={rec} onChanged={() => void refetch()} />
      {!!rec.linkedRecords.length && (
        <Card withBorder p="sm">
          <Text fw={600} size="sm" mb={4}>
            {t('webRecords.linkedRecords')}
          </Text>
          {rec.linkedRecords.map((r) => (
            <Text key={r.id} size="sm">
              {r.chain} {r.number ?? ''} · {r.currentStep ?? r.status}
            </Text>
          ))}
        </Card>
      )}
      <Card withBorder p="sm">
        <Text fw={600} size="sm" mb={4}>
          {t('webRecords.linked')} ({rec.linkedEntries.length})
        </Text>
        <Stack gap={6}>
          {rec.linkedEntries.map((e) => (
            <Card key={e.id} withBorder p="xs" radius="sm">
              <Group justify="space-between">
                <Text size="sm" fw={600}>
                  {e.formName}
                </Text>
                <Text size="xs" c="dimmed">
                  {when(e.createdAt)}{' '}
                  {e.submittedBy
                    ? t('webRecords.by', { name: e.submittedBy })
                    : ''}
                </Text>
              </Group>
              <Text size="xs">
                {(e.fields ?? [])
                  .filter(
                    (f) =>
                      f.key &&
                      e.payload[f.key] !== undefined &&
                      f.type !== 'lookup',
                  )
                  .slice(0, 6)
                  .map((f) => `${f.label}: ${show(e.payload[f.key], na)}`)
                  .join(' · ')}
              </Text>
            </Card>
          ))}
        </Stack>
      </Card>
      <Card withBorder p="sm">
        <Text fw={600} size="sm" mb={4}>
          {t('webRecords.history')}
        </Text>
        {rec.history.map((h, i) => (
          <Text key={i} size="sm">
            {h.step ?? '—'} · {h.status} {h.by ? `· ${h.by}` : ''} ·{' '}
            {when(h.completedAt ?? h.createdAt)}
          </Text>
        ))}
        {rec.notes.slice(0, 5).map((n, i) => (
          <Text key={`n${i}`} size="xs" c="dimmed">
            {when(n.createdAt)} — {n.note}
          </Text>
        ))}
      </Card>
    </Stack>
  );
}

function StockHolds({
  rec,
  onChanged,
}: {
  rec: RecordPage;
  onChanged: () => void;
}) {
  const { t } = useT();
  const role = useAuthStore((s) => s.userProfile?.role);
  const canRelease = ['owner', 'admin'].includes(String(role ?? ''));
  const [itemId, setItemId] = useState<string | null>(null);
  const [qty, setQty] = useState<number | string>('');
  const { data: items } = useQuery({
    queryKey: ['stock-free'],
    queryFn: () => OpsFormsService.freeStock(),
    retry: false,
  });
  const item = items?.find((i) => i.id === itemId);
  if (!rec.record) return null;
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onChanged();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err?.message ?? String(err),
      });
    }
  };
  return (
    <Card withBorder p="sm">
      <Text fw={600} size="sm" mb={4}>
        {t('webRecords.stock')}
      </Text>
      {rec.stockHeld.map((h) => (
        <Group key={h.id} gap="xs">
          <Text size="sm">
            {h.itemName}: {h.qty} {h.unit} · {h.status}
          </Text>
          {h.status === 'reserved' && canRelease && (
            <Button
              size="compact-xs"
              variant="subtle"
              onClick={() =>
                void run(() => OpsFormsService.releaseStockHold(h.id, 'manual'))
              }
            >
              {t('webRecords.release')}
            </Button>
          )}
        </Group>
      ))}
      {rec.status === 'running' && (
        <Group gap="xs" align="flex-end" mt={6}>
          <Select
            label={t('webRecords.holdItem')}
            data={(items ?? []).map((i) => ({ value: i.id, label: i.name }))}
            value={itemId}
            onChange={setItemId}
            searchable
            description={
              item
                ? t('webRecords.free', { free: item.free, unit: item.unit })
                : undefined
            }
            w={220}
          />
          <NumberInput
            label={t('webRecords.holdQty')}
            value={qty}
            onChange={setQty}
            min={0}
            w={120}
          />
          <Button
            disabled={!itemId || !(Number(qty) > 0)}
            onClick={() =>
              void run(() =>
                OpsFormsService.holdStock({
                  itemId: itemId!,
                  recordSubmissionId: rec.record!.id,
                  qty: Number(qty),
                }),
              )
            }
          >
            {t('webRecords.hold')}
          </Button>
        </Group>
      )}
    </Card>
  );
}

function StarterCard({
  onDone,
  compact,
}: {
  onDone: () => void;
  compact?: boolean;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(!compact);
  const { data: starters } = useQuery({
    queryKey: ['chain-starters'],
    queryFn: () => TaskEngineAdmin.starters(),
    retry: false,
  });
  const install = async (key: string) => {
    if (!(await askConfirm(t('webRecords.installConfirm')))) return;
    try {
      const preview = await TaskEngineAdmin.installStarter(key, {
        apply: false,
      });
      const taken =
        preview.clashes.forms.length + preview.clashes.chains.length > 0;
      if (taken) notifications.show({ message: t('webRecords.nameTaken') });
      await TaskEngineAdmin.installStarter(key, {
        apply: true,
        suffix: taken ? ' (copy)' : undefined,
      });
      notifications.show({
        color: 'green',
        message: t('webRecords.installed'),
      });
      onDone();
    } catch (err: any) {
      notifications.show({
        color: 'red',
        message: err?.message ?? String(err),
      });
    }
  };
  return (
    <Card withBorder p="md">
      <Group justify="space-between">
        <Text fw={600}>
          {compact ? t('webRecords.starters') : t('webRecords.noChains')}
        </Text>
        {compact && (
          <Button size="xs" variant="subtle" onClick={() => setOpen((o) => !o)}>
            {open ? t('webRecords.hide') : t('webRecords.show')}
          </Button>
        )}
      </Group>
      {open && (
        <Stack gap="xs" mt="xs">
          {(starters ?? []).map((s) => (
            <Group key={s.key} justify="space-between" align="flex-start">
              <Stack gap={2} style={{ flex: 1 }}>
                <Text fw={500}>{s.name}</Text>
                <Text size="xs" c="dimmed">
                  {s.description}
                </Text>
                <Text size="xs">{s.forms.join(' · ')}</Text>
              </Stack>
              <Button onClick={() => void install(s.key)}>
                {t('webRecords.install')}
              </Button>
            </Group>
          ))}
        </Stack>
      )}
    </Card>
  );
}

export default function RecordsPage() {
  return (
    <Suspense fallback={<Loader />}>
      <RecordsPageInner />
    </Suspense>
  );
}
