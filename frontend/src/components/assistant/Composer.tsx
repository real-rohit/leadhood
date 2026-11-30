'use client';

import { forwardRef } from 'react';
import { ActionIcon, Group, Text, Textarea, Tooltip } from '@mantine/core';
import {
  IconCamera,
  IconHeadset,
  IconHelpCircle,
  IconMicrophone,
  IconPlayerStop,
  IconPlayerStopFilled,
  IconRobot,
  IconSend2,
  IconX,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';

export type ComposerProps = {
  draft: string;
  onDraft: (text: string) => void;
  /** Speech heard so far (shown while listening). */
  interim: string;
  listening: boolean;
  busy: boolean;
  /** Stop pressed, waiting for the server to wrap up. */
  stopping: boolean;
  conversation: boolean;
  sttSupported: boolean;
  /** The owner has nobody above to ask. */
  showAskBoss: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  onToggleMic: () => void;
  onToggleConversation: () => void;
  onCamera: () => void;
  onAskBoss: () => void;
};

/**
 * The sticky composer of the AI Agent page. While a turn runs the Send button becomes Stop:
 * the turn ends after its current step and keeps what it already did.
 */
export const Composer = forwardRef<HTMLDivElement, ComposerProps>(function Composer(p, ref) {
  const { t } = useT();
  return (
    <div className="vq-composer" ref={ref}>
      {p.conversation ? (
        <Group gap={6} mb={6} justify="center">
          <IconHeadset size={14} color="var(--color-hud-violet)" />
          <Text size="xs" c="dimmed">
            {t('webAgent.voice.conversationActive')}
          </Text>
          <ActionIcon
            size="xs"
            variant="subtle"
            color="neutral"
            onClick={p.onToggleConversation}
            aria-label={t('webAgent.voice.conversationStop')}
          >
            <IconX size={12} />
          </ActionIcon>
        </Group>
      ) : null}
      <div className={p.listening ? 'vq-composer__box is-listening' : 'vq-composer__box'}>
        <Textarea
          variant="unstyled"
          autosize
          minRows={1}
          maxRows={6}
          style={{ flex: 1 }}
          styles={{ input: { fontSize: 15, paddingTop: 8, paddingBottom: 8 } }}
          placeholder={p.listening ? t('webAgent.voice.listening') : t('webAgent.chat.placeholder')}
          value={p.listening && p.interim ? p.interim : p.draft}
          readOnly={p.listening}
          onChange={(e) => p.onDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              p.onSend(p.draft);
            }
          }}
          aria-label={t('webAgent.chat.placeholder')}
        />
        {p.showAskBoss ? (
          <Tooltip label={t('webAgent.question.askTitle')}>
            <ActionIcon
              variant="subtle"
              color="neutral"
              size={38}
              radius="xl"
              aria-label={t('webAgent.question.askTitle')}
              onClick={p.onAskBoss}
            >
              <IconHelpCircle size={20} />
            </ActionIcon>
          </Tooltip>
        ) : null}
        <Tooltip label={t('webAgent.camera.titlePhoto')}>
          <ActionIcon
            variant="subtle"
            color="neutral"
            size={38}
            radius="xl"
            aria-label={t('webAgent.camera.titlePhoto')}
            disabled={p.busy}
            onClick={p.onCamera}
          >
            <IconCamera size={20} />
          </ActionIcon>
        </Tooltip>
        {p.sttSupported ? (
          <Tooltip label={p.listening ? t('webAgent.voice.stop') : t('webAgent.voice.talk')}>
            <ActionIcon
              className={p.listening ? 'vq-mic is-listening' : 'vq-mic'}
              variant={p.listening ? 'filled' : 'light'}
              color={p.listening ? 'danger' : 'primary'}
              size={38}
              radius="xl"
              aria-label={p.listening ? t('webAgent.voice.stop') : t('webAgent.voice.talk')}
              onClick={p.onToggleMic}
            >
              {p.listening ? <IconPlayerStop size={18} /> : <IconMicrophone size={20} />}
            </ActionIcon>
          </Tooltip>
        ) : null}
        {p.busy ? (
          <Tooltip label={p.stopping ? t('webAgent.chat.stopping') : t('webAgent.chat.stop')}>
            <ActionIcon
              variant="filled"
              color="neutral"
              size={38}
              radius="xl"
              aria-label={t('webAgent.chat.stop')}
              loading={p.stopping}
              onClick={p.onStop}
            >
              <IconPlayerStopFilled size={16} />
            </ActionIcon>
          </Tooltip>
        ) : (
          <ActionIcon
            variant="filled"
            color="primary"
            size={38}
            radius="xl"
            aria-label={t('webAgent.chat.send')}
            disabled={!p.draft.trim()}
            onClick={() => p.onSend(p.draft)}
          >
            <IconSend2 size={18} />
          </ActionIcon>
        )}
      </div>
      {!p.sttSupported ? (
        <Text size="xs" c="dimmed" ta="center" mt={6}>
          <IconRobot size={12} style={{ verticalAlign: -2 }} /> {t('webAgent.voice.unsupported')}
        </Text>
      ) : (
        <Text size="xs" c="dimmed" ta="center" mt={6} visibleFrom="sm">
          {t('webAgent.chat.keysHint')}
        </Text>
      )}
    </div>
  );
});
