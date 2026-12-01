'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  ThemeIcon,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconBulb,
  IconCheck,
  IconInfoCircle,
  IconMessageCheck,
  IconMessagePlus,
  IconPencil,
  IconShieldLock,
  IconTag,
} from '@tabler/icons-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { readableApiErrorMessage } from '@/utils/api';
import {
  LEARNING_QUERY_KEY,
  LearningApi,
  isAiMessage,
  messageText,
  type ChatMessage,
  type ChatSummary,
  type LearningStatus,
  type Preview,
  type TeachInput,
  type TeachInputKind,
} from './learning-api';
import { ChatDrawer } from './ChatDrawer';
import { ChatPicker } from './ChatPicker';
import { classColor, classHelp, classLabel, kindLabel, riskColor, riskLabel, tk, whenChips } from './training-text';

type Mode = TeachInputKind | 'limit';

const MODES: { id: Mode; icon: React.ReactNode }[] = [
  { id: 'instruction', icon: <IconBulb size={18} /> },
  { id: 'corrected_reply', icon: <IconPencil size={18} /> },
  { id: 'example_chat', icon: <IconMessageCheck size={18} /> },
  { id: 'explained_mistake', icon: <IconAlertTriangle size={18} /> },
  { id: 'fact', icon: <IconTag size={18} /> },
  { id: 'limit', icon: <IconShieldLock size={18} /> },
];

/** Train: six ways to teach. Each one shows what the AI understood and asks before saving. */
export function TrainTab({ status }: { status: LearningStatus }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>('instruction');
  const [text, setText] = useState('');
  const [chat, setChat] = useState<ChatSummary | null>(null);
  const [aiMessage, setAiMessage] = useState<ChatMessage | null>(null);
  const [corrected, setCorrected] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [doText, setDoText] = useState('');
  const [result, setResult] = useState<{ outcome: string; note?: string } | null>(null);

  const reset = (keepMode = true) => {
    if (!keepMode) setMode('instruction');
    setText('');
    setChat(null);
    setAiMessage(null);
    setCorrected('');
    setPreview(null);
    setDoText('');
  };

  const input = (): TeachInput | null => {
    if (mode === 'limit') return null;
    const base: TeachInput = { inputKind: mode, text: text.trim() };
    if (chat) base.conversationId = chat.id;
    if (mode === 'corrected_reply') {
      if (aiMessage) base.messageId = aiMessage.id;
      base.correctedText = corrected.trim();
    }
    return base;
  };

  const ready = (() => {
    if (mode === 'limit' || !text.trim()) return false;
    if (mode === 'corrected_reply') return !!chat && !!aiMessage && !!corrected.trim();
    if (mode === 'example_chat') return !!chat;
    return true;
  })();

  const check = useMutation({
    mutationFn: () => LearningApi.preview(input() as TeachInput),
    onSuccess: (p) => {
      setPreview(p);
      setDoText(p.understood.doText);
      setResult(null);
    },
  });

  const save = useMutation({
    mutationFn: (approveNow: boolean) => {
      const body = input() as TeachInput;
      const understood = preview ? { ...preview.understood, doText: doText.trim() || preview.understood.doText } : undefined;
      return LearningApi.teach({ ...body, understood, approveNow });
    },
    onSuccess: (r) => {
      setResult({ outcome: r.taught ? 'taught' : r.outcome, note: r.approveNote });
      reset();
      qc.invalidateQueries({ queryKey: LEARNING_QUERY_KEY });
    },
  });

  const mayApproveOwn =
    !!preview && (preview.whoCanApprove === 'owner' ? status.can.decideOwnerItems : status.can.decideAdminItems);

  return (
    <Stack gap="lg">
      {!status.on && (
        <Alert color="warning" variant="light" icon={<IconInfoCircle size={16} />} title={t('webAiTraining.off.title')}>
          {t('webAiTraining.off.body')}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
        {MODES.map((m) => {
          const active = m.id === mode;
          return (
            <UnstyledButton
              key={m.id}
              onClick={() => {
                setMode(m.id);
                setPreview(null);
                setResult(null);
              }}
              aria-pressed={active}
            >
              <Paper
                withBorder
                p="sm"
                radius="md"
                h="100%"
                style={{
                  borderColor: active ? 'var(--color-action-primary)' : undefined,
                  background: active ? 'var(--color-action-primary-faint)' : undefined,
                }}
              >
                <Group gap="xs" wrap="nowrap" align="flex-start">
                  <ThemeIcon variant="light" color={active ? 'primary' : 'neutral'} size="md" radius="md">
                    {m.icon}
                  </ThemeIcon>
                  <div style={{ minWidth: 0 }}>
                    <Text size="sm" fw={600}>{tk(t, `webAiTraining.mode.${m.id}.title`)}</Text>
                    <Text size="xs" c="dimmed" visibleFrom="xs">{tk(t, `webAiTraining.mode.${m.id}.hint`)}</Text>
                  </div>
                </Group>
              </Paper>
            </UnstyledButton>
          );
        })}
      </SimpleGrid>

      {result && <ResultAlert outcome={result.outcome} note={result.note} onClose={() => setResult(null)} />}

      {mode === 'limit' ? (
        <Card withBorder radius="md" p="md">
          <Stack gap="sm">
            <Text fw={600}>{t('webAiTraining.limit.title')}</Text>
            <Text size="sm" c="dimmed">{t('webAiTraining.limit.body')}</Text>
            <Button component={Link} href="/dashboard/ai-orchestration?tab=negotiation" variant="light" w="fit-content">
              {t('webAiTraining.limit.open')}
            </Button>
          </Stack>
        </Card>
      ) : (
        <Card withBorder radius="md" p="md">
          <Stack gap="md">
            {(mode === 'corrected_reply' || mode === 'example_chat' || mode === 'explained_mistake') && (
              <Stack gap={6}>
                <Text size="sm" fw={500}>
                  {mode === 'explained_mistake' ? t('webAiTraining.form.chatOptional') : t('webAiTraining.form.chat')}
                </Text>
                <ChatPicker
                  selected={chat}
                  onSelect={(c) => {
                    setChat(c);
                    setAiMessage(null);
                    setCorrected('');
                    setPreview(null);
                    if (c && mode === 'corrected_reply') setPickerOpen(true);
                  }}
                />
              </Stack>
            )}

            {mode === 'corrected_reply' && chat && (
              <Stack gap={6}>
                <Group justify="space-between">
                  <Text size="sm" fw={500}>{t('webAiTraining.form.aiReply')}</Text>
                  <Button size="compact-xs" variant="subtle" onClick={() => setPickerOpen(true)}>
                    {aiMessage ? t('webAiTraining.form.pickAnother') : t('webAiTraining.form.pickReply')}
                  </Button>
                </Group>
                {aiMessage ? (
                  <Paper withBorder p="xs" radius="sm" bg="var(--color-bg-subtle)">
                    <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>{messageText(aiMessage.content)}</Text>
                  </Paper>
                ) : (
                  <Text size="xs" c="dimmed">{t('webAiTraining.form.noReplyPicked')}</Text>
                )}
                {aiMessage && (
                  <Textarea
                    label={t('webAiTraining.form.correctedLabel')}
                    autosize
                    minRows={3}
                    value={corrected}
                    onChange={(e) => setCorrected(e.currentTarget.value)}
                  />
                )}
              </Stack>
            )}

            <Textarea
              label={tk(t, `webAiTraining.mode.${mode}.label`)}
              placeholder={tk(t, `webAiTraining.mode.${mode}.placeholder`)}
              autosize
              minRows={3}
              maxLength={8000}
              value={text}
              onChange={(e) => {
                setText(e.currentTarget.value);
                setPreview(null);
              }}
            />

            {check.isError && <Alert color="danger" variant="light">{readableApiErrorMessage(check.error)}</Alert>}

            {!preview && (
              <Group>
                <Button onClick={() => check.mutate()} loading={check.isPending} disabled={!ready || !status.on}>
                  {t('webAiTraining.form.check')}
                </Button>
                <Text size="xs" c="dimmed">{t('webAiTraining.form.checkHint')}</Text>
              </Group>
            )}

            {preview && (
              <UnderstoodCard
                preview={preview}
                doText={doText}
                onDoText={setDoText}
                mayApproveOwn={mayApproveOwn}
                saving={save.isPending}
                saveError={save.isError ? readableApiErrorMessage(save.error) : null}
                onSave={(now) => save.mutate(now)}
                onRewrite={() => setPreview(null)}
              />
            )}
          </Stack>
        </Card>
      )}

      <ChatDrawer
        conversationId={pickerOpen && chat ? chat.id : null}
        highlightId={aiMessage?.id}
        onClose={() => setPickerOpen(false)}
        pickLabel={t('webAiTraining.form.useThisReply')}
        pickFilter={isAiMessage}
        onPick={(m) => {
          setAiMessage(m);
          setCorrected(messageText(m.content));
          setPickerOpen(false);
          setPreview(null);
        }}
      />
    </Stack>
  );
}

function UnderstoodCard({
  preview,
  doText,
  onDoText,
  mayApproveOwn,
  saving,
  saveError,
  onSave,
  onRewrite,
}: {
  preview: Preview;
  doText: string;
  onDoText: (v: string) => void;
  mayApproveOwn: boolean;
  saving: boolean;
  saveError: string | null;
  onSave: (approveNow: boolean) => void;
  onRewrite: () => void;
}) {
  const { t } = useT();
  const u = preview.understood;
  const chips = whenChips(t, u.when);
  const isFact = preview.learningClass === 'fact';
  const isPolicy = preview.learningClass === 'policy';

  return (
    <Paper withBorder radius="md" p="md" bg="var(--color-bg-subtle)">
      <Stack gap="sm">
        <Group gap="xs" wrap="wrap">
          <Text size="sm" fw={600}>{t('webAiTraining.understood.title')}</Text>
          <Badge color={classColor[preview.learningClass]} variant="light" tt="none">{classLabel(t, preview.learningClass)}</Badge>
          {u.kind && <Badge color="neutral" variant="outline" tt="none">{kindLabel(t, u.kind)}</Badge>}
          <Badge color={riskColor(preview.riskTier)} variant="dot" tt="none">{riskLabel(t, preview.riskTier)}</Badge>
        </Group>
        <Text size="xs" c="dimmed">{classHelp(t, preview.learningClass)}</Text>
        {u.summary && <Text size="sm">{u.summary}</Text>}

        <Textarea
          label={isFact ? t('webAiTraining.understood.factText') : t('webAiTraining.understood.doText')}
          description={t('webAiTraining.understood.editHint')}
          autosize
          minRows={2}
          value={doText}
          onChange={(e) => onDoText(e.currentTarget.value)}
        />

        <Group gap={6} wrap="wrap">
          <Text size="xs" c="dimmed">{t('webAiTraining.understood.when')}</Text>
          {chips.length ? (
            chips.map((c) => (
              <Badge key={c} size="sm" variant="light" color="neutral" tt="none">{c}</Badge>
            ))
          ) : (
            <Badge size="sm" variant="light" color="neutral" tt="none">{t('webAiTraining.understood.always')}</Badge>
          )}
        </Group>

        <Text size="xs" c="dimmed">
          {preview.whoCanApprove === 'owner' ? t('webAiTraining.understood.ownerApproves') : t('webAiTraining.understood.adminApproves')}
        </Text>

        {preview.refused && <Alert color="danger" variant="light">{t('webAiTraining.understood.refused')}</Alert>}
        {preview.alreadyKnown && (
          <Alert color="info" variant="light">{t('webAiTraining.understood.alreadyKnown', { text: preview.alreadyKnown.doText })}</Alert>
        )}
        {preview.rejectedBefore && <Alert color="warning" variant="light">{t('webAiTraining.understood.rejectedBefore')}</Alert>}
        {preview.conflicts.length > 0 && (
          <Alert color="warning" variant="light" title={t('webAiTraining.understood.conflictsTitle')}>
            <Stack gap={4}>
              {preview.conflicts.map((c) => (
                <Text key={c.itemId} size="sm">“{c.doText}”</Text>
              ))}
            </Stack>
          </Alert>
        )}
        {isPolicy && <Alert color="info" variant="light">{t('webAiTraining.understood.policyNote')}</Alert>}
        {saveError && <Alert color="danger" variant="light">{saveError}</Alert>}

        <Text size="sm" fw={500}>{t('webAiTraining.understood.question')}</Text>
        <Group gap="sm" wrap="wrap">
          {!preview.refused && mayApproveOwn && !isFact && (
            <Button leftSection={<IconCheck size={16} />} loading={saving} onClick={() => onSave(true)} disabled={!doText.trim()}>
              {t('webAiTraining.understood.saveUse')}
            </Button>
          )}
          {!preview.refused && (
            <Button
              variant={mayApproveOwn && !isFact ? 'light' : 'filled'}
              leftSection={<IconMessagePlus size={16} />}
              loading={saving}
              onClick={() => onSave(false)}
              disabled={!doText.trim()}
            >
              {isFact ? t('webAiTraining.understood.saveFact') : t('webAiTraining.understood.saveApproval')}
            </Button>
          )}
          <Button variant="subtle" color="neutral" onClick={onRewrite}>
            {t('webAiTraining.understood.rewrite')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

function ResultAlert({ outcome, note, onClose }: { outcome: string; note?: string; onClose: () => void }) {
  const { t } = useT();
  const known = [
    'taught',
    'approved',
    'approved_policy',
    'created',
    'already_known',
    'already_pending',
    'already_rejected',
    'blocked_by_authority',
    'conflict',
  ];
  const key = known.includes(outcome) ? outcome : 'created';
  const color = key === 'taught' || key === 'approved' ? 'success' : key.startsWith('already') || key === 'conflict' || key === 'blocked_by_authority' ? 'warning' : 'info';
  return (
    <Alert color={color} variant="light" withCloseButton onClose={onClose}>
      <Stack gap={4}>
        <Text size="sm">{tk(t, `webAiTraining.result.${key}`)}</Text>
        {note && <Text size="xs" c="dimmed">{t('webAiTraining.result.approveLater')}</Text>}
      </Stack>
    </Alert>
  );
}
