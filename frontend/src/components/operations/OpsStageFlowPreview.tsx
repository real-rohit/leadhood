'use client';

import {
  Badge,
  Box,
  Group,
  Paper,
  Stack,
  Text,
  ThemeIcon,
} from '@mantine/core';
import { IconArrowDown, IconCheck, IconFlag, IconFolder } from '@tabler/icons-react';
import {
  isFolderStage,
  type OpsStageDefinition,
} from '@/components/operations/ops-field-types';
import { useT, type AppT } from '@/i18n/app';

interface OpsStageFlowPreviewProps {
  stages: OpsStageDefinition[];
}

function nestDepth(
  stage: OpsStageDefinition,
  byId: Map<string, OpsStageDefinition>,
): number {
  let d = 0;
  let cur = stage.parentStageId;
  const seen = new Set<string>();
  while (cur && byId.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    d += 1;
    cur = byId.get(cur)?.parentStageId;
  }
  return d;
}

function edgeSummary(stage: OpsStageDefinition, byId: Map<string, OpsStageDefinition>, t: AppT) {
  const transitions = stage.transitions ?? [];
  if (transitions.length === 0) {
    return [{ kind: 'linear' as const, label: t('webWork.opsUi.nextByOrder') }];
  }
  return transitions.map((tr) => {
    const target = byId.get(tr.toStageId);
    const targetLabel = target?.label || tr.toStageId;
    if (!tr.when?.field) {
      return {
        kind: 'default' as const,
        label: tr.label || t('webWork.opsUi.defaultTo', { target: targetLabel }),
      };
    }
    const cond = `${tr.when.field} ${tr.when.op ?? 'eq'} ${
      Array.isArray(tr.when.value) ? tr.when.value.join(',') : String(tr.when.value ?? '')
    }`;
    return {
      kind: 'cond' as const,
      label: tr.label || `${cond} → ${targetLabel}`,
    };
  });
}

export function OpsStageFlowPreview({ stages }: OpsStageFlowPreviewProps) {
  const { t } = useT();
  const sorted = [...stages].sort((a, b) => a.order - b.order);
  const byId = new Map(sorted.map((s) => [s.id, s]));

  if (sorted.length === 0) {
    return (
      <Paper withBorder p="xl" radius="md">
        <Text c="dimmed" ta="center">
          {t('webWork.opsUi.flowEmpty')}
        </Text>
      </Paper>
    );
  }

  const lineColor = 'color-mix(in srgb, var(--mantine-color-primary-6) 35%, transparent)';
  const nodeBg = 'var(--mantine-color-neutral-0)';

  return (
    <Stack gap={0} maw={720} mx="auto">
      <Group justify="center" mb="sm">
        <ThemeIcon size="lg" radius="xl" color="primary" variant="light">
          <IconFlag size={18} />
        </ThemeIcon>
        <Text size="sm" fw={600} c="dimmed">
          {t('webWork.opsUi.flowStart')}
        </Text>
      </Group>

      <Box style={{ display: 'flex', justifyContent: 'center' }}>
        <IconArrowDown size={22} color={lineColor} stroke={2.5} />
      </Box>

      {sorted.map((stage, index) => {
        const fieldCount = stage.fields?.length ?? 0;
        const isLast = index === sorted.length - 1;
        const depth = nestDepth(stage, byId);
        const folder = isFolderStage(stage, sorted);
        const edges = edgeSummary(stage, byId, t);

        return (
          <Box key={stage.id} style={{ marginLeft: depth * 20 }}>
            <Paper
              withBorder
              p="md"
              radius="md"
              style={{
                background: nodeBg,
                borderColor: 'color-mix(in srgb, var(--mantine-color-primary-6) 25%, transparent)',
                borderLeftWidth: depth ? 3 : undefined,
                borderLeftColor: depth ? 'var(--mantine-color-primary-5)' : undefined,
                boxShadow: '0 4px 16px color-mix(in srgb, var(--mantine-color-primary-6) 6%, transparent)',
              }}
            >
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Group align="flex-start" wrap="nowrap" gap="md">
                  <ThemeIcon
                    size={36}
                    radius="xl"
                    color={folder ? 'neutral' : 'primary'}
                    variant="filled"
                  >
                    {folder ? (
                      <IconFolder size={18} />
                    ) : (
                      <Text size="sm" fw={700} c="white">
                        {stage.order}
                      </Text>
                    )}
                  </ThemeIcon>
                  <Box>
                    <Group gap="xs">
                      <Text fw={700} size="md">
                        {stage.label || t('webWork.opsUi.stageN', { n: stage.order })}
                      </Text>
                      {folder ? (
                        <Badge size="xs" color="neutral" variant="light">
                          {t('webWork.opsUi.folder')}
                        </Badge>
                      ) : null}
                      {stage.assignment?.mode &&
                      stage.assignment.mode !== 'department_pool' ? (
                        <Badge size="xs" color="primary" variant="light">
                          {stage.assignment.mode}
                        </Badge>
                      ) : null}
                    </Group>
                    {stage.department ? (
                      <Text size="xs" c="dimmed" mt={2}>
                        {t('webWork.opsUi.department', { name: stage.department })}
                      </Text>
                    ) : null}
                    <Group gap={6} mt="sm">
                      {fieldCount === 0 ? (
                        <Badge size="sm" color="neutral" variant="light">
                          {folder ? t('webWork.opsUi.noFormFolder') : t('webWork.opsUi.noMetrics')}
                        </Badge>
                      ) : (
                        (stage.fields ?? []).slice(0, 6).map((f) => (
                          <Badge key={f.key} size="sm" variant="light" color="primary">
                            {f.label || f.type}
                            {f.required ? ' *' : ''}
                          </Badge>
                        ))
                      )}
                      {fieldCount > 6 ? (
                        <Badge size="sm" variant="outline" color="neutral">
                          {t('webWork.opsUi.plusMore', { n: fieldCount - 6 })}
                        </Badge>
                      ) : null}
                    </Group>
                    {!folder && (
                      <Stack gap={4} mt="sm">
                        {edges.map((e, i) => (
                          <Text key={`${stage.id}-e-${i}`} size="xs" c="dimmed">
                            → {e.label}
                          </Text>
                        ))}
                      </Stack>
                    )}
                  </Box>
                </Group>
                <Badge size="sm" variant="outline" color="neutral">
                  {t(fieldCount === 1 ? 'webWork.opsUi.oneField' : 'webWork.opsUi.nFields', { n: fieldCount })}
                </Badge>
              </Group>
            </Paper>

            <Box
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                padding: '6px 0',
              }}
            >
              <Box
                style={{
                  width: 2,
                  height: 14,
                  background: lineColor,
                  borderRadius: 1,
                }}
              />
              <IconArrowDown size={22} color={lineColor} stroke={2.5} />
              <Box
                style={{
                  width: 2,
                  height: 8,
                  background: lineColor,
                  borderRadius: 1,
                }}
              />
            </Box>

            {isLast ? (
              <Group justify="center" mt={4}>
                <ThemeIcon size="lg" radius="xl" color="success" variant="light">
                  <IconCheck size={18} />
                </ThemeIcon>
                <Text size="sm" fw={600} c="dimmed">
                  {t('webWork.opsUi.flowComplete')}
                </Text>
              </Group>
            ) : null}
          </Box>
        );
      })}
    </Stack>
  );
}
