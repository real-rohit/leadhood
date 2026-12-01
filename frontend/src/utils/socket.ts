import { io, Socket } from 'socket.io-client';
import { env } from '@/config/env.config';
import { getActiveOrgId } from '@/utils/active-org';

let socket: Socket | null = null;
let isRefreshingSocket = false;
const reconnectListeners = new Set<() => void>();

/** Runs after every reconnect, on whichever socket instance is current. */
export const onSocketReconnect = (listener: () => void): (() => void) => {
  reconnectListeners.add(listener);
  return () => {
    reconnectListeners.delete(listener);
  };
};

export const getSocket = (): Socket => {
  if (socket) return socket;

  const apiUrl = env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  const socketUrl = apiUrl.replace(/\/api$/, '');

  socket = io(socketUrl, {
    auth: (cb) => {
      const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
      // This tab's org: the server joins its rooms for members (and super admins in View tenant).
      const organizationId = getActiveOrgId();
      cb({ token: token ? `Bearer ${token}` : undefined, organizationId: organizationId || undefined });
    },
    autoConnect: false,
    transports: ['websocket'],
  });

  socket.io.on('reconnect', () => {
    reconnectListeners.forEach((listener) => listener());
  });

  // Handle connection errors, specifically authorization failures
  socket.on('connect_error', async (err) => {
    console.error('Socket connection error:', err.message);
    
    // If the error is auth-related, we try to trigger a token refresh
    if (err.message.includes('Authentication failed') || err.message.includes('invalid token') || err.message.includes('unauthorized')) {
      if (isRefreshingSocket) return;
      isRefreshingSocket = true;
      try {
        // Triggering any authenticated api call will invoke the Axios interceptor
        // which automatically refreshes the token if the current one is expired.
        const { api } = await import('./api');
        await api.get('/auth/me');
        
        // At this point, if successful, localStorage has the new token.
        // The auth callback will automatically fetch the latest token.
        if (socket && !socket.connected) {
          socket.connect(); // Retry connection
        }
      } catch (refreshErr) {
        console.error('Socket failed to refresh token:', refreshErr);
      } finally {
        // Prevent tight infinite loops
        setTimeout(() => {
          isRefreshingSocket = false;
        }, 2000);
      }
    }
  });

  return socket;
};

/* ---------- AI Agent chat-open tracking (CONTRACT §7 additions, rule 2) ---------- */

/** Heartbeat while a chat stays on screen; the server key expires 90 s after the last one. */
export const FOCUS_HEARTBEAT_MS = 30_000;
let focusedConversationId: string | null = null;
let focusTimer: ReturnType<typeof setInterval> | null = null;
let focusListenersBound = false;

const sendFocus = (conversationId: string | null) => {
  const s = socket;
  if (!s || !s.connected) return;
  s.emit('conversation:focus', { conversationId });
};

const stopFocusHeartbeat = () => {
  if (focusTimer) clearInterval(focusTimer);
  focusTimer = null;
};

const startFocusHeartbeat = () => {
  stopFocusHeartbeat();
  if (!focusedConversationId) return;
  focusTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    sendFocus(focusedConversationId);
  }, FOCUS_HEARTBEAT_MS);
};

const bindFocusListeners = () => {
  if (focusListenersBound || typeof document === 'undefined') return;
  focusListenersBound = true;
  // Hidden tab = chat closed for the AI (no coach precompute); visible again = open.
  document.addEventListener('visibilitychange', () => {
    if (!focusedConversationId) return;
    if (document.hidden) {
      sendFocus(null);
      stopFocusHeartbeat();
    } else {
      sendFocus(focusedConversationId);
      startFocusHeartbeat();
    }
  });
  window.addEventListener('pagehide', () => sendFocus(null));
  onSocketReconnect(() => {
    if (focusedConversationId && !(typeof document !== 'undefined' && document.hidden)) sendFocus(focusedConversationId);
  });
};

/**
 * Tell the server which chat is on this screen (null = none). The inbox calls it on every
 * conversation change; it repeats every 30 s while the tab is visible and clears on hide / leave.
 */
export const setFocusedConversation = (conversationId: string | null) => {
  bindFocusListeners();
  const next = conversationId && conversationId.trim() ? conversationId.trim() : null;
  if (next === focusedConversationId) {
    if (next) sendFocus(next);
    return;
  }
  focusedConversationId = next;
  if (typeof document !== 'undefined' && document.hidden) return;
  sendFocus(next);
  startFocusHeartbeat();
};

/** Read by tests / the agent panel ("Bot answers at …" needs to know the chat is open). */
export const getFocusedConversation = () => focusedConversationId;

export const connectSocket = () => {
  const s = getSocket();
  if (!s.connected) {
    s.connect();
  }
};

export const disconnectSocket = () => {
  stopFocusHeartbeat();
  focusedConversationId = null;
  if (socket) {
    socket.disconnect();
    socket = null;
  }
};
export default getSocket;
