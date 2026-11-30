'use client';

import { Select } from '@mantine/core';
import { useT } from '@/i18n/app';
import { STUDIO_TOOL_AUTO, STUDIO_TOOL_GROUPS, type StudioGenerateTool } from '@/services/video-studio.service';
import { studioToolCost } from './GenerateWithPicker';
import { useCreditsPerUsd } from '@/utils/ai-credits-rate';

/**
 * "Default tool for B-roll": Auto (the AI suggests per slot) or one "Generate with" tool, saved as
 * `broll.defaultTool` (org settings or one video's settings). Tools that cannot run now stay in the
 * list, marked, so a saved choice is never hidden.
 */
export function StudioDefaultToolSelect({
  tools,
  value,
  onChange,
  description,
  disabled,
  loading,
  error,
  label,
}: {
  /** Field label (default: "Default tool for B-roll"). */
  label?: string;
  tools: StudioGenerateTool[];
  value: string | null | undefined;
  onChange: (toolId: string) => void;
  description?: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
}) {
  const { t } = useT();
  const creditRate = useCreditsPerUsd();
  const current = value || STUDIO_TOOL_AUTO;
  const groups = STUDIO_TOOL_GROUPS.map((group) => ({
    group: t(`webStudioTools.group.${group}`),
    items: tools
      .filter((tool) => tool.group === group)
      .map((tool) => {
        const text = `${tool.label} · ${studioToolCost(t, tool, creditRate)}`;
        return {
          value: tool.id,
          label: tool.available ? text : t('webStudioTools.default.notAvailable', { tool: text }),
        };
      }),
  })).filter((g) => g.items.length > 0);
  const known = current === STUDIO_TOOL_AUTO || tools.some((tool) => tool.id === current);

  return (
    <Select
      label={label ?? t('webStudioTools.default.label')}
      description={description ?? t('webStudioTools.default.help')}
      allowDeselect={false}
      searchable
      disabled={disabled || loading}
      error={error}
      value={current}
      onChange={(v) => v && onChange(v)}
      data={[
        { value: STUDIO_TOOL_AUTO, label: t('webStudioTools.default.auto') },
        ...(known ? [] : [{ value: current, label: t('webStudioTools.default.unknown', { id: current }) }]),
        ...groups,
      ]}
    />
  );
}
