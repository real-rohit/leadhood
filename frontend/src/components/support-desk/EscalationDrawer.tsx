'use client';

import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Divider,
  Drawer,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
  Textarea,
  ThemeIcon,
  Timeline,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconCheck, IconChecks, IconMessageQuestion, IconMessageReply, IconPoint, IconRobot, IconX } from '@tabler/icons-react';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import {
  SUPPORT_DESK_KEYS,
  supportDeskService,
  type SupportEscalationDetail,
  type SupportNote,
} from '@/services/support-desk.service';
import { DECIDABLE, JobStatusBadge, PriorityBadge, StatusBadge, errMsg, fmtDate, fmtDuration, kindLabel } from './shared';

/** Known keys of FixBot's research, in reading order (others follow as they come). */
const ANALYSIS_ORDER = ['rootCause', 'solution', 'files', 'risk', 'effort', 'priorityReason', 'userImpact'];

function humanKey(key: string): string {
  const s = key.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function analysisLabel(t: AppT, key: string): string {
  return ANALYSIS_ORDER.includes(key) ? t(`webSupportDesk.analysis.${key}` as AppKey) : humanKey(key);
}

function AnalysisValue({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return <Text size="sm" c="dimmed">—</Text>;
  if (Array.isArray(value)) {
    return (
      <Stack gap={2}>
        {value.map((v, i) => (
          <Text key={i} size="sm" ff={typeof v === 'string' && /[/.]/.test(v) ? 'monospace' : undefined} style={{ wordBreak: 'break-all' }}>
            {typeof v === 'string' ? v : JSON.stringify(v)}
          </Text>
        ))}
      </Stack>
    );
  }
  if (typeof value === 'object') {
    return (
      <Text size="xs" ff="monospace" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {JSON.stringify(value, null, 2)}
      </Text>
    );
  }
  return <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{String(value)}</Text>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Text size="xs" fw={700} tt="uppercase" c="dimmed">{title}</Text>
      {children}
    </Stack>
  );
}

function noteIcon(note: SupportNote) {
  if (note.kind === 'question') return <IconMessageQuestion size={12} />;
  if (note.kind === 'answer') return <IconMessageReply size={12} />;
  return <IconPoint size={12} />;
}

const DECISION_TEXT = {
  approve: { title: 'webSupportDesk.confirm.approveTitle', text: 'webSupportDesk.confirm.approveText', button: 'webSupportDesk.drawer.approve', toast: 'webSupportDesk.drawer.approved' },
  reject: { title: 'webSupportDesk.confirm.rejectTitle', text: 'webSupportDesk.confirm.rejectText', button: 'webSupportDesk.drawer.reject', toast: 'webSupportDesk.drawer.rejected' },
  done: { title: 'webSupportDesk.confirm.doneTitle', text: 'webSupportDesk.confirm.doneText', button: 'webSupportDesk.drawer.markDone', toast: 'webSupportDesk.drawer.markedDone' },
} as const satisfies Record<'approve' | 'reject' | 'done', Record<'title' | 'text' | 'button' | 'toast', AppKey>>;

/** One support request: what happened, FixBot's research, the timeline, questions and the YES / NO. */
export function EscalationDrawer({ escalationId, onClose }: { escalationId: string | null; onClose: () => void }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [question, setQuestion] = useState('');
  const [deciding, setDeciding] = useState<'approve' | 'reject' | 'done' | null>(null);
  const [note, setNote] = useState('');

  const detail = useQuery({
    queryKey: SUPPORT_DESK_KEYS.escalation(escalationId ?? ''),
    queryFn: () => supportDeskService.escalation(escalationId!),
    enabled: !!escalationId,
    refetchInterval: 15_000,
  });

  const applyDetail = (d: SupportEscalationDetail) => {
    qc.setQueryData(SUPPORT_DESK_KEYS.escalation(d.escalation.id), d);
    qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.escalations });
    qc.invalidateQueries({ queryKey: SUPPORT_DESK_KEYS.overview });
  };

  const ask = useMutation({
    mutationFn: () => supportDeskService.ask(escalationId!, question.trim()),
    onSuccess: (d) => {
      applyDetail(d);
      setQuestion('');
      notifications.show({ color: 'success', message: t('webSupportDesk.drawer.askSent') });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const decide = useMutation({
    mutationFn: (decision: 'approve' | 'reject' | 'done') => supportDeskService.decide(escalationId!, decision, note.trim() || undefined),
    onSuccess: (d, decision) => {
      applyDetail(d);
      setDeciding(null);
      setNote('');
      notifications.show({
        color: decision === 'reject' ? 'neutral' : 'success',
        message: t(DECISION_TEXT[decision].toast),
      });
    },
    onError: (e) => notifications.show({ color: 'danger', message: errMsg(e) }),
  });

  const e = detail.data?.escalation;
  const notes = detail.data?.notes ?? [];
  const jobs = detail.data?.jobs ?? [];
  const canDecide = !!e && DECIDABLE.includes(e.status);
  // "Mark done" also while FixBot works on it (approved / fixing): the owners handled it themselves.
  const canMarkDone = !!e && (canDecide || e.status === 'approved' || e.status === 'fixing');
  const analysis = e?.analysis && Object.keys(e.analysis).length > 0 ? e.analysis : null;
  const analysisKeys = analysis
    ? [...ANALYSIS_ORDER.filter((k) => k in analysis), ...Object.keys(analysis).filter((k) => !ANALYSIS_ORDER.includes(k))]
    : [];

  return (
    <Drawer
      opened={!!escalationId}
      onClose={onClose}
      position="right"
      size="xl"
      title={<Text fw={700}>{t('webSupportDesk.drawer.title')}</Text>}
    >
      {detail.isLoading && <Center h={200}><Loader /></Center>}
      {detail.error && <Alert color="danger">{errMsg(detail.error)}</Alert>}
      {e && (
        <Stack gap="lg">
          <Stack gap={6}>
            <Group gap="xs" wrap="wrap">
              <PriorityBadge priority={e.priority} t={t} />
              <StatusBadge status={e.status} t={t} />
              {e.openQuestions > 0 && (
                <Badge variant="light" color="caution">{t('webSupportDesk.openQuestions', { n: e.openQuestions })}</Badge>
              )}
            </Group>
            <Title order={3}>{e.title}</Title>
            <Text size="sm" c="dimmed">
              {t('webSupportDesk.drawer.meta', {
                workspace: e.tenantName ?? '—',
                group: e.supportGroupName ?? '—',
                date: fmtDate(e.createdAt, locale),
              })}
            </Text>
            <Text size="sm">
              {t('webSupportDesk.drawer.reporter')}: {e.reporterName ?? '—'}
              {e.reporterPhone ? ` · ${e.reporterPhone}` : ''}
            </Text>
          </Stack>

          {(canDecide || canMarkDone || e.decidedAt) && (
            <Card withBorder radius="md" padding="md">
              {e.decidedAt ? (
                <Stack gap={4}>
                  <Text size="sm" fw={600}>
                    {t('webSupportDesk.drawer.decided', {
                      name: e.decidedByName ?? '—',
                      via: e.decidedVia ? t(`webSupportDesk.via.${e.decidedVia}` as AppKey) : '—',
                      date: fmtDate(e.decidedAt, locale),
                    })}
                  </Text>
                  {e.decisionNote && <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{e.decisionNote}</Text>}
                  {canMarkDone && (
                    <Group gap="sm" mt="xs">
                      <Text size="sm" c="dimmed">{t('webSupportDesk.drawer.markDoneHelp')}</Text>
                      <Button size="xs" variant="light" leftSection={<IconChecks size={14} />} onClick={() => setDeciding('done')}>
                        {t('webSupportDesk.drawer.markDone')}
                      </Button>
                    </Group>
                  )}
                </Stack>
              ) : (
                <Stack gap="sm">
                  <Text size="sm">{t('webSupportDesk.drawer.decideHelp')}</Text>
                  <Group gap="sm">
                    <Button color="success" leftSection={<IconCheck size={16} />} onClick={() => setDeciding('approve')}>
                      {t('webSupportDesk.drawer.approve')}
                    </Button>
                    <Button color="danger" variant="light" leftSection={<IconX size={16} />} onClick={() => setDeciding('reject')}>
                      {t('webSupportDesk.drawer.reject')}
                    </Button>
                    <Button variant="default" leftSection={<IconChecks size={16} />} onClick={() => setDeciding('done')}>
                      {t('webSupportDesk.drawer.markDone')}
                    </Button>
                  </Group>
                </Stack>
              )}
            </Card>
          )}

          <Section title={t('webSupportDesk.drawer.summary')}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} c={e.summary ? undefined : 'dimmed'}>{e.summary || '—'}</Text>
          </Section>
          <Section title={t('webSupportDesk.drawer.botFindings')}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} c={e.botFindings ? undefined : 'dimmed'}>{e.botFindings || '—'}</Text>
          </Section>
          <Section title={t('webSupportDesk.drawer.impact')}>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} c={e.userImpact ? undefined : 'dimmed'}>{e.userImpact || '—'}</Text>
          </Section>

          <Card withBorder radius="md" padding="md">
            <Group gap="xs" mb="sm">
              <ThemeIcon variant="light" size="sm"><IconRobot size={14} /></ThemeIcon>
              <Text fw={700}>{t('webSupportDesk.drawer.research')}</Text>
            </Group>
            {analysis ? (
              <Stack gap="sm">
                {analysisKeys.map((k) => (
                  <Section key={k} title={analysisLabel(t, k)}>
                    <AnalysisValue value={analysis[k]} />
                  </Section>
                ))}
              </Stack>
            ) : (
              <Group gap="xs">
                <Loader size="xs" />
                <Text size="sm" c="dimmed">{t('webSupportDesk.drawer.researching')}</Text>
              </Group>
            )}
          </Card>

          {(e.fixResult || e.fixedAt || jobs.length > 0) && (
            <Section title={t('webSupportDesk.drawer.fix')}>
              {e.fixedAt && <Text size="sm">{t('webSupportDesk.drawer.fixedAt', { date: fmtDate(e.fixedAt, locale) })}</Text>}
              {e.fixResult && <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{e.fixResult}</Text>}
              {jobs.map((j) => (
                <Card key={j.id} withBorder radius="sm" padding="xs">
                  <Group justify="space-between" wrap="wrap" gap="xs">
                    <Group gap="xs">
                      <JobStatusBadge status={j.status} t={t} />
                      <Text size="sm">{kindLabel(t, j.kind)}</Text>
                    </Group>
                    <Text size="xs" c="dimmed">
                      {fmtDate(j.startedAt, locale)} · {fmtDuration(j.startedAt, j.endedAt, t)}
                    </Text>
                  </Group>
                  {j.result && <Text size="xs" mt={4} lineClamp={4} style={{ whiteSpace: 'pre-wrap' }}>{j.result}</Text>}
                </Card>
              ))}
            </Section>
          )}

          <Divider />
          <Section title={t('webSupportDesk.drawer.timeline')}>
            {notes.length === 0 ? (
              <Text size="sm" c="dimmed">{t('webSupportDesk.drawer.noNotes')}</Text>
            ) : (
              <Timeline bulletSize={20} lineWidth={2} active={notes.length}>
                {notes.map((n) => (
                  <Timeline.Item
                    key={n.id}
                    bullet={noteIcon(n)}
                    title={
                      <Group gap={6} wrap="wrap">
                        <Text size="sm" fw={600}>{n.authorName || t(`webSupportDesk.via.${n.via}` as AppKey)}</Text>
                        <Badge size="xs" variant="light" color="neutral">{t(`webSupportDesk.noteKind.${n.kind}` as AppKey)}</Badge>
                        {n.kind === 'question' && !n.answered && (
                          <Badge size="xs" variant="light" color="caution">{t('webSupportDesk.drawer.waitingAnswer')}</Badge>
                        )}
                      </Group>
                    }
                  >
                    <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{n.body}</Text>
                    <Text size="xs" c="dimmed" mt={2}>
                      {fmtDate(n.createdAt, locale)} · {t(`webSupportDesk.via.${n.via}` as AppKey)}
                    </Text>
                  </Timeline.Item>
                ))}
              </Timeline>
            )}
          </Section>

          <Stack gap="xs">
            <Textarea
              label={t('webSupportDesk.drawer.askLabel')}
              description={t('webSupportDesk.drawer.askHelp')}
              placeholder={t('webSupportDesk.drawer.askPh')}
              autosize
              minRows={2}
              maxRows={6}
              maxLength={2000}
              value={question}
              onChange={(ev) => setQuestion(ev.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button loading={ask.isPending} disabled={!question.trim()} onClick={() => ask.mutate()}>
                {t('webSupportDesk.drawer.askSend')}
              </Button>
            </Group>
          </Stack>
          {e.supportGroupId && (
            <Anchor href="/dashboard/whatsapp-groups" size="sm">{t('webSupportDesk.drawer.openGroups')}</Anchor>
          )}
        </Stack>
      )}

      <Modal
        opened={deciding !== null}
        onClose={() => setDeciding(null)}
        title={deciding ? t(DECISION_TEXT[deciding].title) : ''}
      >
        <Stack>
          <Text size="sm">
            {deciding ? t(DECISION_TEXT[deciding].text) : ''}
          </Text>
          <Textarea
            label={t('webSupportDesk.confirm.note')}
            autosize
            minRows={2}
            maxLength={2000}
            value={note}
            onChange={(ev) => setNote(ev.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeciding(null)}>{t('app.cancel')}</Button>
            <Button
              color={deciding === 'reject' ? 'danger' : 'success'}
              loading={decide.isPending}
              disabled={deciding === 'done' ? !canMarkDone : !canDecide}
              onClick={() => deciding && decide.mutate(deciding)}
            >
              {deciding ? t(DECISION_TEXT[deciding].button) : ''}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Drawer>
  );
}
