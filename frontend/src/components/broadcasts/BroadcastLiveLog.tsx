'use client';

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Anchor, Box, ScrollArea, Stack, Text } from '@mantine/core';
import api from '@/utils/api';
import { getSocket } from '@/utils/socket';
import { useT } from '@/i18n/app';

const MAX_LINES = 200;

type BroadcastEventType =
  | 'sent'
  | 'failed'
  | 'rate_limited'
  | 'delivered'
  | 'read'
  | 'skipped';

type LogLine = {
  id?: string;
  event: BroadcastEventType;
  detail: string;
  createdAt: string;
};

const EVENT_COLOR: Record<BroadcastEventType, string> = {
  sent: 'var(--mantine-color-dimmed)',
  delivered: 'var(--mantine-color-primary-6)',
  read: 'var(--mantine-color-info-6)',
  rate_limited: 'var(--mantine-color-caution-6)',
  failed: 'var(--mantine-color-danger-6)',
  skipped: 'var(--mantine-color-warning-6)',
};

/** Live, append-only event feed for one broadcast — so issues show up here
 *  instead of needing DoubleTick's own dashboard open in another tab. */
export function BroadcastLiveLog({ broadcastId }: { broadcastId: string }) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const [lines, setLines] = useState<LogLine[]>([]);
  const viewportRef = useRef<HTMLDivElement>(null);
  const loadedHistoryRef = useRef(false);

  const { data: history } = useQuery<LogLine[]>({
    queryKey: ['broadcast-events', broadcastId],
    queryFn: () => api.get(`/v1/broadcasts/${broadcastId}/events?limit=100`),
    enabled: expanded,
  });

  useEffect(() => {
    if (history && !loadedHistoryRef.current) {
      setLines(history.slice(-MAX_LINES));
      loadedHistoryRef.current = true;
    }
  }, [history]);

  useEffect(() => {
    if (!expanded) return;
    const socket = getSocket();
    const handler = (payload: {
      broadcastId: string;
      event: BroadcastEventType;
      detail: string;
      createdAt: string;
    }) => {
      if (payload.broadcastId !== broadcastId) return;
      setLines((cur) => [...cur.slice(-(MAX_LINES - 1)), payload]);
    };
    socket.on('broadcast_event', handler);
    return () => {
      socket.off('broadcast_event', handler);
    };
  }, [expanded, broadcastId]);

  useEffect(() => {
    viewportRef.current?.scrollTo({ top: viewportRef.current.scrollHeight });
  }, [lines]);

  return (
    <Box mt="sm">
      <Anchor size="xs" onClick={() => setExpanded((v) => !v)}>
        {expanded ? t('webMore.broadcasts.hideLog') : t('webMore.broadcasts.showLog')}
      </Anchor>
      {expanded && (
        <ScrollArea
          h={160}
          mt={4}
          viewportRef={viewportRef}
          style={{
            border: '1px solid var(--mantine-color-default-border)',
            borderRadius: 6,
          }}
          p={6}
        >
          {lines.length === 0 ? (
            <Text size="xs" c="dimmed">
              {t('webMore.broadcasts.noEvents')}
            </Text>
          ) : (
            <Stack gap={2}>
              {lines.map((line, i) => (
                <Text key={line.id || i} size="xs" ff="monospace" c={EVENT_COLOR[line.event]}>
                  {new Date(line.createdAt).toLocaleTimeString()} — {line.detail}
                </Text>
              ))}
            </Stack>
          )}
        </ScrollArea>
      )}
    </Box>
  );
}
