'use client';

/**
 * A Desktop plan inside the agent's answer: the steps, a progress line that fills as they run,
 * and Run / Stop / Undo. Shown in the centre agent and the dock chat (same conversation).
 */
import { IconArrowBackUp, IconCheck, IconCircleDashed, IconLoader2, IconPlayerPlay, IconPlayerStop, IconX } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { stopAgent, usePlanActions, type PlanView } from './agentChat';
import '../customize/customize.css';

export function PlanLine({ lineId, plan }: { lineId: string; plan: PlanView }) {
  const { t } = useT();
  const act = usePlanActions();
  const done = plan.steps.filter((s) => s.state === 'done' || s.state === 'failed' || s.state === 'skipped').length;
  const pct = plan.steps.length ? Math.round((done / plan.steps.length) * 100) : 0;
  const failed = plan.steps.filter((s) => s.state === 'failed').length;
  return (
    <div className="vq-plan" data-testid="agent-plan" data-status={plan.status}>
      <div className="vq-plan__bar" role="progressbar" aria-valuemin={0} aria-valuemax={plan.steps.length} aria-valuenow={done} aria-label={t('webDesktopCustomize.plan.progress', { done, total: plan.steps.length })}>
        <div className="vq-plan__fill" style={{ width: `${pct}%` }} />
      </div>
      <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
        {plan.steps.map((s, i) => (
          <li key={i} className="vq-plan__step" data-state={s.state} data-testid="agent-plan-step">
            {s.state === 'done' ? (
              <IconCheck size={14} stroke={2.5} />
            ) : s.state === 'running' ? (
              <IconLoader2 size={14} className="vq-spin" />
            ) : s.state === 'failed' ? (
              <IconX size={14} stroke={2.5} />
            ) : (
              <IconCircleDashed size={14} />
            )}
            <span>{s.label}</span>
          </li>
        ))}
      </ol>
      {plan.status === 'done' && failed ? <div className="vq-plan__step" data-state="failed">{t('webDesktopCustomize.plan.someFailed', { n: failed })}</div> : null}
      {plan.status === 'undone' ? <div className="vq-plan__step">{t('webDesktopCustomize.plan.undone')}</div> : null}
      <div className="vq-plan__actions">
        {plan.status === 'review' ? (
          <>
            <button type="button" className="vq-doit" onClick={() => act(lineId, 'cancel')} data-testid="agent-plan-cancel">
              {t('webDesktopCustomize.cancel')}
            </button>
            <button type="button" className="vq-doit" onClick={() => act(lineId, 'run')} data-testid="agent-plan-run">
              <IconPlayerPlay size={14} />
              {t('webDesktopCustomize.plan.run')}
            </button>
          </>
        ) : null}
        {plan.status === 'running' ? (
          <button type="button" className="vq-doit" onClick={stopAgent} data-testid="agent-plan-stop">
            <IconPlayerStop size={14} />
            {t('webDesktopCustomize.plan.stop')}
          </button>
        ) : null}
        {(plan.status === 'done' || plan.status === 'stopped') && plan.canUndo ? (
          <button type="button" className="vq-doit" onClick={() => act(lineId, 'undo')} data-testid="agent-plan-undo">
            <IconArrowBackUp size={14} />
            {t('webDesktopCustomize.plan.undo')}
          </button>
        ) : null}
      </div>
    </div>
  );
}
