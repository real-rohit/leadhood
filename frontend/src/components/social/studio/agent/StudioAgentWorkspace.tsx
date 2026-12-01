'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Box, Group, SegmentedControl, Tooltip } from '@mantine/core';
import { IconArrowsMaximize, IconArrowsMinimize, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { StudioProjectDetail } from '@/services/video-studio.service';
import { StudioAgentAskProvider } from './AskAgent';
import { AiBadge } from './AiBadge';
import { StudioAgentChat } from './StudioAgentChat';
import { STUDIO_SIDE_TABS, StudioSidePanel, type StudioSideTab } from './StudioSidePanel';
import type { StudioAgentAsk } from './studio-agent.types';
import { useStudioAgent } from './useStudioAgent';
import classes from './studio-agent.module.css';

type Pane = 'chat' | StudioSideTab;

/**
 * The chat-first studio: the agent's chat is the main column; the side panel shows the live script,
 * scenes, preview and (one tab away) the manual steps. On a narrow window one pane shows at a
 * time. Every manual box can hand a request to the chat ("Ask the agent to change this").
 */
export function StudioAgentWorkspace({
  detail,
  manual,
  onOpenManualScript,
  onProjectChanged,
  initialPrompt,
  onInitialPromptUsed,
  prefill,
  onPrefillUsed,
}: {
  detail: StudioProjectDetail;
  /** The old stepper + step boxes. */
  manual: ReactNode;
  /** Puts the manual steps on the script step (then this panel shows them). */
  onOpenManualScript: () => void;
  onProjectChanged: () => void;
  /** The one-prompt start's text: sent once when the thread is still empty. */
  initialPrompt?: string | null;
  onInitialPromptUsed?: () => void;
  /** Text put in the composer (not sent): a question from the step-by-step flow. */
  prefill?: string | null;
  onPrefillUsed?: () => void;
}) {
  const { t } = useT();
  const { project } = detail;
  const agent = useStudioAgent(project.id, { projectStatus: project.status, onProjectChanged });
  const [pane, setPane] = useState<Pane>('chat');
  const [side, setSide] = useState<StudioSideTab>(project.script ? 'script' : 'preview');
  const [wideSide, setWideSide] = useState(false);
  // Full width: the chat folds away so the editor (timeline, inspector) gets the whole window.
  const [fullSide, setFullSide] = useState(false);
  const [draft, setDraft] = useState('');
  const [pinned, setPinned] = useState<StudioAgentAsk | null>(null);

  // The one-prompt start drops straight into the chat. With the server agent, /agent/start (or a
  // recreate) saved the first message: kick that turn off once. Without it (dev mock), the start
  // box left its text here and the chat sends it as the first message.
  const started = useRef(false);
  const { loading, mode, messages, streaming, kickoff, send } = agent;
  useEffect(() => {
    if (started.current || loading || mode === null || mode === 'off' || streaming) return;
    const lastMsg = messages[messages.length - 1];
    // Only a thread nobody has answered yet (a fresh start or recreate), never a failed old turn.
    if (lastMsg?.role === 'user' && !messages.some((m) => m.role === 'assistant')) {
      started.current = true;
      kickoff();
    } else if (initialPrompt && !messages.length) {
      started.current = true;
      send(initialPrompt);
    }
  }, [loading, mode, messages, streaming, kickoff, send, initialPrompt]);
  useEffect(() => {
    if (initialPrompt && !loading && mode !== null) onInitialPromptUsed?.();
  }, [initialPrompt, loading, mode, onInitialPromptUsed]);

  useEffect(() => {
    if (!prefill) return;
    setPane('chat');
    setDraft(prefill);
    onPrefillUsed?.();
  }, [prefill, onPrefillUsed]);

  const ask = useCallback((a: StudioAgentAsk) => {
    setFullSide(false);
    setPinned(a);
    setDraft(a.prefill);
    setPane('chat');
  }, []);

  const showSide = (tab: StudioSideTab) => {
    setSide(tab);
    setPane(tab);
  };

  const progress = project.status === 'processing' || project.status === 'rendering' ? (project.progress || 0) / 100 : null;
  const tabLabel = (k: Pane) =>
    k === 'chat' ? (
      <Group gap={4} wrap="nowrap" justify="center">
        <span>{agent.persona.name}</span>
        <AiBadge />
      </Group>
    ) : (
      t(`webStudioAgent.tab.${k}`)
    );

  return (
    <StudioAgentAskProvider value={{ persona: agent.persona, ask, agent, enabled: agent.mode !== 'off' && !agent.loadError }}>
      <Box className={classes.workspace} data-testid="studio-agent-workspace">
        <Box className={classes.tabsBar}>
          <SegmentedControl
            fullWidth
            size="xs"
            value={pane}
            onChange={(v) => (v === 'chat' ? setPane('chat') : showSide(v as StudioSideTab))}
            data={(['chat', ...STUDIO_SIDE_TABS] as Pane[]).map((k) => ({ value: k, label: tabLabel(k) }))}
            aria-label={t('webStudioAgent.tab.label')}
          />
        </Box>
        <Box className={classes.grid} data-wide-side={wideSide} data-full-side={fullSide}>
          <Box className={classes.pane} data-shown={pane === 'chat'}>
            <StudioAgentChat
              agent={agent}
              draft={draft}
              onDraft={setDraft}
              pinned={pinned}
              onUnpin={() => setPinned(null)}
              progress={progress}
            />
          </Box>
          <Box className={classes.pane} data-shown={pane !== 'chat'} data-testid="studio-side-panel">
            <Box className={classes.sideHead}>
              <Box className={classes.sideTabs}>
                <SegmentedControl
                  size="xs"
                  value={side}
                  onChange={(v) => showSide(v as StudioSideTab)}
                  data={STUDIO_SIDE_TABS.map((k) => ({ value: k, label: tabLabel(k) }))}
                  aria-label={t('webStudioAgent.tab.label')}
                />
              </Box>
              {!fullSide && (
              <Tooltip label={wideSide ? t('webStudioAgent.side.narrow') : t('webStudioAgent.side.wide')} withArrow>
                <ActionIcon
                  variant="subtle"
                  color="neutral"
                  onClick={() => setWideSide((w) => !w)}
                  aria-label={wideSide ? t('webStudioAgent.side.narrow') : t('webStudioAgent.side.wide')}
                  aria-pressed={wideSide}
                >
                  {wideSide ? <IconLayoutSidebarLeftExpand size={17} /> : <IconLayoutSidebarLeftCollapse size={17} />}
                </ActionIcon>
              </Tooltip>
              )}
              <Tooltip label={fullSide ? t('webStudioAgent.side.showChat') : t('webStudioAgent.side.full')} withArrow>
                <ActionIcon
                  variant={fullSide ? 'light' : 'subtle'}
                  color="neutral"
                  onClick={() => setFullSide((f) => !f)}
                  aria-label={fullSide ? t('webStudioAgent.side.showChat') : t('webStudioAgent.side.full')}
                  aria-pressed={fullSide}
                >
                  {fullSide ? <IconArrowsMinimize size={17} /> : <IconArrowsMaximize size={17} />}
                </ActionIcon>
              </Tooltip>
            </Box>
            <StudioSidePanel
              detail={detail}
              tab={side}
              manual={manual}
              onEditByHand={() => {
                onOpenManualScript();
                showSide('steps');
                setFullSide(true);
              }}
            />
          </Box>
        </Box>
      </Box>
    </StudioAgentAskProvider>
  );
}
