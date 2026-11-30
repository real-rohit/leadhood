'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Group, Loader, Select, Stack, Text } from '@mantine/core';
import { useT } from '@/i18n/app';
import { ASSISTANT_KEYS, AssistantService } from '@/services/assistant.service';

/**
 * Leads scope: a saved lead filter (segment). The list carries names only; the lead count is
 * fetched once for the preset the giver picks, with a small loader (addendum A4 / A7).
 */
export function ScopePicker({ opened, value, onChange }: { opened: boolean; value: string | null; onChange: (id: string | null) => void }) {
  const { t } = useT();
  const [count, setCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const { data: segments } = useQuery({
    queryKey: ASSISTANT_KEYS.segments,
    queryFn: () => AssistantService.directiveSegments(),
    enabled: opened,
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    if (!value) {
      setCount(null);
      return;
    }
    let alive = true;
    setLoading(true);
    AssistantService.directiveSegmentCount(value)
      .then((r) => {
        if (alive) setCount(r.count);
      })
      .catch(() => {
        if (alive) setCount(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [value]);

  return (
    <Stack gap={6}>
      <Text size="sm" fw={600}>
        {t('webAgent.instructions.scope.segment')}
      </Text>
      {segments && segments.length === 0 ? (
        <Text size="xs" c="dimmed">
          {t('webAgent.instructions.scope.noSegments')}
        </Text>
      ) : (
        <Group gap="sm" align="center" wrap="nowrap">
          <Select
            size="xs"
            style={{ flex: 1 }}
            clearable
            searchable
            placeholder={t('webAgent.instructions.scope.pickSegment')}
            data={(segments ?? []).map((sg) => ({ value: sg.id, label: sg.name }))}
            value={value}
            onChange={onChange}
            nothingFoundMessage={t('webAgent.common.nothingFound')}
          />
          {loading ? (
            <Loader size={14} />
          ) : count !== null ? (
            <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
              {t('webAgent.instructions.segmentCount', { n: count })}
            </Text>
          ) : null}
        </Group>
      )}
      {value ? (
        <Text size="xs" c="dimmed">
          {t('webAgent.instructions.scope.segmentHelp')}
        </Text>
      ) : null}
    </Stack>
  );
}
