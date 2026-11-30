'use client';

import React from 'react';
import { Group, SegmentedControl, Text, Tooltip, UnstyledButton, ActionIcon } from '@mantine/core';
import { IconFocus2, IconKeyboard } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { Analysis } from '@/lib/seo-analysis';
import { ScoreBadge } from '../SeoPanel';
import classes from '../post-editor.module.css';

export type EditorMode = 'simple' | 'advanced';

/** G11.1: words, reading time, the two scores, language, simple/advanced and focus mode. */
export function StatusBar({
  analysis,
  mode,
  onMode,
  focus,
  onFocus,
  onScores,
  onShortcuts,
}: {
  analysis: Analysis;
  mode: EditorMode;
  onMode: (m: EditorMode) => void;
  focus: boolean;
  onFocus: () => void;
  onScores: () => void;
  onShortcuts: () => void;
}) {
  const { t } = useT();
  const minutes = Math.max(1, Math.round(analysis.words / 200));
  const lang = analysis.language === 'hindi' ? t('webSeo.langHindi') : analysis.language === 'hinglish' ? t('webSeo.langHinglish') : 'English';
  return (
    <Group className={classes.statusBar} justify="space-between" wrap="nowrap" gap="sm">
      <Group gap="md" wrap="nowrap">
        <Text size="xs" c="dimmed" visibleFrom="sm">
          {t('webBlogCanvas.statusWords', { n: analysis.words, m: minutes })}
        </Text>
        <UnstyledButton onClick={onScores} aria-label={t('webBlogCanvas.openScores')}>
          <Group gap={6} wrap="nowrap">
            <ScoreBadge label={t('webSeo.score', { n: analysis.seo.score })} score={analysis.seo.score} />
            <span className={classes.hideOnPhone}>
              <ScoreBadge label={t('webSeo.readScore', { n: analysis.readability.score })} score={analysis.readability.score} />
            </span>
          </Group>
        </UnstyledButton>
        <Text size="xs" c="dimmed" visibleFrom="sm">
          {lang}
        </Text>
      </Group>
      <Group gap="xs" wrap="nowrap">
        <Tooltip label={t('webBlogCanvas.modeHelp')} multiline w={240}>
          <SegmentedControl
            size="xs"
            value={mode}
            onChange={(m) => onMode(m as EditorMode)}
            data={[
              { value: 'simple', label: t('webBlogCanvas.simple') },
              { value: 'advanced', label: t('webBlogCanvas.advanced') },
            ]}
          />
        </Tooltip>
        <Tooltip label={t('webBlogCanvas.shortcuts')}>
          <ActionIcon variant="subtle" color="gray" aria-label={t('webBlogCanvas.shortcuts')} onClick={onShortcuts} visibleFrom="sm">
            <IconKeyboard size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={focus ? t('webBlogCanvas.focusOff') : t('webBlogCanvas.focusOn')}>
          <ActionIcon variant={focus ? 'filled' : 'subtle'} color={focus ? undefined : 'gray'} aria-label={t('webBlogCanvas.focusOn')} aria-pressed={focus} onClick={onFocus}>
            <IconFocus2 size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>
    </Group>
  );
}
