'use client';

import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Badge, Group, Paper, Stack, Text } from '@mantine/core';
import { IconGitBranch, IconScissors } from '@tabler/icons-react';
import type { OpsStageNodeData } from './ops-stage-dag.util';
import { useT } from '@/i18n/app';

export function OpsStageNode({ data, selected }: NodeProps) {
  const { t } = useT();
  const d = data as OpsStageNodeData;
  const isFolder = d.isFolder;

  return (
    <>
      <Handle type="target" position={Position.Top} style={{ opacity: 0.7 }} />
      <Paper
        withBorder
        p="sm"
        radius="md"
        style={{
          width: 248,
          borderColor: selected
            ? 'var(--mantine-color-primary-5)'
            : isFolder
              ? 'var(--mantine-color-neutral-5)'
              : 'var(--mantine-color-primary-3)',
          boxShadow: selected ? '0 0 0 2px color-mix(in srgb, var(--mantine-color-primary-6) 25%, transparent)' : undefined,
          background: isFolder
            ? 'var(--mantine-color-neutral-0)'
            : 'var(--mantine-color-body)',
        }}
      >
        <Stack gap={4}>
          <Group justify="space-between" wrap="nowrap" gap={6}>
            <Text fw={700} size="sm" lineClamp={1}>
              {d.order}. {d.label}
            </Text>
            {d.hasFanOut ? (
              <IconScissors size={14} color="var(--mantine-color-primary-6)" />
            ) : null}
          </Group>
          {d.department ? (
            <Text size="xs" c="dimmed">
              {d.department}
            </Text>
          ) : null}
          <Group gap={6}>
            {isFolder ? (
              <Badge size="xs" color="neutral">
                {t('webWork.opsUi.folder')}
              </Badge>
            ) : (
              <Badge size="xs" variant="light" color="primary">
                {t('webWork.opsUi.nFields', { n: d.fieldCount })}
              </Badge>
            )}
            {d.hasFanOut ? (
              <Badge size="xs" color="primary" variant="light">
                {t('webWork.opsUi.splitsJobs')}
              </Badge>
            ) : null}
            {d.slaHours ? (
              <Badge size="xs" color="warning" variant="outline">
                {t('webWork.opsUi.slaHours', { n: d.slaHours })}
              </Badge>
            ) : null}
            {(d.fieldCount > 0 || d.hasFanOut) && (
              <IconGitBranch size={12} style={{ opacity: 0.4 }} />
            )}
          </Group>
        </Stack>
      </Paper>
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0.7 }} />
    </>
  );
}
