'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconExternalLink, IconFileImport, IconInfoCircle, IconPlus, IconSearch } from '@tabler/icons-react';
import dayjs from 'dayjs';
import Link from 'next/link';
import { useT, type AppKey } from '@/i18n/app';
import {
  LinkedinOutreachService,
  parseCsv,
  type LinkedinPerson,
  type LinkedinSettings,
  type LinkedinSource,
  type LinkedinStatus,
} from '@/services/linkedin-outreach.service';

const KEY = ['social-linkedin-outreach'];
const IMPORT_MAX = 500;

/**
 * LinkedIn outreach: builders' owners and purchase heads to connect with. The AI writes each
 * connection note and the first message; a person sends them with LinkedIn's own Send button through
 * the Leadhood Capture extension. Leadhood never sends anything on LinkedIn.
 */
export function SocialLinkedinQueue({ approver }: { approver: boolean }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<LinkedinStatus | 'all'>('new');
  const [q, setQ] = useState('');
  const refresh = () => void queryClient.invalidateQueries({ queryKey: KEY });
  const onError = (err: Error) => notifications.show({ color: 'danger', message: err.message });

  const { data: overview } = useQuery({ queryKey: [...KEY, 'overview'], queryFn: LinkedinOutreachService.overview });
  const { data: list, isLoading } = useQuery({
    queryKey: [...KEY, 'list', status, q],
    queryFn: () => LinkedinOutreachService.list(status === 'all' ? null : status, q.trim()),
  });

  const mark = useMutation({
    mutationFn: (v: { id: string; result: 'skipped' | 'accepted' }) => LinkedinOutreachService.mark(v.id, v.result),
    onSuccess: (_r, v) => {
      if (v.result === 'accepted') notifications.show({ color: 'success', message: t('webLinkedinQueue.acceptedDone') });
      refresh();
    },
    onError,
  });
  const message = useMutation({
    mutationFn: (id: string) => LinkedinOutreachService.draftMessage(id),
    onSuccess: (r) => {
      if (r.draftError) notifications.show({ color: 'warning', message: r.draftError });
      refresh();
    },
    onError,
  });

  const queue = overview?.queue;
  const sentToday = (overview?.today ?? []).reduce((s, p) => s + p.sent, 0);
  const rate = overview?.sentLast30 ? Math.round((100 * overview.acceptedLast30) / overview.sentLast30) : null;
  const items = list?.items ?? [];

  return (
    <Stack gap="md">
      <div style={{ maxWidth: 760 }}>
        <Text fw={600}>{t('webLinkedinQueue.title')}</Text>
        <Text size="sm" c="dimmed">
          {t('webLinkedinQueue.subtitle')}
        </Text>
      </div>

      <SimpleGrid cols={{ base: 2, sm: 5 }} spacing="sm">
        <Stat label={t('webLinkedinQueue.waiting')} value={queue?.new ?? 0} />
        <Stat label={t('webLinkedinQueue.sentToday')} value={sentToday} />
        <Stat label={t('webLinkedinQueue.sentWeek')} value={overview?.sentThisWeek ?? 0} />
        <Stat label={t('webLinkedinQueue.acceptRate')} value={rate === null ? '—' : `${rate}%`} />
        <Stat label={t('webLinkedinQueue.leads')} value={overview?.leadsCreated ?? 0} />
      </SimpleGrid>

      <Card withBorder radius="md" p="md">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
          <Stack gap={4} style={{ maxWidth: 640 }}>
            <Text fw={600} size="sm">
              {t('webLinkedinQueue.howTitle')}
            </Text>
            <Text size="sm">{t('webLinkedinQueue.how1')}</Text>
            <Text size="sm">{t('webLinkedinQueue.how2')}</Text>
            <Text size="sm">{t('webLinkedinQueue.how3')}</Text>
            <Text size="sm">{t('webLinkedinQueue.how4')}</Text>
            <Text size="xs" c="dimmed">
              {t('webLinkedinQueue.safety', {
                daily: overview?.settings.dailyLimit ?? 20,
                weekly: overview?.settings.weeklyLimit ?? 100,
              })}
            </Text>
            <Text size="xs" c="dimmed">
              {t('webLinkedinQueue.freeNote')}
            </Text>
          </Stack>
          <Button component="a" href="/downloads/ventaiq-capture.zip" download variant="light" leftSection={<IconDownload size={16} />}>
            {t('webLinkedinQueue.download')}
          </Button>
        </Group>
        {(overview?.today?.length ?? 0) > 0 && (
          <Text size="sm" mt="sm">
            {t('webLinkedinQueue.todayBy')} {overview!.today.map((p) => `${p.name} ${p.sent}`).join(' · ')}
          </Text>
        )}
      </Card>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <AddCard onDone={refresh} />
        <ImportCard onDone={refresh} />
      </SimpleGrid>

      {approver && overview && <SettingsCard settings={overview.settings} onSaved={refresh} />}

      <Group gap="sm" wrap="wrap" align="flex-end">
        <SegmentedControl
          value={status}
          onChange={(v) => setStatus(v as LinkedinStatus | 'all')}
          data={(['new', 'sent', 'accepted', 'messaged', 'skipped'] as const)
            .map((s): { value: string; label: string } => ({ value: s, label: `${t(`webLinkedinQueue.status_${s}` as AppKey)} ${queue ? queue[s] : ''}`.trim() }))
            .concat([{ value: 'all', label: t('webLinkedinQueue.all') }])}
        />
        <TextInput
          leftSection={<IconSearch size={14} />}
          placeholder={t('webLinkedinQueue.search')}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          style={{ minWidth: 220 }}
        />
      </Group>

      {!isLoading && items.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('webLinkedinQueue.empty')}
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="sm" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('webLinkedinQueue.person')}</Table.Th>
                <Table.Th>{t('webLinkedinQueue.from')}</Table.Th>
                <Table.Th>{t('webLinkedinQueue.note')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((it) => (
                <Row
                  key={it.id}
                  it={it}
                  busy={(mark.isPending && mark.variables?.id === it.id) || (message.isPending && message.variables === it.id)}
                  onMark={(result) => mark.mutate({ id: it.id, result })}
                  onMessage={() => message.mutate(it.id)}
                />
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <Card withBorder radius="md" p="sm">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} size="lg">
        {value}
      </Text>
    </Card>
  );
}

function Row({
  it,
  busy,
  onMark,
  onMessage,
}: {
  it: LinkedinPerson;
  busy: boolean;
  onMark: (r: 'skipped' | 'accepted') => void;
  onMessage: () => void;
}) {
  const { t } = useT();
  const sub = [it.title, it.company, it.city].filter(Boolean).join(' · ');
  const when = (d: string | null) => (d ? dayjs(d).format('D MMM, h:mm a') : null);
  return (
    <Table.Tr>
      <Table.Td style={{ maxWidth: 300 }}>
        <Anchor href={it.openUrl} target="_blank" rel="noopener noreferrer" size="sm">
          <Group gap={4} wrap="nowrap">
            {it.name}
            <IconExternalLink size={14} />
          </Group>
        </Anchor>
        {sub && (
          <Text size="xs" c="dimmed" lineClamp={2}>
            {sub}
          </Text>
        )}
        {it.project && (
          <Text size="xs" c="dimmed">
            {t('webLinkedinQueue.projectShort', { project: it.project })}
          </Text>
        )}
        {!it.profileUrl && (
          <Text size="xs" c="warning">
            {t('webLinkedinQueue.noProfile')}
          </Text>
        )}
      </Table.Td>
      <Table.Td>
        <Badge variant="light" color="neutral">
          {t(`webLinkedinQueue.source_${it.source}` as AppKey)}
        </Badge>
      </Table.Td>
      <Table.Td style={{ maxWidth: 380 }}>
        {it.status === 'skipped' ? (
          <Text size="xs" c="dimmed">
            {t(`webLinkedinQueue.skip_${it.skipReason ?? 'person'}` as AppKey)}
          </Text>
        ) : it.status === 'new' || it.status === 'claimed' ? (
          it.drafts[0] ? (
            <Text size="sm" c="dimmed" lineClamp={3}>
              {it.drafts[0]}
            </Text>
          ) : (
            <Text size="xs" c="dimmed">
              {t('webLinkedinQueue.draftLater')}
            </Text>
          )
        ) : (
          <Stack gap={4}>
            <Text size="sm" lineClamp={3}>
              {it.finalNote || t('webLinkedinQueue.noNote')}
            </Text>
            <Text size="xs" c="dimmed">
              {[it.sentByName, when(it.sentAt)].filter(Boolean).join(' · ')}
            </Text>
            {it.status === 'messaged' && it.finalMessage && (
              <Text size="sm" c="dimmed" lineClamp={3}>
                {t('webLinkedinQueue.messageSent', { text: it.finalMessage })}
              </Text>
            )}
            {it.status === 'accepted' && it.messageDrafts[0] && (
              <Text size="sm" c="dimmed" lineClamp={3}>
                {t('webLinkedinQueue.messageDraft', { text: it.messageDrafts[0] })}
              </Text>
            )}
          </Stack>
        )}
      </Table.Td>
      <Table.Td>
        <Group gap={4} wrap="nowrap" justify="flex-end">
          {it.status === 'new' && (
            <Button size="xs" variant="subtle" color="neutral" loading={busy} onClick={() => onMark('skipped')}>
              {t('webLinkedinQueue.skip')}
            </Button>
          )}
          {it.status === 'claimed' && (
            <Badge variant="light" color="warning">
              {t('webLinkedinQueue.status_claimed')}
            </Badge>
          )}
          {it.status === 'sent' && (
            <Button size="xs" variant="light" loading={busy} onClick={() => onMark('accepted')}>
              {t('webLinkedinQueue.accepted')}
            </Button>
          )}
          {it.status === 'accepted' && !it.messageDrafts.length && (
            <Button size="xs" variant="light" loading={busy} onClick={onMessage}>
              {t('webLinkedinQueue.writeMessage')}
            </Button>
          )}
          {it.leadId && (
            <Button size="xs" variant="subtle" component={Link} href={`/dashboard/leads/${it.leadId}`}>
              {t('webLinkedinQueue.openLead')}
            </Button>
          )}
        </Group>
      </Table.Td>
    </Table.Tr>
  );
}

function AddCard({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const empty = { name: '', profileUrl: '', title: '', company: '', city: '' };
  const [f, setF] = useState(empty);
  const add = useMutation({
    mutationFn: () =>
      LinkedinOutreachService.add(
        Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim())) as { name: string },
      ),
    onSuccess: (r) => {
      setF(empty);
      notifications.show({
        color: r.added ? 'success' : 'neutral',
        message: r.added ? t('webLinkedinQueue.added') : r.updated ? t('webLinkedinQueue.updated') : t('webLinkedinQueue.alreadyQueued'),
      });
      onDone();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.currentTarget.value });
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t('webLinkedinQueue.addTitle')}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
          <TextInput label={t('webLinkedinQueue.name')} value={f.name} onChange={set('name')} required />
          <TextInput label={t('webLinkedinQueue.profileUrl')} placeholder="https://www.linkedin.com/in/…" value={f.profileUrl} onChange={set('profileUrl')} />
          <TextInput label={t('webLinkedinQueue.jobTitle')} value={f.title} onChange={set('title')} />
          <TextInput label={t('webLinkedinQueue.company')} value={f.company} onChange={set('company')} />
          <TextInput label={t('webLinkedinQueue.city')} value={f.city} onChange={set('city')} />
        </SimpleGrid>
        <Group>
          <Button
            leftSection={<IconPlus size={16} />}
            disabled={!f.name.trim() || (!f.company.trim() && !f.profileUrl.trim())}
            loading={add.isPending}
            onClick={() => add.mutate()}
          >
            {t('webLinkedinQueue.add')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function ImportCard({ onDone }: { onDone: () => void }) {
  const { t } = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [fileName, setFileName] = useState('');
  const [source, setSource] = useState<LinkedinSource>('import');
  const [result, setResult] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () => LinkedinOutreachService.importRows(rows.slice(0, IMPORT_MAX), source),
    onSuccess: (r) => {
      setResult(t('webLinkedinQueue.imported', { added: r.added, updated: r.updated, same: r.alreadyQueued, skipped: r.skipped }));
      setRows([]);
      setFileName('');
      if (fileRef.current) fileRef.current.value = '';
      onDone();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });
  const onFile = async (file: File | undefined) => {
    setResult(null);
    if (!file) return;
    const parsed = parseCsv(await file.text());
    setRows(parsed);
    setFileName(file.name);
    if (!parsed.length) notifications.show({ color: 'warning', message: t('webLinkedinQueue.noRows') });
  };
  return (
    <Card withBorder radius="md" p="md">
      <Stack gap="xs">
        <Text fw={600} size="sm">
          {t('webLinkedinQueue.importTitle')}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webLinkedinQueue.importHelp', { max: IMPORT_MAX })}
        </Text>
        <Select
          label={t('webLinkedinQueue.importSource')}
          value={source}
          onChange={(v) => setSource((v as LinkedinSource) || 'import')}
          data={(['rera', 'credai', 'apollo', 'research', 'import'] as const).map((s) => ({ value: s, label: t(`webLinkedinQueue.source_${s}` as AppKey) }))}
          allowDeselect={false}
          maw={260}
        />
        <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={(e) => void onFile(e.currentTarget.files?.[0])} />
        <Group gap="sm">
          <Button variant="light" leftSection={<IconFileImport size={16} />} onClick={() => fileRef.current?.click()}>
            {t('webLinkedinQueue.chooseFile')}
          </Button>
          <Button disabled={!rows.length} loading={run.isPending} onClick={() => run.mutate()}>
            {t('webLinkedinQueue.import')}
          </Button>
        </Group>
        {fileName && (
          <Text size="xs">
            {t('webLinkedinQueue.rowsReady', { file: fileName, n: Math.min(rows.length, IMPORT_MAX) })}
            {rows.length > IMPORT_MAX ? ` ${t('webLinkedinQueue.tooMany', { max: IMPORT_MAX })}` : ''}
          </Text>
        )}
        {result && (
          <Alert color="success" icon={<IconInfoCircle size={16} />} py="xs">
            {result}
          </Alert>
        )}
      </Stack>
    </Card>
  );
}

function SettingsCard({ settings, onSaved }: { settings: LinkedinSettings; onSaved: () => void }) {
  const { t } = useT();
  const [form, setForm] = useState<LinkedinSettings>(settings);
  useEffect(() => setForm(settings), [settings]);
  const save = useMutation({
    mutationFn: () => LinkedinOutreachService.saveSettings(form),
    onSuccess: () => {
      notifications.show({ color: 'success', message: t('webLinkedinQueue.saved') });
      onSaved();
    },
    onError: (err: Error) => notifications.show({ color: 'danger', message: err.message }),
  });
  const changed = JSON.stringify(form) !== JSON.stringify(settings);
  return (
    <Card withBorder radius="md" p="md" maw={720}>
      <Stack gap="sm">
        <Text fw={600} size="sm">
          {t('webLinkedinQueue.settings')}
        </Text>
        <Group gap="md" align="flex-start" wrap="wrap">
          <NumberInput
            label={t('webLinkedinQueue.dailyLimit')}
            description={t('webLinkedinQueue.dailyLimitHelp')}
            min={5}
            max={30}
            value={form.dailyLimit}
            onChange={(v) => setForm({ ...form, dailyLimit: Number(v) || 20 })}
            maw={220}
          />
          <NumberInput
            label={t('webLinkedinQueue.weeklyLimit')}
            description={t('webLinkedinQueue.weeklyLimitHelp')}
            min={10}
            max={100}
            value={form.weeklyLimit}
            onChange={(v) => setForm({ ...form, weeklyLimit: Number(v) || 100 })}
            maw={220}
          />
          <NumberInput
            label={t('webLinkedinQueue.pause')}
            description={t('webLinkedinQueue.pauseHelp')}
            min={20}
            max={600}
            value={form.pauseSeconds}
            onChange={(v) => setForm({ ...form, pauseSeconds: Number(v) || 60 })}
            maw={220}
          />
        </Group>
        <Switch
          checked={form.createLeads}
          onChange={(e) => setForm({ ...form, createLeads: e.currentTarget.checked })}
          label={t('webLinkedinQueue.createLeads')}
          description={t('webLinkedinQueue.createLeadsHelp')}
        />
        <Textarea
          label={t('webLinkedinQueue.guidance')}
          description={t('webLinkedinQueue.guidanceHelp')}
          autosize
          minRows={2}
          maxLength={800}
          value={form.guidance}
          onChange={(e) => setForm({ ...form, guidance: e.currentTarget.value })}
        />
        <Group gap="sm">
          <Button disabled={!changed} loading={save.isPending} onClick={() => save.mutate()}>
            {t('webLinkedinQueue.save')}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
