'use client';

import React, { useState } from 'react';
import { SegmentedControl, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { ago, fx, type FxMemoryItem } from './api';
import s from './fx.module.css';

/** Memory & personality: what FixBot remembers (its memory notes) and who it is (its prompts). */
export function FxMemory() {
  const { t } = useT();
  const [kind, setKind] = useState<'memory' | 'prompt'>('memory');
  const [path, setPath] = useState<string | null>(null);
  const list = useQuery({ queryKey: ['fx', 'memory'], queryFn: () => fx.get<{ items: FxMemoryItem[] }>('/memory'), refetchInterval: 60_000 });
  const item = useQuery({
    queryKey: ['fx', 'memory', path],
    queryFn: () => fx.get<{ path: string; title: string | null; body: string; updatedAt: string | null }>(`/memory/item?path=${encodeURIComponent(path!)}`),
    enabled: !!path,
  });
  const items = (list.data?.items ?? []).filter((x) => x.kind === kind);
  return (
    <div className={s.split}>
      <section className={s.panel}>
        <div className={s.panelHead}>
          <SegmentedControl size="xs" value={kind} onChange={(v) => { setKind(v as typeof kind); setPath(null); }}
            data={[{ value: 'memory', label: t('webBotCenter.fx.memoryNotes') }, { value: 'prompt', label: t('webBotCenter.fx.personalityTab') }]} />
          <span className={s.muted}>{items.length}</span>
        </div>
        <Text size="xs" c="dimmed" px="sm" pt="xs">{kind === 'memory' ? t('webBotCenter.fx.memoryHelp') : t('webBotCenter.fx.personalityHelp')}</Text>
        <div style={{ maxHeight: '64vh', overflowY: 'auto', marginTop: 8, borderTop: '1px solid var(--color-border-default)' }}>
          {items.length ? items.map((x) => (
            <button key={x.path} type="button" className={`${s.threadItem} ${path === x.path ? s.threadActive : ''}`} onClick={() => setPath(x.path)}>
              <div className={s.threadTitle}>{x.title || x.path}</div>
              <div className={s.meta}><span className={s.mono}>{x.path.split('/').pop()}</span><span>{ago(x.updatedAt)}</span></div>
            </button>
          )) : <div className={s.empty}>{t('webBotCenter.fx.noMemory')}</div>}
        </div>
      </section>
      <section className={s.panel}>
        {path && item.data ? (
          <Stack gap={0}>
            <div className={s.panelHead}><span>{item.data.title || path}</span><span className={s.muted}>{ago(item.data.updatedAt)}</span></div>
            <pre className={s.body} style={{ margin: 14, maxHeight: '64vh' }}>{item.data.body}</pre>
          </Stack>
        ) : <div className={s.empty}>{t('webBotCenter.fx.pickNote')}</div>}
      </section>
    </div>
  );
}
