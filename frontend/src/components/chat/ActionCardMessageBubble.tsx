import {
  ChatMessageBubble,
  type ChatMessageBubbleProps,
} from './ChatMessageBubble';

export function ActionCardMessageBubble({
  leadId,
  agentId,
  onMediaLoad,
  msg,
}: {
  leadId: string;
  agentId: string;
  onMediaLoad?: () => void;
  msg: ChatMessageBubbleProps['msg'];
}) {
  return (
    <ChatMessageBubble
      msg={msg}
      actionCardMedia={{ leadId, agentId }}
      onMediaLoad={onMediaLoad}
    />
  );
}
