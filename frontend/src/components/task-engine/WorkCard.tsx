'use client';

import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { Badge, Box, Button, Card, Group, Modal, NumberInput, Paper, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCamera, IconCheck, IconCircleCheck, IconHourglass, IconChartBar, IconChevronRight } from '@tabler/icons-react';
import { OperationsService } from '@/services/operations.service';
import { compressImageFile, fileToBase64 } from '@/utils/file';
import { frequencyLabel } from './checklist-labels';
import { pct as pctLabel, SCORE_COLOUR_TONE } from './ScoreView';
import { AnswerHelpSlip } from './HelpSlipForm';
import { PlanClaim } from './PlanClaim';
import {
  AttachmentList,
  DelegationCardExtras,
  DelegationDoneModal,
  PriorityBadge,
  StepNewDateBox,
  buttonHidden,
  buttonLabel,
  delegationDoneAsks,
} from './DelegationFlow';
import { useTe, type TeKey, type TeT } from '@/i18n/task-engine';
import {
  TaskEngineService,
  type CardHelpSlip,
  type MyWork,
  type MyWorkCard,
  type MyWorkHelpSlip,
  type NotRequiredPending,
  type WorkKind,
} from '@/services/task-engine.service';

/** "Checklist", "Delegation"… in the reader's language. */
export const kindLabel = (t: TeT, kind: WorkKind) => t(`kind.${kind}` as TeKey);

const dayLabel = (locale: string, iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : '';

/** Right-hand due label: the time when it is due today, the date otherwise. */
export function dueLabel(t: TeT, locale: string, card: MyWorkCard, endOfDay: string): string {
  if (!card.dueAt) return t('work.noDeadline');
  if (card.isLate) return t('work.lateBy', { late: card.lateLabel });
  const due = new Date(card.dueAt);
  if (due.getTime() <= new Date(endOfDay).getTime()) {
    return due.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  }
  return dayLabel(locale, card.dueAt);
}

/** "Block B-2041 · Cutting", "Given by Ankit", the lead's name… */
function metaLine(t: TeT, card: MyWorkCard, showChain = false): string | null {
  if (card.kind === 'fms') {
    const item = [card.subjectLabel, card.blockNumber].filter(Boolean).join(' ');
    return [item, card.stepName, showChain ? card.chainName : null].filter(Boolean).join(' · ') || null;
  }
  if (card.kind === 'delegation') return card.givenBy ? t('work.givenBy', { name: card.givenBy }) : null;
  if (card.kind === 'lead') return card.lead?.name ?? null;
  if (card.kind === 'checklist' && card.checklist) {
    const freq = card.checklist.frequencyKind ? frequencyLabel(t, card.checklist.frequencyKind) : null;
    return [freq, card.checklist.department].filter(Boolean).join(' · ') || null;
  }
  return null;
}

/**
 * One piece of work on Mera kaam (screen 1). Chain steps open the drawer (their
 * form is the Done); everything else is done right here, with the photo or number
 * the task asks for.
 */
export function WorkCard({
  card,
  endOfDay,
  cameraOnly,
  onOpen,
  onSkip,
  onHelp,
  onChanged,
  showChain,
  groupLabel,
  show = () => true,
}: {
  card: MyWorkCard;
  endOfDay: string;
  cameraOnly: boolean;
  onOpen: () => void;
  onSkip: () => void;
  onHelp: () => void;
  onChanged: () => void;
  /** Name the chain on step cards — when the person works in more than one. */
  showChain?: boolean;
  /** The owner's work groups this work is in ("Cutting, Polish"). */
  groupLabel?: string;
  /** Card parts the owner lets this member see (appConfig.tasksCard for this kind). */
  show?: (part: string) => boolean;
}) {
  const { t, locale } = useTe();
  const meta = metaLine(t, card, showChain);
  const showSkip = card.canSkip && !buttonHidden(card.buttons, 'notRequired');
  const showHelp = card.status !== 'blocked' && !buttonHidden(card.buttons, 'helpSlip');
  const nrWaiting = card.notRequired && (card.notRequired.status === 'pending' || card.notRequired.status === 'escalated');
  const lines = [
    show('details') && card.kind === 'fms' && !card.details?.length && card.info.length ? card.info.join(' · ') : null,
    show('details') && card.kind !== 'fms' ? card.description : null,
    card.lastStep
      ? `${t('work.lastStep')}: ${card.lastStep.title.split(' · ')[0]}${card.lastStep.by ? ` — ${card.lastStep.by}` : ''}, ${dayLabel(locale, card.lastStep.at)}${card.lastStep.skipped ? ` (${t('work.skipped')})` : ''}`
      : null,
    card.proofType === 'photo'
      ? t('work.proofPhoto')
      : card.proofType === 'number'
        ? t('work.proofNumber')
        : null,
    card.delegation?.dueChangeCount ? t('work.dateChanged', { n: card.delegation.dueChangeCount }) : null,
  ].filter(Boolean) as string[];

  return (
    <Card
      withBorder
      radius="lg"
      p="md"
      style={card.isLate ? { borderColor: 'var(--mantine-color-danger-6)', borderWidth: 2 } : undefined}
    >
      <Stack gap={8}>
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <Badge variant="light" color="primary" radius="sm" style={{ flexShrink: 0 }}>
              {card.isDecision ? kindLabel(t, 'decision') : kindLabel(t, card.kind)}
            </Badge>
            {meta && (
              <Text size="sm" c="dimmed" truncate>
                {meta}
              </Text>
            )}
          </Group>
          <Text size="sm" ff="monospace" fw={600} c={card.isLate ? 'danger.7' : undefined} style={{ flexShrink: 0 }}>
            {dueLabel(t, locale, card, endOfDay)}
          </Text>
        </Group>
        <Text fw={700} size="lg" style={{ wordBreak: 'break-word' }}>
          {card.title}
        </Text>
        {card.kind === 'fms' && show('details') && !!card.details?.length && (
          <Group gap={6}>
            {card.details.slice(0, 8).map((d) => (
              <Paper key={d.key} withBorder radius="sm" px={8} py={2}>
                <Text size="sm" style={{ wordBreak: 'break-word' }}>
                  <Text span inherit c="dimmed">
                    {d.label}:{' '}
                  </Text>
                  <Text span inherit fw={700}>
                    {d.value}
                  </Text>
                </Text>
              </Paper>
            ))}
          </Group>
        )}
        {lines.map((l) => (
          <Text key={l} size="sm" c="dimmed">
            {l}
          </Text>
        ))}
        {card.helpSlip && <SlipStatusLine slip={card.helpSlip} />}
        {card.kind === 'fms' && <PlanClaim card={card} onChanged={onChanged} compact />}
        <AttachmentList items={card.attachments} />
        {(nrWaiting || card.sideTask || card.status === 'blocked' || card.shared || card.delegation || groupLabel || card.fallbackSentAt || card.priority === 'high' || card.priority === 'urgent') && (
          <Group gap={6}>
            <PriorityBadge priority={card.priority} />
            {card.fallbackSentAt && (
              <Badge color="warning" variant="light">
                {t('work.fallbackSent')}
              </Badge>
            )}
            {card.delegation && (
              <Badge color={SCORE_COLOUR_TONE[card.delegation.colour]} variant={card.delegation.colour === 'green' ? 'light' : 'filled'}>
                {t(`colour.${card.delegation.colour}` as TeKey)}
              </Badge>
            )}
            {nrWaiting && (
              <Badge color="info" variant="light">
                {t('work.nrWaiting')}
              </Badge>
            )}
            {card.sideTask && (
              <Badge color="danger" variant="light">
                {t('work.pcSaidRequired')}
              </Badge>
            )}
            {card.status === 'blocked' && !card.helpSlip && (
              <Badge color="warning" variant="light">
                {t('work.blocked')}
              </Badge>
            )}
            {card.shared && (
              <Badge color="neutral" variant="light">
                {t('common.everyone')}
              </Badge>
            )}
            {groupLabel && (
              <Badge color="info" variant="outline">
                {groupLabel}
              </Badge>
            )}
          </Group>
        )}
        {card.kind === 'fms' ? (
          // The step's form is its Done, so the main button opens it. Names and
          // hidden buttons are the owner's (settings.workerButtons of the chain).
          <Stack gap="xs">
            <Button size="md" h={46} color="primary" onClick={onOpen} fullWidth>
              {card.isDecision ? t('work.decideNext') : buttonLabel(t, card.buttons, 'done', 'work.doneFillForm')}
            </Button>
            {((showSkip && !nrWaiting) || showHelp) && (
              <Group gap="xs" grow wrap="nowrap">
                {showSkip && !nrWaiting && (
                  <Button size="sm" h={42} variant="default" onClick={onSkip}>
                    {buttonLabel(t, card.buttons, 'notRequired', 'work.notRequired')}
                  </Button>
                )}
                {showHelp && (
                  <Button size="sm" h={42} variant="default" onClick={onHelp}>
                    {buttonLabel(t, card.buttons, 'helpSlip', 'work.helpSlip')}
                  </Button>
                )}
              </Group>
            )}
            {card.newDate && card.status !== 'blocked' && (
              <StepNewDateBox
                taskId={card.id}
                title={card.title}
                newDate={card.newDate}
                label={buttonLabel(t, card.buttons, 'newDate', 'work.newDate')}
                onChanged={onChanged}
              />
            )}
          </Stack>
        ) : (
          <Stack gap="xs">
            {card.hasForm ? (
              // Done = its form: the same screen as a chain step.
              <Button size="md" h={46} color="primary" onClick={onOpen} fullWidth>
                {t('work.doneFillForm')}
              </Button>
            ) : (
              <DoneButton card={card} cameraOnly={cameraOnly} onDone={onChanged} />
            )}
            {card.kind === 'delegation' && card.status !== 'blocked' && <DelegationCardExtras card={card} onChanged={onChanged} />}
            {((card.status !== 'blocked' && card.kind !== 'lead') || card.lead) && (
              <Group gap="xs" grow wrap="nowrap">
                {card.status !== 'blocked' && card.kind !== 'lead' && (
                  <Button size="sm" h={42} variant="default" onClick={onHelp}>
                    {t('work.helpSlip')}
                  </Button>
                )}
                {card.lead && (
                  <Button size="sm" h={42} variant="default" component={Link} href={`/dashboard/leads/${card.lead.id}`}>
                    {t('work.openLead')}
                  </Button>
                )}
              </Group>
            )}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

/** The help slip raised on this work: waiting (orange) or the answer (green). */
function SlipStatusLine({ slip }: { slip: CardHelpSlip }) {
  const { t } = useTe();
  const answered = slip.status === 'answered';
  const answer = (slip.answer ?? '').trim();
  const text = !answered
    ? t('work.slipWaiting')
    : slip.chosen != null
      ? t('work.slipAnswerChosen', { n: slip.chosen, answer })
      : t('work.slipAnswer', { answer });
  const tone = answered ? 'success' : 'warning';
  return (
    <Group
      gap={6}
      wrap="nowrap"
      align="flex-start"
      px="sm"
      py={6}
      data-testid={`slip-status-${slip.id}`}
      style={{
        borderRadius: 8,
        border: `1px solid var(--mantine-color-${tone}-4)`,
        background: `color-mix(in srgb, var(--mantine-color-${tone}-6) 8%, transparent)`,
      }}
    >
      {answered ? (
        <IconCircleCheck size={16} color={`var(--mantine-color-${tone}-7)`} style={{ flexShrink: 0, marginTop: 2 }} />
      ) : (
        <IconHourglass size={16} color={`var(--mantine-color-${tone}-7)`} style={{ flexShrink: 0, marginTop: 2 }} />
      )}
      <Text size="sm" fw={600} c={`${tone}.8`} style={{ wordBreak: 'break-word' }}>
        {text}
      </Text>
    </Group>
  );
}

/** A help slip someone raised for me to answer: pick a solution, or mark it resolved. */
export function HelpSlipCard({
  slip,
  onResolve,
  onAnswered,
}: {
  slip: MyWorkHelpSlip;
  onResolve: () => void;
  onAnswered: () => void;
}) {
  const { t, locale } = useTe();
  return (
    <Card withBorder radius="lg" p="md" style={{ borderColor: 'var(--mantine-color-warning-5)' }}>
      <Stack gap={6}>
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            <Badge variant="light" color="warning" radius="sm" style={{ flexShrink: 0 }}>
              {t('work.helpSlip')}
            </Badge>
            <Text fw={700} size="md" style={{ wordBreak: 'break-word' }}>
              {slip.title.replace(/^Help: /, '')}
            </Text>
          </Group>
          {slip.isLate && (
            <Badge color="danger" variant="filled">
              {t('myWork.answerPending')}
            </Badge>
          )}
        </Group>
        <Text size="md">{slip.problem ?? slip.description}</Text>
        <Text size="sm" c="dimmed">
          {[slip.raisedByName ?? t('myWork.team'), slip.categoryLabel, dayLabel(locale, slip.createdAt)]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {slip.solutions ? (
          <AnswerHelpSlip slipId={slip.id} solutions={slip.solutions} onDone={onAnswered} />
        ) : (
          <Button size="md" h={46} color="primary" onClick={onResolve}>
            {t('myWork.resolved')}
          </Button>
        )}
      </Stack>
    </Card>
  );
}

/** This week so far: % not done, coloured by the owner's thresholds. One line on Tasks; a click opens the score. */
export function ScoreStrip({ week, onOpen }: { week: MyWork['week']; onOpen: () => void }) {
  const { t } = useTe();
  const tone = week.colour ? SCORE_COLOUR_TONE[week.colour] : null;
  return (
    <Card
      withBorder
      radius="md"
      px="sm"
      py={4}
      role="button"
      tabIndex={0}
      aria-label={t('score.title')}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      style={{
        cursor: 'pointer',
        ...(tone ? { borderColor: `var(--mantine-color-${tone}-6)`, borderWidth: 2 } : {}),
      }}
    >
      <Group gap={8} wrap="nowrap">
        <IconChartBar size={18} />
        <Text fw={800} size="md" c={tone ? `${tone}.7` : undefined}>
          {pctLabel(week.notDonePct)}
        </Text>
        <Text size="xs" c="dimmed" style={{ flex: 1 }}>
          {t('myWork.thisWeek')} · {t('score.title')}
        </Text>
        <IconChevronRight size={18} />
      </Group>
    </Card>
  );
}

/** Done for non-chain work: plain, "Photo + Done" (camera first) or "Number + Done". */
function DoneButton({ card, cameraOnly, onDone }: { card: MyWorkCard; cameraOnly: boolean; onDone: () => void }) {
  const { t } = useTe();
  const [saving, setSaving] = useState(false);
  const [numberOpen, setNumberOpen] = useState(false);
  const [num, setNum] = useState<number | string>('');
  const fileRef = useRef<HTMLInputElement>(null);
  // Delegation Done that asks for a remark / next follow-up: the proof waits for the sheet.
  const [sheet, setSheet] = useState<{ proof?: Parameters<typeof TaskEngineService.complete>[1]['proof'] } | null>(null);

  const complete = async (proof?: Parameters<typeof TaskEngineService.complete>[1]['proof']) => {
    if (delegationDoneAsks(card)) {
      setSheet({ proof });
      setSaving(false);
      return;
    }
    setSaving(true);
    try {
      await TaskEngineService.complete(card.id, { proof });
      notifications.show({ color: 'success', title: t('work.doneToast'), message: card.title });
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('work.doneFailed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(false);
    }
  };

  const onPhoto = async (file: File | null) => {
    if (!file) return;
    setSaving(true);
    try {
      const small = file.type.startsWith('image/') ? await compressImageFile(file) : file;
      const saved = await OperationsService.uploadOpsMedia({
        fileName: small.name,
        mimeType: small.type || 'image/jpeg',
        fileData: await fileToBase64(small),
        contextId: 'task-proof',
      });
      await complete({ files: [saved] });
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('work.photoFailed'), message: err?.message || t('common.tryAgain') });
      setSaving(false);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const modal = sheet ? (
    <DelegationDoneModal
      card={card}
      opened
      proof={sheet.proof}
      onClose={() => {
        setSheet(null);
        setNumberOpen(false);
      }}
      onDone={onDone}
    />
  ) : null;

  if (card.proofType === 'photo') {
    return (
      <>
        {modal}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture={cameraOnly ? 'environment' : undefined}
          hidden
          onChange={(e) => void onPhoto(e.currentTarget.files?.[0] ?? null)}
        />
        <Button
          size="md"
          h={46}
          color="primary"
          loading={saving}
          leftSection={<IconCamera size={18} />}
          onClick={() => fileRef.current?.click()}
          fullWidth
        >
          {t('work.photoDone')}
        </Button>
      </>
    );
  }
  if (card.proofType === 'number') {
    return (
      <>
        {modal}
        <Button size="md" h={46} color="primary" loading={saving} onClick={() => setNumberOpen(true)} fullWidth>
          {t('work.numberDone')}
        </Button>
        <Modal opened={numberOpen} onClose={() => setNumberOpen(false)} title={card.title} centered>
          <Stack>
            <NumberInput label={t('work.enterNumber')} value={num} onChange={setNum} size="lg" autoFocus />
            <Button
              size="lg"
              h={52}
              color="primary"
              disabled={num === '' || num == null}
              loading={saving}
              onClick={async () => {
                await complete({ number: Number(num) });
                setNumberOpen(false);
              }}
            >
              {t('work.done')}
            </Button>
          </Stack>
        </Modal>
      </>
    );
  }
  return (
    <>
      {modal}
    <Button
      size="md"
      h={46}
      color="primary"
      loading={saving}
      leftSection={<IconCheck size={18} />}
      onClick={() => void complete()}
      fullWidth
    >
      {t('work.done')}
    </Button>
    </>
  );
}

/** PC's "Not required — waiting for OK" card: approve, or say it is required (with a note). */
export function NotRequiredCard({ row, onDone }: { row: NotRequiredPending; onDone: () => void }) {
  const { t, locale } = useTe();
  const [saving, setSaving] = useState<'yes' | 'no' | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [note, setNote] = useState('');
  const decide = async (approve: boolean) => {
    setSaving(approve ? 'yes' : 'no');
    try {
      await TaskEngineService.decideNotRequired(row.taskId, { approve, note: note.trim() || undefined });
      notifications.show({
        color: approve ? 'success' : 'warning',
        title: approve ? t('nr.approvedToast') : t('nr.sentBackToast'),
        message: row.title,
      });
      setRejectOpen(false);
      setNote('');
      onDone();
    } catch (err: any) {
      notifications.show({ color: 'danger', title: t('common.failed'), message: err?.message || t('common.tryAgain') });
    } finally {
      setSaving(null);
    }
  };
  return (
    <Card withBorder radius="md" px="sm" py={8} style={{ borderColor: 'var(--mantine-color-info-5)' }}>
      {/* One slim row: what and why on the left, the two answers on the right. */}
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Box style={{ flex: '1 1 260px', minWidth: 0 }}>
          <Group gap={6} wrap="wrap">
            <Text fw={700} size="sm" style={{ wordBreak: 'break-word' }}>
              {row.title}
            </Text>
            {row.status === 'escalated' && (
              <Badge color="danger" variant="filled" size="xs">
                {t('nr.overdue')}
              </Badge>
            )}
          </Group>
          <Text size="xs" style={{ wordBreak: 'break-word' }}>
            {row.reason}
            {row.note ? ` — ${row.note}` : ''}
            <Text span c="dimmed">
              {' · '}
              {row.byName} · {dayLabel(locale, row.at)} ·{' '}
              {row.movedOn ? t('nr.nextRunning') : t('nr.chainWaiting')}
            </Text>
          </Text>
        </Box>
        <Group gap="xs" wrap="nowrap">
          <Button size="xs" color="primary" loading={saving === 'yes'} onClick={() => void decide(true)}>
            {t('nr.ok')}
          </Button>
          <Button size="xs" variant="default" onClick={() => setRejectOpen(true)}>
            {t('nr.required')}
          </Button>
        </Group>
      </Group>
      <Modal opened={rejectOpen} onClose={() => setRejectOpen(false)} title={t('nr.requiredTitle')} centered>
        <Stack>
          <Text size="sm" c="dimmed">
            {row.movedOn ? t('nr.backMovedOn') : t('nr.backStays')}
          </Text>
          <Textarea
            label={t('nr.noteLabel')}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            autosize
            minRows={2}
          />
          <Button color="warning" loading={saving === 'no'} onClick={() => void decide(false)}>
            {t('nr.sendBack')}
          </Button>
        </Stack>
      </Modal>
    </Card>
  );
}
