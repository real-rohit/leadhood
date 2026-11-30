'use client';

import { Alert, Center, Loader, Modal, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/app';
import { AssistantService, type BriefPatch } from '@/services/assistant.service';
import type { AgentActions } from '../AssistantBlocks';
import { localDayKey } from '../EditionBlocks';
import { EditionView } from '../thread/ThreadView';
import '../motion.css';
import '../assistant.css';

/** The preview is a picture of the brief: nothing in it acts. */
const NO_ACTIONS: AgentActions = {
  send: () => undefined,
  appendMessages: () => undefined,
  openCall: () => undefined,
  openProducts: () => undefined,
  openCamera: () => undefined,
  busy: true,
  canDirect: false,
  nudge: () => undefined,
};

/**
 * The member's Morning Brief built now with this setup (saved or not), drawn with the same blocks
 * as their AI Agent page. Read-only: nothing is saved to their thread and no push goes out.
 */
export function BriefPreviewModal({ userId, name, draft, onClose }: { userId: string; name: string; draft?: BriefPatch; onClose: () => void }) {
  const { t } = useT();
  const { data, isLoading, error } = useQuery({
    // Built once per open: gcTime 0 so the next open builds again with the setup of that moment.
    queryKey: ['assistant', 'brief-preview', userId, draft ?? null],
    queryFn: () => AssistantService.previewBrief(userId, draft),
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const day = data?.blocks.find((b) => b.type === 'edition');
  return (
    <Modal opened onClose={onClose} title={t('webBrief.preview.title', { name })} size="xl" centered>
      <Stack gap="sm">
        <Text size="xs" c="dimmed">
          {t('webBrief.preview.help')}
        </Text>
        {isLoading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : error || !data ? (
          <Alert variant="light" color="danger">
            {error instanceof Error && error.message ? error.message : t('webBrief.preview.failed')}
          </Alert>
        ) : data.blocks.length <= 1 && !data.text ? (
          <Text size="sm">{t('webBrief.preview.empty')}</Text>
        ) : (
          // `inert`: buttons inside the brief cannot be pressed or focused here.
          <div className="vq-agent" style={{ minHeight: 0 }} inert>
            <EditionView
              message={{
                id: 'brief-preview',
                role: 'assistant',
                text: data.text,
                blocks: data.blocks,
                createdAt: new Date().toISOString(),
                kind: 'edition',
                day: day && day.type === 'edition' ? day.day : localDayKey(),
              }}
              actions={NO_ACTIONS}
              // Not "today": no first-open reveal animation and no moving "now" line in a preview.
              isToday={false}
            />
          </div>
        )}
      </Stack>
    </Modal>
  );
}
