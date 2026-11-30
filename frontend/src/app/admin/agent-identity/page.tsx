'use client';

/**
 * Super admin: the platform agent's name and character, the same in every workspace (default
 * "Veda"). Orgs and members cannot rename it; AI employees keep their own names and faces.
 * Same rules as MCP update_agent_identity.
 */
import { useEffect, useState } from 'react';
import { Button, Card, Group, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconMoodSmile } from '@tabler/icons-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/utils/api';
import { AgentFace, type FaceEyes, type FaceMood } from '@/components/desktop/face/AgentFace';
import { AGENT_IDENTITY_KEY, DEFAULT_IDENTITY, type AgentIdentity } from '@/components/desktop/agent/identity';
import { PageHeader } from '../components/ui';

const MOODS: Array<{ mood: FaceMood; label: string }> = [
  { mood: 'idle', label: 'Idle' },
  { mood: 'listening', label: 'Listening' },
  { mood: 'thinking', label: 'Thinking' },
  { mood: 'working', label: 'Working' },
  { mood: 'speaking', label: 'Speaking' },
  { mood: 'success', label: 'Success' },
  { mood: 'alert', label: 'Needs you' },
  { mood: 'sleep', label: 'Offline' },
];
const HUES = ['primary', 'accent', 'success', 'warning', 'danger', 'info', 'highlight', 'series5', 'caution'];

export default function AgentIdentityPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'agent-identity'], queryFn: () => api.get<AgentIdentity>('/admin/agent-identity') });
  const [d, setD] = useState<AgentIdentity>(DEFAULT_IDENTITY);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (q.data?.name) setD(q.data);
  }, [q.data]);
  const set = <K extends keyof AgentIdentity>(k: K, v: AgentIdentity[K]) => setD((cur) => ({ ...cur, [k]: v }));

  const save = async (reset = false) => {
    setSaving(true);
    try {
      const next = reset ? await api.post<AgentIdentity>('/admin/agent-identity/reset', {}) : await api.put<AgentIdentity>('/admin/agent-identity', d);
      setD(next);
      qc.setQueryData(AGENT_IDENTITY_KEY, next);
      void qc.invalidateQueries({ queryKey: ['admin', 'agent-identity'] });
      notifications.show({ color: 'green', message: `Saved. Every workspace now meets ${next.name}.` });
    } catch (err) {
      notifications.show({ color: 'red', message: err instanceof Error ? err.message : 'Could not save' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="lg" data-testid="admin-agent-identity">
      <PageHeader
        icon={<IconMoodSmile size={22} />}
        title="AI agent identity"
        description="One name and character for the AI agent in every workspace. Orgs and members cannot rename it; AI employees keep their own names and faces."
      />
      <Card withBorder radius="lg" padding="lg">
        <Stack gap="md">
          <Group align="flex-end" grow>
            <TextInput label="Name" description="1–24 letters, any language" value={d.name} maxLength={24} onChange={(e) => set('name', e.currentTarget.value)} data-testid="agent-identity-name" />
            <Select label="Glow colour" data={HUES} value={d.hue} allowDeselect={false} onChange={(v) => v && set('hue', v)} />
            <Select label="Eyes" data={['round', 'soft', 'focused', 'wide']} value={d.eyes} allowDeselect={false} onChange={(v) => v && set('eyes', v as FaceEyes)} />
            <Select label="Glow" data={['soft', 'bright']} value={d.glow} allowDeselect={false} onChange={(v) => v && set('glow', v as AgentIdentity['glow'])} />
            <Select label="Greeting" data={['warm', 'brief', 'formal']} value={d.greeting} allowDeselect={false} onChange={(v) => v && set('greeting', v as AgentIdentity['greeting'])} />
          </Group>
          <Textarea
            label="Personality and voice"
            description="Goes into the agent's system prompt in every workspace (max 600 characters). Keep it short, warm, confident, first person."
            autosize
            minRows={3}
            maxLength={600}
            value={d.persona}
            onChange={(e) => set('persona', e.currentTarget.value)}
          />
          <Text size="sm" fw={600}>
            Live preview
          </Text>
          <SimpleGrid cols={{ base: 4, sm: 8 }} spacing="sm" data-testid="agent-identity-preview">
            {MOODS.map((m) => (
              <Stack key={m.mood} gap={4} align="center">
                <AgentFace mood={m.mood} hue={d.hue} eyes={d.eyes} size={64} disc progress={m.mood === 'working' ? 0.6 : null} />
                <Text size="xs" c="dimmed">
                  {m.label}
                </Text>
              </Stack>
            ))}
          </SimpleGrid>
          <Text size="sm" c="dimmed">
            Greeting preview: “Good morning, Ankit. I’m {d.name || DEFAULT_IDENTITY.name}.”
          </Text>
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => void save(true)} loading={saving}>
              Back to Veda
            </Button>
            <Button onClick={() => void save()} loading={saving} disabled={!d.name.trim()} data-testid="agent-identity-save">
              Save for every workspace
            </Button>
          </Group>
        </Stack>
      </Card>
    </Stack>
  );
}
