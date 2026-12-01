'use client';

import React, { useState } from 'react';
import { Badge } from '@mantine/core';
import { useT } from '@/i18n/app';
import { clock, shortModel, type FxEvent } from './api';
import s from './fx.module.css';

const KIND: Record<string, { icon: string; cls: string }> = {
  start: { icon: '▶', cls: s.kText },
  thinking: { icon: '∴', cls: s.kThinking },
  text: { icon: '❝', cls: s.kText },
  tool_use: { icon: '⚙', cls: s.kTool },
  tool_result: { icon: '↳', cls: '' },
  limit: { icon: '!', cls: s.kWarn },
  result: { icon: '✓', cls: s.kText },
};

export function kindOf(e: FxEvent) {
  if (e.kind === 'tool_result' && e.title === 'Error') return { icon: '×', cls: s.kBad };
  if (e.kind === 'result' && e.title === 'Stopped') return { icon: '■', cls: s.kBad };
  return KIND[e.kind] ?? { icon: '·', cls: '' };
}

/** One line of what FixBot did; click to see the full step (input, output, text). */
export function FxStep({ e, showJob, fresh, onOpenThread }: { e: FxEvent; showJob?: boolean; fresh?: boolean; onOpenThread?: (root: string) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const k = kindOf(e);
  const label =
    e.kind === 'thinking' ? t('webBotCenter.fx.step.thinking')
    : e.kind === 'text' ? e.body?.split('\n')[0] ?? ''
    : e.kind === 'tool_use' ? `${e.tool ?? ''} · ${e.title ?? ''}`
    : e.kind === 'tool_result' ? `${e.title === 'Error' ? t('webBotCenter.fx.step.error') : t('webBotCenter.fx.step.result')}${e.tool ? ` · ${e.tool}` : ''}`
    : e.kind === 'start' ? t('webBotCenter.fx.step.start')
    : e.kind === 'limit' ? t('webBotCenter.fx.step.limit')
    : e.kind === 'result' ? `${t('webBotCenter.fx.step.finished')}: ${e.body ?? ''}`
    : e.title ?? e.kind;
  return (
    <button type="button" className={`${s.row} ${fresh ? s.rowFresh : ''}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
      <span className={s.rowTime}>{clock(e.at)}</span>
      <span className={`${s.kindIcon} ${k.cls}`} aria-hidden>{k.icon}</span>
      <span style={{ minWidth: 0 }}>
        <span className={s.rowTitle} style={{ display: 'block', fontWeight: e.kind === 'text' || e.kind === 'result' ? 600 : 400 }}>
          {e.agent ? <Badge size="xs" variant="light" mr={6}>{e.agent}</Badge> : null}
          {label}
        </span>
        {showJob ? (
          <span className={s.rowSub}>
            {onOpenThread ? (
              <span
                role="link"
                tabIndex={0}
                className={s.jobLink}
                onClick={(ev) => { ev.stopPropagation(); onOpenThread(e.root); }}
                onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.stopPropagation(); onOpenThread(e.root); } }}
              >
                {e.topic || e.root}
              </span>
            ) : (e.topic || e.root)}
            {e.model ? ` · ${shortModel(e.model)}` : ''}
          </span>
        ) : e.model && e.kind !== 'tool_result' ? <span className={s.rowSub}>{shortModel(e.model)}</span> : null}
        {open && e.body ? <pre className={s.body}>{e.body}</pre> : null}
        {open && !e.body && e.kind === 'thinking' ? <span className={s.rowSub}>{t('webBotCenter.fx.step.thinkingHidden')}</span> : null}
      </span>
    </button>
  );
}
