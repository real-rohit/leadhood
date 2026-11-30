'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Code,
  CopyButton,
  Group,
  List,
  Loader,
  Stack,
  Table,
  Text,
  TextInput,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBackUp,
  IconArrowLeft,
  IconCheck,
  IconCopy,
  IconDownload,
  IconPalette,
  IconPencil,
  IconShieldCheck,
  IconX,
} from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/utils/permissions';
import { WebsiteCheckService } from '@/services/website-check.service';
import { SiteImportService, type OwnershipProof, type SiteImport } from '@/services/site-import.service';

const PROOF_LABEL: Record<OwnershipProof, AppKey> = {
  cms: 'webImport.proofCms',
  search_console: 'webImport.proofSearchConsole',
  widget: 'webImport.proofWidget',
  meta_tag: 'webImport.proofMetaTag',
};
const SKIP_LABEL: Record<string, AppKey> = {
  not_needed: 'webImport.skipNotNeeded',
  unreadable: 'webImport.skipUnreadable',
  empty: 'webImport.skipEmpty',
  limit: 'webImport.skipLimit',
};
const path = (u: string) => u.replace(/^https?:\/\/[^/]+/, '') || '/';

/** G7.6: bring the business's existing website into its Leadhood site. */
export default function WebsiteImportPage() {
  const { t } = useT();
  const { hasPermission } = usePermissions();
  const canImport = hasPermission(Permission.MANAGE_SETTINGS);
  const queryClient = useQueryClient();
  const [url, setUrl] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);

  const { data: latest } = useQuery({
    queryKey: ['site-import'],
    queryFn: () => SiteImportService.latest(),
    refetchInterval: (q) => (q.state.data?.status === 'running' ? 3000 : false),
  });
  // The address starts as the website Leadhood last checked.
  const { data: history = [] } = useQuery({ queryKey: ['website-checks'], queryFn: () => WebsiteCheckService.list() });
  const address = url ?? latest?.url ?? history.find((h) => h.status === 'done')?.url ?? '';

  const ownership = useMutation({
    mutationFn: () => SiteImportService.ownership(address),
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const start = useMutation({
    mutationFn: () => SiteImportService.start(address, consent),
    onSuccess: (row) => {
      queryClient.setQueryData(['site-import'], row);
      setConsent(false);
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });
  const undo = useMutation({
    mutationFn: (id: string) => SiteImportService.undo(id),
    onSuccess: (row) => {
      queryClient.setQueryData(['site-import'], row);
      notifications.show({ color: 'green', message: t('webImport.undone') });
    },
    onError: (err: Error) => notifications.show({ color: 'red', message: err.message }),
  });

  const running = latest?.status === 'running';
  const proof = ownership.data;
  return (
    <Box maw={1000}>
      <Button component={Link} href="/dashboard/website" variant="subtle" size="xs" leftSection={<IconArrowLeft size={14} />} mb="xs">
        {t('webMore.website.visualBack')}
      </Button>
      <Title order={2}>{t('webImport.title')}</Title>
      <Text c="dimmed" mb="md" maw={760}>
        {t('webImport.subtitle')}
      </Text>

      <Stack gap="md">
        {running ? (
          <Card withBorder radius="md" p="md">
            <Group gap="sm">
              <Loader size="sm" />
              <Text>{t('webImport.running', { url: latest.url.replace(/^https?:\/\//, '') })}</Text>
            </Group>
          </Card>
        ) : !canImport ? (
          <Alert color="info" variant="light">
            <Text size="sm">{t('webImport.askOwner')}</Text>
          </Alert>
        ) : (
          <Card withBorder radius="md" p="md">
            <Stack gap="sm">
              <Group align="flex-end" wrap="wrap">
                <TextInput
                  label={t('webImport.urlLabel')}
                  placeholder="www.yourbusiness.com"
                  value={address}
                  onChange={(e) => {
                    setUrl(e.currentTarget.value);
                    ownership.reset();
                  }}
                  style={{ flex: 1, minWidth: 260 }}
                />
                <Button variant="default" leftSection={<IconShieldCheck size={16} />} disabled={!address.trim()} loading={ownership.isPending} onClick={() => ownership.mutate()}>
                  {proof && !proof.verified ? t('webImport.checkAgain') : t('webImport.checkOwner')}
                </Button>
              </Group>

              {proof?.verified && (
                <Alert color="success" variant="light" icon={<IconShieldCheck size={16} />} p="xs">
                  <Text size="sm">{t('webImport.verified', { how: t(PROOF_LABEL[proof.proof!]) })}</Text>
                </Alert>
              )}
              {proof && !proof.verified && (
                <Alert color="warning" variant="light" p="sm">
                  <Text size="sm" fw={600} mb={4}>
                    {t('webImport.notVerified')}
                  </Text>
                  <Text size="sm" mb={6}>
                    {t('webImport.metaHelp')}
                  </Text>
                  <Group gap={4} wrap="nowrap" align="flex-start">
                    <Code block style={{ flex: 1, minWidth: 0, wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
                      {proof.metaTag}
                    </Code>
                    <CopyButton value={proof.metaTag}>
                      {({ copied, copy }) => (
                        <Tooltip label={copied ? t('app.copied') : t('app.copy')}>
                          <ActionIcon variant="subtle" onClick={copy} aria-label={t('app.copy')}>
                            {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </CopyButton>
                  </Group>
                  <Text size="xs" c="dimmed" mt={6}>
                    {t('webImport.otherWays')}
                  </Text>
                </Alert>
              )}

              {proof?.verified && (
                <>
                  <Text size="sm">{t('webImport.whatHappens')}</Text>
                  <List size="sm" spacing={2}>
                    <List.Item>{t('webImport.what1')}</List.Item>
                    <List.Item>{t('webImport.what2')}</List.Item>
                    <List.Item>{t('webImport.what3')}</List.Item>
                  </List>
                  <Checkbox label={t('webImport.consent')} checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} />
                  <Group>
                    <Button leftSection={<IconDownload size={16} />} disabled={!consent} loading={start.isPending} onClick={() => start.mutate()}>
                      {t('webImport.start')}
                    </Button>
                  </Group>
                </>
              )}
            </Stack>
          </Card>
        )}

        {latest && latest.status !== 'running' && <Result row={latest} canUndo={canImport} undoing={undo.isPending} onUndo={() => undo.mutate(latest.id)} />}
      </Stack>
    </Box>
  );
}

function Result({ row, canUndo, undoing, onUndo }: { row: SiteImport; canUndo: boolean; undoing: boolean; onUndo: () => void }) {
  const { t } = useT();
  if (row.status === 'failed') {
    return (
      <Card withBorder radius="md" p="md">
        <Group gap="sm" align="flex-start">
          <ThemeIcon color="danger" variant="light">
            <IconX size={16} />
          </ThemeIcon>
          <div>
            <Text fw={600}>{t('webImport.failed')}</Text>
            <Text size="sm">{row.error}</Text>
          </div>
        </Group>
      </Card>
    );
  }
  const r = row.report;
  if (!r) return null;
  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" wrap="wrap" mb="xs">
        <Text fw={600}>
          {row.status === 'undone' ? t('webImport.resultUndone') : t('webImport.resultTitle', { n: r.pages.length, photos: r.photos.copied })}
        </Text>
        {row.status === 'done' && (
          <Group gap="xs">
            <Button component={Link} href="/dashboard/website?tab=pages" size="xs" variant="light" leftSection={<IconPencil size={14} />}>
              {t('webImport.openEditor')}
            </Button>
            <Button component={Link} href="/dashboard/website?tab=design" size="xs" variant="light" leftSection={<IconPalette size={14} />}>
              {t('webImport.styleIt')}
            </Button>
            {canUndo && (
              <Button size="xs" variant="subtle" color="danger" leftSection={<IconArrowBackUp size={14} />} loading={undoing} onClick={onUndo}>
                {t('webImport.undo')}
              </Button>
            )}
          </Group>
        )}
      </Group>
      {row.status === 'done' && (
        <Text size="sm" c="dimmed" mb="sm">
          {r.createdSite ? t('webImport.createdSite') : t('webImport.draftOnly')}
        </Text>
      )}
      <Table.ScrollContainer minWidth={520}>
        <Table fz="sm" verticalSpacing={4}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('webImport.colOld')}</Table.Th>
              <Table.Th>{t('webImport.colNew')}</Table.Th>
              <Table.Th>{t('webImport.colSections')}</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {r.pages.map((p) => (
              <Table.Tr key={p.oldUrl}>
                <Table.Td style={{ wordBreak: 'break-all' }}>
                  <Anchor href={p.oldUrl} target="_blank" rel="noopener noreferrer" size="sm">
                    {path(p.oldUrl)}
                  </Anchor>
                </Table.Td>
                <Table.Td>
                  {p.newPath} <Text span size="xs" c="dimmed">({p.title})</Text>
                </Table.Td>
                <Table.Td>{p.sections}</Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="light" color={p.action === 'added' ? 'success' : 'neutral'}>
                    {p.action === 'added' ? t('webImport.added') : t('webImport.updated')}
                  </Badge>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Text size="sm" mt="sm">
        {t('webImport.photos', { copied: r.photos.copied, skipped: r.photos.skipped })}
        {r.contactFilled.length ? ` ${t('webImport.contactFilled', { what: r.contactFilled.join(', ') })}` : ''}
      </Text>
      {r.skippedPages.length > 0 && (
        <Text size="xs" c="dimmed" mt={6}>
          {t('webImport.skipped')}: {r.skippedPages.slice(0, 12).map((s) => `${path(s.url)} (${t(SKIP_LABEL[s.reason])})`).join(', ')}
        </Text>
      )}
      {row.status === 'done' && (
        <Text size="xs" c="dimmed" mt={6}>
          {t('webImport.redirectNote')}
        </Text>
      )}
    </Card>
  );
}
