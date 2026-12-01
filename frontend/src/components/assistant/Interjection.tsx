'use client';

import { Button, Group, Stack } from '@mantine/core';
import {
  IconBolt,
  IconCheck,
  IconEye,
  IconListCheck,
  IconMessageCircle,
  IconPhoneCall,
  IconSparkles,
  IconUser,
  IconVolumeOff,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import type { WatchItem } from '@/services/assistant.service';
import { INTERJECTION_ACTION_LABEL, interjectionActions, interjectionTier, type InterjectionAction } from './interjections';

const ACTION_ICON: Record<InterjectionAction, typeof IconBolt> = {
  draft: IconSparkles,
  call: IconPhoneCall,
  chat: IconMessageCircle,
  openTask: IconListCheck,
  taskDone: IconCheck,
  show: IconEye,
  brief: IconBolt,
  fewer: IconVolumeOff,
  openLead: IconUser,
};

/**
 * A live companion interjection: the agent speaks up in the thread about a new
 * nudge (local only, never saved), with 2–3 buttons to act on it at once.
 */
export function InterjectionBubble({
  id,
  item,
  line,
  disabled,
  onAction,
}: {
  id: string;
  item: WatchItem;
  line: string;
  disabled?: boolean;
  onAction: (action: InterjectionAction, item: WatchItem) => void;
}) {
  const { t } = useT();
  const buttons = interjectionActions(item);
  return (
    <Stack
      gap={8}
      align="flex-start"
      className="vq-interject"
      data-msg-id={id}
      data-urgency={item.urgency}
      data-local="true"
    >
      {/* Alerts (handoff, hot reply, overdue…) are announced at once; suggestions stay polite. */}
      <div
        className="vq-bubble vq-bubble--assistant vq-interject__bubble"
        role={interjectionTier(item) === 'alert' ? 'alert' : 'status'}
      >
        <span className="vq-interject__dot" aria-hidden />
        {line}
      </div>
      {buttons.length ? (
        <Group gap={6} className="vq-interject__actions">
          {buttons.map((action, i) => {
            const Icon = ACTION_ICON[action];
            return (
              <Button
                key={action}
                size="compact-sm"
                radius="xl"
                variant={i === 0 ? 'light' : 'default'}
                leftSection={<Icon size={14} />}
                disabled={disabled && (action === 'taskDone' || action === 'show' || action === 'brief')}
                onClick={() => onAction(action, item)}
              >
                {t(INTERJECTION_ACTION_LABEL[action])}
              </Button>
            );
          })}
        </Group>
      ) : null}
    </Stack>
  );
}
