'use client';

/**
 * Push a template: 1 choose tenants / copy or linked / version → 2 preview what changes in each
 * tenant (nothing written) → 3 push one tenant at a time with a progress line → 4 a result per
 * tenant, with Undo (each tenant back to what it had) and Retry for the failed ones.
 * Ctrl/⌘ + Enter runs the step's main button.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  MultiSelect,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Stepper,
  Table,
  Text,
} from '@mantine/core';
import { Badge } from './Tag';
import { useHotkeys, useMediaQuery } from '@mantine/hooks';
import { fieldList, plural } from './fields';
import { notifications } from '@mantine/notifications';
import { IconArrowBackUp, IconCheck, IconEye, IconRefresh, IconSend, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { PC_KEYS, platformControlApi, type OrgPushResult, type PushInput, type TemplateDetail, type TemplateMode } from './api';
import { Shortcut, useModKey } from './states';

type Phase = 'choose' | 'preview' | 'pushing' | 'done';
const STEP_LABELS = ['webPlatform.step.choose', 'webPlatform.step.preview', 'webPlatform.step.push', 'webPlatform.step.result'] as const;

function Tally({ results }: { results: OrgPushResult[] }) {
  const { t } = useT();
  const adds = results.filter((r) => r.ok && r.op === 'create').length;
  const updates = results.filter((r) => r.ok && r.op === 'update' && r.changes.length).length;
  const same = results.filter((r) => r.ok && r.op === 'update' && !r.changes.length).length;
  const failed = results.filter((r) => !r.ok).length;
  const cell = (n: number, label: string, color: string) => (
    <div>
      <Text fz={22} fw={700} c={n ? color : 'dimmed'} lh={1.1}>
        {n}
      </Text>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    </div>
  );
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }} data-testid="push-tally">
      {cell(adds, t('webPlatform.tally.adds'), 'success')}
      {cell(updates, t('webPlatform.tally.updates'), 'primary')}
      {cell(same, t('webPlatform.tally.same'), 'dimmed')}
      {cell(failed, t('webPlatform.tally.failed'), 'danger')}
    </SimpleGrid>
  );
}

/** Phones: one block per tenant instead of a table that scrolls sideways. */
function ResultCards({ results, done }: { results: OrgPushResult[]; done?: boolean }) {
  const { t } = useT();
  return (
    <Stack gap="xs" data-testid={done ? 'push-results' : 'push-preview'}>
      {results.map((r) => (
        <Card key={r.organizationId} withBorder radius="md" padding="sm">
          <Text size="sm" fw={600} style={{ overflowWrap: 'anywhere' }}>
            {r.organizationName ?? r.organizationId}
          </Text>
          {r.fromVersion != null ? (
            <Text size="xs" c="dimmed">
              {t('webPlatform.push.wasOn', { v: r.fromVersion })}
            </Text>
          ) : null}
          {r.ok ? (
            <>
              <Badge mt={6} size="sm" variant="light" color={r.op === 'create' ? 'success' : 'primary'}>
                {t(done ? (r.op === 'create' ? 'webPlatform.op.created' : 'webPlatform.op.updated') : r.op === 'create' ? 'webPlatform.op.create' : 'webPlatform.op.update')}
              </Badge>
              <Text size="xs" mt={6}>
                <Text span size="xs" c="dimmed">
                  {t('webPlatform.col.changes')}:{' '}
                </Text>
                {r.changes.length ? fieldList(t, r.changes) : t('webPlatform.nothing')}
              </Text>
              {r.kept.length ? (
                <Text size="xs" mt={2}>
                  <Text span size="xs" c="dimmed">
                    {t('webPlatform.col.kept')}:{' '}
                  </Text>
                  {fieldList(t, r.kept)}
                </Text>
              ) : null}
            </>
          ) : (
            <Text size="xs" c="danger" mt={6} style={{ overflowWrap: 'anywhere' }}>
              {r.error}
            </Text>
          )}
        </Card>
      ))}
    </Stack>
  );
}

function ResultsTable({ results, done, phone }: { results: OrgPushResult[]; done?: boolean; phone?: boolean }) {
  const { t } = useT();
  if (phone) return <ResultCards results={results} done={done} />;
  return (
    <Table.ScrollContainer minWidth={520}>
      <Table data-testid={done ? 'push-results' : 'push-preview'} verticalSpacing="xs">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('webPlatform.col.tenant')}</Table.Th>
            <Table.Th>{done ? t('webPlatform.col.result') : t('webPlatform.col.does')}</Table.Th>
            <Table.Th>{t('webPlatform.col.changes')}</Table.Th>
            <Table.Th>{t('webPlatform.col.kept')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {results.map((r) => (
            <Table.Tr key={r.organizationId}>
              <Table.Td>
                <Text size="sm">{r.organizationName ?? r.organizationId}</Text>
                {r.fromVersion != null ? (
                  <Text size="xs" c="dimmed">
                    {t('webPlatform.push.wasOn', { v: r.fromVersion })}
                  </Text>
                ) : null}
              </Table.Td>
              <Table.Td>
                {r.ok ? (
                  <Badge
                    size="sm"
                    variant="light"
                    color={r.op === 'create' ? 'success' : 'primary'}
                    leftSection={done ? <IconCheck size={11} /> : undefined}
                  >
                    {t(done ? (r.op === 'create' ? 'webPlatform.op.created' : 'webPlatform.op.updated') : r.op === 'create' ? 'webPlatform.op.create' : 'webPlatform.op.update')}
                  </Badge>
                ) : (
                  <Group gap={4} wrap="nowrap" align="flex-start">
                    <IconX size={14} color="var(--color-status-danger-fg)" />
                    <Text size="xs" c="danger" style={{ overflowWrap: 'anywhere' }}>
                      {r.error}
                    </Text>
                  </Group>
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
  );
}

export function PushModal({ detail, opened, onClose }: { detail: TemplateDetail; opened: boolean; onClose: () => void }) {
  const { t } = useT();
  const mod = useModKey();
  const phone = useMediaQuery('(max-width: 36em)') ?? false;
  const qc = useQueryClient();
  const [orgIds, setOrgIds] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [mode, setMode] = useState<TemplateMode>('linked');
  const [version, setVersion] = useState<string>(String(detail.template.currentVersion));
  const [force, setForce] = useState(false);
  const [phase, setPhase] = useState<Phase>('choose');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<OrgPushResult[]>([]);
  const [done, setDone] = useState<OrgPushResult[]>([]);
  const [progress, setProgress] = useState<{ at: number; of: number; name: string }>({ at: 0, of: 0, name: '' });
  const [undoing, setUndoing] = useState(false);
  const [undone, setUndone] = useState(false);
  const tenants = useQuery({ queryKey: PC_KEYS.tenants, queryFn: () => platformControlApi.tenants(), enabled: opened, staleTime: 60_000 });

  useEffect(() => {
    if (!opened) return;
    setPhase('choose');
    setPreview([]);
    setDone([]);
    setUndone(false);
    setVersion(String(detail.template.currentVersion));
  }, [opened, detail.template.currentVersion]);

  const input = useCallback(
    (over: Partial<PushInput> = {}): PushInput => ({ organizationIds: all ? undefined : orgIds, all, mode, version: Number(version), force, ...over }),
    [all, orgIds, mode, version, force],
  );
  const picked = all || orgIds.length > 0;
  const fail = (e: unknown) => notifications.show({ color: 'danger', message: (e as Error)?.message || t('webPlatform.loadError') });

  const runPreview = async () => {
    if (!picked || busy) return;
    setBusy(true);
    try {
      const r = await platformControlApi.preview(detail.template.id, input());
      setPreview(r.results);
      setPhase('preview');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  /** One tenant per request, so the progress line is real and one failure stops nothing. */
  const pushEach = async (targets: OrgPushResult[], over: (r: OrgPushResult) => Partial<PushInput> = () => ({})) => {
    const out: OrgPushResult[] = [];
    setProgress({ at: 0, of: targets.length, name: targets[0]?.organizationName ?? '' });
    for (let i = 0; i < targets.length; i++) {
      const target = targets[i];
      setProgress({ at: i, of: targets.length, name: target.organizationName ?? '' });
      try {
        const r = await platformControlApi.push(detail.template.id, { ...input(), all: false, organizationIds: [target.organizationId], ...over(target) });
        out.push(...r.results.map((x) => ({ ...x, fromVersion: target.fromVersion, fromMode: target.fromMode })));
      } catch (e) {
        out.push({ ...target, ok: false, changes: [], kept: [], error: (e as Error)?.message || 'Push failed' });
      }
    }
    setProgress({ at: targets.length, of: targets.length, name: '' });
    return out;
  };

  const runPush = async () => {
    if (busy) return;
    const targets = preview.filter((r) => r.ok);
    if (!targets.length) return;
    setBusy(true);
    setPhase('pushing');
    const out = await pushEach(targets);
    setDone(out);
    setPhase('done');
    setBusy(false);
    void qc.invalidateQueries({ queryKey: PC_KEYS.all });
  };

  const retryFailed = async () => {
    const failed = done.filter((r) => !r.ok);
    if (!failed.length || busy) return;
    setBusy(true);
    setPhase('pushing');
    const again = await pushEach(failed);
    setDone((d) => d.map((r) => again.find((a) => a.organizationId === r.organizationId) ?? r));
    setPhase('done');
    setBusy(false);
    void qc.invalidateQueries({ queryKey: PC_KEYS.all });
  };

  /** Undo: every tenant that had an earlier version gets it back (forced, so this push's fields go too). */
  const undoable = useMemo(() => done.filter((r) => r.ok && r.fromVersion != null), [done]);
  const firstTime = done.filter((r) => r.ok && r.fromVersion == null).length;
  const undo = async () => {
    if (!undoable.length || undoing) return;
    setUndoing(true);
    try {
      const back = await pushEach(undoable, (r) => ({ version: r.fromVersion!, mode: r.fromMode ?? 'copy', force: true }));
      const failed = back.filter((r) => !r.ok).length;
      setUndone(true);
      notifications.show({ color: failed ? 'warning' : 'success', message: t('webPlatform.push.undone', { n: back.length - failed, failed }) });
      void qc.invalidateQueries({ queryKey: PC_KEYS.all });
    } finally {
      setUndoing(false);
    }
  };

  const primary = () => {
    if (phase === 'choose') void runPreview();
    else if (phase === 'preview') void runPush();
    else if (phase === 'done') onClose();
  };
  // [] = also while typing in a field (a modifier combo never types text).
  useHotkeys([['mod+Enter', () => opened && primary()]], []);

  const step = phase === 'choose' ? 0 : phase === 'preview' ? 1 : phase === 'pushing' ? 2 : 3;
  const okCount = preview.filter((r) => r.ok).length;
  const pct = progress.of ? Math.round((progress.at / progress.of) * 100) : 0;

  return (
    <Modal opened={opened} onClose={() => !busy && onClose()} size="xl" fullScreen={phone} title={t('webPlatform.push.title', { name: detail.template.name })} data-testid="push-modal">
      <Stack gap="md">
        {phone ? (
          <Stack gap={4} data-testid="push-steps">
            <Text size="xs" c="dimmed">
              {t('webPlatform.step.of', { at: step + 1, of: 4 })}
            </Text>
            <Text fw={600}>{t(STEP_LABELS[step])}</Text>
            <Progress value={((step + 1) / 4) * 100} size="xs" aria-hidden />
          </Stack>
        ) : (
          <Stepper active={step} size="xs" allowNextStepsSelect={false} onStepClick={(s) => s === 0 && phase === 'preview' && setPhase('choose')} data-testid="push-steps">
            {STEP_LABELS.map((k) => (
              <Stepper.Step key={k} label={t(k)} />
            ))}
          </Stepper>
        )}

        {phase === 'choose' ? (
          <Stack gap="sm">
            <MultiSelect
              label={t('webPlatform.push.tenants')}
              placeholder={t('webPlatform.push.tenantsPlaceholder')}
              data={(tenants.data?.organizations ?? []).map((o) => ({ value: o.id, label: o.name }))}
              value={orgIds}
              onChange={setOrgIds}
              disabled={all}
              searchable
              data-testid="push-tenants"
            />
            <Checkbox label={t('webPlatform.push.all')} checked={all} onChange={(e) => setAll(e.currentTarget.checked)} data-testid="push-all" />
            <Group gap="md" wrap="wrap" align="flex-end">
              <div>
                <Text size="sm" fw={500} mb={4}>
                  {t('webPlatform.push.mode')}
                </Text>
                <SegmentedControl
                  value={mode}
                  onChange={(v) => setMode(v as TemplateMode)}
                  data={[
                    { value: 'linked', label: t('webPlatform.mode.linked') },
                    { value: 'copy', label: t('webPlatform.mode.copy') },
                  ]}
                  data-testid="push-mode"
                />
              </div>
              <Select
                label={t('webPlatform.push.version')}
                data={detail.versions.map((v) => ({ value: String(v.version), label: `v${v.version}${v.note ? ` · ${v.note}` : ''}` }))}
                value={version}
                onChange={(v) => setVersion(v ?? String(detail.template.currentVersion))}
                allowDeselect={false}
                w={{ base: '100%', sm: 260 }}
              />
            </Group>
            <Checkbox label={t('webPlatform.push.force')} checked={force} onChange={(e) => setForce(e.currentTarget.checked)} />
            <Alert color="info" variant="light">
              {t(mode === 'linked' ? 'webPlatform.push.linkedHelp' : 'webPlatform.push.copyHelp')}
            </Alert>
          </Stack>
        ) : null}

        {phase === 'preview' ? (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {t('webPlatform.push.previewHelp')}
            </Text>
            <Tally results={preview} />
            <ResultsTable results={preview} phone={phone} />
          </Stack>
        ) : null}

        {phase === 'pushing' ? (
          <Stack gap={6} data-testid="push-progress">
            <Group justify="space-between" wrap="wrap">
              <Text size="sm" fw={500}>
                {t('webPlatform.push.progress', { at: Math.min(progress.at + 1, progress.of), of: progress.of })}
              </Text>
              <Text size="sm" c="dimmed">
                {progress.name}
              </Text>
            </Group>
            <Progress value={pct} animated aria-label={t('webPlatform.step.push')} />
          </Stack>
        ) : null}

        {phase === 'done' ? (
          <Stack gap="sm">
            <Alert color={done.some((r) => !r.ok) ? 'warning' : 'success'} variant="light" data-testid="push-summary">
              {t('webPlatform.push.done', { applied: done.filter((r) => r.ok).length, failed: done.filter((r) => !r.ok).length })}{' '}
              {t('webPlatform.push.finished')}
            </Alert>
            <Tally results={done} />
            <ResultsTable results={done} done phone={phone} />
            {undoable.length ? (
              <Alert color="neutral" variant="light" icon={<IconArrowBackUp size={16} />}>
                <Group justify="space-between" wrap="wrap" gap="xs">
                  <Text size="sm">{undone ? t('webPlatform.push.undoneNote') : plural(t, 'webPlatform.push.undoHelp', undoable.length)}</Text>
                  {!undone ? (
                    <Button size="xs" variant="default" leftSection={<IconArrowBackUp size={14} />} loading={undoing} onClick={() => void undo()} data-testid="push-undo">
                      {t('webPlatform.push.undo')}
                    </Button>
                  ) : null}
                </Group>
              </Alert>
            ) : null}
            {firstTime ? (
              <Text size="xs" c="dimmed">
                {plural(t, 'webPlatform.push.firstTime', firstTime)}
              </Text>
            ) : null}
          </Stack>
        ) : null}

        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap={6}>
            <Shortcut keys={[mod, 'Enter']} />
            <Text size="xs" c="dimmed">
              {t('webPlatform.shortcut.next')}
            </Text>
          </Group>
          <Group gap="xs">
            {phase === 'preview' ? (
              <Button variant="subtle" onClick={() => setPhase('choose')}>
                {t('webPlatform.back')}
              </Button>
            ) : phase !== 'pushing' ? (
              <Button variant="subtle" onClick={onClose}>
                {phase === 'done' ? t('webPlatform.close') : t('webPlatform.cancel')}
              </Button>
            ) : null}
            {phase === 'choose' ? (
              <Button leftSection={<IconEye size={14} />} disabled={!picked} loading={busy} onClick={() => void runPreview()} data-testid="push-preview-btn">
                {t('webPlatform.push.preview')}
              </Button>
            ) : null}
            {phase === 'preview' ? (
              <Button leftSection={<IconSend size={14} />} disabled={!okCount} onClick={() => void runPush()} data-testid="push-confirm">
                {plural(t, 'webPlatform.push.confirm', okCount)}
              </Button>
            ) : null}
            {phase === 'done' && done.some((r) => !r.ok) ? (
              <Button variant="light" color="warning" leftSection={<IconRefresh size={14} />} onClick={() => void retryFailed()} data-testid="push-retry">
                {t('webPlatform.push.retry')}
              </Button>
            ) : null}
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
