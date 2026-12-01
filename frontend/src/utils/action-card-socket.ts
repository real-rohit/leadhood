import { io, Socket } from 'socket.io-client';
import { env } from '@/config/env.config';

export function connectActionCardSocket(params: {
  leadId: string;
  agentId: string;
  onMessageCreated?: (data: { conversationId: string; message: any }) => void;
  onMessageUpdated?: (data: { conversationId: string; message: any }) => void;
  onConversationUpdated?: (data: { conversation: any }) => void;
  onLeadUpdated?: (data: { id: string; [key: string]: any }) => void;
}): Socket {
  const apiUrl = env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  const socketUrl = apiUrl.replace(/\/api$/, '');

  const socket = io(socketUrl, {
    auth: {
      actionCardLeadId: params.leadId,
      actionCardAgentId: params.agentId,
    },
    transports: ['websocket'],
    reconnection: true,
    reconnectionAttempts: 10,
  });

  if (params.onMessageCreated) {
    socket.on('message_created', params.onMessageCreated);
  }

  if (params.onMessageUpdated) {
    socket.on('message_updated', params.onMessageUpdated);
  }

  if (params.onConversationUpdated) {
    socket.on('conversation_updated', params.onConversationUpdated);
  }

  if (params.onLeadUpdated) {
    // 'lead:lead:updated' events are emitted org-wide; the page should filter
    // for the relevant leadId on the other end.
    socket.on('lead:lead:updated', params.onLeadUpdated);
  }

  return socket;
}
