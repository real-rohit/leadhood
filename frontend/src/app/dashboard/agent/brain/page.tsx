'use client';

import '@/components/assistant/brain/brain.css';
import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Stack, Title } from '@mantine/core';
import { useAuthStore } from '@/store/auth.store';
import { useT } from '@/i18n/app';
import { AssistantService, BRAIN_KEYS } from '@/services/assistant.service';
import { TeamStrip } from '@/components/assistant/brain/TeamStrip';
import { BrainHeader } from '@/components/assistant/brain/BrainHeader';
import { BrainTabs, type BrainTab } from '@/components/assistant/brain/BrainTabs';

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * /dashboard/agent/brain?member=<userId>&tab=<memory|schedules|history|health>
 * Owner / manager land on the team strip (owner decision 15); agents land on themselves.
 */
function BrainPageInner() {
  const { t } = useT();
  const router = useRouter();
  const params = useSearchParams();
  const me = useAuthStore((s) => s.userProfile);
  const role = (me?.role || 'agent').toLowerCase();
  const director = role === 'owner' || role === 'admin' || role === 'super_admin';
  const manager = role === 'manager';
  const member = params.get('member');
  const tab = params.get('tab') as BrainTab | null;

  const membersQ = useQuery({ queryKey: BRAIN_KEYS.members, queryFn: () => AssistantService.brainMembers() });
  const teamQ = useQuery({ queryKey: BRAIN_KEYS.team, queryFn: () => AssistantService.brainTeam(), enabled: (director || manager) && !member });
  const selfId = me?.id ?? '';
  const userId = member || (director || manager ? '' : selfId);
  const mapQ = useQuery({ queryKey: BRAIN_KEYS.map(userId), queryFn: () => AssistantService.brainMap(userId), enabled: !!userId });

  // Agents: always self; a deep link to another member is dropped by the server (403), so keep the URL honest.
  useEffect(() => {
    if (!director && !manager && member && selfId && member !== selfId) router.replace('/dashboard/agent/brain');
  }, [director, manager, member, selfId, router]);

  const go = (id: string | null, nextTab?: BrainTab) => {
    const q = new URLSearchParams();
    if (id) q.set('member', id);
    if (nextTab) q.set('tab', nextTab);
    router.push(q.toString() ? `/dashboard/agent/brain?${q}` : '/dashboard/agent/brain');
  };

  if (!userId) {
    return (
      <Box className="vq-brain" p="md">
        <Stack gap={12}>
          <Title order={3}>{t('webAgent.brain.team.title')}</Title>
          {teamQ.isError ? (
            <Alert color="danger" title={t('webAgent.common.errorTitle')}>
              {errText(teamQ.error)}
            </Alert>
          ) : (
            <TeamStrip rows={teamQ.data?.rows ?? []} loading={teamQ.isLoading} onOpen={(id) => go(id)} />
          )}
        </Stack>
      </Box>
    );
  }

  const members = membersQ.data?.members ?? [];
  const current = members.find((m) => m.userId === userId);
  return (
    <Box className="vq-brain" p="md">
      <Stack gap={16}>
        <BrainHeader
          members={members.length ? members : [{ userId, name: me?.name ?? '', agentOn: Boolean(me?.appConfig?.aiAgent) }]}
          userId={userId}
          canPick={director || manager}
          onPick={(id) => go(id, tab ?? undefined)}
          onBack={director || manager ? () => go(null) : undefined}
          map={mapQ.data}
        />
        <BrainTabs userId={userId} self={userId === selfId} memberName={current?.name ?? me?.name ?? ''} initial={tab} />
      </Stack>
    </Box>
  );
}

export default function BrainPage() {
  return (
    <Suspense fallback={null}>
      <BrainPageInner />
    </Suspense>
  );
}
