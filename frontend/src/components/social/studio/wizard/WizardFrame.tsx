'use client';

import { useState, type ReactNode } from 'react';
import { Box, Button, Drawer, Group, Paper, Progress, ScrollArea, Stack, Text, ThemeIcon, Title, Tooltip, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconArrowLeft, IconArrowRight, IconCheck, IconDeviceMobile, IconExclamationMark } from '@tabler/icons-react';
import { useT } from '@/i18n/app';

export type WizardStripState = 'done' | 'now' | 'error' | 'later';
export interface WizardStripItem {
  key: string;
  label: string;
  state: WizardStripState;
  /** Absent = not reachable yet. */
  onClick?: () => void;
  active: boolean;
}
export interface WizardNext {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Why it is off (shown next to it, rule 2). */
  blockReason?: string | null;
  loading?: boolean;
}

/**
 * One step = one screen (canvas rule 16): the step strip on top, the live preview on the left and
 * the step panel on the right, with one primary button that says what comes next. On a phone the
 * step fills the screen, "Preview" opens in a drawer and the Next button sits at the bottom.
 */
export function WizardFrame({
  strip,
  title,
  help,
  preview,
  children,
  next,
  onBack,
  topRight,
  height,
}: {
  strip: WizardStripItem[];
  title: string;
  help: string;
  preview: ReactNode;
  children: ReactNode;
  next: WizardNext | null;
  onBack?: (() => void) | null;
  /** Buttons on the right of the strip (view switch, ask the AI Employee). */
  topRight?: ReactNode;
  /** Height the frame fills on desktop (px); the panel scrolls inside when a step is long. */
  height?: number | null;
}) {
  const { t } = useT();
  const phone = useMediaQuery('(max-width: 48em)');
  const [previewOpen, setPreviewOpen] = useState(false);
  const at = Math.max(0, strip.findIndex((s) => s.active));

  const nextBar = next && (
    <Group gap="sm" justify="flex-end" wrap="nowrap" data-testid="studio-wizard-nextbar">
      {onBack && (
        <Button variant="default" leftSection={<IconArrowLeft size={16} />} onClick={onBack} data-testid="studio-wizard-back">
          {t('webStudioWizard.back')}
        </Button>
      )}
      <Box style={{ flex: 1, minWidth: 0 }}>
        {next.disabled && next.blockReason && (
          <Text size="xs" c="dimmed" ta="right" lineClamp={2} data-testid="studio-wizard-block">
            {next.blockReason}
          </Text>
        )}
      </Box>
      <Button
        rightSection={<IconArrowRight size={16} />}
        onClick={next.onClick}
        disabled={next.disabled}
        loading={next.loading}
        data-testid="studio-wizard-next"
      >
        {next.label}
      </Button>
    </Group>
  );

  if (phone) {
    const cur = strip[at];
    return (
      <Stack gap="sm" pb={88} data-testid="studio-wizard">
        <Stack gap={4}>
          <Group justify="space-between" wrap="nowrap" gap="xs">
            <Text size="xs" c="dimmed" fw={600}>
              {t('webStudioWizard.stepOf', { n: at + 1, total: strip.length })} · {cur?.label}
            </Text>
            <Group gap={4} wrap="nowrap">
              <Button size="compact-xs" variant="default" leftSection={<IconDeviceMobile size={12} />} onClick={() => setPreviewOpen(true)}>
                {t('webStudioWizard.preview')}
              </Button>
              {topRight}
            </Group>
          </Group>
          <Progress value={((at + 1) / Math.max(1, strip.length)) * 100} size="xs" radius="xl" color={cur?.state === 'error' ? 'danger' : undefined} />
        </Stack>
        <Box>
          <Title order={4}>{title}</Title>
          <Text size="sm" c="dimmed">{help}</Text>
        </Box>
        <Box>{children}</Box>
        {nextBar && (
          <Paper
            shadow="md"
            p="sm"
            radius={0}
            style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 150, borderTop: '1px solid var(--mantine-color-default-border)' }}
          >
            {nextBar}
          </Paper>
        )}
        <Drawer opened={previewOpen} onClose={() => setPreviewOpen(false)} position="bottom" size="85%" title={t('webStudioWizard.previewTitle')}>
          {preview}
        </Drawer>
      </Stack>
    );
  }

  return (
    <Stack gap="sm" data-testid="studio-wizard" style={height ? { height } : undefined}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <ScrollArea type="never" style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4} wrap="nowrap" role="tablist" aria-label={t('webStudio.step.aria')}>
            {strip.map((s, i) => (
              <StripChip key={s.key} n={i + 1} item={s} />
            ))}
          </Group>
        </ScrollArea>
        {topRight}
      </Group>
      <Box style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)', gap: 'var(--mantine-spacing-md)', flex: 1, minHeight: 0 }}>
        <Paper withBorder radius="md" p="sm" style={{ minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }} data-testid="studio-wizard-preview">
          <Text size="xs" fw={600} c="dimmed" mb={6}>{t('webStudioWizard.previewTitle')}</Text>
          <Box style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{preview}</Box>
        </Paper>
        <Paper withBorder radius="md" p="md" style={{ minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <Box mb="sm">
            <Title order={4}>{title}</Title>
            <Text size="sm" c="dimmed">{help}</Text>
          </Box>
          <ScrollArea style={{ flex: 1, minHeight: 0 }} offsetScrollbars type="auto" data-testid="studio-wizard-panel">
            {children}
          </ScrollArea>
          {nextBar && <Box pt="sm" mt="xs" style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>{nextBar}</Box>}
        </Paper>
      </Box>
    </Stack>
  );
}

function StripChip({ n, item }: { n: number; item: WizardStripItem }) {
  const { t } = useT();
  const color = item.state === 'error' ? 'danger' : item.state === 'done' ? 'success' : item.active ? 'primary' : 'neutral';
  const sub = t(`webStudioWizard.state.${item.state}`);
  return (
    <Tooltip label={sub} withArrow openDelay={300}>
      <UnstyledButton
        role="tab"
        aria-selected={item.active}
        aria-disabled={!item.onClick}
        disabled={!item.onClick}
        onClick={item.onClick}
        px={8}
        py={4}
        data-testid={`studio-wizard-step-${item.key}`}
        data-state={item.state}
        style={{
          borderRadius: 999,
          border: '1px solid',
          borderColor: item.active ? 'var(--mantine-primary-color-filled)' : item.state === 'error' ? 'var(--mantine-color-danger-filled)' : 'var(--mantine-color-default-border)',
          background: item.active ? 'var(--mantine-primary-color-light)' : 'transparent',
          opacity: item.onClick ? 1 : 0.5,
          cursor: item.onClick ? 'pointer' : 'not-allowed',
          whiteSpace: 'nowrap',
        }}
      >
        <Group gap={6} wrap="nowrap">
          <ThemeIcon size={18} radius="xl" color={color} variant={item.active || item.state !== 'later' ? 'filled' : 'light'}>
            {item.state === 'error' ? <IconExclamationMark size={11} /> : item.state === 'done' && !item.active ? <IconCheck size={11} /> : <Text size="10px" fw={700}>{n}</Text>}
          </ThemeIcon>
          <Text size="xs" fw={item.active ? 700 : 500}>{item.label}</Text>
        </Group>
      </UnstyledButton>
    </Tooltip>
  );
}
