'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Grid, Group, Select, Skeleton, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { StudioProductSearch } from '@/components/social/studio/NewProjectDialog';
import {
  type StudioConfig,
  type StudioProject,
  type StudioScriptSource,
  videoStudioService,
} from '@/services/video-studio.service';
import {
  type StudioBrainstormIdea,
  type StudioBrainstormMode,
  type StudioBrainstormMessage,
  videoStudioBrainstormService,
} from '@/services/video-studio-brainstorm.service';
import { BrainstormChat } from './BrainstormChat';
import { BrainstormIdeaCard } from './BrainstormIdeaCard';

const AUTO = 'auto';
const LENGTHS = [15, 30, 45, 60, 90, 120];

/**
 * "Brainstorm with AI" (docs/video-studio/scripts-wave.md §2): chat on the left, the AI's video
 * ideas on the right. "Make this video" creates the project from the idea, writes its script and
 * hands the project to `onCreated` (which opens it).
 */
export function StudioBrainstorm({
  config,
  modes,
  liveOffers,
  onBusyChange,
  onCreated,
}: {
  config: StudioConfig;
  /** Ways this org can make a video (see studioAvailablePresets; Custom is left out). */
  modes: StudioBrainstormMode[];
  liveOffers: { id: string; title: string }[];
  /** True while a video is being created, so the dialog stays open. */
  onBusyChange: (busy: boolean) => void;
  onCreated: (project: StudioProject, scriptReady: boolean) => void;
}) {
  const { t } = useT();
  const [messages, setMessages] = useState<StudioBrainstormMessage[]>([]);
  const [ideas, setIdeas] = useState<StudioBrainstormIdea[]>([]);
  const [draft, setDraft] = useState('');
  const [productIds, setProductIds] = useState<string[]>([]);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [mode, setMode] = useState<string>(AUTO);
  const [length, setLength] = useState<string>(AUTO);
  const [makingId, setMakingId] = useState<string | null>(null);
  const [stage, setStage] = useState<'creating' | 'writing' | null>(null);

  useEffect(() => {
    onBusyChange(makingId !== null);
  }, [makingId, onBusyChange]);

  const pickedMode = modes.includes(mode as StudioBrainstormMode) ? (mode as StudioBrainstormMode) : undefined;
  const pickedOffer = liveOffers.some((o) => o.id === offerId) ? offerId : null;

  const ask = useMutation({
    mutationFn: (conversation: StudioBrainstormMessage[]) =>
      videoStudioBrainstormService.brainstorm({
        messages: conversation,
        productIds: productIds.length ? productIds : undefined,
        offerId: pickedOffer ?? undefined,
        mode: pickedMode,
        targetSeconds: length === AUTO ? undefined : Number(length),
      }),
    onSuccess: (res) => {
      setMessages((list) => [
        ...list,
        { role: 'assistant', text: res.reply || t('webStudioBrainstorm.chat.ideasReady') },
      ]);
      if (res.ideas.length) setIdeas(res.ideas);
    },
    onError: (e: Error, conversation) => {
      // Give the unsent message back so it can be sent again.
      const last = conversation[conversation.length - 1];
      setMessages(conversation.slice(0, -1));
      if (last) setDraft(last.text);
      notifications.show({ color: 'danger', title: t('webStudioBrainstorm.error.ask'), message: e.message });
    },
  });

  const send = (text: string) => {
    const next: StudioBrainstormMessage[] = [...messages, { role: 'user', text }];
    setMessages(next);
    setDraft('');
    ask.mutate(next);
  };

  const make = useMutation({
    mutationFn: async (idea: StudioBrainstormIdea) => {
      setMakingId(idea.id);
      setStage('creating');
      const source: StudioScriptSource = {
        brief: idea.brief,
        topic: idea.title,
        productIds: idea.productIds,
        // The offer the ideas were built on, so the script states it exactly.
        offerId: pickedOffer,
        targetSeconds: idea.targetSeconds,
      };
      const project = await videoStudioService.createProject({
        title: idea.title.slice(0, 80),
        aspect: config.settings.defaultAspect,
        source,
        preset: modes.includes(idea.mode) ? idea.mode : 'on_camera',
      });
      setStage('writing');
      try {
        const withScript = await videoStudioService.generateScript(project.id);
        return { project: withScript, scriptReady: true };
      } catch (e) {
        // The project exists; the script can be written again from the Script step.
        notifications.show({
          color: 'warning',
          title: t('webStudio.new.scriptFailedTitle'),
          message: e instanceof Error ? e.message : t('webStudio.new.scriptFailedBody'),
        });
        return { project, scriptReady: false };
      }
    },
    onSuccess: ({ project, scriptReady }) => {
      setMakingId(null);
      setStage(null);
      onCreated(project, scriptReady);
    },
    onError: (e: Error) => {
      setMakingId(null);
      setStage(null);
      notifications.show({ color: 'danger', message: e.message });
    },
  });

  const busy = makingId !== null;

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">{t('webStudioBrainstorm.intro')}</Text>

      <Group align="flex-start" gap="sm" wrap="wrap" grow preventGrowOverflow={false}>
        <StudioProductSearch
          value={productIds}
          onChange={setProductIds}
          disabled={busy}
          description={t('webStudioBrainstorm.pick.productsHelp')}
        />
        <Select
          label={t('webStudio.new.offer')}
          description={liveOffers.length ? t('webStudioBrainstorm.pick.offerHelp') : t('webStudio.new.offerNone')}
          placeholder={t('webStudio.new.none')}
          clearable
          disabled={busy || !liveOffers.length}
          value={pickedOffer}
          onChange={setOfferId}
          data={liveOffers.map((o) => ({ value: o.id, label: o.title }))}
          miw={200}
        />
        <Select
          label={t('webStudio.new.mode')}
          allowDeselect={false}
          disabled={busy}
          value={pickedMode ?? AUTO}
          onChange={(v) => setMode(v ?? AUTO)}
          data={[
            { value: AUTO, label: t('webStudioBrainstorm.pick.aiPicks') },
            ...modes.map((m) => ({ value: m, label: t(`webStudio.mode.${m}`) })),
          ]}
          miw={160}
        />
        <Select
          label={t('webStudioBrainstorm.pick.length')}
          allowDeselect={false}
          disabled={busy}
          value={length}
          onChange={(v) => setLength(v ?? AUTO)}
          data={[
            { value: AUTO, label: t('webStudioBrainstorm.pick.aiPicks') },
            ...LENGTHS.map((n) => ({ value: String(n), label: t('webStudio.unit.seconds', { n }) })),
          ]}
          miw={140}
        />
      </Group>

      <Grid gap="md">
        <Grid.Col span={{ base: 12, md: 5 }}>
          <BrainstormChat
            messages={messages}
            draft={draft}
            onDraftChange={setDraft}
            onSend={send}
            thinking={ask.isPending}
            disabled={busy}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Stack gap="sm">
            <Text size="sm" fw={500}>{t('webStudioBrainstorm.ideas.title')}</Text>
            {ask.isPending && !ideas.length && (
              <>
                <Skeleton h={140} radius="md" />
                <Skeleton h={140} radius="md" />
              </>
            )}
            {!ask.isPending && !ideas.length && (
              <Text size="sm" c="dimmed">{t('webStudioBrainstorm.ideas.empty')}</Text>
            )}
            {ideas.map((idea) => (
              <BrainstormIdeaCard
                key={idea.id}
                idea={idea}
                making={makingId === idea.id}
                disabled={busy || ask.isPending}
                onMake={() => make.mutate(idea)}
                onRefine={() => setDraft(t('webStudioBrainstorm.idea.refinePrefix', { title: idea.title }))}
              />
            ))}
            {busy && (
              <Text size="sm" c="dimmed" role="status">
                {stage === 'writing' ? t('webStudio.new.writing') : t('webStudio.new.creating')}
              </Text>
            )}
          </Stack>
        </Grid.Col>
      </Grid>

      {config.dryRun && <Alert color="warning" p="xs">{t('webStudio.dryRun.note')}</Alert>}
    </Stack>
  );
}
