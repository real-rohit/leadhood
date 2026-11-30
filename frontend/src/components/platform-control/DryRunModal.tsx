'use client';

/**
 * Preview-then-confirm for template actions that change tenants (update linked tenants, roll back):
 * opening it runs the dry run and shows what changes in each tenant; nothing is written until the
 * confirm button (or Ctrl/⌘ + Enter). Then the same table shows the result.
 */
import { useEffect, useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Table, Text } from '@mantine/core';
import { Badge } from './Tag';
import { useHotkeys, useMediaQuery } from '@mantine/hooks';
import { fieldList } from './fields';
import { IconCheck } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { OrgPushResult } from './api';
import { LoadingRows, Shortcut, useModKey } from './states';

export function DryRunModal({
  opened,
  title,
  help,
  confirmLabel,
  dryRun,
  run,
  onClose,
}: {
  opened: boolean;
  title: string;
  help: string;
  confirmLabel: string;
  dryRun: () => Promise<OrgPushResult[]>;
  run: () => Promise<{ applied: number; failed: number; results: OrgPushResult[] }>;
  onClose: () => void;
}) {
  const { t } = useT();
  const mod = useModKey();
  const phone = useMediaQuery('(max-width: 36em)') ?? false;
  const [rows, setRows] = useState<OrgPushResult[] | null>(null);
  const [result, setResult] = useState<{ applied: number; failed: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!opened) return;
    setRows(null);
    setResult(null);
    setError(null);
    dryRun()
      .then(setRows)
      .catch((e: Error) => setError(e?.message || t('webPlatform.loadError')));
    // Runs once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const confirm = async () => {
    if (busy || result || !rows) return;
    setBusy(true);
    try {
      const r = await run();
      setRows(r.results);
      setResult({ applied: r.applied, failed: r.failed });
    } catch (e) {
      setError((e as Error)?.message || t('webPlatform.loadError'));
    } finally {
      setBusy(false);
    }
  };
  useHotkeys([['mod+Enter', () => opened && (result ? onClose() : void confirm())]], []);

  return (
    <Modal opened={opened} onClose={() => !busy && onClose()} title={title} size="lg" fullScreen={phone} data-testid="dryrun-modal">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {result ? t('webPlatform.push.finished') : help}
        </Text>
        {error ? <Alert color="danger">{error}</Alert> : null}
        {!rows && !error ? <LoadingRows rows={3} height={32} /> : null}
        {rows && !rows.length ? <Alert color="info">{t('webPlatform.dry.none')}</Alert> : null}
        {rows && rows.length ? (
          <Table.ScrollContainer minWidth={480}>
            <Table data-testid="dryrun-table" verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t('webPlatform.col.tenant')}</Table.Th>
                  <Table.Th>{result ? t('webPlatform.col.result') : t('webPlatform.col.does')}</Table.Th>
                  <Table.Th>{t('webPlatform.col.changes')}</Table.Th>
                  <Table.Th>{t('webPlatform.col.kept')}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((r) => (
                  <Table.Tr key={r.organizationId}>
                    <Table.Td>{r.organizationName ?? r.organizationId}</Table.Td>
                    <Table.Td>
                      {r.ok ? (
                        <Badge size="sm" variant="light" color={result ? 'success' : 'primary'} leftSection={result ? <IconCheck size={11} /> : undefined}>
                          {t(result ? 'webPlatform.op.updated' : r.op === 'create' ? 'webPlatform.op.create' : 'webPlatform.op.update')}
                        </Badge>
                      ) : (
                        <Text size="xs" c="danger" style={{ overflowWrap: 'anywhere' }}>
                          {r.error}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" style={{ overflowWrap: 'anywhere' }}>
                        {r.changes.length ? fieldList(t, r.changes) : t('webPlatform.nothing')}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed" style={{ overflowWrap: 'anywhere' }}>
                        {r.kept.length ? fieldList(t, r.kept) : '—'}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        ) : null}
        {result ? (
          <Alert color={result.failed ? 'warning' : 'success'} variant="light" data-testid="dryrun-result">
            {t('webPlatform.push.done', { applied: result.applied, failed: result.failed })}
          </Alert>
        ) : null}
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap={6}>
            <Shortcut keys={[mod, 'Enter']} />
            <Text size="xs" c="dimmed">
              {t('webPlatform.shortcut.next')}
            </Text>
          </Group>
          <Group gap="xs">
            <Button variant="subtle" onClick={onClose} disabled={busy}>
              {result ? t('webPlatform.close') : t('webPlatform.cancel')}
            </Button>
            {!result ? (
              <Button onClick={() => void confirm()} loading={busy} disabled={!rows} data-testid="dryrun-confirm">
                {confirmLabel}
              </Button>
            ) : null}
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
