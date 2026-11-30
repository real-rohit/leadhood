'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Card, Group, Loader, ScrollArea, Text, Timeline } from '@mantine/core';
import { IconAlertTriangle, IconBolt, IconCheck, IconFlag, IconMessage } from '@tabler/icons-react';
import api, { authedFetch } from '@/utils/api';
import { useT } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { BASE } from '../shared';
import { ENDPOINT_NAME, TOOL_ENDPOINT, type HuntEvent } from './types';

const BULLET: Record<string, { icon: React.ReactNode; color: string }> = {
  plan: { icon: <IconFlag size={12} />, color: 'brand' },
  thought: { icon: <IconMessage size={12} />, color: 'neutral' },
  tool: { icon: <IconBolt size={12} />, color: 'info' },
  tool_result: { icon: <IconCheck size={12} />, color: 'success' },
  error: { icon: <IconAlertTriangle size={12} />, color: 'danger' },
  done: { icon: <IconCheck size={12} />, color: 'success' },
};

/**
 * The hunt's step log. While the hunt runs it follows the server's event stream (SSE); otherwise
 * it loads the stored log once. A tool call and its result show as one step.
 */
export function HuntLog({ huntId, running }: { huntId: string; running: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [events, setEvents] = useState<HuntEvent[]>([]);
  const [live, setLive] = useState(false);
  const lastSeq = useRef(0);
  const viewport = useRef<HTMLDivElement>(null);

  const add = (list: HuntEvent[]) => {
    const fresh = list.filter((e) => e.seq > lastSeq.current);
    if (!fresh.length) return;
    lastSeq.current = Math.max(...fresh.map((e) => e.seq));
    setEvents((prev) => [...prev, ...fresh]);
  };

  useEffect(() => {
    let cancelled = false;
    const ctrl = new AbortController();
    (async () => {
      const first = await api.get<{ events: HuntEvent[] }>(`${BASE}/hunts/${huntId}/events?after=${lastSeq.current}`).catch(() => null);
      if (cancelled) return;
      if (first) add(first.events);
      if (!running) return;
      setLive(true);
      try {
        const res = await authedFetch(`${BASE}/hunts/${huntId}/stream?after=${lastSeq.current}`, { signal: ctrl.signal, headers: { Accept: 'text/event-stream' } });
        const reader = res.body?.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        while (reader && !cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop() ?? '';
          for (const frame of frames) {
            const event = frame.match(/^event: (.+)$/m)?.[1];
            const data = frame.match(/^data: (.+)$/m)?.[1];
            if (!event || !data) continue;
            if (event === 'step') {
              add([JSON.parse(data)]);
              qc.invalidateQueries({ queryKey: ['hunt-companies', huntId] });
            }
            if (event === 'status' || event === 'end') qc.invalidateQueries({ queryKey: ['hunt', huntId] });
          }
        }
      } catch {
        /* closed or aborted */
      } finally {
        if (!cancelled) {
          setLive(false);
          qc.invalidateQueries({ queryKey: ['hunt', huntId] });
          qc.invalidateQueries({ queryKey: ['hunt-companies', huntId] });
        }
      }
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [huntId, running]);

  useEffect(() => {
    viewport.current?.scrollTo({ top: viewport.current.scrollHeight, behavior: 'smooth' });
  }, [events.length]);

  // A tool call is shown with its result (the result replaces the "calling…" line).
  const shown = events.filter((e, i) => !(e.kind === 'tool' && events.slice(i + 1).some((n) => n.kind === 'tool_result' && n.tool === e.tool)));

  return (
    <Card withBorder radius="md" padding="md">
      <Group justify="space-between" mb="sm">
        <Text fw={600}>{t('webLeadhood.log.title')}</Text>
        {live && (
          <Group gap={6}>
            <Loader size="xs" />
            <Text size="xs" c="dimmed">{t('webLeadhood.log.live')}</Text>
          </Group>
        )}
      </Group>
      {!shown.length ? (
        <Text size="sm" c="dimmed">{running ? t('webLeadhood.log.starting') : t('webLeadhood.log.empty')}</Text>
      ) : (
        <ScrollArea.Autosize mah={420} viewportRef={viewport}>
          <Timeline bulletSize={22} lineWidth={2}>
            {shown.map((e) => {
              const b = BULLET[e.kind] ?? BULLET.thought;
              const endpoint = e.tool ? TOOL_ENDPOINT[e.tool] : null;
              return (
                <Timeline.Item key={e.seq} bullet={b.icon} color={b.color}>
                  <Group gap="xs" wrap="nowrap" align="flex-start">
                    <Text size="sm" c={e.kind === 'error' ? 'danger' : e.kind === 'thought' ? 'dimmed' : undefined} fs={e.kind === 'thought' ? 'italic' : undefined} style={{ flex: 1 }}>
                      {e.kind === 'error' ? translateServerText(e.text) : e.text}
                    </Text>
                    {endpoint && (
                      <Badge size="xs" variant="light" color="info" style={{ flexShrink: 0, textTransform: 'none' }}>
                        {ENDPOINT_NAME[endpoint] ?? endpoint}
                      </Badge>
                    )}
                  </Group>
                </Timeline.Item>
              );
            })}
          </Timeline>
        </ScrollArea.Autosize>
      )}
    </Card>
  );
}
