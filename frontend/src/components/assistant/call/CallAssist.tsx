'use client';

/**
 * Dial → Wrap on the web (spec §4.3). The dial already happened when this opens. Wrap shows at once
 * with "Didn't connect" and an explicit "Connected" that starts the timer; in-call: talking points as
 * checkable chips, "They said…" → objection card, a note. Wrap: the 7 shared outcomes + note → saved,
 * then the call summary card (note / commitments auto-saved, one Confirm for stage / follow-up) and
 * "Send follow-up on WhatsApp" → DraftCard. No resume-based misdial timing on the web.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Button,
  Chip,
  CopyButton,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconCopy, IconPhoneCall, IconPhoneOff, IconPlugConnected } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import api from '@/utils/api';
import {
  AssistantService,
  type AssistantBlock,
  type CallOutcome,
  type LeadCard,
} from '@/services/assistant.service';
import { CallTimer } from './CallTimer';
import { OUTCOME_LIST } from './outcomes';
import { closeCallAssist, dialHref, useCallAssistState, type DialTarget } from './useDial';
import { CallPrepCard } from '../cards/CallPrepCard';
import { CallSummaryCard } from '../cards/CallSummaryCard';
import { ObjectionCard } from '../cards/ObjectionCard';
import { DraftCard } from '../cards/DraftCard';
import type { CompanionCtx } from '../cards/cardKit';
import { runAssist } from '../panel/assistClient';
import { useAgentFlags } from '../panel/useAgentPanel';
import { tapSound } from '../sounds';

type PrepBlock = Extract<AssistantBlock, { type: 'prep' }>;
type SummaryBlock = Extract<AssistantBlock, { type: 'summary' }>;

const SKIP_KEY = 'vq.agent.skipPrepUntil';

function endOfToday(): string {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

export function prepSkipped(memberUntil: string | null | undefined, now = Date.now()): boolean {
  let local: string | null = null;
  try {
    local = window.localStorage.getItem(SKIP_KEY);
  } catch {
    local = null;
  }
  return [memberUntil, local].some((v) => v && new Date(v).getTime() > now);
}

function findBlock<T extends AssistantBlock['type']>(blocks: AssistantBlock[] | undefined, type: T) {
  return (blocks ?? []).find((b) => b.type === type) as Extract<AssistantBlock, { type: T }> | undefined;
}

/** Saves through the surface when it owns the outcome, else as a `call_ended` event. */
async function saveOutcome(target: DialTarget, outcome: CallOutcome, note: string): Promise<boolean> {
  if (target.onOutcome) return Boolean(await target.onOutcome(outcome, note));
  if (!target.leadId) return true;
  await AssistantService.event({
    type: 'call_ended',
    leadId: target.leadId,
    conversationId: target.conversationId ?? undefined,
    outcome,
    note: note || undefined,
    source: target.source,
    surface: target.surface === 'agent' ? 'call' : target.surface,
  });
  return true;
}

/** WS-D's call summary (POST /assistant/call-summary); null when the server has none yet. */
async function fetchSummary(leadId: string, outcome: CallOutcome, note: string): Promise<SummaryBlock | null> {
  try {
    const res = await api.post<{ blocks?: AssistantBlock[] }>('/assistant/call-summary', { leadId, outcome, note: note || undefined });
    return findBlock(res.blocks, 'summary') ?? null;
  } catch {
    return null;
  }
}

export function CallAssistView({
  target,
  onDone,
  closeOnSave,
}: {
  target: DialTarget;
  onDone: () => void;
  /** The surface shows its own follow-up (agent thread): close right after the outcome is saved. */
  closeOnSave?: boolean;
}) {
  const { t } = useT();
  const flags = useAgentFlags();
  const [prep, setPrep] = useState<PrepBlock | null>(null);
  const [showPrep, setShowPrep] = useState(false);
  const [skipped, setSkipped] = useState(() => prepSkipped(flags.skipPrepUntil));
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [theySaid, setTheySaid] = useState('');
  const [objection, setObjection] = useState<Extract<AssistantBlock, { type: 'objection' }> | null>(null);
  const [helping, setHelping] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState<CallOutcome | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [saved, setSaved] = useState<CallOutcome | null>(null);
  const [summary, setSummary] = useState<SummaryBlock | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [followUp, setFollowUp] = useState<Extract<AssistantBlock, { type: 'draft' }> | null>(null);
  const [followUpLoading, setFollowUpLoading] = useState(false);
  const started = useRef(false);

  const lead: LeadCard = useMemo(
    () =>
      target.lead ?? {
        id: target.leadId || '',
        name: target.name || '',
        displayName: target.name || target.phone,
        phone: target.phone,
        conversationId: target.conversationId ?? null,
      },
    [target],
  );

  // call_starting returns the rule prep block synchronously (used for the strip).
  useEffect(() => {
    if (started.current || !target.leadId) return;
    started.current = true;
    void AssistantService.event({ type: 'call_starting', leadId: target.leadId, source: target.source, surface: target.surface })
      .then((res) => {
        for (const m of res.messages ?? []) {
          const p = findBlock(m.blocks, 'prep');
          if (p) {
            setPrep(p);
            return;
          }
        }
      })
      .catch(() => undefined);
  }, [target]);

  const ctx: CompanionCtx = { surface: 'call', providerInstanceId: lead.providerInstanceId ?? null };

  const pick = async (outcome: CallOutcome) => {
    tapSound('commit');
    setSaving(outcome);
    setSaveError(false);
    try {
      const ok = await saveOutcome(target, outcome, note.trim());
      if (!ok) {
        setSaveError(true);
        return;
      }
      if (closeOnSave) {
        onDone();
        return;
      }
      setSaved(outcome);
      if (target.leadId && (outcome === 'talked' || outcome === 'interested' || outcome === 'call_back')) {
        setSummaryLoading(true);
        setSummary(await fetchSummary(target.leadId, outcome, note.trim()));
        setSummaryLoading(false);
      }
    } catch {
      setSaveError(true);
    } finally {
      setSaving(null);
    }
  };

  const helpWithObjection = async () => {
    if (!target.leadId || !theySaid.trim()) return;
    setHelping(true);
    try {
      await runAssist({ leadId: target.leadId, intent: 'objection', messageText: theySaid.trim() }, (cards) => {
        const o = findBlock(cards, 'objection');
        if (o) setObjection(o);
      });
    } catch {
      /* the note still works */
    } finally {
      setHelping(false);
    }
  };

  const writeFollowUp = async () => {
    if (!target.leadId) return;
    setFollowUpLoading(true);
    try {
      await runAssist(
        { leadId: target.leadId, conversationId: target.conversationId ?? undefined, intent: 'reply', instruction: `Write a short WhatsApp follow-up after our phone call.${note.trim() ? ` Call note: ${note.trim()}` : ''}` },
        (cards) => {
          const d = findBlock(cards, 'draft');
          if (d) setFollowUp(d);
        },
      );
    } finally {
      setFollowUpLoading(false);
    }
  };

  const skipToday = () => {
    try {
      window.localStorage.setItem(SKIP_KEY, endOfToday());
    } catch {
      /* per-viewer convenience only */
    }
    setSkipped(true);
  };

  const strip = prep && prep.nonTrivial && !skipped;
  const points = prep?.talkingPoints ?? [];

  return (
    <Stack gap="sm" data-testid="call-assist">
      <Group justify="space-between" wrap="nowrap">
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Text fw={700} truncate>
            {lead.displayName}
          </Text>
          <Group gap={4}>
            <Text size="sm" c="dimmed">
              {target.phone}
            </Text>
            <CopyButton value={target.phone}>
              {({ copied, copy }) => (
                <Tooltip label={copied ? t('webAgent.call.copied') : t('webAgent.call.copy')}>
                  <ActionIcon size="sm" variant="subtle" color={copied ? 'success' : 'neutral'} onClick={copy} aria-label={t('webAgent.call.copyNumber')}>
                    {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                  </ActionIcon>
                </Tooltip>
              )}
            </CopyButton>
          </Group>
        </Stack>
        {connectedAt ? <CallTimer startedAt={connectedAt} /> : null}
      </Group>

      {target.brief ? (
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {target.brief}
        </Text>
      ) : null}

      {!target.dialed ? (
        <Button component="a" href={dialHref(target.phone)} color="success" radius="xl" leftSection={<IconPhoneCall size={18} />}>
          {t('webAgent.call.dial')}
        </Button>
      ) : (
        <Text size="xs" c="dimmed">
          {t('webCompanion.call.dialHint')}
        </Text>
      )}

      {strip && !showPrep ? (
        <Stack gap={2} p={8} style={{ borderRadius: 8, background: 'var(--color-action-primary-faint)' }} data-testid="call-prep-strip">
          <Text size="sm" fw={600} lineClamp={1}>
            {t('webAgent.prep.goal')}: {prep.goal}
          </Text>
          {prep.promise ? (
            <Text size="sm" lineClamp={1}>
              {prep.promise.text}
            </Text>
          ) : null}
          <Group gap={6}>
            <Button size="compact-xs" variant="light" onClick={() => setShowPrep(true)}>
              {t('webAgent.call.prepMe')}
            </Button>
            <Button size="compact-xs" variant="subtle" color="neutral" onClick={skipToday}>
              {t('webAgent.call.skipPrepToday')}
            </Button>
          </Group>
        </Stack>
      ) : null}
      {!strip && prep && !showPrep && !skipped ? (
        <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => setShowPrep(true)}>
          {t('webAgent.call.prepMe')}
        </Button>
      ) : null}
      {showPrep && prep ? <CallPrepCard block={prep} ctx={ctx} /> : null}

      {!saved ? (
        <>
          {!connectedAt ? (
            <Group gap={6} grow>
              <Button variant="light" color="warning" leftSection={<IconPhoneOff size={16} />} loading={saving === 'no_answer'} onClick={() => void pick('no_answer')}>
                {t('webAgent.call.didntConnect')}
              </Button>
              <Button variant="light" color="success" leftSection={<IconPlugConnected size={16} />} onClick={() => setConnectedAt(Date.now())}>
                {t('webAgent.call.connected')}
              </Button>
            </Group>
          ) : (
            <Stack gap={6}>
              {points.length ? (
                <Chip.Group multiple value={checked} onChange={setChecked}>
                  <Group gap={4}>
                    {points.map((p, i) => (
                      <Chip key={i} value={String(i)} size="xs">
                        {p}
                      </Chip>
                    ))}
                  </Group>
                </Chip.Group>
              ) : null}
              <Group gap={6} wrap="nowrap" align="flex-end">
                <TextInput
                  style={{ flex: 1 }}
                  size="xs"
                  label={t('webAgent.call.theySaid')}
                  placeholder={t('webCompanion.call.theySaidPlaceholder')}
                  value={theySaid}
                  onChange={(e) => setTheySaid(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void helpWithObjection();
                  }}
                />
                <Button size="xs" variant="light" loading={helping} disabled={!theySaid.trim()} onClick={() => void helpWithObjection()}>
                  {t('webCompanion.call.helpMe')}
                </Button>
              </Group>
              {objection ? <ObjectionCard block={objection} ctx={ctx} /> : null}
            </Stack>
          )}

          <Stack gap={6}>
            <Text fw={600} size="sm">
              {t('webAgent.call.howDidItGo')}
            </Text>
            <SimpleGrid cols={2} spacing={6}>
              {OUTCOME_LIST.map((o) => (
                <Button
                  key={o.id}
                  variant="light"
                  color={o.color}
                  size="xs"
                  loading={saving === o.id}
                  disabled={saving !== null && saving !== o.id}
                  onClick={() => void pick(o.id)}
                  data-testid={`call-outcome-${o.id}`}
                >
                  {t(o.label)}
                </Button>
              ))}
            </SimpleGrid>
            <Textarea
              placeholder={t('webAgent.call.notePlaceholder')}
              autosize
              minRows={1}
              maxRows={4}
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
              aria-label={t('webAgent.call.notePlaceholder')}
            />
            {saveError ? (
              <Text size="sm" c="danger" role="alert">
                {t('webAgent.call.saveFailed')}
              </Text>
            ) : null}
          </Stack>
        </>
      ) : (
        <Stack gap={6}>
          <Group gap={6}>
            <IconCheck size={16} color="var(--color-status-success-fg)" />
            <Text size="sm">{t('webCompanion.call.saved')}</Text>
          </Group>
          {summaryLoading ? (
            <Group gap={6}>
              <Loader size="xs" />
              <Text size="xs" c="dimmed">
                {t('webAgent.status.working')}
              </Text>
            </Group>
          ) : summary ? (
            <CallSummaryCard block={summary} ctx={ctx} />
          ) : null}
          {followUp ? (
            <DraftCard block={followUp} ctx={ctx} />
          ) : target.leadId && lead.conversationId ? (
            <Button size="xs" variant="light" w="fit-content" loading={followUpLoading} onClick={() => void writeFollowUp()}>
              {t('webAgent.call.sendFollowUp')}
            </Button>
          ) : null}
          <Group justify="flex-end">
            <Button size="xs" variant="subtle" onClick={onDone}>
              {t('webCompanion.close')}
            </Button>
          </Group>
        </Stack>
      )}
    </Stack>
  );
}

/** Mounted once (AgentPanelHost): shows CallAssist for the dial in progress. */
export function CallAssistHost() {
  const { t } = useT();
  const state = useCallAssistState();
  const target = state?.target ?? null;
  return (
    <Modal
      opened={Boolean(target)}
      onClose={closeCallAssist}
      title={target ? t('webCompanion.call.title', { name: target.lead?.displayName || target.name || target.phone }) : ''}
      radius="lg"
      size="md"
      // The dial already happened: no click-outside close, so a stray click never loses the wrap-up.
      closeOnClickOutside={false}
    >
      {target ? <CallAssistView key={state?.at} target={target} onDone={closeCallAssist} /> : null}
    </Modal>
  );
}
