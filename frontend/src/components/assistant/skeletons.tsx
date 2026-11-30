'use client';

/**
 * Skeletons, one per card type (cosmetic plan C3.3): the shape of what is loading instead of a
 * spinner. Pure decoration (`aria-hidden`); the caller's status node or `label` says "Working…".
 * The soft pulse reads the motion tokens, so it is a still frame under reduced motion and when
 * Animations are on Less / Off.
 */
import type { CSSProperties, ReactNode } from 'react';
import { VisuallyHidden } from '@mantine/core';
import './motion.css';

function Bar({ w, n = 0, kind }: { w: string; n?: number; kind?: 'title' | 'chip' }) {
  return (
    <span
      className={kind ? `vq-skel__bar is-${kind}` : 'vq-skel__bar'}
      style={{ ['--w' as string]: w, ['--n' as string]: n } as CSSProperties}
    />
  );
}

function Shell({
  variant,
  label,
  testId,
  children,
}: {
  variant?: 'card' | 'bubble';
  /** Read once by screen readers (polite). Leave out when a status node already says it. */
  label?: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <div
      className={variant ? `vq-skel vq-skel--${variant}` : 'vq-skel'}
      data-testid={testId}
      role={label ? 'status' : undefined}
    >
      {label ? <VisuallyHidden>{label}</VisuallyHidden> : null}
      <div className="vq-skel" aria-hidden>
        {children}
      </div>
    </div>
  );
}

/** A reply on its way: the assistant bubble's shape (wait ladder, 1–3 s). */
export function ReplySkeleton() {
  return (
    <Shell variant="bubble" testId="skeleton-reply">
      <Bar w="92%" />
      <Bar w="78%" n={1} />
      <Bar w="46%" n={2} />
    </Shell>
  );
}

/** Earlier messages loading: a reply, the member's line, a reply with a card. */
export function ThreadSkeleton({ label }: { label?: string }) {
  return (
    <Shell testId="skeleton-thread" label={label}>
      <div className="vq-skel vq-skel--bubble">
        <Bar w="88%" />
        <Bar w="60%" n={1} />
      </div>
      <div className="vq-skel vq-skel--bubble" style={{ alignSelf: 'flex-end', width: 'min(220px, 60%)' }}>
        <Bar w="70%" n={2} />
      </div>
      <LeadCardSkeleton />
    </Shell>
  );
}

/** A lead card: avatar, name, stage chip, one line. */
export function LeadCardSkeleton() {
  return (
    <div className="vq-skel vq-skel--card" aria-hidden>
      <div className="vq-skel vq-skel--row">
        <span className="vq-skel__dot" />
        <div className="vq-skel">
          <Bar w="45%" kind="title" />
          <Bar w="30%" n={1} />
        </div>
      </div>
      <Bar w="85%" n={2} />
    </div>
  );
}

/** Next step card: title, the suggestion, two action chips. */
export function NextStepSkeleton() {
  return (
    <div className="vq-skel vq-skel--card" aria-hidden>
      <Bar w="35%" kind="title" />
      <Bar w="90%" n={1} />
      <Bar w="64%" n={2} />
      <div className="vq-skel vq-skel--row">
        <Bar w="84px" kind="chip" n={3} />
        <Bar w="64px" kind="chip" n={4} />
      </div>
    </div>
  );
}

/** Draft reply card: title, a paragraph, the Send button. */
export function DraftSkeleton() {
  return (
    <div className="vq-skel vq-skel--card" aria-hidden>
      <Bar w="28%" kind="title" n={1} />
      <Bar w="96%" n={2} />
      <Bar w="88%" n={3} />
      <Bar w="52%" n={4} />
      <Bar w="72px" kind="chip" n={5} />
    </div>
  );
}

/** Timeline card: title and three dated rows. */
export function TimelineSkeleton() {
  return (
    <div className="vq-skel vq-skel--card" aria-hidden>
      <Bar w="30%" kind="title" n={2} />
      {[0, 1, 2].map((i) => (
        <div key={i} className="vq-skel vq-skel--row">
          <Bar w="44px" n={3 + i} />
          <Bar w="70%" n={3 + i} />
        </div>
      ))}
    </div>
  );
}

/** The AI pane while its first answer loads: next step, draft, timeline (the order of the body). */
export function PanelCardsSkeleton({ label }: { label: string }) {
  return (
    <Shell testId="skeleton-panel" label={label}>
      <NextStepSkeleton />
      <DraftSkeleton />
      <TimelineSkeleton />
    </Shell>
  );
}
