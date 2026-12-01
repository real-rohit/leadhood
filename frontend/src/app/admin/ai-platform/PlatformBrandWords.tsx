'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Group, Stack, Text, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import api from '@/utils/api';

type Entry = { word: string; say?: string; heard?: string[] };
const KEY = ['admin-studio-dictionary'];

/** One line per word: `Written | Said as | wrong 1, wrong 2`. */
export function entriesToText(entries: Entry[]): string {
  return entries.map((e) => [e.word, e.say ?? '', (e.heard ?? []).join(', ')].join(' | ').replace(/( \| )+$/, '')).join('\n');
}

export function textToEntries(text: string): Entry[] {
  return text
    .split('\n')
    .map((line) => line.split('|').map((p) => p.trim()))
    .filter((p) => p[0])
    .map(([word, say, heard]) => ({
      word,
      ...(say ? { say } : {}),
      ...(heard ? { heard: heard.split(',').map((h) => h.trim()).filter(Boolean) } : {}),
    }));
}

/**
 * Super Admin: Video Studio brand / pronunciation words every workspace gets (FR-32). A
 * workspace's own words (Studio settings) win over these.
 */
export function PlatformBrandWords() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<{ entries: Entry[] }>('/admin/video-studio/dictionary') });
  const [text, setText] = useState('');
  useEffect(() => {
    if (q.data) setText(entriesToText(q.data.entries));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.put<{ entries: Entry[] }>('/admin/video-studio/dictionary', { entries: textToEntries(text) }),
    onSuccess: (res) => {
      qc.setQueryData(KEY, res);
      notifications.show({ color: 'success', title: 'Saved', message: `${res.entries.length} brand words for every workspace.` });
    },
    onError: (e: Error) => notifications.show({ color: 'danger', title: 'Could not save', message: e.message }),
  });
  return (
    <Card padding="lg">
      <Stack gap="xs">
        <Text fw={600}>Video Studio brand words (every workspace)</Text>
        <Text size="sm" c="dimmed">
          One word per line: written form | how the AI voice says it | wrong spellings to fix in captions (comma separated).
          Example: Leadhood | Venta I Q | venta iq, ventaik. A workspace&apos;s own words win.
        </Text>
        <Textarea autosize minRows={4} maxRows={14} value={text} onChange={(e) => setText(e.currentTarget.value)} />
        <Group justify="flex-end">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Save brand words
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
