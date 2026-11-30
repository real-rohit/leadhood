'use client';

import '../motion.css';
import '../assistant.css';
import './employees.css';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, Drawer, Group, Loader, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconCircleCheck, IconCircleX, IconSend, IconShieldCheck } from '@tabler/icons-react';
import { useT, type AppKey } from '@/i18n/app';
import type { AssistantBlock } from '@/services/assistant.service';
import { AiEmployeesService, EMPLOYEE_KEYS, type EmployeeCard, type EmployeeMessage } from '@/services/ai-employees.service';
import { agentLinks } from '../links';
import { useMotionMs } from '../motion';
import { EmployeeAvatar, moodOfText } from './EmployeeAvatar';
import { ThreadHolds } from './v2/ThreadHolds';

type ConfirmBlock = Extract<AssistantBlock, { type: 'confirm' }>;

/** A change the AI employee suggested: its boss approves or declines; everyone else sees it waiting. */
function SuggestionCard({
  employeeId,
  block,
  canAnswer,
  onMessages,
}: {
  employeeId: string;
  block: ConfirmBlock;
  canAnswer: boolean;
  onMessages: (messages: EmployeeMessage[]) => void;
}) {
  const { t } = useT();
  const [state, setState] = useState<'open' | 'busy' | 'confirmed' | 'cancelled' | 'failed'>(block.resolved ?? 'open');
  useEffect(() => {
    if (block.resolved) setState(block.resolved);
  }, [block.resolved]);
  const answer = async (approve: boolean) => {
    setState('busy');
    try {
      const res = approve ? await AiEmployeesService.confirm(employeeId, block.actionId) : await AiEmployeesService.cancel(employeeId, block.actionId);
      const ok = res.messages.some((m) => m.blocks.some((b) => b.type === 'done' && b.ok));
      setState(approve ? (ok ? 'confirmed' : 'failed') : 'cancelled');
      onMessages(res.messages);
    } catch (err) {
      setState('open');
      notifications.show({ color: 'danger', message: t('webEmployees.failed', { reason: err instanceof Error ? err.message : String(err) }) });
    }
  };
  const done = state === 'confirmed' || state === 'cancelled' || state === 'failed';
  return (
    <div className={done ? 'vq-emp-suggest is-done' : 'vq-emp-suggest'}>
      <Group gap={8} wrap="nowrap" align="flex-start">
        <IconShieldCheck size={18} color="var(--color-status-warning-fg)" aria-hidden />
        <Stack gap={6} style={{ flex: 1, minWidth: 0 }}>
          <Text size="xs" c="dimmed" fw={600}>
            {t('webEmployees.suggest.label')}
          </Text>
          <Text size="sm">{block.summary}</Text>
          {done ? (
            <Badge variant="light" color={state === 'confirmed' ? 'success' : state === 'failed' ? 'danger' : 'neutral'} w="fit-content">
              {t(state === 'confirmed' ? 'webEmployees.suggest.approved' : state === 'failed' ? 'webEmployees.suggest.failed' : 'webEmployees.suggest.declined')}
            </Badge>
          ) : canAnswer ? (
            <Group gap={8}>
              <Button size="compact-sm" loading={state === 'busy'} onClick={() => void answer(true)}>
                {t('webEmployees.suggest.approve')}
              </Button>
              <Button size="compact-sm" variant="default" disabled={state === 'busy'} onClick={() => void answer(false)}>
                {t('webEmployees.suggest.decline')}
              </Button>
            </Group>
          ) : (
            <Badge variant="light" color="warning" w="fit-content">
              {t('webEmployees.suggest.waiting')}
            </Badge>
          )}
        </Stack>
      </Group>
    </div>
  );
}

function BlockView({ employeeId, block, canAnswer, onMessages }: { employeeId: string; block: AssistantBlock; canAnswer: boolean; onMessages: (messages: EmployeeMessage[]) => void }) {
  switch (block.type) {
    case 'confirm':
      return <SuggestionCard employeeId={employeeId} block={block} canAnswer={canAnswer} onMessages={onMessages} />;
    case 'done':
      return (
        <Badge size="lg" radius="xl" variant="light" color={block.ok ? 'success' : 'danger'} leftSection={block.ok ? <IconCircleCheck size={16} /> : <IconCircleX size={16} />} style={{ textTransform: 'none' }}>
          {block.text}
        </Badge>
      );
    case 'leads':
      return (
        <div className="vq-emp-list">
          <Text size="xs" c="dimmed" fw={600}>
            {block.title}
          </Text>
          {block.leads.map((lead) => (
            <Link key={lead.id} href={lead.conversationId ? agentLinks.chat(lead.conversationId) : agentLinks.lead(lead.id)}>
              {lead.displayName || lead.name}
            </Link>
          ))}
        </div>
      );
    case 'tasks':
      return (
        <div className="vq-emp-list">
          <Text size="xs" c="dimmed" fw={600}>
            {block.title}
          </Text>
          {block.tasks.map((task) => (
            <Link key={task.id} href={agentLinks.task(task.id)}>
              {task.title}
              {task.leadName ? ` · ${task.leadName}` : ''}
            </Link>
          ))}
        </div>
      );
    default:
      return null;
  }
}

/**
 * The thread itself (messages, approvals, composer) without a frame: the drawer below uses it and
 * the Desktop OS employee desktop shows it in the centre.
 */
export function EmployeeThreadPanel({
  employee,
  active = true,
  withUser,
  showHolds = true,
}: {
  employee: EmployeeCard | null;
  /** Load only while shown. */
  active?: boolean;
  /** Show its pending approvals above the chat (off where they already sit beside it). */
  showHolds?: boolean;
  /** A boss reading its thread with a member it looks after (read-only). */
  withUser?: { userId: string; name: string } | null;
}) {
  const { t } = useT();
  const qc = useQueryClient();
  const id = employee?.id ?? '';
  const { data, isLoading, isError } = useQuery({
    queryKey: EMPLOYEE_KEYS.thread(id, withUser?.userId),
    queryFn: () => AiEmployeesService.thread(id, withUser ? { userId: withUser.userId } : undefined),
    enabled: active && Boolean(id),
    retry: false,
  });
  const [extra, setExtra] = useState<EmployeeMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  // A fresh server page replaces what was appended locally.
  useEffect(() => {
    setExtra([]);
  }, [data, id]);
  // Opening the thread marks it read on the server: the strip badge follows.
  useEffect(() => {
    if (data) void qc.invalidateQueries({ queryKey: EMPLOYEE_KEYS.team });
  }, [data, qc]);

  const messages = [...(data?.messages ?? []), ...extra.filter((m) => !(data?.messages ?? []).some((x) => x.id === m.id))];
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, busy]);

  const append = (more: EmployeeMessage[]) => setExtra((cur) => [...cur, ...more]);
  const send = async () => {
    const text = draft.trim();
    if (!text || busy || !id) return;
    setBusy(true);
    setDraft('');
    try {
      const res = await AiEmployeesService.send(id, text);
      append(res.messages);
    } catch (err) {
      setDraft(text);
      notifications.show({ color: 'danger', message: t('webEmployees.failed', { reason: err instanceof Error ? err.message : String(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const paused = (data?.employee.status ?? employee?.status) === 'paused';
  const canAnswer = Boolean(data?.canApprove) && !data?.readOnly;
  return (
    <>
    {isLoading ? (
      <Group justify="center" py="xl">
        <Loader size="sm" type="dots" />
      </Group>
    ) : isError ? (
      <Alert color="danger">{t('webEmployees.thread.loadFailed')}</Alert>
    ) : (
      <>
        {data?.readOnly && withUser ? (
          <Alert color="info" mb="sm">
            {t('webEmployees.thread.readOnly', { name: withUser.name })}
          </Alert>
        ) : null}
        {paused ? (
          <Alert color="warning" mb="sm">
            {t('webEmployees.thread.paused')}
          </Alert>
        ) : null}
        {showHolds && canAnswer && employee ? <ThreadHolds employeeId={employee.id} /> : null}
        <div className="vq-emp-thread" role="log" aria-live="polite">
          {!messages.length ? (
            <Text size="sm" c="dimmed">
              {t('webEmployees.thread.empty')}
            </Text>
          ) : null}
          {messages.map((m) => (
            <div key={m.id} className={m.role === 'user' ? 'vq-emp-msg is-user' : 'vq-emp-msg'}>
              {m.role === 'assistant' && employee ? (
                // Their face next to what they said, reacting to it (a win, a problem).
                <span className="vq-emp-msg__face">
                  <EmployeeAvatar avatar={employee.avatar} employee={employee} mood={moodOfText(m.text)} size={24} />
                </span>
              ) : null}
              {m.role === 'assistant' && m.kind !== 'chat' ? (
                <Badge size="xs" variant="light" color="neutral">
                  {t(`webEmployees.thread.kind.${m.kind}` as AppKey)}
                </Badge>
              ) : null}
              {m.text ? <div className={m.role === 'user' ? 'vq-bubble vq-bubble--user' : 'vq-bubble vq-bubble--assistant'}>{m.text}</div> : null}
              {m.blocks.map((b, i) => (
                <BlockView key={`${m.id}-${i}`} employeeId={id} block={b} canAnswer={canAnswer} onMessages={append} />
              ))}
            </div>
          ))}
          {busy ? (
            // "Working on it": the live face, thinking, not dots.
            <Group gap={8} wrap="nowrap" data-testid="employee-thinking">
              {employee ? <EmployeeAvatar avatar={employee.avatar} employee={employee} mood="thinking" size={24} /> : null}
              <Text size="xs" c="dimmed">
                {t('webEmployees.thread.thinking', { name: employee?.name ?? '' })}
              </Text>
            </Group>
          ) : null}
          <div ref={endRef} />
        </div>
        {!data?.readOnly ? (
          <Group className="vq-emp-composer" gap={8} align="flex-end" wrap="nowrap">
            <Textarea
              style={{ flex: 1 }}
              autosize
              minRows={1}
              maxRows={5}
              value={draft}
              disabled={busy}
              placeholder={t('webEmployees.thread.placeholder', { name: employee?.name ?? '' })}
              aria-label={t('webEmployees.thread.placeholder', { name: employee?.name ?? '' })}
              onChange={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <Button onClick={() => void send()} loading={busy} disabled={!draft.trim()} leftSection={<IconSend size={16} />}>
              {t('webEmployees.thread.send')}
            </Button>
          </Group>
        ) : null}
      </>
    )}
    </>
  );
}

/** One AI employee's own thread with the person looking at it (separate from the main AI Agent thread). */
export function EmployeeThreadDrawer({
  employee,
  opened,
  onClose,
  withUser,
}: {
  employee: EmployeeCard | null;
  opened: boolean;
  onClose: () => void;
  /** A boss reading its thread with a member it looks after (read-only). */
  withUser?: { userId: string; name: string } | null;
}) {
  const { t } = useT();
  const drawerMs = useMotionMs('standard');
  const paused = employee?.status === 'paused';
  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="right"
      size={480}
      transitionProps={{ duration: drawerMs }}
      title={
        employee ? (
          <Group gap={10} wrap="nowrap">
            <EmployeeAvatar avatar={employee.avatar} paused={paused} employee={employee} />
            <div>
              <Text fw={600} size="sm">
                {employee.name}
                {employee.title ? ` · ${employee.title}` : ''}
              </Text>
              <Text size="xs" c="dimmed">
                {t(employee.relation === 'boss' ? 'webEmployees.thread.reportsToYou' : 'webEmployees.thread.looksAfterYou')}
              </Text>
            </div>
          </Group>
        ) : null
      }
    >
      <EmployeeThreadPanel employee={employee} active={opened} withUser={withUser} />
    </Drawer>
  );
}
