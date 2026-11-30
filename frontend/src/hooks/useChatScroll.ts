'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export function useChatScroll(options: {
  enabled: boolean;
  messageCount: number;
  loading?: boolean;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const messagesStackRef = useRef<HTMLDivElement>(null);
  const messagesTopRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const userScrollingRef = useRef(false);
  const scrollTimerRef = useRef<number | null>(null);

  const isNearBottom = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    if (userScrollingRef.current && behavior !== 'smooth') return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (!stickToBottomRef.current && !isNearBottom()) return;
    viewport.scrollTop = viewport.scrollHeight;
  }, [isNearBottom]);

  const handleMediaLoad = useCallback(() => {
    if (stickToBottomRef.current && !userScrollingRef.current) {
      scrollToBottom('auto');
    }
  }, [scrollToBottom]);

  const stickToBottom = useCallback(() => {
    stickToBottomRef.current = true;
    scrollToBottom('auto');
  }, [scrollToBottom]);

  useLayoutEffect(() => {
    if (!options.enabled || options.loading) return;
    if (stickToBottomRef.current && !userScrollingRef.current) {
      scrollToBottom('auto');
    }
  }, [
    options.enabled,
    options.loading,
    options.messageCount,
    scrollToBottom,
  ]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || !options.enabled) return;
    const onScroll = () => {
      userScrollingRef.current = true;
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = window.setTimeout(() => {
        userScrollingRef.current = false;
        stickToBottomRef.current = isNearBottom();
      }, 180);
      if (!isNearBottom()) stickToBottomRef.current = false;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, [options.enabled, isNearBottom]);

  useEffect(() => {
    const stack = messagesStackRef.current;
    if (!stack || !options.enabled) return;
    const ro = new ResizeObserver(() => {
      if (stickToBottomRef.current && !userScrollingRef.current && isNearBottom()) {
        const viewport = viewportRef.current;
        if (viewport) viewport.scrollTop = viewport.scrollHeight;
      }
    });
    ro.observe(stack);
    return () => ro.disconnect();
  }, [options.enabled, isNearBottom]);

  return {
    viewportRef,
    messagesStackRef,
    messagesTopRef,
    messagesEndRef,
    stickToBottomRef,
    isNearBottom,
    scrollToBottom,
    handleMediaLoad,
    stickToBottom,
  };
}
