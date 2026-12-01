'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { connectSocket, getSocket, onSocketReconnect } from '@/utils/socket';
import type { Tone } from './parts';
import type { AppT } from '@/i18n/app';

export type FeedKind = 'message' | 'lead' | 'task' | 'call' | 'alert' | 'ai';

export interface FeedEvent {
  id: string;
  at: number;
  kind: FeedKind;
  tag: string;
  tone: Tone;
  text: string;
  detail?: string;
  href?: string;
}

export interface OnlineUser {
  id: string;
  name: string;
}

interface Options {
  enabled: boolean;
  myUserId?: string;
  /** Owners/admins see every chat; others only chats assigned to someone on their board. */
  seesAllChats: boolean;
  visibleUserIds: Set<string>;
  userNames: Map<string, string>;
  conversationNames: Map<string, string>;
  sound: boolean;
  /** Called (debounced by the caller) whenever server-side numbers have moved. */
  onDataChanged: () => void;
  /** Screen text in the reader's language. */
  t: AppT;
}

const MAX_EVENTS = 120;

function beep(freq: number, ms = 120) {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
    osc.onended = () => void ctx.close();
  } catch {
    // Audio is a nicety; browsers may block it until the user interacts.
  }
}

/** Readable one-liner for a message body; template / interactive payloads arrive as JSON. */
export function textSnippet(raw: unknown): string {
  let text = typeof raw === 'string' ? raw.trim() : '';
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const j = JSON.parse(text);
      const pick = (o: any): string =>
        typeof o === 'string'
          ? o
          : o && typeof o === 'object'
            ? String(o.text || o.body || o.caption || o.title || o.name || pick(o.message) || '')
            : '';
      text = pick(Array.isArray(j) ? j[0] : j) || '[template]';
    } catch {
      // Not JSON after all; show it as is.
    }
  }
  return text.replace(/\s+/g, ' ').slice(0, 140);
}

function snippet(message: any): string {
  const text = textSnippet(message?.content);
  if (text) return text;
  const media = message?.metadata?.mediaType || message?.metadata?.messageType || message?.messageType;
  return media ? `[${String(media).toLowerCase()}]` : '[attachment]';
}

/** Turns the org's socket stream into a feed, presence roster and activity rate. */
export function useLiveFeed(opts: Options) {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [online, setOnline] = useState<OnlineUser[] | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const [connected, setConnected] = useState(false);
  const [aiOps, setAiOps] = useState<number[]>([]);
  const optsRef = useRef(opts);
  useLayoutEffect(() => {
    optsRef.current = opts;
  });

  useEffect(() => {
    if (!opts.enabled) return;
    connectSocket();
    const socket = getSocket();
    let seq = 0;
    const t: AppT = (key, params) => optsRef.current.t(key, params);

    // `key` matches the server's history ids (msg-…, lead-…, esc-…) so a row isn't shown twice.
    const push = (ev: Omit<FeedEvent, 'id' | 'at'> & { at?: number; key?: string }) => {
      const { key, ...rest } = ev;
      const full: FeedEvent = { ...rest, id: key || `${Date.now()}-${seq++}`, at: ev.at ?? Date.now() };
      setEvents((prev) => [full, ...prev].slice(0, MAX_EVENTS));
      const o = optsRef.current;
      if (o.sound) {
        if (ev.kind === 'alert') beep(880, 220);
        else if (ev.kind === 'lead') beep(660, 140);
      }
    };

    const canSee = (assignedUserId?: string | null) => {
      const o = optsRef.current;
      if (o.seesAllChats) return true;
      if (!assignedUserId) return false;
      return o.visibleUserIds.has(assignedUserId);
    };

    // conversation_updated carries the chat row; remember who each chat is with.
    const seen = new Map<string, string>();
    const onConversation = (p: any) => {
      optsRef.current.onDataChanged();
      const c = p?.conversation;
      const label = c?.customerName || c?.customer?.name || c?.customerPhone;
      if (c?.id && label) seen.set(c.id, String(label));
    };

    const convLabel = (id?: string, fallback?: string | null) =>
      (id && (optsRef.current.conversationNames.get(id) || seen.get(id))) || fallback || t('webSales.command.aCustomer');

    const onMessage = (p: any) => {
      optsRef.current.onDataChanged();
      const m = p?.message;
      if (!m || m.isInternal) return;
      const sentBy: string | undefined = m.metadata?.sentBy;
      const assigned = p.assignedUserId ?? null;
      const mine = !!sentBy && sentBy === optsRef.current.myUserId;
      if (!mine && !canSee(assigned) && !(sentBy && optsRef.current.visibleUserIds.has(sentBy))) return;
      const href = p.conversationId ? `/dashboard/inbox?conversationId=${p.conversationId}` : undefined;
      const who = convLabel(p.conversationId, m.metadata?.pushName || m.metadata?.senderName);
      // AI replies and automated follow-ups are stored as 'user' messages sent by the system.
      const automated =
        m.senderType === 'ai' ||
        (m.senderType === 'user' &&
          (sentBy === 'system' || sentBy === 'system_agent' || m.metadata?.isFollowup === true || m.metadata?.isFollowup === 'true'));
      if (m.senderType === 'customer') {
        push({ key: m.id ? `msg-${m.id}` : undefined, kind: 'message', tag: t('webSales.command.tagInbound'), tone: 'cyan', text: who, detail: snippet(m), href });
      } else if (automated) {
        push({ key: m.id ? `msg-${m.id}` : undefined, kind: 'message', tag: t('webSales.command.tagAiReply'), tone: 'violet', text: `→ ${who}`, detail: snippet(m), href });
      } else if (m.senderType === 'user') {
        const agent = (sentBy && optsRef.current.userNames.get(sentBy)) || t('webSales.command.team');
        push({ key: m.id ? `msg-${m.id}` : undefined, kind: 'message', tag: t('webSales.command.tagAgent'), tone: 'gold', text: `${agent} → ${who}`, detail: snippet(m), href });
      }
    };

    const onLeadCreated = (lead: any) => {
      optsRef.current.onDataChanged();
      if (!lead || !canSee(lead.assignedUserId)) return;
      push({
        key: lead.id ? `lead-${lead.id}` : undefined,
        kind: 'lead',
        tag: t('webSales.command.tagNewLead'),
        tone: 'live',
        text: lead.name || lead.phone || t('webSales.command.newLead'),
        detail: [lead.phone, lead.company].filter(Boolean).join(' · ') || t('webSales.command.enteredPipeline'),
        href: lead.id ? `/dashboard/leads/${lead.id}` : undefined,
      });
    };

    const onLeadsImported = (p: any) => {
      optsRef.current.onDataChanged();
      const n = Number(p?.count ?? p?.imported ?? p?.created ?? 0);
      push({ kind: 'lead', tag: t('webSales.command.tagImport'), tone: 'live', text: n ? t('webSales.command.nLeadsImported', { n }) : t('webSales.command.leadsImported') });
    };

    const onLeadAssigned = (p: any) => {
      optsRef.current.onDataChanged();
      if (!p?.assignedUserId || !canSee(p.assignedUserId)) return;
      const agent = optsRef.current.userNames.get(p.assignedUserId) || t('webSales.command.anAgent');
      push({
        kind: 'lead',
        tag: t('webSales.command.tagRouted'),
        tone: 'gold',
        text: t('webSales.command.leadRoutedTo', { name: agent }),
        detail: p.routingRuleId ? t('webSales.command.byRoutingRule') : undefined,
        href: p.id ? `/dashboard/leads/${p.id}` : undefined,
      });
    };

    const onEscalation = (p: any) => {
      optsRef.current.onDataChanged();
      push({
        key: p?.conversationId ? `esc-${p.conversationId}` : undefined,
        kind: 'alert',
        tag: t('webSales.command.tagEscalate'),
        tone: 'alert',
        text: p?.title || t('webSales.command.needsHuman', { name: p?.leadName || t('webSales.command.customer') }),
        detail: p?.humanSummary || p?.reason,
        href: p?.conversationId ? `/dashboard/inbox?conversationId=${p.conversationId}` : undefined,
      });
    };

    const onCall = (p: any) => {
      optsRef.current.onDataChanged();
      const agent = (p?.agentId && optsRef.current.userNames.get(p.agentId)) || t('webSales.command.aPhone');
      push({ kind: 'call', tag: t('webSales.command.tagCallSync'), tone: 'warn', text: t('webSales.command.syncedCalls', { name: agent }) });
    };

    let lastTaskAt = 0;
    const onTask = () => {
      optsRef.current.onDataChanged();
      // Task bursts (bulk reassigns) collapse into one row every few seconds.
      if (Date.now() - lastTaskAt < 4000) return;
      lastTaskAt = Date.now();
      push({ kind: 'task', tag: t('webSales.command.tagTask'), tone: 'dim', text: t('webSales.command.taskBoardUpdated'), href: '/dashboard/tasks' });
    };

    const onRule = (p: any) => {
      push({
        kind: 'ai',
        tag: t('webSales.command.tagAiRule'),
        tone: 'violet',
        text: t('webSales.command.aiProposedRule'),
        detail: p?.data?.title || p?.data?.summary,
        href: '/dashboard/ai-orchestration',
      });
    };

    const onNotification = (p: any) => {
      const n = p?.notification;
      if (!n) return;
      push({ kind: 'alert', tag: t('webSales.command.tagNotice'), tone: 'gold', text: n.title || t('webSales.command.notification'), detail: n.content });
    };

    const onAiUsage = () => {
      const now = Date.now();
      setAiOps((prev) => [...prev.filter((x) => now - x < 10 * 60_000), now]);
    };

    const onPresence = (p: any) => {
      const users = Array.isArray(p?.onlineUsers) ? p.onlineUsers : [];
      setOnline(users.map((u: any) => ({ id: String(u.id), name: String(u.name || u.email || 'User') })));
    };

    const onTyping = (p: any) => {
      if (!p?.userId) return;
      setTyping((prev) => ({ ...prev, [p.userId]: p.isTyping ? Date.now() : 0 }));
    };

    const onConnect = () => {
      setConnected(true);
      socket.emit('presence:sync');
    };
    const onDisconnect = () => setConnected(false);

    const handlers: Array<[string, (...a: any[]) => void]> = [
      ['message_created', onMessage],
      ['lead:lead:created', onLeadCreated],
      ['lead:lead:imported', onLeadsImported],
      ['lead:lead:assigned', onLeadAssigned],
      ['lead:lead:updated', () => optsRef.current.onDataChanged()],
      ['conversation_updated', onConversation],
      ['ai_escalation', onEscalation],
      ['call:updated', onCall],
      ['task:updated', onTask],
      ['rule_proposed', onRule],
      ['notification_created', onNotification],
      ['ai_usage_update', onAiUsage],
      ['presence_update', onPresence],
      ['typing_status', onTyping],
      ['connect', onConnect],
      ['disconnect', onDisconnect],
    ];
    for (const [ev, fn] of handlers) socket.on(ev, fn);
    if (socket.connected) onConnect();
    const offReconnect = onSocketReconnect(() => getSocket().emit('presence:sync'));

    return () => {
      for (const [ev, fn] of handlers) socket.off(ev, fn);
      offReconnect();
    };
  }, [opts.enabled]);

  return { events, online, typing, connected, aiOps };
}
