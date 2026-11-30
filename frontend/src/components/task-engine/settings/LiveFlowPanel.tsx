'use client';
/* eslint-disable no-restricted-syntax -- fixed dark pipeline drawing (SVG canvas), same in light and dark mode */

import { color } from '@/theme/tokens.generated';
import React, { useEffect, useRef, useState } from 'react';
import { Center, Loader, Stack, Text } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { TaskEngineAdmin, type Board, type BoardCard, type JourneyRow } from '@/services/task-engine.service';
import { useTe } from '@/i18n/task-engine';
import { ChainPicker } from './ChainEditor';

type Step = Board['steps'][number];

const COLS = 5;
const GAP_X = 150;
const GAP_Y = 170;
const PAD = 70;
const R = 26;
const MAX_DOTS = 40;
const MOVE_MS = 2200;

type Move = { id: string; path: string; late: boolean };

/** Dots piled around a node: rings outward from the node's edge. */
function pile(n: number) {
  const out: { dx: number; dy: number }[] = [];
  let ring = 0;
  while (out.length < n) {
    const rad = R + 9 + ring * 8;
    const fit = Math.floor((2 * Math.PI * rad) / 9);
    for (let k = 0; k < fit && out.length < n; k++) {
      const a = (k / fit) * 2 * Math.PI + ring * 0.4 - Math.PI / 2;
      out.push({ dx: Math.cos(a) * rad, dy: Math.sin(a) * rad });
    }
    ring++;
  }
  return out;
}

/** Path through every node from step `a` to step `b`, so a jump follows the pipe. */
function route(a: number, b: number) {
  const pts = [];
  const dir = b >= a ? 1 : -1;
  for (let i = a; i !== b + dir; i += dir) pts.push(pos(i));
  return pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
}

// Live flow uses the HUD palette (design/tokens.json → semantic.hud).
const C = {
  bg: color.hud.bgDeep,
  pipe: color.hud.edgeStrong,
  ok: color.hud.cyan,
  okText: color.hud.text,
  late: color.hud.alert,
  lateText: color.hud.text,
  held: color.hud.warn,
  heldText: color.hud.text,
  idle: color.hud.textFaint,
  idleText: color.hud.textDim,
};

/** Node position on a snake layout: left→right, then right→left on the next row. */
function pos(i: number) {
  const row = Math.floor(i / COLS);
  const col = row % 2 === 0 ? i % COLS : COLS - 1 - (i % COLS);
  return { x: PAD + col * GAP_X, y: PAD + row * GAP_Y };
}

function tone(s: Step) {
  if (s.late > 0) return { ring: C.late, text: C.lateText, fill: color.hud.alertFaint };
  if (s.blocked > 0) return { ring: C.held, text: C.heldText, fill: color.hud.warnFaint };
  if (s.count === 0) return { ring: C.idle, text: C.idleText, fill: color.hud.bgDeep };
  return { ring: C.ok, text: C.okText, fill: color.hud.cyanFaint };
}

/**
 * FMS → Live flow: one chain drawn as a pipeline. Each step is a node, each open item a
 * particle flowing into it; steps with late items pile up and pulse red. FMS chains only.
 */
export function LiveFlowPanel({ chainId, onChainChange }: { chainId: string | null; onChainChange: (id: string) => void }) {
  const { t } = useTe();
  const { data: templates } = useQuery({ queryKey: ['task-engine-templates'], queryFn: () => TaskEngineAdmin.templates() });
  const template = templates?.find((x) => x.id === chainId) ?? templates?.[0];
  const { data: board, isLoading } = useQuery({
    queryKey: ['task-engine-board', template?.id],
    queryFn: () => TaskEngineAdmin.board(template!.id),
    enabled: !!template,
    refetchInterval: 20_000,
  });
  const [open, setOpen] = useState<string | null>(null);
  const [block, setBlock] = useState<BoardCard | null>(null);
  // Where each block sat at the last refresh; a block only travels when its step changes.
  const last = useRef<{ chain: string; at: Map<string, number> } | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  useEffect(() => {
    if (!board?.template) return;
    const at = new Map<string, number>();
    const late = new Set<string>();
    board.steps.forEach((s, i) => s.blocks.forEach((b) => {
      const id = b.instanceId ?? b.blockNumber ?? b.taskId;
      at.set(id, i);
      if (b.isLate) late.add(id);
    }));
    const prev = last.current;
    last.current = { chain: board.template.id, at };
    if (!prev || prev.chain !== board.template.id) return;
    const fresh: Move[] = [];
    at.forEach((i, id) => {
      const was = prev.at.get(id);
      if (was !== undefined && was !== i) fresh.push({ id: `${id}-${Date.now()}`, path: route(was, i), late: late.has(id) });
    });
    if (!fresh.length) return;
    setMoves((m) => [...m, ...fresh]);
    const done = new Set(fresh.map((f) => f.id));
    const timer = setTimeout(() => setMoves((m) => m.filter((x) => !done.has(x.id))), MOVE_MS + 200);
    return () => clearTimeout(timer);
  }, [board]);

  if (!template || isLoading || !board) return <Center py="xl"><Loader /></Center>;
  const steps = board.steps;
  const total = steps.reduce((n, s) => n + s.count, 0);
  const late = steps.reduce((n, s) => n + s.late, 0);
  const held = steps.reduce((n, s) => n + s.blocked, 0);
  const rows = Math.max(1, Math.ceil(steps.length / COLS));
  const width = PAD * 2 + (Math.min(steps.length, COLS) - 1) * GAP_X;
  const height = PAD * 2 + (rows - 1) * GAP_Y + 50;
  const picked = steps.find((s) => s.key === open);

  return (
    <Stack gap="lg">
      {(templates?.length ?? 0) > 1 && (
        <ChainPicker
          chains={(templates ?? []).map((c) => ({ id: c.id, name: c.name, active: c.active, groupIds: c.groupIds ?? [] }))}
          value={template.id}
          onChange={(id) => { setOpen(null); setBlock(null); onChainChange(id); }}
          label={t('chain.pick')}
        />
      )}
      <Text size="sm" c="dimmed">{t('live.help')}</Text>
      <div style={{ background: C.bg, borderRadius: 12, padding: 16, overflowX: 'auto' }}>
        <style>{`
          @keyframes te-ripple { from { r: ${R}px; opacity: .9 } to { r: ${R * 2.3}px; opacity: 0 } }
          @keyframes te-beat { 0%,100% { stroke-width: 2 } 50% { stroke-width: 5 } }
          @keyframes te-dash { to { stroke-dashoffset: -32 } }
          @keyframes te-scan { from { transform: translateY(0) } to { transform: translateY(${height}px) } }
          .te-node { cursor: pointer; transition: transform .2s }
          .te-node:hover { transform: scale(1.08) }
          @media (prefers-reduced-motion: reduce) { .te-moving { display: none } .te-anim { animation: none !important } }
        `}</style>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', fontFamily: 'monospace', fontSize: 13, marginBottom: 8 }}>
          <span style={{ color: C.okText }}>{t('live.active', { n: total })}</span>
          <span style={{ color: late ? C.lateText : C.idleText }}>{t('live.late', { n: late })}</span>
          <span style={{ color: held ? C.heldText : C.idleText }}>{t('live.held', { n: held })}</span>
        </div>
        {steps.length === 0 ? (
          <Text c={C.idleText} ta="center" py="xl">{t('live.empty')}</Text>
        ) : (
          <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', minWidth: 560, display: 'block' }}>
            <defs>
              <filter id="te-glow"><feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            </defs>
            {steps.slice(1).map((s, i) => {
              const a = pos(i);
              const b = pos(i + 1);
              return (
                <g key={`pipe-${s.key}`}>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={C.pipe} strokeWidth={10} strokeLinecap="round" />
                  <line className="te-anim" x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={C.ok} strokeOpacity={0.45} strokeWidth={2} strokeDasharray="6 10" />
                </g>
              );
            })}
            <g filter="url(#te-glow)">
              {steps.map((s, i) => {
                const p = pos(i);
                // Late blocks first, so the red dots sit together.
                const shown = [...s.blocks].sort((a, b) => Number(b.isLate) - Number(a.isLate)).slice(0, MAX_DOTS);
                return pile(shown.length).map((d, k) => {
                  const b = shown[k];
                  const on = block?.taskId === b.taskId;
                  return (
                    <g key={`d-${b.taskId}`} style={{ cursor: 'pointer' }} onClick={() => { setBlock(b); setOpen(null); }}>
                      <circle cx={p.x + d.dx} cy={p.y + d.dy} r={6} fill="transparent" />
                      <circle cx={p.x + d.dx} cy={p.y + d.dy} r={on ? 5 : 3} fill={b.isLate ? C.late : C.ok} stroke={on ? color.hud.text : 'none'} opacity={0.9} />
                    </g>
                  );
                });
              })}
            </g>
            <g className="te-moving" filter="url(#te-glow)">
              {moves.map((m) => (
                <circle key={m.id} r={5} fill={m.late ? C.late : C.ok}>
                  <animateMotion path={m.path} dur={`${MOVE_MS}ms`} repeatCount="1" fill="freeze" />
                </circle>
              ))}
            </g>
            {steps.map((s, i) => {
              const p = pos(i);
              const c = tone(s);
              return (
                <g key={s.key} className="te-node" style={{ transformOrigin: `${p.x}px ${p.y}px` }} onClick={() => { setOpen(open === s.key ? null : s.key); setBlock(null); }}>
                  {s.late > 0 && (
                    <circle className="te-anim" cx={p.x} cy={p.y} r={R} fill="none" stroke={C.late} strokeWidth={2} style={{ animation: 'te-ripple 1.6s ease-out infinite' }} />
                  )}
                  <circle
                    className={s.late > 0 ? 'te-anim' : undefined}
                    cx={p.x} cy={p.y} r={R} fill={c.fill} stroke={c.ring} strokeWidth={open === s.key ? 4 : 2}
                    filter="url(#te-glow)"
                    style={s.late > 0 ? { animation: 'te-beat .8s ease-in-out infinite' } : undefined}
                  />
                  <text x={p.x} y={p.y + 5} textAnchor="middle" fill={c.text} fontSize={14} fontFamily="monospace">{s.count}</text>
                  <text x={p.x} y={p.y + 62} textAnchor="middle" fill={c.text} fontSize={12} fontFamily="monospace">
                    {s.name.length > 16 ? `${s.name.slice(0, 15)}…` : s.name}
                  </text>
                  {s.late > 0 && (
                    <text x={p.x} y={p.y + 78} textAnchor="middle" fill={C.late} fontSize={11} fontFamily="monospace">{t('live.lateShort', { n: s.late })}</text>
                  )}
                </g>
              );
            })}
            <line className="te-anim" x1={0} y1={0} x2={width} y2={0} stroke={C.ok} strokeOpacity={0.12} strokeWidth={2} style={{ animation: 'te-scan 4s linear infinite' }} />
          </svg>
        )}
        {picked && !block && (
          <StageCard step={picked} index={steps.indexOf(picked)} total={steps.length} onBlock={setBlock} />
        )}
        {block && <BlockCard card={block} onClose={() => setBlock(null)} />}
      </div>
    </Stack>
  );
}

const box = (ring: string): React.CSSProperties => ({
  marginTop: 12, border: `1px solid ${ring}`, borderRadius: 8, padding: 14,
  background: color.hud.panel, fontFamily: 'monospace', fontSize: 12, color: C.okText,
});

function Stat({ label, value, color }: { label: string; value: React.ReactNode; color?: string }) {
  return (
    <div style={{ minWidth: 90 }}>
      <div style={{ color: C.idleText, fontSize: 11 }}>{label}</div>
      <div style={{ color: color ?? C.okText, fontSize: 18 }}>{value}</div>
    </div>
  );
}

/** Click on a step: what is sitting there, who holds it, what is late. */
function StageCard({ step, index, total, onBlock }: { step: Step; index: number; total: number; onBlock: (b: BoardCard) => void }) {
  const { t } = useTe();
  const ring = tone(step).ring;
  const byPerson = new Map<string, { n: number; late: number }>();
  step.blocks.forEach((b) => (b.people.length ? b.people : [t('live.nobody')]).forEach((name) => {
    const x = byPerson.get(name) ?? { n: 0, late: 0 };
    x.n++; if (b.isLate) x.late++;
    byPerson.set(name, x);
  }));
  const worst = step.blocks.reduce<BoardCard | null>((w, b) => (b.isLate && (!w || b.lateHours > w.lateHours) ? b : w), null);
  return (
    <div style={box(ring)}>
      <div style={{ color: tone(step).text, fontSize: 15, marginBottom: 10 }}>
        {step.name} <span style={{ color: C.idleText }}>· {t('live.stepOf', { n: index + 1, total })}</span>
      </div>
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 12 }}>
        <Stat label={t('live.statHere')} value={step.count} />
        <Stat label={t('live.statLate')} value={step.late} color={step.late ? C.late : undefined} />
        <Stat label={t('live.statHeld')} value={step.blocked} color={step.blocked ? C.held : undefined} />
        <Stat label={t('live.statWorst')} value={worst?.lateLabel ?? '—'} color={worst ? C.late : C.idleText} />
      </div>
      {byPerson.size > 0 && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ color: C.idleText, marginBottom: 4 }}>{t('live.people')}</div>
          {[...byPerson].sort((a, b) => b[1].n - a[1].n).map(([name, x]) => (
            <div key={name} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '2px 0' }}>
              <span style={{ minWidth: 140 }}>{name}</span>
              <div style={{ flex: 1, height: 6, background: color.hud.bgDeep, borderRadius: 3, overflow: 'hidden', display: 'flex' }}>
                <div style={{ width: `${(x.late / step.count) * 100}%`, background: C.late }} />
                <div style={{ width: `${((x.n - x.late) / step.count) * 100}%`, background: C.ok }} />
              </div>
              <span style={{ minWidth: 70, textAlign: 'right' }}>{x.n}{x.late ? <span style={{ color: C.late }}> · {x.late}</span> : null}</span>
            </div>
          ))}
        </div>
      )}
      {step.blocks.length === 0 ? (
        <div style={{ color: C.idleText }}>{t('live.noItems')}</div>
      ) : (
        <>
          <div style={{ color: C.idleText, marginBottom: 4 }}>{t('live.blocks')}</div>
          {step.blocks.slice(0, 40).map((b) => (
            <div key={b.taskId} onClick={() => onBlock(b)} style={{ display: 'flex', gap: 12, padding: '3px 0', cursor: 'pointer', color: b.isLate ? C.lateText : C.okText }}>
              <span style={{ minWidth: 90, textDecoration: 'underline dotted' }}>{b.blockNumber ?? b.title}</span>
              <span style={{ flex: 1, color: C.idleText }}>{b.people.join(', ')}</span>
              {b.isLate && <span style={{ color: C.late }}>{b.lateLabel}</span>}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

const ROW_MARK: Record<JourneyRow['status'], { mark: string; color: string }> = {
  done: { mark: '●', color: C.ok },
  skipped: { mark: '○', color: C.idleText },
  open: { mark: '◉', color: C.okText },
  blocked: { mark: '◉', color: C.held },
  future: { mark: '○', color: C.idle },
  note: { mark: '·', color: C.idleText },
};

/** Click on a dot: the block's facts and its whole journey through the chain. */
function BlockCard({ card, onClose }: { card: BoardCard; onClose: () => void }) {
  const { t, locale } = useTe();
  const { data: j, isLoading } = useQuery({
    queryKey: ['task-engine-journey', card.instanceId],
    queryFn: () => TaskEngineAdmin.journey(card.instanceId!),
    enabled: !!card.instanceId,
  });
  const day = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  const ring = card.isLate ? C.late : C.ok;
  return (
    <div style={box(ring)}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }}>
        <span style={{ fontSize: 15, color: card.isLate ? C.lateText : C.okText }}>
          {card.blockNumber ?? card.title} <span style={{ color: C.idleText }}>· {card.stepName ?? ''}</span>
        </span>
        <span style={{ display: 'flex', gap: 16 }}>
          {card.instanceId && (
            <Link href={`/dashboard/operations/blocks/${card.instanceId}`} style={{ color: C.ok }}>{t('live.openFull')}</Link>
          )}
          <span onClick={onClose} style={{ cursor: 'pointer', color: C.idleText }}>{t('live.close')}</span>
        </span>
      </div>
      {!card.instanceId ? (
        <div style={{ color: C.idleText }}>{t('live.noJourney')}</div>
      ) : isLoading || !j ? (
        <Loader size="sm" />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', marginBottom: 12 }}>
            <Stat label={t('live.statDone')} value={j.counts.done} />
            <Stat label={t('live.statLate')} value={j.counts.late} color={j.counts.late ? C.late : undefined} />
            <Stat label={t('live.statLeft')} value={j.counts.remaining} />
            <Stat label={t('live.statFinish')} value={j.instance.expectedFinish ? day(j.instance.expectedFinish) : '—'} />
          </div>
          {(j.instance.facts?.length ?? 0) > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              {j.instance.facts!.map((f) => (
                <span key={f.key} style={{ border: `1px solid ${C.pipe}`, borderRadius: 4, padding: '2px 8px' }}>
                  <span style={{ color: C.idleText }}>{f.label}: </span>{f.value}
                </span>
              ))}
            </div>
          )}
          <div style={{ borderLeft: `2px solid ${C.pipe}`, marginLeft: 5, paddingLeft: 14 }}>
            {j.rows.map((r, i) => {
              const m = ROW_MARK[r.status];
              return (
                <div key={i} style={{ position: 'relative', padding: '4px 0', color: r.status === 'future' ? C.idleText : C.okText }}>
                  <span style={{ position: 'absolute', left: -21, color: r.late ? C.late : m.color }}>{m.mark}</span>
                  <span style={{ color: r.late ? C.lateText : undefined }}>{r.stepName}</span>
                  {r.by && <span style={{ color: C.idleText }}> · {r.by}</span>}
                  <span style={{ color: C.idleText }}> · {day(r.at ?? r.expectedAt ?? r.dueAt)}</span>
                  {r.late && r.lateLabel && <span style={{ color: C.late }}> · {r.lateLabel}</span>}
                  {r.note && <div style={{ color: C.idleText, fontSize: 11 }}>{r.note}</div>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
