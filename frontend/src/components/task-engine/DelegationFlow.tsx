'use client';

import React, { useState } from 'react';
import { Alert, Anchor, Badge, Button, CloseButton, FileButton, Group, Image, Modal, SegmentedControl, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowBackUp, IconCheck, IconClockPlus, IconFile, IconMessage2, IconPaperclip } from '@tabler/icons-react';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { OperationsService } from '@/services/operations.service';
import { compressImageFile, fileToBase64 } from '@/utils/file';
import { useTe, type TeKey, type TeT } from '@/i18n/task-engine';
import {
  TaskEngineAdmin,
  type DelegationAttachment,
  type MyWorkCard,
  type StepNewDate,
  type TaskOverview,
  type WorkerButtonKey,
  type WorkerButtons,
} from '@/services/task-engine.service';

type Proof = Parameters<typeof TaskEngineAdmin.delegationDone>[1]['proof'];

const when = (locale: string, iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

/** Does Done on this card ask for anything (remark / next follow-up)? */
export function delegationDoneAsks(card: MyWorkCard): boolean {
  const f = card.kind === 'delegation' ? card.delegationFlow : null;
  return !!f && (f.remarkOnDone !== 'off' || f.followUpOnDone);
}

/** Doer's Done for a delegation: what happened, then finished or the next follow-up date. */
export function DelegationDoneModal({
  card,
  opened,
  proof,
  onClose,
  onDone,
}: {
  card: MyWorkCard;
  opened: boolean;
  proof?: Proof;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTe();
  const flow = card.delegationFlow!;
  const [remark, setRemark] = useState('');
  const [mode, setMode] = useState<'finished' | 'next'>('finished');
  const [next, setNext] = useState('');
  const [nextNote, setNextNote] = useState('');
  const [saving, setSaving] = useState(false);
  const remarkMissing = flow.remarkOnDone === 'required' && !remark.trim();
  const nextMissing = mode === 'next' && !next;

  const save = async () => {
    setSaving(true);
    try {
      const res = await TaskEngineAdmin.delegationDone(card.id, {
        remark: remark.trim() || undefined,
        next: mode === 'next' && next ? { dueAt: new Date(next).toISOString(), note: nextNote.trim() || undefined } : null,
        proof,
      });
      notifications.show({
        color: 'success',
        title: t('work.doneToast'),
        message: res.nextTaskId ? t('dflow.nextMade') : res.waitingForCheck ? t('dflow.waitingCheck') : card.title,
      });
      onDone();
      onClose();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('work.doneFailed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={card.title} centered>
      <Stack>
        {flow.remarkOnDone !== 'off' && (
          <Textarea
            label={flow.remarkOnDone === 'required' ? t('dflow.remarkRequired') : t('dflow.remark')}
            placeholder={t('dflow.remarkHint')}
            value={remark}
            onChange={(e) => setRemark(e.currentTarget.value)}
            autosize
            minRows={3}
            maxLength={2000}
            autoFocus
          />
        )}
        {flow.followUpOnDone && (
          <Stack gap={6}>
            <Text size="sm" fw={500}>
              {t('dflow.whatNext')}
            </Text>
            <SegmentedControl
              fullWidth
              value={mode}
              onChange={(v) => setMode(v as 'finished' | 'next')}
              data={[
                { value: 'finished', label: t('dflow.finished') },
                { value: 'next', label: t('dflow.needFollowUp') },
              ]}
            />
            {mode === 'next' && (
              <>
                <TextInput label={t('dflow.nextDate')} type="datetime-local" value={next} onChange={(e) => setNext(e.currentTarget.value)} />
                <TextInput label={t('dflow.nextNote')} value={nextNote} onChange={(e) => setNextNote(e.currentTarget.value)} maxLength={500} />
              </>
            )}
          </Stack>
        )}
        <Button size="lg" h={52} color="primary" leftSection={<IconCheck size={18} />} loading={saving} disabled={remarkMissing || nextMissing} onClick={() => void save()}>
          {t('dflow.save')}
        </Button>
      </Stack>
    </Modal>
  );
}

/** Lines + buttons a delegation card adds: sent back, time asked, last update; Update / Ask time. */
export function DelegationCardExtras({ card, onChanged }: { card: MyWorkCard; onChanged: () => void }) {
  const { t, locale } = useTe();
  const flow = card.kind === 'delegation' ? card.delegationFlow : null;
  const [panel, setPanel] = useState<'update' | 'time' | null>(null);
  const [text, setText] = useState('');
  const [date, setDate] = useState('');
  const [saving, setSaving] = useState(false);
  if (!flow) return null;
  const ask = flow.timeAsk;
  const canAsk = flow.canAskTime && ask?.state !== 'pending';

  const send = async () => {
    setSaving(true);
    try {
      if (panel === 'update') {
        await TaskEngineAdmin.delegationProgress(card.id, { note: text.trim() });
        notifications.show({ color: 'success', title: t('dflow.updateSent'), message: card.title });
      } else {
        await TaskEngineAdmin.askDelegationTime(card.id, { dueAt: new Date(date).toISOString(), reason: text.trim() });
        notifications.show({ color: 'success', title: t('dflow.askSent'), message: card.title });
      }
      setPanel(null);
      setText('');
      setDate('');
      onChanged();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.tryAgain'), message: err?.message || '' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap={6}>
      {flow.sentBack && (
        <Alert color="danger" variant="light" p="xs" icon={<IconArrowBackUp size={16} />} title={t('dflow.sentBack')}>
          {flow.sentBack.note}
        </Alert>
      )}
      {ask?.state === 'pending' && (
        <Text size="sm" c="warning">
          {t('dflow.timePending', { when: when(locale, ask.dueAt) })} · {ask.reason}
        </Text>
      )}
      {ask?.state === 'rejected' && (
        <Text size="sm" c="danger">
          {t('dflow.timeRejected')}
          {ask.note ? ` · ${ask.note}` : ''}
        </Text>
      )}
      {flow.lastUpdate && (
        <Text size="sm" c="dimmed">
          {t('dflow.lastUpdate')} ({when(locale, flow.lastUpdate.at)}): {flow.lastUpdate.note}
        </Text>
      )}
      {(flow.canUpdate || canAsk) && (
        <Group gap="xs" grow wrap="nowrap">
          {flow.canUpdate && (
            <Button size="sm" h={42} variant="default" leftSection={<IconMessage2 size={16} />} onClick={() => setPanel('update')}>
              {t('dflow.update')}
            </Button>
          )}
          {canAsk && (
            <Button size="sm" h={42} variant="default" leftSection={<IconClockPlus size={16} />} onClick={() => setPanel('time')}>
              {t('dflow.askTime')}
            </Button>
          )}
        </Group>
      )}
      <Modal
        opened={panel !== null}
        onClose={() => setPanel(null)}
        title={panel === 'update' ? t('dflow.updateTitle') : t('dflow.askTimeTitle')}
        centered
      >
        <Stack>
          {panel === 'time' && (
            <TextInput label={t('dflow.askDate')} type="datetime-local" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          )}
          <Textarea
            label={panel === 'time' ? t('dflow.askWhy') : undefined}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            autosize
            minRows={3}
            maxLength={panel === 'time' ? 500 : 1000}
            autoFocus
          />
          <Button size="lg" h={52} color="primary" loading={saving} disabled={!text.trim() || (panel === 'time' && !date)} onClick={() => void send()}>
            {t('dflow.send')}
          </Button>
        </Stack>
      </Modal>
    </Stack>
  );
}

/** Drawer (giver side): the doer's remark / update, and OK-or-send-back / give-time buttons. */
export function DelegationGiverPanel({ data, onChanged }: { data: TaskOverview; onChanged: () => void }) {
  const { t, locale } = useTe();
  const flow = data.delegationFlow;
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  if (!flow) return null;

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setSaving(key);
    try {
      await fn();
      notifications.show({ color: 'success', title: t('dflow.saved'), message: data.title });
      setNote('');
      onChanged();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.tryAgain'), message: err?.message || '' });
    } finally {
      setSaving(null);
    }
  };

  return (
    <Stack gap="xs">
      {flow.remark && (
        <Text size="sm">
          <b>{t('dflow.remark')}:</b> {flow.remark}
        </Text>
      )}
      {flow.lastUpdate && (
        <Text size="sm" c="dimmed">
          {t('dflow.lastUpdate')} ({when(locale, flow.lastUpdate.at)}): {flow.lastUpdate.note}
        </Text>
      )}
      {data.can.checkDone && (
        <Alert color="info" variant="light" title={t('dflow.checkTitle')}>
          <Stack gap="xs">
            <Textarea placeholder={t('dflow.sendBackWhy')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={2} />
            <Group gap="xs" grow>
              <Button color="success" loading={saving === 'ok'} onClick={() => void run('ok', () => TaskEngineAdmin.checkDelegation(data.taskId, { ok: true, note: note.trim() || undefined }))}>
                {t('dflow.checkOk')}
              </Button>
              <Button
                color="danger"
                variant="light"
                disabled={!note.trim()}
                loading={saving === 'back'}
                onClick={() => void run('back', () => TaskEngineAdmin.checkDelegation(data.taskId, { ok: false, note: note.trim() }))}
              >
                {t('dflow.sendBack')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {data.can.decideTime && flow.timeAsk && (
        <Alert color="warning" variant="light" title={t('dflow.timeAskTitle')}>
          <Stack gap="xs">
            <Text size="sm">
              {when(locale, flow.timeAsk.dueAt)} · {flow.timeAsk.reason}
            </Text>
            <Textarea placeholder={t('dflow.noteOptional')} value={note} onChange={(e) => setNote(e.currentTarget.value)} autosize minRows={1} />
            <Group gap="xs" grow>
              <Button color="success" loading={saving === 'give'} onClick={() => void run('give', () => TaskEngineAdmin.decideDelegationTime(data.taskId, { ok: true, note: note.trim() || undefined }))}>
                {t('dflow.give')}
              </Button>
              <Button color="danger" variant="light" loading={saving === 'no'} onClick={() => void run('no', () => TaskEngineAdmin.decideDelegationTime(data.taskId, { ok: false, note: note.trim() || undefined }))}>
                {t('dflow.refuse')}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
    </Stack>
  );
}

/** Kaam do: add photos / voice notes / files (up to 5), uploaded to Ops media. */
export function AttachPicker({ value, onChange }: { value: DelegationAttachment[]; onChange: (v: DelegationAttachment[]) => void }) {
  const { t } = useTe();
  const [busy, setBusy] = useState(false);
  const add = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    const out = [...value];
    try {
      for (const file of files.slice(0, 5 - value.length)) {
        const small = file.type.startsWith('image/') ? await compressImageFile(file) : file;
        const saved = await OperationsService.uploadOpsMedia({
          fileName: small.name,
          mimeType: small.type || 'application/octet-stream',
          fileData: await fileToBase64(small),
          contextId: 'task-brief',
        });
        out.push(saved);
      }
      onChange(out);
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('work.photoFailed'), message: err?.message || t('common.tryAgain') });
      onChange(out);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap={6}>
      {value.length > 0 && (
        <Group gap={6}>
          {value.map((a, i) => (
            <Badge key={a.storageKey} variant="light" rightSection={<CloseButton size="xs" onClick={() => onChange(value.filter((_, j) => j !== i))} />}>
              {a.fileName || a.storageKey.split('/').pop()}
            </Badge>
          ))}
        </Group>
      )}
      {value.length < 5 && (
        <FileButton onChange={(f) => void add(f)} accept="image/*,audio/*,video/*,application/pdf" multiple>
          {(props) => (
            <Button {...props} variant="default" size="xs" loading={busy} leftSection={<IconPaperclip size={14} />} style={{ alignSelf: 'flex-start' }}>
              {t('dflow.attach')}
            </Button>
          )}
        </FileButton>
      )}
    </Stack>
  );
}

/** One attachment the giver added: photo, voice note to play, or a file to open. */
function AttachmentView({ a }: { a: DelegationAttachment }) {
  const { url } = useResolvedMediaUrl(null, a.storageKey);
  const mime = a.mimeType ?? '';
  if (!url) return <Badge variant="light">{a.fileName || '…'}</Badge>;
  if (a.kind === 'photo' || mime.startsWith('image/'))
    return (
      <Anchor href={url} target="_blank">
        <Image src={url} h={72} w={72} radius="sm" fit="cover" alt={a.fileName ?? ''} />
      </Anchor>
    );
  if (a.kind === 'voice' || mime.startsWith('audio/')) return <audio controls src={url} style={{ height: 36, maxWidth: 240 }} />;
  return (
    <Anchor href={url} target="_blank" download={a.fileName ?? undefined} size="sm">
      <Group gap={4}>
        <IconFile size={14} />
        {a.fileName || 'file'}
      </Group>
    </Anchor>
  );
}

export function AttachmentList({ items }: { items?: DelegationAttachment[] | null }) {
  if (!items?.length) return null;
  return (
    <Group gap={8} align="center">
      {items.map((a) => (
        <AttachmentView key={a.storageKey} a={a} />
      ))}
    </Group>
  );
}

/** "High" / "Urgent" badge; nothing for low / medium. */
export function PriorityBadge({ priority }: { priority?: string | null }) {
  const { t } = useTe();
  if (priority !== 'high' && priority !== 'urgent') return null;
  return (
    <Badge color={priority === 'urgent' ? 'danger' : 'warning'} variant={priority === 'urgent' ? 'filled' : 'light'}>
      {t(priority === 'urgent' ? 'dflow.urgent' : 'dflow.high')}
    </Badge>
  );
}

/** The owner's name for a worker button, else the built-in one in the reader's language. */
export function buttonLabel(t: TeT, buttons: WorkerButtons | null | undefined, key: WorkerButtonKey, builtIn: TeKey): string {
  return buttons?.labels?.[key]?.trim() || t(builtIn);
}

/** Is this worker button hidden by the owner (settings.workerButtons.hidden)? */
export function buttonHidden(buttons: WorkerButtons | null | undefined, key: Exclude<WorkerButtonKey, 'done'>): boolean {
  return !!buttons?.hidden?.includes(key);
}

/**
 * "New date" on a chain step: the doer asks for a new deadline with a reason; the
 * chain's PC says yes or no. Shows the ask's state and how often the date moved.
 */
export function StepNewDateBox({
  taskId,
  title,
  newDate,
  label,
  onChanged,
  size = 'sm',
}: {
  taskId: string;
  title: string;
  newDate: StepNewDate;
  label: string;
  onChanged: () => void;
  size?: 'sm' | 'md';
}) {
  const { t, locale } = useTe();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [why, setWhy] = useState('');
  const [saving, setSaving] = useState(false);
  const ask = newDate.ask;

  const send = async () => {
    setSaving(true);
    try {
      await TaskEngineAdmin.askDelegationTime(taskId, { dueAt: new Date(date).toISOString(), reason: why.trim() });
      notifications.show({ color: 'success', title: t('dflow.askSent'), message: title });
      setOpen(false);
      setDate('');
      setWhy('');
      onChanged();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.tryAgain'), message: err?.message || '' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap={6}>
      {ask?.state === 'pending' && (
        <Text size="sm" c="warning">
          {t('dflow.timePending', { when: when(locale, ask.dueAt) })} · {ask.reason}
        </Text>
      )}
      {ask?.state === 'rejected' && (
        <Text size="sm" c="danger">
          {t('dflow.timeRejected')}
          {ask.note ? ` · ${ask.note}` : ''}
        </Text>
      )}
      {newDate.changes > 0 && (
        <Badge color={newDate.changes >= 2 ? 'danger' : 'warning'} variant="light" w="fit-content">
          {t('work.dateChanged', { n: newDate.changes })}
        </Badge>
      )}
      {newDate.canAsk && (
        <Button
          size={size}
          h={size === 'md' ? 48 : 42}
          variant="default"
          leftSection={<IconClockPlus size={16} />}
          onClick={() => setOpen(true)}
        >
          {label}
        </Button>
      )}
      <Modal opened={open} onClose={() => setOpen(false)} title={t('work.newDateTitle')} centered>
        <Stack>
          <TextInput label={t('dflow.askDate')} type="datetime-local" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
          <Textarea
            label={t('dflow.askWhy')}
            value={why}
            onChange={(e) => setWhy(e.currentTarget.value)}
            autosize
            minRows={3}
            maxLength={500}
          />
          <Button size="lg" h={52} color="primary" loading={saving} disabled={!date || !why.trim()} onClick={() => void send()}>
            {t('dflow.send')}
          </Button>
        </Stack>
      </Modal>
    </Stack>
  );
}
