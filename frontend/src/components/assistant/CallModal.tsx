'use client';

/**
 * Kept for the surfaces that open a call card before dialling (agent thread, Autopilot): the same
 * Dial → Wrap body as CallAssist (`call/CallAssist.tsx`), with the "Call now" button on top. The
 * outcome list is the shared `CALL_OUTCOMES`.
 */
import { Modal } from '@mantine/core';
import { useT } from '@/i18n/app';
import { isCallOutcome, OUTCOME_LIST } from './call/outcomes';
import { CallAssistView } from './call/CallAssist';
import type { LeadCard } from '@/services/assistant.service';

/** Same shape as before (PowerHour reads id / label / color). */
export const CALL_OUTCOMES = OUTCOME_LIST;

export function CallModal({
  lead,
  brief,
  opened,
  onClose,
  onOutcome,
}: {
  lead: LeadCard | null;
  /** Pre-call card from the agent (what to say / why now). */
  brief?: string | null;
  opened: boolean;
  onClose: () => void;
  /** Resolves true once saved; false keeps the popup (and the note) open. */
  onOutcome: (lead: LeadCard, outcome: string, note: string) => Promise<boolean> | boolean;
}) {
  const { t } = useT();
  if (!lead) return null;
  return (
    <Modal opened={opened} onClose={onClose} centered radius="lg" title={t('webAgent.call.title')} size="md" closeOnClickOutside={false}>
      {opened ? (
        <CallAssistView
          key={lead.id}
          target={{
            phone: lead.phone?.trim() || '',
            leadId: lead.id,
            name: lead.displayName || lead.name,
            lead,
            conversationId: lead.conversationId ?? null,
            source: 'agent_card',
            surface: 'agent',
            brief: brief || lead.reason || null,
            dialed: false,
            onOutcome: (outcome, note) => (isCallOutcome(outcome) ? onOutcome(lead, outcome, note) : false),
          }}
          onDone={onClose}
          closeOnSave
        />
      ) : null}
    </Modal>
  );
}
