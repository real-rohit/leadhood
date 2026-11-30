'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  CopyButton,
  Group,
  Modal,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconCheck,
  IconCopy,
  IconMailOff,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconWorldWww,
} from '@tabler/icons-react';
import dayjs from 'dayjs';
import api from '@/utils/api';
import { useT, type AppKey } from '@/i18n/app';

type SesState = 'off' | 'not_created' | 'pending' | 'verified' | 'failed' | 'error';

export type SendDomain = {
  id: string;
  domain: string;
  verified: boolean;
  verifiedAt: string | null;
  sendMode: 'ses' | 'direct' | 'relay' | 'log';
  lastCheck: {
    ok?: boolean;
    spf?: boolean;
    dkim?: boolean;
    dmarc?: boolean;
    mailFrom?: boolean | null;
    detail?: string;
    checkedAt?: string;
  } | null;
  ses: {
    state: SesState;
    dkim?: string | null;
    mailFrom?: string | null;
    verifiedForSending?: boolean;
    error?: string | null;
  };
  stats: {
    sent: number;
    bounces: number;
    complaints: number;
    bounceRate: number | null;
    complaintRate: number | null;
  };
  records: Array<{
    type: string;
    name: string;
    value: string;
    priority?: number;
    note?: string;
    purpose: string;
    required: boolean;
  }>;
};

const QUERY = ['email', 'send-domains'];
type Chip = { label: AppKey; state: 'ok' | 'pending' | 'missing' | 'failed' | 'error' | 'notUsed' | 'unknown' };
const COLOR: Record<Chip['state'], string> = {
  ok: 'green',
  pending: 'yellow',
  missing: 'orange',
  failed: 'red',
  error: 'red',
  notUsed: 'gray',
  unknown: 'gray',
};

/** One chip per check: SES, DKIM, SPF (or the SES bounce address), DMARC. */
export function domainChips(d: SendDomain): Chip[] {
  const c = d.lastCheck;
  const dns = (v: boolean | null | undefined): Chip['state'] =>
    !c ? 'unknown' : v ? 'ok' : 'missing';
  const chips: Chip[] = [];
  if (d.ses.state !== 'off') {
    const s = d.ses.state;
    chips.push({
      label: 'webEmailSending.chk.ses',
      state:
        s === 'verified' ? 'ok' : s === 'failed' ? 'failed' : s === 'error' ? 'error' : 'pending',
    });
  }
  chips.push({ label: 'webEmailSending.chk.dkim', state: dns(c?.dkim) });
  if (d.sendMode !== 'ses') chips.push({ label: 'webEmailSending.chk.spf', state: dns(c?.spf) });
  if (d.ses.state !== 'off')
    chips.push({
      label: 'webEmailSending.chk.mailFrom',
      state: !c || c.mailFrom === null || c.mailFrom === undefined ? 'unknown' : c.mailFrom ? 'ok' : 'missing',
    });
  chips.push({ label: 'webEmailSending.chk.dmarc', state: dns(c?.dmarc) });
  return chips;
}

const HIGH_BOUNCE = 5;
const HIGH_COMPLAINT = 0.1;

function CopyValue({ value }: { value: string }) {
  const { t } = useT();
  return (
    <CopyButton value={value}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? t('webEmailSending.copied') : t('webEmailSending.copy')}>
          <ActionIcon variant="subtle" onClick={copy} aria-label={t('webEmailSending.copy')}>
            {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}

function DomainCard({
  d,
  onCheck,
  onRemove,
  checking,
}: {
  d: SendDomain;
  onCheck: () => void;
  onRemove: () => void;
  checking: boolean;
}) {
  const { t } = useT();
  const high =
    (d.stats.bounceRate ?? 0) > HIGH_BOUNCE || (d.stats.complaintRate ?? 0) > HIGH_COMPLAINT;
  return (
    <Paper withBorder radius="md" p="md">
      <Group justify="space-between" wrap="wrap" gap="xs">
        <Group gap="xs">
          <IconWorldWww size={18} />
          <Text fw={600}>{d.domain}</Text>
          <Badge color={d.verified ? 'green' : 'yellow'} variant="light">
            {d.verified ? t('webEmailSending.ready') : t('webEmailSending.notReady')}
          </Badge>
        </Group>
        <Group gap={4}>
          <Button
            size="compact-sm"
            variant="light"
            leftSection={<IconRefresh size={14} />}
            loading={checking}
            onClick={onCheck}
          >
            {t('webEmailSending.checkAgain')}
          </Button>
          <Tooltip label={t('webEmailSending.remove')}>
            <ActionIcon variant="subtle" color="red" aria-label={t('webEmailSending.remove')} onClick={onRemove}>
              <IconTrash size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <Group gap={6} mt="sm">
        {domainChips(d).map((c) => (
          <Badge key={c.label} color={COLOR[c.state]} variant={c.state === 'ok' ? 'filled' : 'light'}>
            {t(c.label)}: {t(`webEmailSending.st.${c.state}` as AppKey)}
          </Badge>
        ))}
      </Group>

      <Text size="xs" c="dimmed" mt={6}>
        {d.lastCheck?.checkedAt
          ? t('webEmailSending.lastChecked', { time: dayjs(d.lastCheck.checkedAt).format('D MMM, HH:mm') })
          : t('webEmailSending.neverChecked')}
        {' · '}
        {t('webEmailSending.via', { mode: t(`webEmailSending.mode.${d.sendMode}` as AppKey) })}
      </Text>
      {d.lastCheck?.detail && d.lastCheck.detail !== 'all good' && (
        <Text size="xs" c={d.verified ? 'dimmed' : 'orange'} mt={4}>
          {t('webEmailSending.toFix', { detail: d.lastCheck.detail })}
        </Text>
      )}
      {d.ses.state === 'error' && (
        <Alert color="red" variant="light" mt="xs" p="xs">
          <Text size="xs">{t('webEmailSending.sesError', { error: d.ses.error || '' })}</Text>
        </Alert>
      )}
      {d.ses.state === 'failed' && (
        <Alert color="red" variant="light" mt="xs" p="xs">
          <Text size="xs">{t('webEmailSending.sesFailed')}</Text>
        </Alert>
      )}
      {(d.ses.state === 'pending' || d.ses.state === 'not_created') && !d.verified && (
        <Text size="xs" c="dimmed" mt={4}>
          {t('webEmailSending.sesPendingHelp')}
        </Text>
      )}

      <Text size="sm" fw={600} mt="md" mb={4}>
        {t('webEmailSending.recordsTitle')}
      </Text>
      <Table.ScrollContainer minWidth={560}>
        <Table fz="xs" verticalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={60}>{t('webEmailSending.colType')}</Table.Th>
              <Table.Th w={180}>{t('webEmailSending.colName')}</Table.Th>
              <Table.Th>{t('webEmailSending.colValue')}</Table.Th>
              <Table.Th w={40} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {d.records.map((r) => (
              <Table.Tr key={`${r.purpose}-${r.name}`}>
                <Table.Td>{r.type}</Table.Td>
                <Table.Td>
                  <Group gap={4} wrap="nowrap">
                    <Code>{r.name}</Code>
                    <CopyValue value={r.name} />
                  </Group>
                  <Badge size="xs" mt={4} variant="light" color={r.required ? 'blue' : 'gray'}>
                    {r.required ? t('webEmailSending.required') : t('webEmailSending.recommended')}
                  </Badge>
                </Table.Td>
                <Table.Td style={{ wordBreak: 'break-all' }}>
                  <Code>{r.value}</Code>
                  {r.priority !== undefined && (
                    <Text size="xs">{t('webEmailSending.priority', { priority: r.priority })}</Text>
                  )}
                  {r.note && (
                    <Text size="xs" c="dimmed">
                      {r.note}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <CopyValue value={r.value} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Text size="sm" fw={600} mt="md" mb={4}>
        {t('webEmailSending.statsTitle')}
      </Text>
      {d.stats.sent === 0 ? (
        <Text size="xs" c="dimmed">
          {t('webEmailSending.noMail')}
        </Text>
      ) : (
        <>
          <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="xs">
            <Stat label={t('webEmailSending.sent')} value={String(d.stats.sent)} />
            <Stat
              label={t('webEmailSending.bounceRate')}
              value={t('webEmailSending.rateCount', { rate: d.stats.bounceRate ?? 0, count: d.stats.bounces })}
              warn={(d.stats.bounceRate ?? 0) > HIGH_BOUNCE}
            />
            <Stat
              label={t('webEmailSending.complaintRate')}
              value={t('webEmailSending.rateCount', { rate: d.stats.complaintRate ?? 0, count: d.stats.complaints })}
              warn={(d.stats.complaintRate ?? 0) > HIGH_COMPLAINT}
            />
          </SimpleGrid>
          {high && (
            <Alert color="red" variant="light" mt="xs" p="xs" icon={<IconAlertTriangle size={16} />}>
              <Text size="xs">{t('webEmailSending.rateHigh')}</Text>
            </Alert>
          )}
        </>
      )}
    </Paper>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <Paper withBorder radius="sm" p="xs">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={600} c={warn ? 'red' : undefined}>
        {value}
      </Text>
    </Paper>
  );
}

/**
 * Owner: the org's sending domains (several), each with its Amazon SES / DKIM / SPF / DMARC state,
 * the DNS records to add, "Check again", and 30-day bounce / complaint rates.
 */
export function SendDomainsManager() {
  const { t } = useT();
  const qc = useQueryClient();
  const [newDomain, setNewDomain] = useState('');
  const [removing, setRemoving] = useState<SendDomain | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const list = useQuery({
    queryKey: QUERY,
    queryFn: () => api.get<SendDomain[]>('/email/send-domains'),
  });
  const failed = (err: any) =>
    notifications.show({ color: 'red', message: err?.message || t('webEmailSending.failed') });

  const add = useMutation({
    mutationFn: (domain: string) => api.post<SendDomain>('/email/send-domains', { domain }),
    onSuccess: (d) => {
      setNewDomain('');
      notifications.show({ color: 'green', message: t('webEmailSending.added', { domain: d.domain }) });
      qc.invalidateQueries({ queryKey: QUERY });
    },
    onError: failed,
  });
  const check = useMutation({
    mutationFn: (d: SendDomain) => {
      setCheckingId(d.id);
      return api.post<SendDomain>(`/email/send-domains/${d.id}/verify`);
    },
    onSuccess: (d) => {
      qc.setQueryData<SendDomain[]>(QUERY, (old) => (old || []).map((x) => (x.id === d.id ? d : x)));
      notifications.show({ color: d.verified ? 'green' : 'yellow', message: t('webEmailSending.checked', { domain: d.domain }) });
    },
    onError: failed,
    onSettled: () => setCheckingId(null),
  });
  const remove = useMutation({
    mutationFn: (d: SendDomain) => api.delete(`/email/send-domains/${d.id}`),
    onSuccess: (_r, d) => {
      setRemoving(null);
      notifications.show({ color: 'green', message: t('webEmailSending.removed', { domain: d.domain }) });
      qc.invalidateQueries({ queryKey: QUERY });
    },
    onError: failed,
  });

  return (
    <Paper withBorder radius="md" p="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <div>
          <Title order={5}>{t('webEmailSending.title')}</Title>
          <Text size="xs" c="dimmed" maw={640}>
            {t('webEmailSending.intro')}
          </Text>
        </div>
        <Anchor component={Link} href="/dashboard/settings/email/suppressions" size="sm">
          <Group gap={4}>
            <IconMailOff size={14} />
            {t('webEmailSending.suppressionsLink')}
          </Group>
        </Anchor>
      </Group>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (newDomain.trim()) add.mutate(newDomain.trim());
        }}
      >
        <Group gap={6} my="sm" wrap="nowrap">
          <TextInput
            size="sm"
            style={{ flex: 1, maxWidth: 320 }}
            placeholder={t('webEmailSending.placeholder')}
            value={newDomain}
            onChange={(e) => setNewDomain(e.currentTarget.value)}
            aria-label={t('webEmailSending.add')}
          />
          <Button
            type="submit"
            size="sm"
            leftSection={<IconPlus size={14} />}
            loading={add.isPending}
            disabled={!newDomain.trim()}
          >
            {t('webEmailSending.add')}
          </Button>
        </Group>
      </form>

      {list.isLoading ? (
        <Stack gap="xs">
          <Skeleton height={120} radius="md" />
          <Skeleton height={120} radius="md" />
        </Stack>
      ) : list.isError ? (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
          <Group justify="space-between">
            <Text size="sm">{t('webEmailSending.loadError')}</Text>
            <Button size="compact-sm" variant="light" color="red" onClick={() => list.refetch()}>
              {t('webEmailSending.retry')}
            </Button>
          </Group>
        </Alert>
      ) : !list.data?.length ? (
        <Paper withBorder radius="md" p="lg" style={{ borderStyle: 'dashed' }}>
          <Stack align="center" gap={4}>
            <IconWorldWww size={28} />
            <Text fw={600}>{t('webEmailSending.emptyTitle')}</Text>
            <Text size="sm" c="dimmed" ta="center" maw={480}>
              {t('webEmailSending.emptyBody')}
            </Text>
          </Stack>
        </Paper>
      ) : (
        <Stack gap="sm">
          {list.data.map((d) => (
            <DomainCard
              key={d.id}
              d={d}
              checking={checkingId === d.id}
              onCheck={() => check.mutate(d)}
              onRemove={() => setRemoving(d)}
            />
          ))}
        </Stack>
      )}

      <Modal
        opened={!!removing}
        onClose={() => setRemoving(null)}
        title={removing ? t('webEmailSending.removeTitle', { domain: removing.domain }) : ''}
      >
        <Stack>
          <Text size="sm">{t('webEmailSending.removeBody')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRemoving(null)}>
              {t('webEmailSending.cancel')}
            </Button>
            <Button color="red" loading={remove.isPending} onClick={() => removing && remove.mutate(removing)}>
              {t('webEmailSending.remove')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
