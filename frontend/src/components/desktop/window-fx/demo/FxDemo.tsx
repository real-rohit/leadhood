'use client';

/**
 * Demo / test bench for window-fx: a mock desktop with three windows and a dock. Bundled by
 * tests/desktop-os/window-fx.spec.ts (esbuild) and driven through `window.__fx`. Not part of the
 * app bundle. Mock text only, English (the bench is never shown to members).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MissionControl, useMissionControlShortcut, WindowFxSetting, windowFx, forceFxProfile, setSnapshotOverride, dropSnapshot } from '..';
import { lastFxStats } from '../windowFx';
import { genieGeometry } from '../genieMath';
import { createGenieRenderer, effectBounds } from '../genieRenderer';
import { hideWindow, showWindow } from '../hidden';
import { snapshot } from '../snapshot';
import '../../desktop.css';
import './fx-demo.css';

const APPS = [
  { id: 'leads', label: 'Leads', tone: 'primary' },
  { id: 'tasks', label: 'Tasks', tone: 'success' },
  { id: 'inbox', label: 'Inbox', tone: 'accent' },
  { id: 'reports', label: 'Reports', tone: 'warning' },
] as const;

const ROWS = Array.from({ length: 40 }, (_, i) => ({
  name: ['Rohit Mehta', 'Priya Shah', 'Anil Verma', 'Kavita Jain', 'Suresh Rao'][i % 5],
  city: ['Jaipur', 'Udaipur', 'Delhi', 'Kishangarh', 'Mumbai'][i % 5],
  stage: ['New', 'Quoted', 'Visit', 'Won'][i % 4],
}));

function WindowBody({ id }: { id: string }) {
  if (id === 'leads')
    return (
      <div className="fxd-scroll" data-testid="leads-scroll">
        <table className="fxd-table">
          <tbody>
            {ROWS.map((r, i) => (
              <tr key={i}>
                <td>#{i + 1}</td>
                <td>{r.name}</td>
                <td>{r.city}</td>
                <td>
                  <span className="fxd-pill" data-stage={r.stage}>
                    {r.stage}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  if (id === 'tasks')
    return (
      <div className="fxd-cards">
        {['Call Rohit about the quote', 'Send Udaipur samples', 'Check slab stock', 'Follow up 12 leads', 'Approve proforma #88', 'Plan site visit'].map((x, i) => (
          <div key={x} className="fxd-card" data-n={i % 3}>
            <b>{x}</b>
            <span>Due today</span>
          </div>
        ))}
      </div>
    );
  return (
    <div className="fxd-chat">
      {['Hello, do you have Makrana white?', 'Yes — 18 mm and 20 mm. Shall I send photos?', 'Please, and the price for 1200 sq ft.', 'Sending the quote now.'].map((m, i) => (
        <p key={m} data-me={i % 2 ? 'true' : undefined}>
          {m}
        </p>
      ))}
    </div>
  );
}

type WinState = 'open' | 'minimized' | 'closed';

export function FxDemo() {
  const [wins, setWins] = useState<Record<string, WinState>>({ leads: 'open', tasks: 'open', inbox: 'open', reports: 'closed' });
  const [mc, setMc] = useState(false);
  const [mcApps, setMcApps] = useState<{ id: string; label: string; el: HTMLElement | null }[]>([]);
  const els = useRef<Record<string, HTMLElement | null>>({});
  const icons = useRef<Record<string, HTMLElement | null>>({});
  const iconRect = (id: string) => icons.current[id]!.getBoundingClientRect();

  const minimize = useCallback(async (id: string, effect?: 'genie' | 'scale') => {
    const el = els.current[id];
    if (!el) return null;
    const res = await windowFx.minimize({ el, toRect: iconRect(id), effect });
    setWins((w) => ({ ...w, [id]: 'minimized' }));
    return res;
  }, []);

  const restore = useCallback(async (id: string, effect?: 'genie' | 'scale') => {
    const el = els.current[id];
    if (!el) return null;
    // The window stays hidden (windowFx's attribute) until the effect's last frame; only then is
    // it marked open, so no React re-render can show it under the ghost.
    const res = await windowFx.restore({ el, fromRect: iconRect(id), effect });
    setWins((w) => ({ ...w, [id]: 'open' }));
    return res;
  }, []);

  const launch = useCallback(async (id: string) => {
    const icon = icons.current[id];
    if (!icon) return;
    const fromRect = icon.getBoundingClientRect();
    // Pretend the app takes a moment to load, then report ready.
    const ready = new Promise((r) => window.setTimeout(r, 900));
    const b = windowFx.bounce(icon, { until: ready });
    await ready;
    setWins((w) => ({ ...w, [id]: 'open' }));
    await new Promise((r) => requestAnimationFrame(r));
    const el = els.current[id];
    if (el) await windowFx.open({ el, fromRect });
    await b.done;
  }, []);

  const closeWin = useCallback(async (id: string) => {
    const el = els.current[id];
    if (!el) return;
    await windowFx.close({ el, toRect: iconRect(id) });
    setWins((w) => ({ ...w, [id]: 'closed' }));
  }, []);

  const winsRef = useRef(wins);
  useEffect(() => {
    winsRef.current = wins;
  }, [wins]);
  const showMc = useCallback(() => {
    setMcApps(APPS.filter((a) => winsRef.current[a.id] === 'open').map((a) => ({ id: a.id, label: a.label, el: els.current[a.id] ?? null })));
    setMc(true);
  }, []);
  const mcOpen = useRef(false);
  const toggleMc = useCallback(() => (mcOpen.current ? setMc(false) : showMc()), [showMc]);
  useEffect(() => {
    mcOpen.current = mc;
  }, [mc]);
  useMissionControlShortcut(toggleMc);

  useEffect(() => {
    const leads = document.querySelector<HTMLElement>('[data-testid="leads-scroll"]');
    if (leads) leads.scrollTop = 220; // scrolled content must show up scrolled in the snapshot
    (window as unknown as { __fx: unknown }).__fx = {
      windowFx,
      minimize,
      restore,
      launch,
      closeWin,
      openMc: showMc,
      closeMc: () => setMc(false),
      forceFxProfile,
      stats: () => lastFxStats,
      poofIcon: (id: string) => windowFx.poof(iconRect(id)),
      breakSnapshots: (on: boolean) => setSnapshotOverride(on ? () => Promise.reject(new Error('test: snapshot failed')) : null),
      dropSnapshot: (id: string) => els.current[id] && dropSnapshot(els.current[id]!),
      /** Draw one still genie frame (p 0..1) over the window, for the frame-by-frame strip. */
      genieStill: async (id: string, p: number, renderer: '2d' | 'webgl' = 'webgl') => {
        const el = els.current[id]!;
        const snap = await snapshot(el, { budget: Infinity });
        if (!snap) return null;
        document.querySelectorAll('.vq-fx-canvas').forEach((c) => c.remove());
        const box = el.getBoundingClientRect();
        const geo = genieGeometry(box, iconRect(id), window.innerWidth, window.innerHeight);
        const r = createGenieRenderer(snap, effectBounds(box, iconRect(id)), geo, { forceCanvas2d: renderer === '2d' })!;
        document.body.appendChild(r.canvas);
        r.draw(geo, p);
        hideWindow(el);
        return r.kind;
      },
      clearStill: (id: string) => {
        document.querySelectorAll('.vq-fx-canvas').forEach((c) => c.remove());
        showWindow(els.current[id]!);
      },
    };
  }, [minimize, restore, launch, closeWin, showMc]);

  return (
    <div className="vq-desk fxd-root">
      <div className="vq-wallpaper" />
      {APPS.map((a, i) =>
        wins[a.id] === 'closed' ? null : (
          <section
            key={a.id}
            ref={(el) => {
              els.current[a.id] = el;
            }}
            className="vq-window fxd-window"
            data-testid={`win-${a.id}`}
            data-i={i}
          >
            <header className="vq-window__bar">
              <div className="vq-window__title">{a.label}</div>
              <div className="vq-winctl">
                <button
                  type="button"
                  className="vq-winbtn"
                  data-k="min"
                  aria-label="Minimise"
                  onMouseEnter={() => els.current[a.id] && windowFx.prepare(els.current[a.id]!)}
                  onClick={() => void minimize(a.id)}
                >
                  –
                </button>
                <button type="button" className="vq-winbtn" data-k="close" aria-label="Close" onClick={() => void closeWin(a.id)}>
                  ×
                </button>
              </div>
            </header>
            <div className="vq-window__body">
              <WindowBody id={a.id} />
            </div>
          </section>
        ),
      )}
      {mc ? (
        <MissionControl
          apps={mcApps}
          onPick={() => setMc(false)}
          onClose={() => setMc(false)}
        />
      ) : null}
      <nav className="fxd-dock" aria-label="Dock">
        {APPS.map((a) => (
          <button
            key={a.id}
            type="button"
            ref={(el) => {
              icons.current[a.id] = el;
            }}
            className="fxd-icon"
            data-tone={a.tone}
            data-testid={`icon-${a.id}`}
            aria-label={a.label}
            onClick={() => (wins[a.id] === 'minimized' ? void restore(a.id) : wins[a.id] === 'closed' ? void launch(a.id) : undefined)}
          >
            {a.label[0]}
            {wins[a.id] !== 'closed' ? <i className="fxd-dot" /> : null}
          </button>
        ))}
        <button type="button" className="fxd-icon" data-tone="neutral" aria-label="Mission Control" data-testid="icon-mc" onClick={toggleMc}>
          ▦
        </button>
      </nav>
      <div className="fxd-panel vq-fx-hide-in-mc">
        <WindowFxSetting />
      </div>
    </div>
  );
}
