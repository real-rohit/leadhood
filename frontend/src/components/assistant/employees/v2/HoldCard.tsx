'use client';

import { useState } from 'react';
import { Badge, Button, Card, Checkbox, Group, Image, Modal, Stack, Table, Text, Textarea } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { IconCheck, IconPencil, IconWorld, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import { useMotionMs } from '@/components/assistant/motion';
import { AiEmployeesV2Service, V2_KEYS, type Hold, type HoldDecision } from '@/services/ai-employees-v2.service';
import { EmployeeAvatar } from '../EmployeeAvatar';
import { inr, textOf, toolLabel } from './v2Util';

const show = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v));

/** Old → new per field: a contact edit's diff, or the edited args against the asked ones. */
function diffRows(hold: Hold): Array<{ key: string; before: string; after: string }> {
  const before = hold.preview.before;
  const after = hold.preview.after;
  if (before && after && typeof before === 'object' && typeof after === 'object') {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.map((key) => ({ key, before: show(before[key]), after: show(after[key]) })).filter((r) => r.before !== r.after);
  }
  return Object.entries(hold.editedArgs ?? hold.args)
    .filter(([k]) => !k.startsWith('_') && k !== 'screenshotId')
    .slice(0, 12)
    .map(([key, v]) => ({ key, before: hold.editedArgs ? show(hold.args[key]) : '', after: show(v) }));
}

function BrowserThumb({ screenshotId, alt }: { screenshotId: string; alt: string }) {
  const q = useQuery({ queryKey: V2_KEYS.screenshot(screenshotId), queryFn: () => AiEmployeesV2Service.screenshotUrl(screenshotId), retry: false, staleTime: 10 * 60_000 });
  if (!q.data?.url) return null;
  return <Image src={q.data.url} alt={alt} w={160} radius="sm" fit="cover" />;
}

/**
 * One held action (plan §2 "Approvals"): effect, text or diff, recipients, ₹, trigger, reason, expiry,
 * with Approve · Edit & approve · Always allow like this · No, because…
 */
export function HoldCard({
  hold,
  selected,
  onSelect,
  onDecide,
  deciding,
}: {
  hold: Hold;
  selected?: boolean;
  onSelect?: (on: boolean) => void;
  onDecide: (d: HoldDecision) => void;
  deciding?: boolean;
}) {
  const { t, locale } = useT();
  const ms = useMotionMs('standard');
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [argsText, setArgsText] = useState('');
  const [argsError, setArgsError] = useState('');
  const [alwaysAllow, setAlwaysAllow] = useState(false);
  const pending = hold.status === 'pending' && !hold.stale;
  const rows = diffRows(hold);
  const effect = typeof hold.preview.text === 'string' ? hold.preview.text : typeof hold.preview.effect === 'string' ? hold.preview.effect : '';
  const trigger = hold.trigger
    ? hold.trigger.viaEvent
      ? t('webEmployeesV2.hold.trigger.event')
      : hold.trigger.viaWakeup
        ? t('webEmployeesV2.hold.trigger.wakeup')
        : hold.trigger.kind === 'schedule'
          ? t('webEmployeesV2.hold.trigger.duty', { duty: hold.trigger.dutyKind ?? '' })
          : t('webEmployeesV2.hold.trigger.person')
    : t('webEmployeesV2.hold.trigger.person');

  return (
    <Card withBorder radius="md" padding="md" opacity={hold.stale ? 0.7 : 1}>
      <Stack gap="xs">
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Group gap="sm" wrap="nowrap">
            {onSelect && pending ? <Checkbox checked={!!selected} onChange={(e) => onSelect(e.currentTarget.checked)} aria-label={t('webEmployeesV2.hold.select')} /> : null}
            {hold.employeeAvatar ? <EmployeeAvatar avatar={hold.employeeAvatar} size={32} /> : null}
            <div>
              <Text fw={600} size="sm">
                {hold.sponsorName ? t('webEmployeesV2.actor', { name: hold.employeeName ?? '', sponsor: hold.sponsorName }) : hold.employeeName}
              </Text>
              <Text size="sm">
                {toolLabel(hold.tool)}
                {hold.leadName ? ` · ${hold.leadName}` : ''}
              </Text>
            </div>
          </Group>
          <Group gap={6}>
            <Badge variant="light" color={hold.tier >= 5 ? 'danger' : hold.tier >= 3 ? 'warning' : 'info'}>
              T{hold.tier}
            </Badge>
            {hold.stale ? (
              <Badge variant="light" color="neutral">
                {t('webEmployeesV2.hold.superseded')}
              </Badge>
            ) : hold.status !== 'pending' ? (
              <Badge variant="light" color={hold.status === 'rejected' ? 'danger' : hold.status === 'executed' || hold.status === 'approved' ? 'success' : 'neutral'}>
                {t(`webEmployeesV2.hold.status.${hold.status}` as never)}
              </Badge>
            ) : null}
          </Group>
        </Group>

        {hold.reason ? (
          <Text size="sm" c="dimmed">
            {t('webEmployeesV2.hold.why')} {textOf(t, hold.reason)}
          </Text>
        ) : null}
        {effect ? (
          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} className="vq-emp-list">
            {effect}
          </Text>
        ) : null}
        {rows.length ? (
          <Table withRowBorders={false} verticalSpacing={2} fz="xs">
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td c="dimmed">{r.key}</Table.Td>
                  <Table.Td>{r.before ? <s>{r.before}</s> : null}</Table.Td>
                  <Table.Td>{r.after}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        ) : null}

        {hold.browser ? (
          <Group gap="sm" align="flex-start" wrap="nowrap">
            {hold.browser.screenshotId ? <BrowserThumb screenshotId={hold.browser.screenshotId} alt={t('webEmployeesV2.hold.screenshot')} /> : null}
            <Stack gap={2}>
              <Group gap={4}>
                <IconWorld size={14} />
                <Text size="xs">{hold.browser.origin ?? ''}</Text>
              </Group>
              <Text size="xs" c="dimmed">
                {t('webEmployeesV2.hold.browserLine')}
              </Text>
            </Stack>
          </Group>
        ) : null}

        <Group gap="md">
          <Text size="xs" c="dimmed">
            {t('webEmployeesV2.hold.recipients', { n: hold.recipients })}
          </Text>
          {hold.amountInr != null ? (
            <Text size="xs" c="dimmed">
              {inr(hold.amountInr, locale)}
            </Text>
          ) : null}
          <Text size="xs" c="dimmed">
            {trigger}
          </Text>
          <Text size="xs" c="dimmed">
            {t('webEmployeesV2.hold.asked', { when: agoLabel(hold.createdAt, locale, t) })}
          </Text>
          {pending && hold.expiresAt ? (
            <Text size="xs" c="dimmed">
              {t('webEmployeesV2.hold.expires', { when: new Date(hold.expiresAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) })}
            </Text>
          ) : null}
        </Group>
        {!pending && hold.decidedBy ? (
          <Text size="xs" c="dimmed">
            {t('webEmployeesV2.hold.decidedBy', { name: hold.decidedBy.name ?? '' })}
            {hold.decisionNote ? ` · ${hold.decisionNote}` : ''}
          </Text>
        ) : null}

        {pending ? (
          <Group gap="xs" justify="space-between" mt={4}>
            {hold.alwaysAllowable ? (
              <Checkbox size="xs" label={t('webEmployeesV2.hold.alwaysAllow')} checked={alwaysAllow} onChange={(e) => setAlwaysAllow(e.currentTarget.checked)} />
            ) : (
              <span />
            )}
            <Group gap="xs">
              <Button size="compact-sm" variant="subtle" color="danger" leftSection={<IconX size={14} />} onClick={() => setRejecting(true)}>
                {t('webEmployeesV2.hold.reject')}
              </Button>
              <Button
                size="compact-sm"
                variant="default"
                leftSection={<IconPencil size={14} />}
                onClick={() => {
                  setArgsText(JSON.stringify(hold.editedArgs ?? hold.args, null, 2));
                  setArgsError('');
                  setEditing(true);
                }}
              >
                {t('webEmployeesV2.hold.editApprove')}
              </Button>
              <Button size="compact-sm" leftSection={<IconCheck size={14} />} loading={deciding} onClick={() => onDecide({ action: 'approve', alwaysAllow: alwaysAllow || undefined })}>
                {t('webEmployeesV2.hold.approve')}
              </Button>
            </Group>
          </Group>
        ) : null}
      </Stack>

      <Modal opened={rejecting} onClose={() => setRejecting(false)} title={t('webEmployeesV2.hold.rejectTitle')} transitionProps={{ duration: ms }}>
        <Stack gap="sm">
          <Textarea label={t('webEmployeesV2.hold.because')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={2} maxLength={500} data-autofocus />
          <Group justify="flex-end">
            <Button
              color="danger"
              disabled={!note.trim()}
              loading={deciding}
              onClick={() => {
                onDecide({ action: 'reject', note: note.trim() });
                setRejecting(false);
              }}
            >
              {t('webEmployeesV2.hold.reject')}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={editing} onClose={() => setEditing(false)} title={t('webEmployeesV2.hold.editTitle')} size="lg" transitionProps={{ duration: ms }}>
        <Stack gap="sm">
          <Textarea value={argsText} onChange={(e) => setArgsText(e.currentTarget.value)} autosize minRows={6} maxRows={20} ff="monospace" error={argsError || undefined} />
          <Group justify="flex-end">
            <Button
              loading={deciding}
              onClick={() => {
                try {
                  const editedArgs = JSON.parse(argsText) as Record<string, unknown>;
                  onDecide({ action: 'approve', editedArgs, alwaysAllow: alwaysAllow || undefined });
                  setEditing(false);
                } catch {
                  setArgsError(t('webEmployeesV2.hold.badJson'));
                }
              }}
            >
              {t('webEmployeesV2.hold.approve')}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
