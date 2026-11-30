'use client';

import { Group, Paper, Text } from '@mantine/core';
import {
  IconPhoneIncoming,
  IconPhoneOutgoing,
  IconPhoneX,
} from '@tabler/icons-react';
import { formatCallDuration, type CallLogItem } from '@/services/calls.service';
import { callRecordingLabel } from '@/utils/call-timeline';
import { formatMessageDateTime } from '@/utils/chat-datetime';
import { useT } from '@/i18n/app';

/** A phone call from the call log, shown in the thread until its recording lands. */
export function ChatCallLogCard({ call, at }: { call: CallLogItem; at: Date }) {
  const { t } = useT();
  const direction = (call.callDirection || '').toLowerCase();
  const connected = call.isConnected === true;
  const missed = direction === 'missed' || call.disposition === 'missed';
  const label = missed
    ? t('webWork.chat.missedCall')
    : direction === 'incoming'
      ? t('webWork.chat.incomingCall')
      : direction === 'outgoing'
        ? t('webWork.chat.outgoingCall')
        : t('webWork.chat.call');
  const Icon = !connected ? IconPhoneX : direction === 'incoming' ? IconPhoneIncoming : IconPhoneOutgoing;
  const detail = connected
    ? formatCallDuration(call.durationSeconds)
    : missed
      ? null
      : t('webWork.chat.notConnected');
  return (
    <Paper
      p="xs"
      radius="md"
      style={{
        alignSelf: 'center',
        width: '100%',
        maxWidth: 560,
        margin: '6px 0',
        background: 'color-mix(in srgb, var(--mantine-color-primary-6) 6%, transparent)',
        border: '1px dashed color-mix(in srgb, var(--mantine-color-primary-6) 35%, transparent)',
      }}
    >
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Group gap={6} wrap="nowrap">
          <Icon size={14} color={connected ? 'var(--color-action-primary)' : 'var(--color-status-danger-fg)'} />
          <Text size="xs" fw={700} c={connected ? 'primary' : 'danger'}>
            {label}
            {detail ? ` · ${detail}` : ''}
          </Text>
          {call.agentName ? (
            <Text size="xs" c="dimmed">
              · {call.agentName}
            </Text>
          ) : null}
        </Group>
        <Text size="xxs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
          {formatMessageDateTime(at.toISOString())}
        </Text>
      </Group>
      {connected ? (
        <Text size="xs" c="dimmed" mt={2}>
          {callRecordingLabel(call)}
        </Text>
      ) : null}
    </Paper>
  );
}
