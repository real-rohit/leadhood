'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Container,
  Group,
  Select,
  Skeleton,
  Stack,
  Switch,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowBackUp, IconHistory, IconListCheck, IconSearch, IconTruck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { useAuthStore } from '@/store/auth.store';
import {
  FOLLOWUPS_V3_KEYS,
  FollowupsV3Service,
  LOST_REASON_CODES,
  type LostReasonCode,
  type LostReasonItem,
  type WinbackProposal,
} from '@/services/followups-v3.service';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function LoadError({ error }: { error: unknown }) {
  const { t } = useT();
  return (
    <Alert color="danger" variant="light" title={t('webFollowupsV3.page.loadError')}>
      {errText(error)}
    </Alert>
  );
}

function ProposalCard({
  p,
  selected,
  onSelect,
  edited,
  onEdit,
  selectable,
}: {
  p: WinbackProposal;
  selected: boolean;
  onSelect: (v: boolean) => void;
  edited?: string;
  onEdit: (v: string) => void;
  selectable: boolean;
}) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  return (
    <Card withBorder radius="md" padding="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <Group align="flex-start" gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
          {selectable && <Checkbox checked={selected} onChange={(e) => onSelect(e.currentTarget.checked)} mt={2} aria-label={p.leadName || p.leadId} />}
          <Stack gap={4} style={{ minWidth: 0 }}>
            <Group gap="xs">
              <Text fw={600}>{p.leadName || '—'}</Text>
              <Badge variant="light" size="sm">{t(`webFollowupsV3.change.${p.changeKind}`)}</Badge>
              <Badge variant="outline" size="sm" color="gray">{t(`webFollowupsV3.status.${p.status}`)}</Badge>
            </Group>
            <Text size="xs" c="dimmed">
              {t('webFollowupsV3.page.lostFor', { reason: t(`webFollowupsV3.reason.${p.lostReason}`) })} · {day(p.createdAt)}
            </Text>
            <Text size="sm">
              <Text span fw={600}>{t('webFollowupsV3.page.reason')}: </Text>
              {p.reasonText}
            </Text>
            {editing ? (
              <Textarea autosize minRows={2} maxLength={1000} value={edited ?? p.message} onChange={(e) => onEdit(e.currentTarget.value)} label={t('webFollowupsV3.page.message')} />
            ) : (
              <Text size="sm" c="dimmed" style={{ whiteSpace: 'pre-wrap' }}>
                {edited ?? p.message}
              </Text>
            )}
            {p.skipReason && <Text size="xs" c="danger">{p.skipReason}</Text>}
          </Stack>
        </Group>
        <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }}>
          {selectable && (
            <Button size="compact-xs" variant="subtle" onClick={() => setEditing((v) => !v)}>
              {t('webFollowupsV3.page.edit')}
            </Button>
          )}
          <Anchor component={Link} href={`/dashboard/leads/${p.leadId}`} size="xs">
            {t('webFollowupsV3.page.openLead')}
          </Anchor>
        </Stack>
      </Group>
    </Card>
  );
}

function Proposals() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userProfile } = useAuthStore();
  const isOwner = !!userProfile?.isSuperAdmin || ['owner', 'admin'].includes(userProfile?.role ?? '');
  const q = useQuery({ queryKey: FOLLOWUPS_V3_KEYS.winback('proposed'), queryFn: () => FollowupsV3Service.listWinback('proposed'), retry: false });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: (action: 'approve' | 'reject') => FollowupsV3Service.decideWinback([...sel], action, action === 'approve' ? edits : undefined),
    onSuccess: (r) => {
      setSel(new Set());
      setEdits({});
      void qc.invalidateQueries({ queryKey: ['followups-v3', 'winback'] });
      notifications.show({ color: 'success', title: t('app.saved'), message: t('webFollowupsV3.page.decided', { queued: r.queued, waiting: r.waitingForCap, rejected: r.rejected }) });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  const scan = useMutation({
    mutationFn: () => FollowupsV3Service.scanWinback(true),
    onSuccess: (r) => notifications.show({ color: 'primary', title: t('webFollowupsV3.page.scan'), message: r.reason || t('webFollowupsV3.page.scanResult', { n: r.candidates.length }) }),
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });

  if (q.isLoading) return <Stack>{[0, 1, 2].map((i) => <Skeleton key={i} height={110} radius="md" />)}</Stack>;
  if (q.isError || !q.data) return <LoadError error={q.error} />;
  const items = q.data.items;
  const all = items.length > 0 && sel.size === items.length;
  return (
    <Stack gap="sm">
      {!q.data.enabled && <Alert color="primary" variant="light">{t('webFollowupsV3.page.off')}</Alert>}
      <Group justify="space-between" wrap="wrap">
        <Text size="sm" c="dimmed">{t('webFollowupsV3.page.capLine', { n: q.data.queuedToday, cap: q.data.dailyCap })}</Text>
        {isOwner && (
          <Button size="xs" variant="light" leftSection={<IconSearch size={14} />} loading={scan.isPending} onClick={() => scan.mutate()} disabled={!q.data.enabled}>
            {t('webFollowupsV3.page.scan')}
          </Button>
        )}
      </Group>
      {items.length === 0 ? (
        <Card withBorder radius="md" padding="lg">
          <Text c="dimmed" size="sm">{t('webFollowupsV3.page.empty')}</Text>
        </Card>
      ) : (
        <>
          <Group justify="space-between" wrap="wrap">
            <Checkbox label={t('webFollowupsV3.page.selectAll')} checked={all} indeterminate={sel.size > 0 && !all} onChange={(e) => setSel(e.currentTarget.checked ? new Set(items.map((i) => i.id)) : new Set())} />
            <Group gap="xs">
              <Button size="xs" variant="subtle" color="danger" disabled={!sel.size} loading={decide.isPending && decide.variables === 'reject'} onClick={() => decide.mutate('reject')}>
                {t('webFollowupsV3.page.rejectSelected', { n: sel.size })}
              </Button>
              <Button size="xs" disabled={!sel.size || !q.data.enabled} loading={decide.isPending && decide.variables === 'approve'} onClick={() => decide.mutate('approve')}>
                {t('webFollowupsV3.page.approveSelected', { n: sel.size })}
              </Button>
            </Group>
          </Group>
          {items.map((p) => (
            <ProposalCard
              key={p.id}
              p={p}
              selectable
              selected={sel.has(p.id)}
              onSelect={(v) => setSel((s) => { const n = new Set(s); if (v) n.add(p.id); else n.delete(p.id); return n; })}
              edited={edits[p.id]}
              onEdit={(v) => setEdits((e) => ({ ...e, [p.id]: v }))}
            />
          ))}
        </>
      )}
    </Stack>
  );
}

function History() {
  const { t } = useT();
  const q = useQuery({ queryKey: FOLLOWUPS_V3_KEYS.winback('all'), queryFn: () => FollowupsV3Service.listWinback(), retry: false });
  if (q.isLoading) return <Skeleton height={110} radius="md" />;
  if (q.isError || !q.data) return <LoadError error={q.error} />;
  const items = q.data.items.filter((i) => i.status !== 'proposed');
  if (!items.length) return <Text c="dimmed" size="sm">{t('webFollowupsV3.page.empty')}</Text>;
  return (
    <Stack gap="sm">
      {items.map((p) => (
        <ProposalCard key={p.id} p={p} selectable={false} selected={false} onSelect={() => undefined} onEdit={() => undefined} />
      ))}
    </Stack>
  );
}

function LostRow({ item }: { item: LostReasonItem }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [reason, setReason] = useState<LostReasonCode>(item.reason);
  const [detail, setDetail] = useState(item.detail || '');
  const save = useMutation({
    mutationFn: () => FollowupsV3Service.setLostReason(item.leadId, reason, detail.trim() || undefined),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['followups-v3', 'lost'] }),
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  const source = item.source === 'staff' ? 'byStaff' : item.source === 'backfill' ? 'byBackfill' : 'byAi';
  return (
    <Card withBorder radius="md" padding="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <Anchor component={Link} href={`/dashboard/leads/${item.leadId}`} fw={600} size="sm">{item.leadName || '—'}</Anchor>
            <Badge size="xs" variant="light" color={item.confirmed ? 'success' : 'gray'}>
              {item.confirmed ? t('webFollowupsV3.page.confirmed') : t(`webFollowupsV3.page.${source}`)}
            </Badge>
            <Text size="xs" c="dimmed">{day(item.lostAt)}</Text>
          </Group>
        </Group>
        <Group gap="xs" align="flex-end" wrap="wrap">
          <Select
            size="xs"
            w={{ base: '100%', sm: 240 }}
            data={LOST_REASON_CODES.map((c) => ({ value: c, label: t(`webFollowupsV3.reason.${c}`) }))}
            value={reason}
            onChange={(v) => v && setReason(v as LostReasonCode)}
            allowDeselect={false}
            aria-label={t('webFollowupsV3.page.tabLost')}
          />
          <TextInput size="xs" style={{ flex: 1, minWidth: 180 }} placeholder={t('webFollowupsV3.page.otherDetail')} value={detail} maxLength={300} onChange={(e) => setDetail(e.currentTarget.value)} />
          <Button size="xs" variant="light" loading={save.isPending} disabled={reason === 'other' && !detail.trim()} onClick={() => save.mutate()}>
            {t('webFollowupsV3.page.confirm')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function LostReasons() {
  const { t } = useT();
  const [unconfirmed, setUnconfirmed] = useState(true);
  const q = useQuery({ queryKey: FOLLOWUPS_V3_KEYS.lost(unconfirmed), queryFn: () => FollowupsV3Service.lostReasons(unconfirmed), retry: false });
  return (
    <Stack gap="sm">
      <Switch label={t('webFollowupsV3.page.unconfirmedOnly')} checked={unconfirmed} onChange={(e) => setUnconfirmed(e.currentTarget.checked)} />
      {q.isLoading ? (
        <Skeleton height={80} radius="md" />
      ) : q.isError || !q.data ? (
        <LoadError error={q.error} />
      ) : (
        <>
          <Group gap={6} wrap="wrap">
            {Object.entries(q.data.counts).map(([code, n]) => (
              <Badge key={code} variant="outline" color="gray">{t(`webFollowupsV3.reason.${code as LostReasonCode}`)}: {n}</Badge>
            ))}
          </Group>
          {q.data.items.length === 0 ? (
            <Text c="dimmed" size="sm">{t('webFollowupsV3.page.noLost')}</Text>
          ) : (
            q.data.items.map((i) => <LostRow key={`${i.leadId}:${i.reason}:${i.confirmed}`} item={i} />)
          )}
        </>
      )}
    </Stack>
  );
}

function Freight() {
  const { t } = useT();
  const qc = useQueryClient();
  const { userProfile } = useAuthStore();
  const canAdd = !!userProfile?.isSuperAdmin || ['owner', 'admin', 'manager'].includes(userProfile?.role ?? '');
  const q = useQuery({ queryKey: FOLLOWUPS_V3_KEYS.market, queryFn: FollowupsV3Service.marketChanges, retry: false });
  const [city, setCity] = useState('');
  const [note, setNote] = useState('');
  const add = useMutation({
    mutationFn: () => FollowupsV3Service.addMarketChange(city.trim(), note.trim()),
    onSuccess: () => {
      setCity('');
      setNote('');
      void qc.invalidateQueries({ queryKey: FOLLOWUPS_V3_KEYS.market });
    },
    onError: (e) => notifications.show({ color: 'danger', title: t('app.notSaved'), message: errText(e) }),
  });
  return (
    <Stack gap="sm">
      <Text size="sm" c="dimmed">{t('webFollowupsV3.page.freightHelp')}</Text>
      {canAdd && (
        <Group align="flex-end" wrap="wrap" gap="xs">
          <TextInput size="xs" label={t('webFollowupsV3.page.city')} value={city} maxLength={120} onChange={(e) => setCity(e.currentTarget.value)} w={{ base: '100%', sm: 180 }} />
          <TextInput size="xs" label={t('webFollowupsV3.page.whatChanged')} value={note} maxLength={500} onChange={(e) => setNote(e.currentTarget.value)} style={{ flex: 1, minWidth: 200 }} />
          <Button size="xs" disabled={!city.trim() || !note.trim()} loading={add.isPending} onClick={() => add.mutate()}>
            {t('webFollowupsV3.page.addChange')}
          </Button>
        </Group>
      )}
      {q.isLoading ? (
        <Skeleton height={60} radius="md" />
      ) : q.isError || !q.data ? (
        <LoadError error={q.error} />
      ) : q.data.length === 0 ? (
        <Text c="dimmed" size="sm">{t('webFollowupsV3.page.noChanges')}</Text>
      ) : (
        q.data.map((c) => (
          <Card key={c.id} withBorder radius="md" padding="sm">
            <Text size="sm"><Text span fw={600}>{c.city}</Text> · {c.note}</Text>
            <Text size="xs" c="dimmed">{day(c.createdAt)}</Text>
          </Card>
        ))
      )}
    </Stack>
  );
}

/** Win-back (chat brain v3 P14): proposals to approve in bulk, what happened to them, lost reasons, freight changes. */
export default function WinbackPage() {
  const { t } = useT();
  const [tab, setTab] = useState<string | null>('proposals');
  return (
    <Container size="lg" py="md" px={{ base: 'md', sm: 'lg' }}>
      <Stack gap="md">
        <div>
          <Title order={2}>{t('webFollowupsV3.page.title')}</Title>
          <Text size="sm" c="dimmed">{t('webFollowupsV3.page.subtitle')}</Text>
        </div>
        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <Tabs.List>
            <Tabs.Tab value="proposals" leftSection={<IconArrowBackUp size={16} />}>{t('webFollowupsV3.page.tabProposals')}</Tabs.Tab>
            <Tabs.Tab value="history" leftSection={<IconHistory size={16} />}>{t('webFollowupsV3.page.tabHistory')}</Tabs.Tab>
            <Tabs.Tab value="lost" leftSection={<IconListCheck size={16} />}>{t('webFollowupsV3.page.tabLost')}</Tabs.Tab>
            <Tabs.Tab value="freight" leftSection={<IconTruck size={16} />}>{t('webFollowupsV3.page.tabFreight')}</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="proposals" pt="md"><Proposals /></Tabs.Panel>
          <Tabs.Panel value="history" pt="md"><History /></Tabs.Panel>
          <Tabs.Panel value="lost" pt="md"><LostReasons /></Tabs.Panel>
          <Tabs.Panel value="freight" pt="md"><Freight /></Tabs.Panel>
        </Tabs>
      </Stack>
    </Container>
  );
}
