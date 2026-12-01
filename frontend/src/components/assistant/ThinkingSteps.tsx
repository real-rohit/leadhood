'use client';

import { useState } from 'react';
import { Collapse, UnstyledButton } from '@mantine/core';
import { IconCheck, IconChevronDown, IconChevronRight, IconX } from '@tabler/icons-react';
import type { AssistantStep } from '@/services/assistant.service';
import { useT } from '@/i18n/app';
import { toolSteps } from './thread/useThread';
import { useMotionMs } from './motion';

function StepRow({ s }: { s: AssistantStep }) {
  return (
    <li className={`vq-step vq-step--${s.status}`}>
      <span className="vq-step__icon" aria-hidden>
        {s.status === 'running' ? (
          <span className="vq-step__spinner" />
        ) : s.status === 'done' ? (
          <IconCheck size={14} stroke={2.5} />
        ) : (
          <IconX size={14} stroke={2.5} />
        )}
      </span>
      <span className="vq-step__label">{s.label}</span>
      {s.detail ? <span className="vq-step__detail">{s.detail}</span> : null}
    </li>
  );
}

/**
 * The live steps of the turn in flight (POST /assistant/chat/stream). A `role="log"` list:
 * new rows are announced politely by the list itself; there is no extra live region here
 * (the screen's single status node says "Working…" and the reply).
 */
export function ThinkingSteps({
  steps,
  label,
  status,
}: {
  steps: AssistantStep[];
  label: string;
  /** Status sentence after 3 s without a step ("Still on it — …"). */
  status?: string | null;
}) {
  return (
    <div className="vq-bubble vq-bubble--assistant vq-steps vq-steps-morph">
      <ol className="vq-steps__list" role="log" aria-label={label}>
        {steps.map((s) => (
          <StepRow key={s.id} s={s} />
        ))}
      </ol>
      {status ? <div className="vq-steps__status">{status}</div> : null}
    </div>
  );
}

/**
 * Steps saved on a reply: one collapsed row ("3 steps · 4.2 s") that opens the list. With
 * `morph` (the reply that just replaced the live turn) it shares the live panel's
 * view-transition name, so the panel shrinks into this row in place.
 */
export function SavedSteps({
  steps,
  tookMs,
  morph,
}: {
  steps: AssistantStep[];
  tookMs: number | null;
  morph?: boolean;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const collapseMs = useMotionMs('standard');
  const shown = toolSteps(steps);
  if (!shown.length) return null;
  const seconds = tookMs != null ? Math.max(0.1, Math.round(tookMs / 100) / 10) : null;
  const summary =
    seconds != null
      ? t('webAgent.steps.summary', { n: shown.length, s: seconds })
      : t('webAgent.steps.summaryShort', { n: shown.length });
  return (
    <div className={morph ? 'vq-saved-steps vq-steps-morph' : 'vq-saved-steps'}>
      <UnstyledButton className="vq-saved-steps__toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? <IconChevronDown size={12} aria-hidden /> : <IconChevronRight size={12} aria-hidden />}
        <span>{summary}</span>
      </UnstyledButton>
      <Collapse expanded={open} transitionDuration={collapseMs}>
        <ol className="vq-steps__list vq-saved-steps__list">
          {shown.map((s) => (
            <StepRow key={s.id} s={s} />
          ))}
        </ol>
      </Collapse>
    </div>
  );
}
