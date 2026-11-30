'use client';

/**
 * Agent Watch on the web (CONTRACT §7 + §7 additions): listens for socket `assistant:nudge`
 * while the AI Agent is on for this member.
 *
 * Tiers (rule 7): alerts (handoff, hot_reply, promise_due, task_overdue, ai_down…) persist until
 * acted or dismissed and stack as "+n"; suggestions (buying_signal, quote_waiting,
 * going_cold…) auto-close at 8 s. Nothing here makes a sound (owner rule): the toast arrives with
 * a short slide, urgent ones ring their border twice, and the "+n" line pops when the stack grows. `interject:false` payloads (a silent handoff,
 * a brief upgrade) only refresh the strip. Every toast deep-links to the chat with the AI panel
 * open (`&agent=1`), the lead, or the task, and reports its result to the telemetry endpoint.
 * On the agent screen, new items become thread interjections instead (interjections.ts).
 */
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { notifications } from '@mantine/notifications';
import { Button, Group, Stack, Text } from '@mantine/core';
import { IconAlarm, IconBell, IconSparkles } from '@tabler/icons-react';
import getSocket from '@/utils/socket';
import { useT, type AppKey, type AppT } from '@/i18n/app';
import { ASSISTANT_KEYS, AssistantService, watchTier, type NudgePayload, type WatchItem } from '@/services/assistant.service';
import { tryInterject } from './interjections';
import { watchItemHref } from './links';
import './motion.css';

const REPEAT_GAP_MS = 4 * 60_000;
/** Suggestions auto-dismiss (rule 7). */
export const SUGGESTION_AUTO_CLOSE_MS = 8000;
const TOAST_ID = 'assistant-nudge';

export const URGENCY_LABEL: Record<WatchItem['urgency'], AppKey> = {
  info: 'webAgent.watch.urgency.info',
  important: 'webAgent.watch.urgency.important',
  urgent: 'webAgent.watch.urgency.urgent',
  critical: 'webAgent.watch.urgency.critical',
};

export function urgencyColor(urgency: WatchItem['urgency']): string {
  if (urgency === 'critical' || urgency === 'urgent') return 'danger';
  if (urgency === 'important') return 'warning';
  return 'info';
}

/** Server `kindLabel` first; unknown kinds fall back to "Attention" (rule 10). */
export function nudgeKindLabel(item: WatchItem, t: AppT): string {
  return item.kindLabel || t('webAgent.nudge.attention');
}

/** Pending alerts stack into one toast: the newest line + "+n more". */
export class AlertStack {
  private items = new Map<string, WatchItem>();

  push(item: WatchItem) {
    this.items.delete(item.key);
    this.items.set(item.key, item);
  }

  drop(key: string) {
    this.items.delete(key);
  }

  clear() {
    this.items.clear();
  }

  /** Items whose key is no longer open on the server. */
  prune(openKeys: Set<string>) {
    for (const k of [...this.items.keys()]) if (!openKeys.has(k)) this.items.delete(k);
  }

  get size() {
    return this.items.size;
  }

  /** Newest first. */
  list(): WatchItem[] {
    return [...this.items.values()].reverse();
  }
}

function report(item: WatchItem, result: 'acted' | 'dismissed' | 'fewer') {
  if (!item.suggestionId) return;
  void AssistantService.suggestionResult(item.suggestionId, result).catch(() => undefined);
}

export function AssistantNudgeListener() {
  const { t } = useT();
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const lastShown = useRef<Map<string, number>>(new Map());
  const alerts = useRef(new AlertStack());
  const pathRef = useRef(pathname);
  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const socket = getSocket();

    const open = (item: WatchItem) => {
      notifications.hide(TOAST_ID);
      alerts.current.drop(item.key);
      report(item, 'acted');
      if (item.conversationId || item.leadId || item.taskId) void AssistantService.nudgeTouch(item.key).catch(() => undefined);
      router.push(watchItemHref(item));
    };

    const dismiss = (item: WatchItem) => {
      notifications.hide(TOAST_ID);
      alerts.current.drop(item.key);
      report(item, 'dismissed');
    };

    const fewer = async (item: WatchItem) => {
      notifications.hide(TOAST_ID);
      alerts.current.drop(item.key);
      try {
        const res = await AssistantService.nudgeFewer(item.key, { kind: item.kind, suggestionId: item.suggestionId ?? null });
        report(item, 'fewer');
        notifications.show({
          color: 'info',
          message: t('webAgent.nudge.quietFor', { date: new Date(res.until).toLocaleDateString() }),
          autoClose: 4000,
        });
        void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
      } catch {
        notifications.show({ color: 'danger', message: t('webAgent.nudge.quietFailed'), autoClose: 4000 });
      }
    };

    const render = (top: WatchItem, tier: 'alert' | 'suggestion', reminder: boolean) => {
      const loud = top.urgency === 'urgent' || top.urgency === 'critical';
      const more = tier === 'alert' ? alerts.current.size - 1 : 0;
      const title = reminder ? t('webAgent.nudge.reminderTitle') : `${t(URGENCY_LABEL[top.urgency])} · ${nudgeKindLabel(top, t)}`;
      const line = top.detail ? `${top.title} · ${top.detail}` : top.title;
      const canOpen = !!(top.conversationId || top.leadId || top.taskId);
      notifications.show({
        id: TOAST_ID,
        color: tier === 'suggestion' ? 'info' : urgencyColor(top.urgency),
        icon: tier === 'suggestion' ? <IconSparkles size={18} /> : loud ? <IconAlarm size={18} /> : <IconBell size={18} />,
        title,
        withBorder: true,
        className: 'vq-nudge',
        // Alerts interrupt (role=alert); suggestions wait their turn (role=status).
        role: tier === 'alert' ? 'alert' : 'status',
        ...{ 'data-loud': loud && tier === 'alert' ? 'true' : undefined },
        // Alerts stay until acted / dismissed; suggestions go on their own.
        autoClose: tier === 'alert' ? false : SUGGESTION_AUTO_CLOSE_MS,
        withCloseButton: tier === 'alert',
        onClose: () => {
          if (tier === 'alert') alerts.current.drop(top.key);
        },
        message: (
          <Stack gap={6}>
            <Text size="sm" lineClamp={2}>
              {line}
            </Text>
            {more > 0 && (
              // Keyed by the count so the line pops again each time the stack grows.
              <Text key={more} size="xs" c="dimmed" className="vq-nudge__more">
                {t('webAgent.nudge.more', { n: more })}
              </Text>
            )}
            <Group gap="xs">
              {canOpen && (
                <Button size="compact-xs" variant="filled" onClick={() => open(top)}>
                  {top.conversationId ? t('webAgent.nudge.reply') : t('webAgent.nudge.open')}
                </Button>
              )}
              {tier === 'alert' ? (
                <Button size="compact-xs" variant="subtle" onClick={() => dismiss(top)}>
                  {t('webAgent.nudge.dismiss')}
                </Button>
              ) : (
                <Button size="compact-xs" variant="subtle" onClick={() => void fewer(top)}>
                  {t('webAgent.nudge.fewerLikeThis')}
                </Button>
              )}
            </Group>
          </Stack>
        ),
      });
    };

    const onNudge = (payload: NudgePayload) => {
      void queryClient.invalidateQueries({ queryKey: ASSISTANT_KEYS.nudges });
      const top = payload?.top ?? payload?.items?.[0];
      if (!top) return;
      if (payload.items?.length > 1) alerts.current.prune(new Set(payload.items.map((i) => i.key)));
      // Silent payloads (handoff stored, brief upgraded): the strip refreshed, nothing on screen.
      if (payload.interject === false) return;
      // On the agent screen a new item comes in as a bubble in the thread
      // (silent): no toast or browser notification on top.
      const shown = tryInterject(payload);
      if (shown && shown.key === top.key) {
        lastShown.current.set(`${top.key}:${top.urgency}`, Date.now());
        return;
      }
      const tier = watchTier(top.kind);
      const reminder = payload.reminder === true;
      const id = `${top.key}:${top.urgency}`;
      const now = Date.now();
      const prev = lastShown.current.get(id) ?? 0;
      const loud = top.urgency === 'urgent' || top.urgency === 'critical';
      if (!reminder && now - prev < REPEAT_GAP_MS && !loud) return;
      lastShown.current.set(id, now);

      if (tier === 'alert') alerts.current.push(top);

      const onAgent = pathRef.current === '/dashboard/agent';
      if (!onAgent || loud || reminder) render(top, tier, reminder);

      if (tier === 'alert' && typeof document !== 'undefined' && document.hidden && typeof Notification !== 'undefined') {
        try {
          if (Notification.permission === 'granted') {
            const n = new Notification(t('webAgent.watch.browserTitle'), {
              body: top.detail ? `${top.title} · ${top.detail}` : top.title,
              tag: `assistant-${top.key}`,
              // No alert sounds (owner rule): the system banner shows without its chime.
              silent: true,
              requireInteraction: loud,
            });
            n.onclick = () => {
              window.focus();
              open(top);
              n.close();
            };
          }
        } catch {
          /* notifications blocked */
        }
      }
    };
    socket.on('assistant:nudge', onNudge);
    return () => {
      socket.off('assistant:nudge', onNudge);
    };
  }, [queryClient, router, t]);

  return null;
}
