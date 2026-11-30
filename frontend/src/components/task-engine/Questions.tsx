'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Drawer,
  FileButton,
  Group,
  Image,
  Loader,
  Modal,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { notifications } from '@mantine/notifications';
import { IconMessageQuestion, IconPhoto, IconX } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  QUESTIONS_KEY,
  TaskEngineQuestions,
  type QuestionAttachment,
  type QuestionRow,
  type QuestionScope,
  type QuestionStatus,
} from '@/services/task-engine.service';
import { OperationsService } from '@/services/operations.service';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { compressImageFile, fileToBase64 } from '@/utils/file';
import { useAuthStore } from '@/store/auth.store';
import { useMyAccess } from './settings/useTaskEngineRefs';
import { useTe, type TeKey } from '@/i18n/task-engine';

/**
 * Worker questions (docs/task-engine-questions-plan.md Q4): ask on a task or the
 * office, read and answer a thread, and the inbox. Who can be asked, from where,
 * and photo / voice are the owner's settings; this screen only shows what the
 * server's `options` say is allowed.
 */

const STATUS_COLOR: Record<QuestionStatus, string> = { open: 'warning', answered: 'success', closed: 'neutral' };

async function uploadPhoto(file: File): Promise<QuestionAttachment> {
  const small = file.type.startsWith('image/') ? await compressImageFile(file) : file;
  const saved = await OperationsService.uploadOpsMedia({
    fileName: small.name,
    mimeType: small.type || 'image/jpeg',
    fileData: await fileToBase64(small),
    contextId: 'task-question',
  });
  return { storageKey: saved.storageKey, kind: 'photo' };
}

function PhotoPicker({
  file,
  onChange,
  disabled,
}: {
  file: File | null;
  onChange: (f: File | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTe();
  return (
    <Group gap="xs">
      <FileButton onChange={onChange} accept="image/*" disabled={disabled}>
        {(props) => (
          <Button {...props} variant="default" size="xs" leftSection={<IconPhoto size={14} />}>
            {t('q.photo')}
          </Button>
        )}
      </FileButton>
      {file && (
        <Group gap={4}>
          <Text size="xs" c="dimmed" maw={180} truncate>
            {file.name}
          </Text>
          <ActionIcon size="xs" variant="subtle" color="gray" onClick={() => onChange(null)} aria-label="remove">
            <IconX size={12} />
          </ActionIcon>
        </Group>
      )}
    </Group>
  );
}

/** Ask on a task (taskId), or the office (no taskId). */
export function AskQuestionModal({
  taskId,
  taskTitle,
  opened,
  onClose,
  onSent,
}: {
  taskId: string | null;
  taskTitle?: string | null;
  opened: boolean;
  onClose: () => void;
  onSent?: (threadId: string) => void;
}) {
  const { t } = useTe();
  const qc = useQueryClient();
  const isMobile = useMediaQuery('(max-width: 48em)');
  const { data: opts, isLoading } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'options', taskId],
    queryFn: () => TaskEngineQuestions.options(taskId),
    enabled: opened,
  });
  const [text, setText] = useState('');
  const [mode, setMode] = useState<'route' | 'pick'>('route');
  const [person, setPerson] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [sending, setSending] = useState(false);

  const onTask = !!taskId;
  const people = onTask ? (opts?.pickable ?? []) : (opts?.inquiryChoices ?? []);
  // On a task: pick only / both → choose; route only → nobody to choose.
  const mustPick = onTask
    ? !!opts && opts.canPick && !opts.canRoute
    : opts?.inquiryDelivery === 'worker_picks';
  const canChoose = onTask ? !!opts?.canPick && people.length > 0 : opts?.inquiryDelivery === 'worker_picks';
  const picking = canChoose && (mustPick || (onTask && opts?.canRoute && mode === 'pick'));
  const allowed = onTask ? !!opts?.canAsk : !!opts?.canAsk && !!opts?.allowGeneralInquiry;
  const ready = text.trim().length > 0 && (!picking || !!person);

  const reset = () => {
    setText('');
    setMode('route');
    setPerson(null);
    setPhoto(null);
  };

  const send = async () => {
    setSending(true);
    try {
      let attachment: QuestionAttachment | null = null;
      if (photo) {
        try {
          attachment = await uploadPhoto(photo);
        } catch {
          notifications.show({ color: 'danger', message: t('q.photoFailed') });
          return;
        }
      }
      const res = await TaskEngineQuestions.ask({
        taskId,
        body: text.trim(),
        pickUserId: picking ? person : null,
        attachment,
      });
      notifications.show({ color: 'success', message: t('q.sent') });
      void qc.invalidateQueries({ queryKey: QUESTIONS_KEY });
      reset();
      onClose();
      onSent?.(res.threadId);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('q.notSent'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Stack gap={0}>
          <Text fw={700} size="lg">
            {onTask ? t('q.askTitle') : t('q.askGeneralTitle')}
          </Text>
          {onTask && taskTitle && (
            <Text size="sm" c="dimmed">
              {t('q.about', { title: taskTitle })}
            </Text>
          )}
        </Stack>
      }
    >
      {isLoading ? (
        <Loader />
      ) : !allowed ? (
        <Text c="dimmed">{t('q.off')}</Text>
      ) : (
        <Stack gap="md">
          <Textarea
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            placeholder={t('q.placeholder')}
            autosize
            minRows={3}
            maxLength={1000}
            size="md"
          />
          {onTask && opts?.canRoute && canChoose && (
            <SegmentedControl
              value={mode}
              onChange={(v) => setMode(v as 'route' | 'pick')}
              data={[
                { value: 'route', label: t('q.routeAuto') },
                { value: 'pick', label: t('q.pickPerson') },
              ]}
            />
          )}
          {picking && (
            <Select
              label={t('q.pickWho')}
              data={people.map((p) => ({ value: p.id, label: p.name ?? '—' }))}
              value={person}
              onChange={setPerson}
              searchable
              placeholder={t('q.pickRequired')}
            />
          )}
          {opts?.allowPhoto && <PhotoPicker file={photo} onChange={setPhoto} disabled={sending} />}
          <Text size="xs" c="dimmed">
            {t('q.answerWithin', { n: opts?.answerWithinHours ?? 4 })}
          </Text>
          <Button size="lg" h={52} onClick={() => void send()} loading={sending} disabled={!ready}>
            {t('q.send')}
          </Button>
        </Stack>
      )}
    </Modal>
  );
}

function Attachment({ storageKey, kind }: { storageKey: string; kind: 'photo' | 'voice' | null }) {
  const { url } = useResolvedMediaUrl(null, storageKey);
  if (!url) return null;
  if (kind === 'voice') return <audio src={url} controls preload="metadata" style={{ height: 36, maxWidth: '100%' }} />;
  return <Image src={url} radius="sm" maw={240} mah={240} fit="contain" alt="" />;
}

/** One thread: the messages, a reply box and Close. */
export function QuestionThreadModal({
  threadId,
  onClose,
}: {
  threadId: string | null;
  onClose: () => void;
}) {
  const { t, locale } = useTe();
  const qc = useQueryClient();
  const isMobile = useMediaQuery('(max-width: 48em)');
  const myId = useAuthStore((s) => s.userProfile?.id);
  const { data, isLoading } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'thread', threadId],
    queryFn: () => TaskEngineQuestions.get(threadId!),
    enabled: !!threadId,
    refetchInterval: 20_000,
  });
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: QUESTIONS_KEY });
    setTimeout(() => bottom.current?.scrollIntoView({ behavior: 'smooth' }), 150);
  };
  const send = async () => {
    if (!threadId) return;
    setSending(true);
    try {
      let attachment: QuestionAttachment | null = null;
      if (photo) {
        try {
          attachment = await uploadPhoto(photo);
        } catch {
          notifications.show({ color: 'danger', message: t('q.photoFailed') });
          return;
        }
      }
      await TaskEngineQuestions.reply(threadId, { body: text.trim(), attachment });
      setText('');
      setPhoto(null);
      refresh();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('q.notSent'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSending(false);
    }
  };
  const close = async () => {
    if (!threadId) return;
    try {
      await TaskEngineQuestions.close(threadId);
      refresh();
    } catch (err: any) {
      notifications.show({ color: 'danger', message: err?.message || t('common.tryAgain') });
    }
  };
  const closed = data?.status === 'closed';
  const fmt = (iso: string) =>
    new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <Modal
      opened={!!threadId}
      onClose={onClose}
      fullScreen={isMobile}
      size="lg"
      title={
        <Group gap="sm">
          <Stack gap={0}>
            <Text fw={700} size="lg">
              {data?.kind === 'inquiry' ? t('q.general') : t('q.thread')}
            </Text>
            {data?.taskTitle && (
              <Text size="sm" c="dimmed">
                {t('q.about', { title: data.taskTitle })}
              </Text>
            )}
          </Stack>
          {data && (
            <Badge color={STATUS_COLOR[data.status]} variant="light">
              {t(`q.status.${data.status}` as TeKey)}
            </Badge>
          )}
        </Group>
      }
    >
      {isLoading || !data ? (
        <Loader />
      ) : (
        <Stack gap="sm">
          <Stack gap={6} mah={isMobile ? undefined : 420} style={{ overflowY: 'auto' }}>
            {data.messages.map((m) => {
              const mine = m.authorId === myId;
              return (
                <Box key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%' }}>
                  <Paper withBorder radius="md" p="xs" bg={mine ? 'var(--mantine-color-primary-light)' : undefined}>
                    <Text size="xs" c="dimmed">
                      {mine ? t('q.you') : (m.authorName ?? '—')} · {fmt(m.createdAt)}
                    </Text>
                    {m.body && (
                      <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                        {m.body}
                      </Text>
                    )}
                    {m.attachmentUrl && <Attachment storageKey={m.attachmentUrl} kind={m.attachmentKind} />}
                  </Paper>
                </Box>
              );
            })}
            <div ref={bottom} />
          </Stack>
          {closed ? (
            <Text size="sm" c="dimmed" ta="center">
              {t('q.closedNote')}
            </Text>
          ) : (
            <Stack gap="xs">
              <Textarea
                value={text}
                onChange={(e) => setText(e.currentTarget.value)}
                placeholder={t('q.replyPlaceholder')}
                autosize
                minRows={2}
                maxLength={1000}
              />
              <Group justify="space-between" wrap="wrap">
                <PhotoPicker file={photo} onChange={setPhoto} disabled={sending} />
                <Group gap="xs">
                  <Button variant="default" onClick={() => void close()}>
                    {t('q.close')}
                  </Button>
                  <Button onClick={() => void send()} loading={sending} disabled={!text.trim() && !photo}>
                    {t('q.reply')}
                  </Button>
                </Group>
              </Group>
            </Stack>
          )}
        </Stack>
      )}
    </Modal>
  );
}

function ThreadRow({ row, onOpen }: { row: QuestionRow; onOpen: (id: string) => void }) {
  const { t } = useTe();
  return (
    <Paper withBorder radius="md" p="sm" style={{ cursor: 'pointer' }} onClick={() => onOpen(row.id)}>
      <Group justify="space-between" wrap="nowrap" gap="sm" align="flex-start">
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Text size="sm" fw={600} truncate>
            {row.taskTitle ?? t('q.general')}
          </Text>
          <Text size="xs" c="dimmed" truncate>
            {row.openedByName ? `${row.openedByName}: ` : ''}
            {row.lastMessage || '📎'}
          </Text>
        </Stack>
        <Stack gap={4} align="flex-end" style={{ flexShrink: 0 }}>
          <Badge color={STATUS_COLOR[row.status]} variant="light" size="sm">
            {t(`q.status.${row.status}` as TeKey)}
          </Badge>
          {row.unread > 0 && (
            <Badge color="danger" size="sm">
              {t('q.unread', { n: row.unread })}
            </Badge>
          )}
        </Stack>
      </Group>
    </Paper>
  );
}

/** Threads of one task, with the "Ask" button (task drawers). */
export function TaskQuestionsBox({
  taskId,
  taskTitle,
  askLabel,
}: {
  taskId: string;
  taskTitle: string;
  /** The owner's name for the Ask button (settings.workerButtons.labels.ask). */
  askLabel?: string;
}) {
  const { t } = useTe();
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'task', taskId],
    queryFn: () => TaskEngineQuestions.list({ taskId }),
  });
  const { data: opts } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'options', taskId],
    queryFn: () => TaskEngineQuestions.options(taskId),
  });
  const threads = data?.threads ?? [];
  if (!threads.length && !opts?.canAsk) return null;
  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text size="xs" fw={700} c="dimmed" tt="uppercase">
          {t('q.onTask')}
        </Text>
        {opts?.canAsk && (
          <Button size="compact-sm" variant="light" leftSection={<IconMessageQuestion size={14} />} onClick={() => setAsking(true)}>
            {askLabel || t('q.ask')}
          </Button>
        )}
      </Group>
      {threads.map((r) => (
        <ThreadRow key={r.id} row={r} onOpen={setOpen} />
      ))}
      <AskQuestionModal taskId={taskId} taskTitle={taskTitle} opened={asking} onClose={() => setAsking(false)} onSent={setOpen} />
      <QuestionThreadModal threadId={open} onClose={() => setOpen(null)} />
    </Stack>
  );
}

/** Tasks-page header: a button with the badge, the inbox, and "ask the office". */
export function QuestionsButton() {
  const { t } = useTe();
  const [inbox, setInbox] = useState(false);
  const [asking, setAsking] = useState(false);
  // A bell link (/dashboard/tasks?questions=1) opens the inbox straight away.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('questions') === '1') setInbox(true);
  }, []);
  const { data: badge } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'badge'],
    queryFn: () => TaskEngineQuestions.badge(),
    refetchInterval: 60_000,
    retry: false,
  });
  const n = (badge?.waiting ?? 0) + (badge?.unread ?? 0);
  return (
    <>
      <Button
        variant="default"
        size="xs"
        leftSection={<IconMessageQuestion size={14} />}
        rightSection={
          n > 0 ? (
            <Badge color="danger" size="sm" circle>
              {n}
            </Badge>
          ) : undefined
        }
        onClick={() => setInbox(true)}
      >
        {t('q.tab')}
      </Button>
      <QuestionsInbox opened={inbox} onClose={() => setInbox(false)} onAsk={() => setAsking(true)} />
      <AskQuestionModal taskId={null} opened={asking} onClose={() => setAsking(false)} />
    </>
  );
}

function QuestionsInbox({
  opened,
  onClose,
  onAsk,
}: {
  opened: boolean;
  onClose: () => void;
  onAsk: () => void;
}) {
  const { t } = useTe();
  const { can } = useMyAccess();
  const seeAll = can('questions');
  const [scope, setScope] = useState<QuestionScope>('forMe');
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'list', scope],
    queryFn: () => TaskEngineQuestions.list({ scope }),
    enabled: opened,
  });
  const { data: opts } = useQuery({
    queryKey: [...QUESTIONS_KEY, 'options', null],
    queryFn: () => TaskEngineQuestions.options(null),
    enabled: opened,
  });
  const scopes = [
    { value: 'forMe', label: t('q.inbox.forMe') },
    { value: 'mine', label: t('q.inbox.mine') },
    ...(seeAll ? [{ value: 'all', label: t('q.inbox.all') }] : []),
  ];
  const threads = data?.threads ?? [];
  return (
    <>
      <Drawer opened={opened} onClose={onClose} position="right" size="md" title={<Text fw={700}>{t('q.inbox.title')}</Text>}>
        <Stack gap="sm">
          <SegmentedControl fullWidth value={scope} onChange={(v) => setScope(v as QuestionScope)} data={scopes} />
          {opts?.canAsk && opts.allowGeneralInquiry && (
            <Button variant="light" leftSection={<IconMessageQuestion size={16} />} onClick={onAsk}>
              {t('q.askGeneralTitle')}
            </Button>
          )}
          {isLoading ? (
            <Loader />
          ) : threads.length ? (
            threads.map((r) => <ThreadRow key={r.id} row={r} onOpen={setOpen} />)
          ) : (
            <Text c="dimmed" ta="center" py="lg">
              {t('q.inbox.empty')}
            </Text>
          )}
        </Stack>
      </Drawer>
      <QuestionThreadModal threadId={open} onClose={() => setOpen(null)} />
    </>
  );
}
