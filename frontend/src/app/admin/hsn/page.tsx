'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDebouncedValue } from '@mantine/hooks';
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  CopyButton,
  FileInput,
  Group,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconCheck,
  IconCloudDownload,
  IconCopy,
  IconExternalLink,
  IconListSearch,
  IconSearch,
  IconUpload,
} from '@tabler/icons-react';
import api from '@/utils/api';
import { ErrorBlock, LoadingBlock, PageHeader, TileStat } from '../components/ui';

type HsnStatus = {
  count: number;
  lastUpdatedAt: string | null;
  sourceUrl: string;
  pageUrl: string;
  refreshDays: number;
};
type HsnRow = { code: string; description: string; kind: 'hsn' | 'sac' };

const card = { background: 'var(--color-bg-card)', border: '1px solid var(--color-border-default)' };

const errMsg = (e: unknown) => {
  const d = (e as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof d === 'string' ? d : Array.isArray(d) ? d.join(', ') : 'Something went wrong';
};

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

function LinkRow({ label, url }: { label: string; url: string }) {
  return (
    <Group gap={6} wrap="nowrap" align="center">
      <Text size="sm" c="dimmed" w={200} style={{ flexShrink: 0 }}>
        {label}
      </Text>
      <Anchor href={url} target="_blank" rel="noopener noreferrer" size="sm" style={{ wordBreak: 'break-all' }}>
        {url} <IconExternalLink size={13} />
      </Anchor>
      <CopyButton value={url}>
        {({ copied, copy }) => (
          <ActionIcon variant="subtle" color={copied ? 'green' : 'gray'} onClick={copy} aria-label={copied ? 'Copied' : 'Copy link'}>
            {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
          </ActionIcon>
        )}
      </CopyButton>
    </Group>
  );
}

/** System Console → HSN codes: the shared HSN/SAC list every org searches. GST rates stay per org. */
export default function AdminHsnPage() {
  const qc = useQueryClient();
  const statusQ = useQuery({ queryKey: ['admin', 'hsn', 'status'], queryFn: () => api.get<HsnStatus>('/admin/hsn/status') });
  const [q, setQ] = useState('');
  const [dq] = useDebouncedValue(q.trim(), 300);
  const searchQ = useQuery({
    queryKey: ['admin', 'hsn', 'search', dq],
    queryFn: () => api.get<HsnRow[]>('/admin/hsn/search', { q: dq }),
    enabled: dq.length >= 2,
  });

  const done = (res: { imported: number; total: number }) => {
    qc.invalidateQueries({ queryKey: ['admin', 'hsn'] });
    notifications.show({ color: 'green', message: `HSN list updated: ${res.total.toLocaleString('en-IN')} codes` });
  };
  const refresh = useMutation({
    mutationFn: () => api.post<{ imported: number; total: number }>('/admin/hsn/refresh'),
    onSuccess: done,
    onError: (e) => notifications.show({ color: 'red', message: errMsg(e) }),
  });
  const upload = useMutation({
    mutationFn: async (f: File) =>
      api.post<{ imported: number; total: number }>('/admin/hsn/import', {
        fileData: await toBase64(f),
        fileName: f.name,
        mimeType: f.type || 'application/octet-stream',
      }),
    onSuccess: done,
    onError: (e) => notifications.show({ color: 'red', message: errMsg(e) }),
  });

  const s = statusQ.data;
  return (
    <Stack gap="lg">
      <PageHeader
        icon={<IconListSearch size={22} />}
        title="HSN codes"
        description="The HSN/SAC list every organization searches on proforma invoices. It comes from the GST portal by itself; GST rates are set by each organization."
        actions={
          <Button leftSection={<IconCloudDownload size={16} />} loading={refresh.isPending} onClick={() => refresh.mutate()}>
            Update from GST portal now
          </Button>
        }
      />

      {statusQ.isLoading ? (
        <LoadingBlock h={120} />
      ) : statusQ.isError || !s ? (
        <ErrorBlock error={statusQ.error} onRetry={() => statusQ.refetch()} />
      ) : (
        <>
          <Card padding="lg" radius="md" style={card}>
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <TileStat label="Codes loaded" value={s.count.toLocaleString('en-IN')} />
              <TileStat
                label="Last updated"
                value={s.lastUpdatedAt ? new Date(s.lastUpdatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never'}
              />
              <TileStat label="Auto update" value={`Every ${s.refreshDays} days`} />
            </SimpleGrid>
            {s.count === 0 && (
              <Text size="sm" c="dimmed" mt="sm">
                Not loaded yet. Press &quot;Update from GST portal now&quot; (it also loads by itself a minute after the server starts).
              </Text>
            )}
          </Card>

          <Card padding="lg" radius="md" style={card}>
            <Stack gap="xs">
              <Text fw={700}>Source (GST portal)</Text>
              <LinkRow label="Excel file (direct download)" url={s.sourceUrl} />
              <LinkRow label="GST portal page (Search HSN)" url={s.pageUrl} />
              <Text size="xs" c="dimmed">
                On the portal page: &quot;Download HSN Directory in Excel Format&quot;. If the portal is down for the server, download
                the Excel yourself and upload it below.
              </Text>
              <FileInput
                mt="xs"
                label="Upload HSN Excel / CSV by hand"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                leftSection={<IconUpload size={14} />}
                placeholder="Choose file"
                onChange={(f) => f && upload.mutate(f)}
                disabled={upload.isPending}
                maw={420}
              />
            </Stack>
          </Card>
        </>
      )}

      <Card padding="lg" radius="md" style={card}>
        <Stack gap="sm">
          <Text fw={700}>Check a code</Text>
          <TextInput
            leftSection={<IconSearch size={16} />}
            placeholder="Code (e.g. 6802) or words (e.g. marble)"
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            maw={420}
          />
          {dq.length >= 2 && searchQ.data && (
            searchQ.data.length ? (
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Code</Table.Th>
                    <Table.Th>Type</Table.Th>
                    <Table.Th>Description</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {searchQ.data.map((r) => (
                    <Table.Tr key={r.code}>
                      <Table.Td style={{ fontFamily: 'monospace' }}>{r.code}</Table.Td>
                      <Table.Td>
                        <Badge size="xs" variant="light">
                          {r.kind.toUpperCase()}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{r.description}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            ) : (
              <Text size="sm" c="dimmed">
                Nothing found.
              </Text>
            )
          )}
        </Stack>
      </Card>
    </Stack>
  );
}
