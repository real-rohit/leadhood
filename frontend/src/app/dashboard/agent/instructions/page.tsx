'use client';

import '@/components/assistant/motion.css';
import '@/components/assistant/assistant.css';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Center, Group, Skeleton, Stack, Text, Textarea, Title } from '@mantine/core';
import { IconAlertTriangle, IconChartBar, IconChecks, IconPlus, IconSparkles } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { ASSISTANT_KEYS, AssistantService, type BriefingDirective, type DirectiveAdmin } from '@/services/assistant.service';
import { InstructionComposer } from '@/components/assistant/instructions/InstructionComposer';
import { InstructionCard } from '@/components/assistant/instructions/InstructionCard';
import { InstructionDetail } from '@/components/assistant/instructions/InstructionDetail';
import { InstructionFilters, type InstructionFilterState } from '@/components/assistant/instructions/InstructionFilters';
import { TodaysReportBanner } from '@/components/assistant/instructions/TodaysReportBanner';
import { AgentOrb } from '@/components/assistant/AgentOrb';
import { DirectiveProgressBar } from '@/components/assistant/AssistantBlocks';

const OPEN = new Set(['active', 'paused', 'snoozed']);

/** Member view: own open instructions with Mark done + a note for the giver (no LLM). */
function MemberInstructions() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ASSISTANT_KEYS.briefing, queryFn: () => AssistantService.briefing(), retry: false });
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const list = (data?.directives ?? []).filter((d) => d.kind !== 'question');

  const finish = async (d: BriefingDirective) => {
    setBusy(d.id);
    try {
      await AssistantService.directiveDone(d.id, noteFor === d.id ? note.trim() || undefined : undefined);
      setNote('');
      setNoteFor(null);
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.briefing });
      notifications.show({ color: 'success', message: t('webAgent.instructions.status.done'), autoClose: 2000 });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };
  const sendNote = async (d: BriefingDirective) => {
    if (!note.trim()) return;
    setBusy(d.id);
    try {
      await AssistantService.directiveNote(d.id, note.trim());
      setNote('');
      setNoteFor(null);
      notifications.show({ color: 'success', message: t('webAgent.instructions.noteSent'), autoClose: 2000 });
    } catch (err) {
      notifications.show({ color: 'danger', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Stack gap="md" maw={760} mx="auto" w="100%">
      <Group gap="md" wrap="nowrap">
        <AgentOrb state="idle" size={56} label={t('webAgent.title')} />
        <Title order={2}>{t('webAgent.instructions.myOpen')}</Title>
      </Group>
      {isLoading ? (
        <Skeleton h={100} radius="lg" />
      ) : list.length === 0 ? (
        <Card withBorder radius="lg" p="xl">
          <Text ta="center" c="dimmed">
            {t('webAgent.instructions.empty.title')}
          </Text>
        </Card>
      ) : (
        list.map((d, i) => (
          <div key={d.id} className="vq-card vq-card--directive vq-rise" style={{ ['--vq-i' as string]: Math.min(i, 6) }}>
            <Text size="xs" c="dimmed" fw={600}>
              {t('webAgent.instructions.fromName', { name: d.fromName })}
            </Text>
            <Text fw={600} style={{ whiteSpace: 'pre-wrap' }}>
              {d.text}
            </Text>
            <DirectiveProgressBar progress={d.progress} style={{ marginTop: 8 }} />
            {noteFor === d.id ? (
              <Textarea mt="sm" autosize minRows={2} maxLength={600} placeholder={t('webAgent.instructions.noteForBoss', { name: d.fromName })} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
            ) : null}
            <Group gap="xs" mt="sm">
              <Button size="compact-sm" leftSection={<IconChecks size={14} />} loading={busy === d.id} onClick={() => void finish(d)}>
                {t('webAgent.instructions.markDone')}
              </Button>
              {noteFor === d.id ? (
                <Button size="compact-sm" variant="light" disabled={!note.trim()} loading={busy === d.id} onClick={() => void sendNote(d)}>
                  {t('webAgent.instructions.addNote')}
                </Button>
              ) : (
                <Button size="compact-sm" variant="subtle" color="neutral" onClick={() => setNoteFor(d.id)}>
                  {t('webAgent.instructions.addNote')}
                </Button>
              )}
            </Group>
          </div>
        ))
      )}
    </Stack>
  );
}

/** Owner / admin / manager: the instructions given to the team's AI, who saw them, progress, reports. */
export default function AgentInstructionsPage() {
  const { t } = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.userProfile?.role);
  const userId = useAuthStore((s) => s.userProfile?.id ?? null);
  const aiAgentOn = useAuthStore((s) => Boolean(s.userProfile?.appConfig?.aiAgent));
  const canDirect = role === 'owner' || role === 'admin' || role === 'super_admin' || role === 'manager';
  const [filter, setFilter] = useState<InstructionFilterState>({ status: 'open', memberId: null, q: '' });
  const [composerOpen, setComposerOpen] = useState(false);
  const [editing, setEditing] = useState<DirectiveAdmin | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const serverStatus = filter.status === 'open' ? 'all' : filter.status;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: [...ASSISTANT_KEYS.directives, serverStatus, filter.memberId ?? '', filter.q],
    queryFn: () => AssistantService.listDirectives({ status: serverStatus, memberId: filter.memberId ?? undefined, q: filter.q || undefined }),
    enabled: canDirect,
    retry: false,
  });
  const { data: audience } = useQuery({
    queryKey: ASSISTANT_KEYS.audience,
    queryFn: () => AssistantService.audience(),
    enabled: canDirect,
    staleTime: 60_000,
    retry: false,
  });

  const all = useMemo(() => data?.directives ?? [], [data]);
  const list = useMemo(
    () => (filter.status === 'open' ? all.filter((d) => OPEN.has(d.statusView ?? d.status)) : all),
    [all, filter.status],
  );
  const counts = useMemo(
    () => ({ open: all.filter((d) => OPEN.has(d.statusView ?? d.status)).length, done: all.filter((d) => (d.statusView ?? d.status) === 'done').length }),
    [all],
  );
  const agentMembers = (audience?.members ?? []).filter((m) => m.aiAgent).length;
  const patchOne = (next: DirectiveAdmin) => {
    queryClient.setQueriesData<{ directives: DirectiveAdmin[] }>({ queryKey: ASSISTANT_KEYS.directives }, (old) =>
      old ? { directives: old.directives.map((d) => (d.id === next.id ? { ...d, ...next } : d)) } : old,
    );
  };

  if (role && !canDirect) {
    if (aiAgentOn) return <MemberInstructions />;
    return (
      <Center py={80}>
        <Stack align="center" gap="sm" maw={420} ta="center">
          <AgentOrb state="idle" size={80} label={t('webAgent.title')} />
          <Text fw={700}>{t('webAgent.instructions.ownerOnly')}</Text>
        </Stack>
      </Center>
    );
  }

  return (
    <Stack gap="lg" maw={960} mx="auto" w="100%">
      <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
        <Group gap="md" wrap="nowrap">
          <AgentOrb state="idle" size={56} label={t('webAgent.title')} />
          <Box>
            <Title order={2}>{t('webAgent.instructions.title')}</Title>
            <Text c="dimmed" size="sm">
              {audience?.managerScope ? t('webAgent.instructions.managerScope') : t('webAgent.instructions.subtitle', { n: agentMembers })}
            </Text>
          </Box>
        </Group>
        <Group gap="xs">
          {!audience?.managerScope ? (
            <Button variant="default" leftSection={<IconChartBar size={16} />} onClick={() => router.push('/dashboard/agent/impact')}>
              {t('webAgent.impact.open')}
            </Button>
          ) : null}
          {aiAgentOn ? (
            <Button variant="default" leftSection={<IconSparkles size={16} />} onClick={() => router.push('/dashboard/agent')}>
              {t('webAgent.instructions.openAgent')}
            </Button>
          ) : null}
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => {
              setEditing(null);
              setComposerOpen(true);
            }}
          >
            {t('webAgent.instructions.new')}
          </Button>
        </Group>
      </Group>

      <TodaysReportBanner directives={all} viewerUserId={userId} />

      <InstructionFilters value={filter} onChange={setFilter} audience={audience} counts={counts} />

      {isLoading ? (
        <Stack gap="sm">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} h={130} radius="lg" />
          ))}
        </Stack>
      ) : isError ? (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          <Group justify="space-between">
            <Text size="sm">{t('webAgent.instructions.failed')}</Text>
            <Button size="compact-sm" variant="light" onClick={() => void refetch()}>
              {t('webAgent.common.retry')}
            </Button>
          </Group>
        </Alert>
      ) : list.length === 0 ? (
        <Card withBorder radius="lg" p="xl">
          <Stack align="center" gap="sm" ta="center">
            <Text fw={700}>{t('webAgent.instructions.empty.title')}</Text>
            {filter.status === 'open' && !filter.q ? (
              <>
                <Text size="sm" c="dimmed" maw={460}>
                  {t('webAgent.instructions.empty.body')}
                </Text>
                <Button leftSection={<IconPlus size={16} />} onClick={() => setComposerOpen(true)}>
                  {t('webAgent.instructions.new')}
                </Button>
              </>
            ) : null}
          </Stack>
        </Card>
      ) : (
        <Stack gap="sm">
          {list.map((d, i) => (
            <InstructionCard
              key={d.id}
              d={d}
              index={i}
              audience={audience}
              onChanged={patchOne}
              onOpen={() => setDetailId(d.id)}
              onEdit={() => {
                setEditing(d);
                setComposerOpen(true);
              }}
            />
          ))}
        </Stack>
      )}

      <InstructionComposer
        opened={composerOpen}
        editing={editing}
        onClose={() => {
          setComposerOpen(false);
          setEditing(null);
        }}
      />
      <InstructionDetail
        id={detailId}
        opened={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        onEdit={() => {
          const d = all.find((x) => x.id === detailId) ?? null;
          setDetailId(null);
          setEditing(d);
          setComposerOpen(true);
        }}
      />
    </Stack>
  );
}
