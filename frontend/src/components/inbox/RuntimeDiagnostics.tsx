import React from 'react';
import { Paper, Stack, Group, Badge, Text, Divider, Accordion } from '@mantine/core';
import { useT } from '@/i18n/app';

interface LeadState {
  extractedData: Record<string, any>;
  runtimeContext?: Record<string, any>;
  objections: string[];
  commitments: string[];
}

const accordionStyles = {
  item: { background: 'var(--color-bg-subtle)', border: '1px solid var(--color-border-default)' },
  label: { fontSize: '12px', padding: '8px' },
  content: { padding: '8px' },
};

const preStyles: React.CSSProperties = {
  fontSize: '11px',
  margin: 0,
  color: 'var(--mantine-color-dimmed)',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
};

export function CanonicalStateViewer({ leadState }: { leadState: LeadState }) {
  const { t } = useT();
  const keyCount = Object.keys(leadState.extractedData || {}).length;

  return (
    <Paper
      p="sm"
      radius="md"
      style={{
        background: 'color-mix(in srgb, var(--mantine-color-primary-6) 8%, transparent)',
        border: '1px solid color-mix(in srgb, var(--mantine-color-primary-6) 20%, transparent)',
      }}
    >
      <Stack gap="xs">
        <Group gap={6} justify="space-between">
          <Badge size="xs" color="primary" variant="light">
            {t('webWork.inboxUi.canonicalState')}
          </Badge>
          <Text size="xxs" c="dimmed">
            {keyCount === 1 ? t('webWork.inboxUi.oneField') : t('webWork.inboxUi.nFields', { n: keyCount })}
          </Text>
        </Group>

        <Stack gap={4}>
          <Text size="xs" fw={600}>
            {t('webWork.inboxUi.extractedData')}
          </Text>
          <Paper
            p="xs"
            radius="sm"
            withBorder
            style={{
              background: 'var(--color-bg-subtle)',
              borderColor: 'var(--color-border-default)',
            }}
          >
            <pre style={preStyles}>
              {JSON.stringify(leadState.extractedData, null, 2)}
            </pre>
          </Paper>
        </Stack>

        <Accordion variant="separated" radius="md" styles={accordionStyles}>
          <Accordion.Item value="objections">
            <Accordion.Control>{t('webWork.inboxUi.objectionsCommitments')}</Accordion.Control>
            <Accordion.Panel>
              <Stack gap={4}>
                <Text size="xs" fw={600}>
                  {t('webWork.inboxUi.objections')}
                </Text>
                {(leadState.objections || []).length > 0 ? (
                  (leadState.objections || []).map((obj, i) => (
                    <Badge key={i} color="danger" variant="light" size="xs">
                      {obj}
                    </Badge>
                  ))
                ) : (
                  <Text size="xxs" c="dimmed">
                    {t('app.none')}
                  </Text>
                )}
                <Divider my={4} />
                <Text size="xs" fw={600}>
                  {t('webWork.inboxUi.commitments')}
                </Text>
                {(leadState.commitments || []).length > 0 ? (
                  (leadState.commitments || []).map((com, i) => (
                    <Badge key={i} color="success" variant="light" size="xs">
                      {com}
                    </Badge>
                  ))
                ) : (
                  <Text size="xxs" c="dimmed">
                    {t('app.none')}
                  </Text>
                )}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </Stack>
    </Paper>
  );
}
