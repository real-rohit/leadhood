'use client';

import { useEffect, useState } from 'react';
import { Group, SegmentedControl, Stack } from '@mantine/core';
import { IconLayoutGrid, IconList } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioConfig, StudioProjectDetail } from '@/services/video-studio.service';
import { isKeepEditProject } from '@/services/video-studio-translate.service';
import { ScriptEditor } from '../ScriptEditor';
import { StudioBriefCard } from './StudioBriefCard';
import { StudioStoryboard } from './StudioStoryboard';

type View = 'board' | 'lines';
const VIEW_KEY = 'studio.scriptView';

/**
 * The Script step: the Brief card, then the plan as a storyboard (one card per scene) or as the
 * line editor (add, move, rewrite lines). The storyboard is the default once there is a script.
 */
export function StudioScriptStep({
  detail,
  config,
  onChanged,
}: {
  detail: StudioProjectDetail;
  config: StudioConfig;
  onChanged: () => void;
}) {
  const { t } = useT();
  const [view, setView] = useState<View>('board');
  useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === 'lines' || saved === 'board') setView(saved);
    } catch {
      // Storage off: keep the default.
    }
  }, []);
  const pick = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      // ignore
    }
  };
  const hasScript = !!detail.project.script;
  // "Edit my video" keeps the person's own edit: no brief, no plan to write (KeepEditStart leads).
  if (isKeepEditProject(detail.project)) return null;

  return (
    <Stack gap="md">
      <StudioBriefCard detail={detail} onChanged={onChanged} />
      {hasScript && (
        <Group justify="flex-end">
          <SegmentedControl
            size="xs"
            value={view}
            onChange={(v) => pick(v as View)}
            aria-label={t('webStudioSkills.board.viewLabel')}
            data={[
              { value: 'board', label: <Group gap={4} wrap="nowrap"><IconLayoutGrid size={14} />{t('webStudioSkills.board.viewBoard')}</Group> },
              { value: 'lines', label: <Group gap={4} wrap="nowrap"><IconList size={14} />{t('webStudioSkills.board.viewLines')}</Group> },
            ]}
          />
        </Group>
      )}
      {hasScript && view === 'board' ? (
        <StudioStoryboard detail={detail} config={config} onChanged={onChanged} />
      ) : (
        <ScriptEditor detail={detail} config={config} onChanged={onChanged} />
      )}
    </Stack>
  );
}
