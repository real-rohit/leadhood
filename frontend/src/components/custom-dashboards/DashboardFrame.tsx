'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Code, Group, Loader, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconTrash } from '@tabler/icons-react';
import api from '@/utils/api';
import { useAuthStore } from '@/store/auth.store';
import { vq, type ChangeEvent } from '@/lib/live/live-bus';
import {
  buildDashboardSrcDoc,
  entityForTool,
  toBridgeError,
  undoIsOwnCreate,
  type BridgeError,
  type BridgeRequest,
} from './runtime';
import { dashboardLinkHref } from './links';
import { useT, type AppKey } from '@/i18n/app';
import { translateServerText } from '@/i18n/languages';
import { buildWidgetSrcDoc, readWidgetTheme } from '@/components/custom-widgets/runtime';
import { colorVar } from '@/components/custom-widgets/api';
import type { WidgetSize } from '@/components/desktop/widgets/types';

type Props = {
  dashboardId: string;
  html: string;
  canManage: boolean;
  /** Bump to reload the page inside the frame. */
  reloadKey?: number;
  style?: React.CSSProperties;
  /** API path the bridge calls (default /custom-dashboards/:id). Widget Studio: /custom-widgets/:id. */
  apiBase?: string;
  /** A ready srcdoc (Widget Studio builds its own around the same runtime). */
  srcDoc?: string;
  frameTitle?: string;
};

const enc = encodeURIComponent;

type ToolReply = {
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string; kind?: 'delete' | 'change'; tool?: string };
};

type Ask = { tool: string; kind: 'delete' | 'change'; resolve: (ok: boolean) => void };

/** The record a tool changes, in words, for the "Allow?" box. */
const ENTITY_LABEL: Record<string, AppKey> = {
  lead: 'webMore.dashboards.entity.lead',
  note: 'webMore.dashboards.entity.note',
  task: 'webMore.dashboards.entity.task',
  followup: 'webMore.dashboards.entity.followup',
  conversation: 'webMore.dashboards.entity.conversation',
  customer: 'webMore.dashboards.entity.customer',
  product: 'webMore.dashboards.entity.product',
  ops_entry: 'webMore.dashboards.entity.ops_entry',
  ops_form: 'webMore.dashboards.entity.ops_form',
  notification: 'webMore.dashboards.entity.notification',
  escalation: 'webMore.dashboards.entity.escalation',
  enquiry: 'webMore.dashboards.entity.enquiry',
  proforma: 'webMore.dashboards.entity.proforma',
  broadcast: 'webMore.dashboards.entity.broadcast',
  record: 'webMore.dashboards.entity.record',
};

/** How long the "Saved · Undo" toast stays. */
const UNDO_MS = 6_000;

/**
 * Runs a custom dashboard inside Leadhood. The frame is sandboxed (no same-origin, so the page
 * never sees the session token); its data calls arrive here and go to the API as the viewer.
 * Contract: docs/dashboards/bridge-sdk.md (calls, live changes, errors).
 */
export function DashboardFrame({ dashboardId, html, canManage, reloadKey = 0, style, apiBase, srcDoc: readySrcDoc, frameTitle }: Props) {
  const { t } = useT();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const userProfile = useAuthStore((s) => s.userProfile);
  const router = useRouter();
  const srcDoc = useMemo(() => readySrcDoc ?? buildDashboardSrcDoc(html), [html, readySrcDoc]);
  // A delete the page asked for waits here until the viewer taps Allow or Cancel.
  const [ask, setAsk] = useState<Ask | null>(null);
  const askChain = useRef<Promise<unknown>>(Promise.resolve());
  const askViewer = (tool: string, kind: 'delete' | 'change') => {
    const next = askChain.current.then(
      () => new Promise<boolean>((resolve) => setAsk({ tool, kind, resolve })),
    );
    askChain.current = next.catch(() => undefined);
    return next;
  };
  const answer = (ok: boolean) => {
    ask?.resolve(ok);
    setAsk(null);
  };

  /** A failed write in plain words (the page shows no toast of its own for mutate). */
  const errorText = (e: BridgeError) => {
    if (e.code === 'not_allowed') return t('webMore.dashboards.errNotAllowed');
    if (e.code === 'server_unavailable') return t('webMore.dashboards.errOffline');
    if (e.code === 'needs_reauth') return t('webMore.dashboards.errReauth');
    // Tool refusals are fixed English sentences from the server; the app translates them.
    return e.message ? translateServerText(e.message) : t('webMore.dashboards.errTool');
  };

  // Latest props for the message handler, which is registered once.
  const ctx = useRef({ dashboardId, canManage, userProfile, router, askViewer, t, errorText, apiBase });
  useEffect(() => {
    ctx.current = { dashboardId, canManage, userProfile, router, askViewer, t, errorText, apiBase };
  });

  // First load: many pages draw nothing until their chained data calls answer (several seconds on
  // big orgs), so the window looked broken. A small pill shows while the page's first reads run.
  const [pending, setPending] = useState(0);
  const [firstLoad, setFirstLoad] = useState(true);
  const [slow, setSlow] = useState(false);
  const sawCall = useRef(false);
  useEffect(() => {
    sawCall.current = false;
    setFirstLoad(true);
    setSlow(false);
    setPending(0);
  }, [srcDoc, reloadKey]);
  useEffect(() => {
    if (!firstLoad) return;
    // Pages often chain batches (a list, then one call per row): only 0.8 s of quiet ends the
    // first load, so the pill does not blink off between batches.
    const tm =
      pending > 0
        ? window.setTimeout(() => setSlow(true), 600)
        : window.setTimeout(() => setFirstLoad(false), sawCall.current ? 800 : 8000);
    return () => window.clearTimeout(tm);
  }, [pending, firstLoad]);

  // Entities the page follows (ventaiq.subscribe / live); events go to the frame only for those.
  const followed = useRef<Set<string>>(new Set());

  // Reload the page when its HTML or reloadKey changes: forget its subscriptions.
  useEffect(() => {
    followed.current = new Set();
  }, [srcDoc, reloadKey]);

  useEffect(() => {
    const post = (msg: Record<string, unknown>) => frameRef.current?.contentWindow?.postMessage({ __viqe: 1, ...msg }, '*');
    const offChange = vq.subscribe('*', (e: ChangeEvent) => {
      const f = followed.current;
      if (!f.size) return;
      if (e.action !== 'resync') {
        if (!f.has('*') && !f.has(e.entity)) return;
        // Another dashboard's own store is none of this page's business.
        if (e.entity === 'dashboard_data' && e.data?.dashboardId && e.data.dashboardId !== ctx.current.dashboardId) return;
      }
      post({ type: 'change', event: e });
    });
    const offConn = vq.onConnection((state) => post({ type: 'connection', state }));
    return () => {
      offChange();
      offConn();
    };
  }, []);

  useEffect(() => {
    const base = () => ctx.current.apiBase ?? `/custom-dashboards/${ctx.current.dashboardId}`;

    const viewStateKey = () => `ventaiq:dashboard-view:${ctx.current.userProfile?.id || ''}:${ctx.current.dashboardId}`;
    const savedViewState = () => {
      try {
        const raw = sessionStorage.getItem(viewStateKey());
        if (!raw) return null;
        const saved = JSON.parse(raw);
        if (typeof saved.at !== 'number' || Date.now() - saved.at > 15 * 60_000) {
          sessionStorage.removeItem(viewStateKey());
          return null;
        }
        sessionStorage.removeItem(viewStateKey());
        return saved.value;
      } catch {
        return null;
      }
    };

    /** Runs one tool as the viewer. `preApproved`: the viewer already tapped in Leadhood (Undo of their own create). */
    async function runTool(name: string, args: Record<string, unknown>, preApproved = false): Promise<unknown> {
      const url = `${base()}/tools/${enc(name)}`;
      let res = await api.post<ToolReply>(url, { args, ...(preApproved ? { approved: true } : {}) });
      // A delete: the viewer decides here, in Leadhood (the page can never set approved).
      if (!res.ok && res.error?.code === 'needs_approval') {
        const kind = res.error.kind === 'change' ? 'change' : 'delete';
        if (!(await ctx.current.askViewer(name, kind))) {
          throw { status: -1, bridge: { code: 'declined', message: 'The viewer did not allow it' } };
        }
        res = await api.post<ToolReply>(url, { args, approved: true });
      }
      if (!res.ok) {
        const code = res.error?.code || 'tool_error';
        throw {
          status: -1,
          bridge: {
            code,
            message: res.error?.message || 'Tool failed',
            ...(code === 'not_allowed' ? { reason: 'blocked_by_policy' } : {}),
          },
        };
      }
      return res.data;
    }

    /** "Saved · Undo" toast; resolves when it closes ({ undone } after an Undo tap). */
    function savedToast(p: any): Promise<unknown> {
      const { t: tr } = ctx.current;
      const undo = p.undo && typeof p.undo.tool === 'string' ? (p.undo as { tool: string; args?: Record<string, unknown> }) : null;
      const id = `dash-saved-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      return new Promise((resolve) => {
        let settled = false;
        const done = (v: unknown) => {
          if (settled) return;
          settled = true;
          resolve(v);
        };
        let undoing = false;
        const doUndo = async () => {
          // Hiding the toast fires onClose: it must not answer "not undone" before the undo ran.
          undoing = true;
          notifications.hide(id);
          try {
            const result = await runTool(undo!.tool, undo!.args || {}, undoIsOwnCreate(undo, p.resultId));
            notifications.show({ color: 'neutral', message: tr('webMore.dashboards.undone'), autoClose: 2_500 });
            done({ undone: true, result });
          } catch (err: any) {
            const e: BridgeError = err?.bridge || toBridgeError(err);
            if (e.code !== 'declined') {
              notifications.show({ color: 'danger', title: tr('webMore.dashboards.undoFailed'), message: ctx.current.errorText(e) });
            }
            done({ undone: false });
          }
        };
        notifications.show({
          id,
          color: 'success',
          autoClose: undo ? UNDO_MS : 2_500,
          onClose: () => {
            if (!undoing) done({ undone: false });
          },
          message: (
            <Group justify="space-between" gap="sm" wrap="nowrap">
              <Text size="sm">{p.label ? String(p.label) : tr('webMore.dashboards.saved')}</Text>
              {undo && (
                <Button size="compact-xs" variant="subtle" onClick={() => void doUndo()}>
                  {tr('webMore.dashboards.undo')}
                </Button>
              )}
            </Group>
          ),
        });
      });
    }

    async function handle(req: BridgeRequest): Promise<unknown> {
      const p = req.payload || {};
      switch (req.op) {
        case 'tool':
          return runTool(String(p.name), p.args || {});
        case 'subscribe': {
          const list: unknown[] = Array.isArray(p.entities) ? p.entities : [];
          followed.current = new Set(list.filter((x): x is string => typeof x === 'string').slice(0, 30));
          return { ok: true, state: vq.connection() };
        }
        case 'notify': {
          if (p.kind === 'error') {
            const e: BridgeError = p.error && typeof p.error === 'object' ? p.error : { code: 'tool_error', message: '' };
            if (e.code !== 'declined') {
              notifications.show({ color: 'danger', title: ctx.current.t('webMore.dashboards.errTool'), message: ctx.current.errorText(e) });
            }
            return { ok: true };
          }
          // A write: widgets on this page refetch (vq.subscribe) without waiting for their timer.
          if (!/^(get|list|search)_/.test(String(p.name))) {
            frameRef.current?.contentWindow?.postMessage({ __vqchange: 1 }, '*');
          }
          return savedToast(p);
        }
        case 'widget': {
          // A Widget Studio block inside the page: its own page, run through this frame's bridge.
          const w = await api.get<{ name: string; html: string; color: string; sizes: string[]; defaultSize: string }>(`/custom-widgets/${enc(String(p.id))}`);
          const size = (w.sizes.includes(String(p.size)) ? String(p.size) : w.defaultSize) as WidgetSize;
          return { name: w.name, srcDoc: buildWidgetSrcDoc(w.html, { size, theme: readWidgetTheme(frameRef.current, colorVar(w.color)) }) };
        }
        case 'db.get':
          return api.get(`${base()}/data/${enc(p.collection)}/${enc(p.docId)}`);
        case 'db.list':
          return api.get(`${base()}/data/${enc(p.collection)}`);
        case 'db.set':
          return api.put(`${base()}/data/${enc(p.collection)}/${enc(p.docId)}`, {
            data: p.data || {},
            merge: !!p.merge,
          });
        case 'db.delete':
          return api.delete(`${base()}/data/${enc(p.collection)}/${enc(p.docId)}`);
        case 'download': {
          const blob: Blob = p.blob instanceof Blob ? p.blob : new Blob([String(p.blob ?? '')]);
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = String(p.filename || 'download').replace(/[\\/]/g, '_');
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10_000);
          return { ok: true };
        }
        case 'user': {
          const u = ctx.current.userProfile;
          return {
            userId: u?.id || '',
            name: u?.name || '',
            role: u?.role || '',
            canEdit: ctx.current.canManage,
            dashboardViewState: savedViewState(),
          };
        }
        case 'open': {
          // A clicked number opens that screen with the same filters (Back returns here).
          const filters = { ...(p.filters || {}) };
          const viewState = filters.__dashboardReturnState;
          delete filters.__dashboardReturnState;
          const href = dashboardLinkHref(String(p.page || ''), filters);
          if (!href) throw { status: 400, message: `Unknown page: ${String(p.page)}` };
          if (viewState && typeof viewState === 'object') {
            try {
              const value = JSON.stringify({ at: Date.now(), value: viewState });
              if (value.length <= 200_000) sessionStorage.setItem(viewStateKey(), value);
              else sessionStorage.removeItem(viewStateKey());
            } catch {
              // Navigation still works when tab storage is unavailable.
            }
          }
          ctx.current.router.push(href);
          return { ok: true };
        }
        default:
          throw { status: 400, message: `Unknown request: ${String((req as any).op)}` };
      }
    }

    function onMessage(e: MessageEvent) {
      const frame = frameRef.current;
      if (!frame || e.source !== frame.contentWindow) return;
      const req = e.data as BridgeRequest;
      if (!req || req.__viq !== 1 || typeof req.id !== 'string') return;
      const reply = (msg: Record<string, unknown>) =>
        frame.contentWindow?.postMessage({ __viqr: 1, id: req.id, ...msg }, '*');
      const counted = req.op === 'tool' || req.op === 'db.get' || req.op === 'db.list';
      if (counted) {
        sawCall.current = true;
        setPending((n) => n + 1);
      }
      handle(req)
        .then(
          (result) => reply({ ok: true, result }),
          (err) => reply({ ok: false, error: err?.bridge || toBridgeError(err) }),
        )
        .finally(() => {
          if (counted) setPending((n) => Math.max(0, n - 1));
        });
    }

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const what = ask ? t(ENTITY_LABEL[entityForTool(ask.tool)] ?? 'webMore.dashboards.entity.record') : '';
  const isDelete = ask?.kind !== 'change';
  return (
    <>
    <Modal
      opened={!!ask}
      onClose={() => answer(false)}
      title={
        <Group gap={8} wrap="nowrap">
          {isDelete ? <IconTrash size={18} color="var(--mantine-color-danger-6)" /> : <IconAlertTriangle size={18} color="var(--mantine-color-warning-6)" />}
          <Text fw={650}>{isDelete ? t('webMore.dashboards.approveTitleDelete') : t('webMore.dashboards.approveTitle')}</Text>
        </Group>
      }
      centered
      data-testid="dashboard-approve"
    >
      <Stack gap="xs">
        <Text size="sm">
          {isDelete ? t('webMore.dashboards.approveBodyDelete', { what }) : t('webMore.dashboards.approveBodyChange', { what })}
        </Text>
        <Text size="xs" c="dimmed">
          {t('webMore.dashboards.approveAction')} <Code>{ask?.tool || ''}</Code>
        </Text>
      </Stack>
      <Group justify="flex-end" mt="lg">
        <Button variant="default" onClick={() => answer(false)}>
          {t('app.cancel')}
        </Button>
        <Button color={isDelete ? 'danger' : 'primary'} onClick={() => answer(true)} data-autofocus>
          {isDelete ? t('webMore.dashboards.approveDelete') : t('webMore.dashboards.approveAllow')}
        </Button>
      </Group>
    </Modal>
    {!readySrcDoc && firstLoad && slow && (
      <div
        role="status"
        data-testid="dashboard-loading"
        style={{
          position: 'absolute',
          top: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 14px',
          borderRadius: 999,
          background: 'var(--mantine-color-body)',
          boxShadow: 'var(--shadow-md)',
          border: '1px solid var(--mantine-color-default-border)',
          pointerEvents: 'none',
        }}
      >
        <Loader size={14} />
        <Text size="sm">{t('webMore.dashboards.loadingData')}</Text>
      </div>
    )}
    <iframe
      key={reloadKey}
      ref={frameRef}
      title={frameTitle ?? t('webMore.dashboards.frameTitle')}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox allow-forms"
      style={{ border: 0, width: '100%', height: '100%', display: 'block', background: 'transparent', ...style }}
    />
    </>
  );
}
