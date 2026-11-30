'use client';

import { ActionIcon, Box, Group, Progress, ScrollArea, Stack, Text, ThemeIcon, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconCheck, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import { useT, type AppT } from '@/i18n/app';
import {
  studioBuildOf,
  studioProjectPipeline,
  type StudioBuild,
  type StudioProjectDetail,
  type StudioProjectMode,
} from '@/services/video-studio.service';

export type StudioWorkspaceStep = 'script' | 'record' | 'ai_edit' | 'edit' | 'publish';
export const STUDIO_WORKSPACE_STEPS: StudioWorkspaceStep[] = ['script', 'record', 'ai_edit', 'edit', 'publish'];

/**
 * Label of a workspace step for the project's mode: the second step records takes (on camera),
 * picks the narration voice (faceless) or makes the presenter clip (avatar).
 */
export function studioWorkspaceStepLabel(
  t: AppT,
  step: StudioWorkspaceStep,
  mode?: StudioProjectMode | null,
  build?: StudioBuild | null,
): string {
  if (step === 'record') {
    const b = studioBuildOf({ mode: mode ?? 'on_camera', build });
    if (b.presenter === 'avatar') return t('webStudio.step.avatar');
    if (b.presenter === 'none') return b.voice === 'ai_voice' ? t('webStudio.step.voice') : t('webStudioBuild.step.sound');
  }
  return t(`webStudio.step.${step}`);
}

/** The step a project is waiting on right now (where the workspace opens). */
export function studioCurrentStep(detail: StudioProjectDetail): StudioWorkspaceStep {
  const { project, takes } = detail;
  switch (project.status) {
    case 'draft':
      return 'script';
    case 'ready_to_record':
      return 'record';
    case 'recorded':
    case 'processing':
      return 'ai_edit';
    case 'editing':
      return 'edit';
    case 'rendering':
    case 'rendered':
    case 'posted':
      return 'publish';
    case 'failed':
    default:
      if (!project.script) return 'script';
      if (project.step === 'render') return 'publish';
      if (project.timeline) return 'edit';
      return takes.length || (studioProjectPipeline(project) === 'faceless' && (project.voice || studioBuildOf(project).voice !== 'ai_voice'))
        ? 'ai_edit'
        : 'record';
  }
}

/** Steps the person may open: everything up to the furthest point the project has reached. */
export function studioReachableSteps(detail: StudioProjectDetail): Record<StudioWorkspaceStep, boolean> {
  const { project, takes } = detail;
  const approved = !!project.script && project.status !== 'draft';
  // A faceless video gets its take from the narrate step, so the AI edit opens right after the script.
  const hasTakes = takes.length > 0 || studioProjectPipeline(project) === 'faceless';
  const hasTimeline = !!project.timeline;
  return {
    script: true,
    record: approved,
    ai_edit: approved && hasTakes,
    edit: hasTimeline,
    publish: hasTimeline,
  };
}

/**
 * Script → Record → AI edit → Edit → Publish. One row that scrolls sideways on a phone; a step
 * that is not reachable yet is greyed out and cannot be opened.
 */
export function StudioStepper({
  active,
  current,
  reachable,
  onChange,
  mode,
  build,
}: {
  active: StudioWorkspaceStep;
  /** The step the project is waiting on (earlier ones show a tick). */
  current: StudioWorkspaceStep;
  reachable: Record<StudioWorkspaceStep, boolean>;
  onChange: (step: StudioWorkspaceStep) => void;
  /** The project's mode and build (name the second step). */
  mode?: StudioProjectMode | null;
  build?: StudioBuild | null;
}) {
  const { t } = useT();
  const currentIndex = STUDIO_WORKSPACE_STEPS.indexOf(current);
  const phone = useMediaQuery('(max-width: 48em)');
  if (phone) {
    // A phone has no room for five pills: one line "Step 1 of 5 · Script" with back / next.
    const at = STUDIO_WORKSPACE_STEPS.indexOf(active);
    const prev = STUDIO_WORKSPACE_STEPS.slice(0, at).reverse().find((s) => reachable[s]);
    const next = STUDIO_WORKSPACE_STEPS.slice(at + 1).find((s) => reachable[s]);
    const total = STUDIO_WORKSPACE_STEPS.length;
    return (
      <Stack gap={6} aria-label={t('webStudio.step.aria')}>
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <ActionIcon variant="default" radius="xl" size="lg" aria-label={t('webStudio.step.prev')} disabled={!prev} onClick={() => prev && onChange(prev)}>
            <IconChevronLeft size={18} />
          </ActionIcon>
          <Text size="sm" fw={600} ta="center" role="status">
            {t('webStudio.step.compact', { n: at + 1, total, label: studioWorkspaceStepLabel(t, active, mode, build) })}
          </Text>
          <ActionIcon variant="default" radius="xl" size="lg" aria-label={t('webStudio.step.next')} disabled={!next} onClick={() => next && onChange(next)}>
            <IconChevronRight size={18} />
          </ActionIcon>
        </Group>
        <Progress value={((at + 1) / total) * 100} size="xs" radius="xl" aria-hidden />
      </Stack>
    );
  }
  return (
    <ScrollArea type="never" offsetScrollbars={false}>
      <Group gap={6} wrap="nowrap" role="tablist" aria-label={t('webStudio.step.aria')}>
        {STUDIO_WORKSPACE_STEPS.map((step, i) => {
          const isActive = step === active;
          const done = i < currentIndex;
          const enabled = reachable[step];
          return (
            <Group key={step} gap={6} wrap="nowrap">
              {i > 0 && <Box w={18} h={1} bg="var(--mantine-color-default-border)" aria-hidden />}
              <UnstyledButton
                role="tab"
                aria-selected={isActive}
                aria-disabled={!enabled}
                disabled={!enabled}
                onClick={() => enabled && onChange(step)}
                px="sm"
                py={6}
                style={{
                  borderRadius: 999,
                  border: '1px solid',
                  borderColor: isActive ? 'var(--mantine-primary-color-filled)' : 'var(--mantine-color-default-border)',
                  background: isActive ? 'var(--mantine-primary-color-light)' : 'transparent',
                  opacity: enabled ? 1 : 0.5,
                  cursor: enabled ? 'pointer' : 'not-allowed',
                  whiteSpace: 'nowrap',
                }}
              >
                <Group gap={8} wrap="nowrap">
                  <ThemeIcon
                    size={22}
                    radius="xl"
                    variant={isActive ? 'filled' : 'light'}
                    color={done ? 'success' : isActive ? 'primary' : 'neutral'}
                  >
                    {done ? <IconCheck size={13} /> : <Text size="xs" fw={700}>{i + 1}</Text>}
                  </ThemeIcon>
                  <Text size="sm" fw={isActive ? 600 : 500}>{studioWorkspaceStepLabel(t, step, mode, build)}</Text>
                </Group>
              </UnstyledButton>
            </Group>
          );
        })}
      </Group>
    </ScrollArea>
  );
}
