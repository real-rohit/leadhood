'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Badge, Group, SegmentedControl, Switch, Text, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconArrowForwardUp, IconFocus2, IconMinus, IconPlus } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import {
  COMPASS_REF, Z16, applyFloor, applyRoomMove, compassHit, compassHitText, compassInnerRadius, compassSpan, compassSvg,
  computeResults, floorWalls, fmtFtIn, moveWall, planSizeM, scoreBand, tracedFloor, tracedToRooms,
  type CompassLayer, type Floor, type Results, type Room, type VastuState, type Wall,
} from '../lib';

const FILL: Record<string, string> = {
  good: 'var(--mantine-color-green-1)',
  ok: 'var(--mantine-color-yellow-1)',
  bad: 'var(--mantine-color-red-1)',
  none: 'var(--mantine-color-gray-1)',
};
const EDGE: Record<string, string> = {
  good: 'var(--mantine-color-green-7)',
  ok: 'var(--mantine-color-yellow-8)',
  bad: 'var(--mantine-color-red-7)',
  none: 'var(--mantine-color-gray-6)',
};
const BAND = { good: 'teal', ok: 'yellow', bad: 'red' } as const;
const VW = 1000;
/** Snap a dragged wall onto another wall's line within this many screen px. */
const SNAP_PX = 8;

type Props = {
  state: VastuState;
  results: Results | null;
  planSrc: string | null;
  highlight: { fx: number; fy: number; label: string }[];
  selectedRoom: string | null;
  onRoomTap: (id: string, at: { x: number; y: number }) => void;
  onRoomDrop: (id: string, fx: number, fy: number) => void;
  onDoorDrop: (fx: number, fy: number) => void;
  onPickFloor: (i: number) => void;
  /** A designed floor changed by moving a wall or swapping rooms. */
  onFloorChange: (f: Floor) => void;
  /** Uploaded plan: its rooms changed by moving a wall or swapping rooms on the traced floor. */
  onRoomsChange: (rooms: Room[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Reading of the compass ring under the pointer (side panel). */
  onCompassHover?: (text: string | null) => void;
};

type Drag =
  | { kind: 'room' | 'door' | 'wall'; id: string; fx: number; fy: number; sx: number; sy: number; moved: boolean }
  | { kind: 'pan'; id: ''; fx: number; fy: number; sx: number; sy: number; moved: boolean; cx: number; cy: number };

/**
 * The plan on its own, big, without the map. Designed floors and uploaded plans whose rooms AI boxed are edited
 * the same way: drag a wall (it snaps to inches and to other walls, sizes show live), or click it and nudge it
 * with the arrow keys; drag a room onto another to swap them. The vastu compass sits around the plan at the same
 * angle as on the map. Wheel = zoom, drag the empty space = pan.
 */
export function PlanEditor(props: Props) {
  const { state: s, results: r0, planSrc, highlight, selectedRoom, onRoomTap, onRoomDrop, onDoorDrop, onPickFloor, onFloorChange, onRoomsChange, onUndo, onRedo, canUndo, canRedo, onCompassHover } = props;
  const { t } = useT();
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selWall, setSelWall] = useState<number | null>(null);
  const [hoverWall, setHoverWall] = useState<number | null>(null);
  const [showPhoto, setShowPhoto] = useState(true);
  const [cam, setCam] = useState({ z: 1, x: 0, y: 0 });
  const [box, setBox] = useState({ w: 800, h: 600 });
  const { Wm, Dm } = planSizeM(s);
  const VH = Wm && Dm ? VW * Dm / Wm : VW;
  const W = s.genCtx?.W ?? (s.unit === 'ft' ? s.W ?? 0 : (s.W ?? 0) / 0.3048);
  const D = s.genCtx?.D ?? (s.unit === 'ft' ? s.D ?? 0 : (s.D ?? 0) / 0.3048);
  const hide = (s.compassHide ?? []) as CompassLayer[];

  // The floor being edited: the designed one, else the uploaded plan traced from its AI room boxes.
  const designed = s.generated && s.floorsData ? s.floorsData[s.curFloor || 0] ?? null : null;
  const traced = useMemo(() => (designed || !Wm || !Dm ? null : tracedFloor(s.rooms, Wm, Dm, s.door)), [designed, s.rooms, s.door, Wm, Dm]);
  const baseFloor = designed ?? traced;
  const walls = useMemo(() => (baseFloor ? floorWalls(baseFloor) : []), [baseFloor]);

  // Keep the svg's pixel size, to size grab areas and snapping in screen px.
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth || 800, h: el.clientHeight || 600 }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---------- view: plan + compass, zoom / pan ----------
  const cx = VW / 2, cy = VH / 2;
  const compassOn = s.chakra === 'compass';
  const r0c = compassInnerRadius(VW, VH), kc = r0c / COMPASS_REF;
  const reach = compassOn ? r0c + (compassSpan(hide) + 45) * kc : Math.max(VW, VH) / 2 + 90;
  const base = { x: cx - reach, y: cy - reach, w: reach * 2, h: reach * 2 };
  const vb = { w: base.w / cam.z, h: base.h / cam.z };
  const vbx = base.x + (base.w - vb.w) / 2 + cam.x, vby = base.y + (base.h - vb.h) / 2 + cam.y;
  /** Plan units per screen px (viewBox "meet"). */
  const upp = Math.max(vb.w / box.w, vb.h / box.h);

  const toSvg = (e: { clientX: number; clientY: number }) => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const toFrac = (e: { clientX: number; clientY: number }) => { const p = toSvg(e); return { fx: p.x / VW, fy: p.y / VH }; };

  // Snap a wall position: to whole inches, then onto another wall's line when close.
  const snapWall = (wall: Wall, pos: number) => {
    const size = wall.orient === 'v' ? W : D;
    let p = size ? Math.round(pos * size * 12) / (size * 12) : pos;
    const unit = wall.orient === 'v' ? VW : VH;
    const lines = walls.filter(w => w !== wall && w.orient === wall.orient).map(w => w.pos);
    if (baseFloor) lines.push(...(wall.orient === 'v' ? [baseFloor.B.x, baseFloor.B.x + baseFloor.B.w] : [baseFloor.B.y, baseFloor.B.y + baseFloor.B.h]));
    const near = lines.find(l => Math.abs(l - p) * unit < SNAP_PX * upp);
    if (near != null) p = near;
    return p;
  };

  // ---------- live preview while dragging ----------
  const preview = useMemo(() => {
    if (!drag?.moved || drag.kind === 'pan' || !baseFloor || !W || !D) return null;
    let f: Floor | null = null, label = '';
    if (drag.kind === 'wall') {
      const wall = walls[+drag.id];
      if (!wall) return null;
      f = moveWall(baseFloor, wall, snapWall(wall, wall.orient === 'v' ? drag.fx : drag.fy), W, D).floor;
    } else if (drag.kind === 'room') {
      const idx = baseFloor.rooms.findIndex(m => m.id === drag.id);
      const at = { fx: drag.fx, fy: drag.fy };
      const inR = (q: { x: number; y: number; w: number; h: number }) => at.fx >= q.x && at.fx <= q.x + q.w && at.fy >= q.y && at.fy <= q.y + q.h;
      const ti = baseFloor.rects.findIndex((q, i) => i !== idx && inR(q));
      const o = ti < 0 ? baseFloor.open.findIndex(q => inR(q) && !q.centre) : -1;
      if (idx < 0 || (ti < 0 && o < 0)) return null;
      try { f = applyRoomMove(baseFloor, idx, ti >= 0 ? { kind: 'swap', target: ti } : { kind: 'move', target: o }); } catch { return null; }
      label = ti >= 0 ? t('webVastu.ed.previewSwap', { other: baseFloor.rects[ti].name }) : t('webVastu.ed.previewMove');
    } else return null;
    return { floor: f, results: resultsWith(f), label };
    // t is stable per language; snapWall / resultsWith read the same inputs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, baseFloor, walls, s, W, D, upp]);

  /** Results with an edited floor in place (designed floors, or the uploaded plan's rooms). */
  function resultsWith(f: Floor): Results | null {
    if (designed) {
      const floorsData = [...(s.floorsData || [])];
      floorsData[s.curFloor || 0] = f;
      return computeResults({ ...s, floorsData, ...(applyFloor({ floorsData }, s.curFloor || 0) ?? {}) });
    }
    return computeResults({ ...s, rooms: tracedToRooms(s.rooms, f) });
  }
  const commit = (f: Floor) => (designed ? onFloorChange(f) : onRoomsChange(tracedToRooms(s.rooms, f)));

  // Arrow keys nudge the selected wall: 1 inch, Shift = 6 inches.
  useEffect(() => {
    if (selWall == null || !baseFloor) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
      if (e.key === 'Escape') { setSelWall(null); return; }
      const wall = walls[selWall];
      if (!wall) return;
      const dir = wall.orient === 'v' ? (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) : (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0);
      if (!dir) return;
      e.preventDefault();
      const size = wall.orient === 'v' ? W : D;
      if (!size) return;
      commit(moveWall(baseFloor, wall, wall.pos + dir * (e.shiftKey ? 6 : 1) / 12 / size, W, D).floor);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selWall, walls, baseFloor, W, D]);
  // A different floor (undo, another storey) may not have that wall any more.
  useEffect(() => { setSelWall(null); }, [s.curFloor, designed?.rects.length, traced?.rects.length]);

  // ---------- pointer ----------
  const start = (kind: 'room' | 'door' | 'wall', id: string) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    svg.current?.setPointerCapture(e.pointerId);
    onCompassHover?.(null);
    if (kind === 'wall') setSelWall(+id);
    setDrag({ kind, id, ...toFrac(e), sx: e.clientX, sy: e.clientY, moved: false });
  };
  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    svg.current?.setPointerCapture(e.pointerId);
    setDrag({ kind: 'pan', id: '', fx: 0, fy: 0, sx: e.clientX, sy: e.clientY, moved: false, cx: cam.x, cy: cam.y });
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) { hoverCompass(e); return; }
    const moved = drag.moved || Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4;
    if (drag.kind === 'pan') {
      setDrag({ ...drag, moved });
      setCam(c => ({ ...c, x: drag.cx - (e.clientX - drag.sx) * upp, y: drag.cy - (e.clientY - drag.sy) * upp }));
      return;
    }
    setDrag({ ...drag, ...toFrac(e), moved });
  };
  const end = (e: React.PointerEvent) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === 'pan') { if (!d.moved) setSelWall(null); return; }
    if (!d.moved) { if (d.kind === 'room') onRoomTap(d.id, { x: e.clientX, y: e.clientY }); return; }
    if (d.kind === 'wall' || (d.kind === 'room' && baseFloor)) { if (preview?.floor) commit(preview.floor); return; }
    const fx = Math.min(1.02, Math.max(-0.02, d.fx)), fy = Math.min(1.02, Math.max(-0.02, d.fy));
    if (d.kind === 'door') onDoorDrop(fx, fy); else onRoomDrop(d.id, fx, fy);
  };
  const onWheel = (e: React.WheelEvent) => {
    const p = toSvg(e), z = Math.min(8, Math.max(0.6, cam.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    if (z === cam.z) return;
    // Zoom around the pointer: the point under it stays put.
    const nw = base.w / z, nh = base.h / z, fx = (p.x - vbx) / vb.w, fy = (p.y - vby) / vb.h;
    const nx = p.x - fx * nw, ny = p.y - fy * nh;
    setCam({ z, x: nx - (base.x + (base.w - nw) / 2), y: ny - (base.y + (base.h - nh) / 2) });
  };
  const zoomBy = (k: number) => setCam(c => ({ ...c, z: Math.min(8, Math.max(0.6, c.z * k)) }));

  // Compass reading under the pointer (the compass is turned by -rot around the plan centre).
  const hoverCompass = (e: React.PointerEvent) => {
    if (!onCompassHover || !compassOn) return;
    const p = toSvg(e), a = s.rot * Math.PI / 180, dx = p.x - cx, dy = p.y - cy;
    const x = cx + dx * Math.cos(a) - dy * Math.sin(a), y = cy + dx * Math.sin(a) + dy * Math.cos(a);
    const hit = compassHit(x, y, { cx, cy, r0: r0c, k: kc }, s.decl, hide);
    onCompassHover(hit && hit.ring !== 'inside' ? compassHitText(hit) : null);
  };

  const face = r0?.face ?? null, doorB = r0?.door?.b ?? null;
  const compassMarkup = useMemo(
    () => (compassOn ? compassSvg(0, 0, COMPASS_REF, { face, door: doorB, decl: s.decl, hide }) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `hide` is derived from s.compassHide
    [compassOn, face, doorB, s.decl, s.compassHide],
  );

  if (!Wm || !Dm || (!baseFloor && !planSrc)) {
    return <div className="vastu-plan-empty"><Text c="dimmed">{t('webVastu.ed.planEmpty')}</Text></div>;
  }

  const floor = preview?.floor ?? baseFloor;
  const r = preview?.results ?? r0;
  const verdict = new Map((r?.rooms ?? []).map(rm => [rm.id, rm]));
  const screenAngle = (b: number) => b + (+s.decl || 0) - s.rot;
  const X = (fx: number) => fx * VW, Y = (fy: number) => fy * VH;
  const fs = Math.max(14, Math.min(26, VW / 34));
  const band = r?.score != null ? scoreBand(r.score) : null;
  const toEdge = (deg: number, pad: number) => {
    const a = deg * Math.PI / 180, dx = Math.sin(a), dy = -Math.cos(a);
    const k = Math.min(Math.abs(dx) > 1e-6 ? (VW / 2 + pad) / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? (VH / 2 + pad) / Math.abs(dy) : Infinity);
    return { x: cx + k * dx, y: cy + k * dy };
  };
  const selectedRect = floor && selectedRoom ? floor.rects[floor.rooms.findIndex(m => m.id === selectedRoom)] ?? null : null;
  const onSel = (w: Wall) => !!selectedRect && (w.orient === 'v'
    ? (Math.abs(w.pos - selectedRect.x) < 1e-6 || Math.abs(w.pos - selectedRect.x - selectedRect.w) < 1e-6) && w.from < selectedRect.y + selectedRect.h - 1e-6 && w.to > selectedRect.y + 1e-6
    : (Math.abs(w.pos - selectedRect.y) < 1e-6 || Math.abs(w.pos - selectedRect.y - selectedRect.h) < 1e-6) && w.from < selectedRect.x + selectedRect.w - 1e-6 && w.to > selectedRect.x + 1e-6);
  const dragWall = drag?.kind === 'wall' ? +drag.id : null;
  const grip = 9 * upp, hit = 16 * upp;

  return (
    <div className="vastu-plan">
      <Group className="vastu-plan-bar" justify="space-between" wrap="nowrap">
        <Group gap={8} wrap="nowrap">
          {r && <Text fw={700}>{r.face.toFixed(1)}° {r.z16}</Text>}
          {r?.score != null && band && <Badge color={BAND[band]}>{t('webVastu.ed.score')} {r.score}/100</Badge>}
          {designed && s.floorsData && s.floorsData.length > 1 && (
            <SegmentedControl size="xs" value={String(s.curFloor || 0)} onChange={v => onPickFloor(+v)} data={s.floorsData.map((f, i) => ({ value: String(i), label: f.name }))} />
          )}
        </Group>
        <Group gap={6} wrap="nowrap">
          {traced && planSrc && <Switch size="xs" checked={showPhoto} onChange={e => setShowPhoto(e.currentTarget.checked)} label={t('webVastu.ed.showPhoto')} />}
          <Tooltip label={t('webVastu.ed.undoHint')}><ActionIcon variant="default" disabled={!canUndo} onClick={onUndo} aria-label={t('webVastu.ed.undo')}><IconArrowBackUp size={16} /></ActionIcon></Tooltip>
          <Tooltip label={t('webVastu.ed.redoHint')}><ActionIcon variant="default" disabled={!canRedo} onClick={onRedo} aria-label={t('webVastu.ed.redo')}><IconArrowForwardUp size={16} /></ActionIcon></Tooltip>
          <ActionIcon variant="default" onClick={() => zoomBy(1 / 1.3)} aria-label={t('webVastu.ed.zoomOut')}><IconMinus size={16} /></ActionIcon>
          <ActionIcon variant="default" onClick={() => zoomBy(1.3)} aria-label={t('webVastu.ed.zoomIn')}><IconPlus size={16} /></ActionIcon>
          <Tooltip label={t('webVastu.ed.zoomFit')}><ActionIcon variant="default" onClick={() => setCam({ z: 1, x: 0, y: 0 })} aria-label={t('webVastu.ed.zoomFit')}><IconFocus2 size={16} /></ActionIcon></Tooltip>
        </Group>
      </Group>

      <svg ref={svg} className={`vastu-plan-svg${drag?.kind === 'pan' && drag.moved ? ' panning' : ''}`} viewBox={`${vbx} ${vby} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid meet"
        onPointerDown={startPan} onPointerMove={move} onPointerUp={end} onPointerCancel={() => setDrag(null)} onPointerLeave={() => !drag && onCompassHover?.(null)} onWheel={onWheel}>
        {/* compass first, so the plan sits on top of its middle */}
        {compassOn && <g transform={`rotate(${-s.rot} ${cx} ${cy}) translate(${cx} ${cy}) scale(${kc})`} dangerouslySetInnerHTML={{ __html: compassMarkup }} pointerEvents="none" />}
        {!compassOn && s.chakra !== 'off' && (
          <g pointerEvents="none" opacity={0.85}>
            {Z16.map((z, i) => {
              const edge = toEdge(screenAngle(i * 22.5 + 11.25), 0), lbl = toEdge(screenAngle(i * 22.5), 26);
              return (
                <g key={z}>
                  <line x1={cx} y1={cy} x2={edge.x} y2={edge.y} stroke="var(--mantine-color-blue-5)" strokeWidth={1.5} strokeDasharray="4 6" />
                  <text x={lbl.x} y={lbl.y} textAnchor="middle" dominantBaseline="central" fontSize={fs * 0.8} fontWeight={700} fill={z === 'N' ? 'var(--mantine-color-red-7)' : 'var(--mantine-color-blue-8)'}>{z}</text>
                </g>
              );
            })}
          </g>
        )}

        <rect x={0} y={0} width={VW} height={VH} fill="var(--color-bg-card)" stroke="var(--mantine-color-gray-5)" strokeDasharray="10 6" strokeWidth={2} />
        {planSrc && (!floor || (traced && showPhoto)) && (
          <svg x={0} y={0} width={VW} height={VH} preserveAspectRatio="none" opacity={floor ? 0.45 : 1} pointerEvents="none"
            viewBox={`${s.crop.x * (s.img?.w ?? 1)} ${s.crop.y * (s.img?.h ?? 1)} ${s.crop.w * (s.img?.w ?? 1)} ${s.crop.h * (s.img?.h ?? 1)}`}>
            <image href={planSrc} width={s.img?.w ?? 1} height={s.img?.h ?? 1} />
          </svg>
        )}

        {floor && (
          <>
            {designed && <rect x={X(floor.B.x)} y={Y(floor.B.y)} width={X(floor.B.w)} height={Y(floor.B.h)} fill="var(--mantine-color-white)" />}
            {floor.open.map((o, i) => (
              <rect key={`o${i}`} x={X(o.x)} y={Y(o.y)} width={X(o.w)} height={Y(o.h)} fill={o.centre ? 'var(--mantine-color-orange-0)' : 'var(--mantine-color-gray-0)'} stroke="var(--mantine-color-gray-4)" strokeDasharray="6 5" />
            ))}
            {floor.rects.map((rc, i) => {
              const marker = floor.rooms[i], v = marker ? verdict.get(marker.id) : undefined, fx = v?.fx ?? 'none';
              const dragging = drag?.kind === 'room' && drag.id === marker?.id && drag.moved;
              const sel = selectedRoom === marker?.id;
              const small = X(rc.w) < 130 || Y(rc.h) < 90, f2 = small ? fs * 0.75 : fs;
              return (
                <g key={`r${i}`} className="vastu-plan-room" opacity={dragging ? 0.45 : 1} onPointerDown={marker ? start('room', marker.id) : undefined}>
                  <rect x={X(rc.x)} y={Y(rc.y)} width={X(rc.w)} height={Y(rc.h)} fill={FILL[fx]} fillOpacity={traced && showPhoto ? 0.55 : 1}
                    stroke={sel ? 'var(--mantine-color-orange-6)' : 'var(--mantine-color-dark-6)'} strokeWidth={sel ? 6 : 3} />
                  <rect x={X(rc.x) + 4} y={Y(rc.y) + 4} width={8} height={Math.max(0, Y(rc.h) - 8)} fill={EDGE[fx]} />
                  <text x={X(rc.x + rc.w / 2)} y={Y(rc.y + rc.h / 2) - f2 * 0.4} textAnchor="middle" fontSize={f2} fontWeight={700} className="vastu-plan-lbl">{rc.name}</text>
                  <text x={X(rc.x + rc.w / 2)} y={Y(rc.y + rc.h / 2) + f2 * 0.8} textAnchor="middle" fontSize={f2 * 0.75} className="vastu-plan-lbl">
                    {fmtFtIn(rc.w * W)} × {fmtFtIn(rc.h * D)}{v ? ` · ${v.z}` : ''}
                  </text>
                  {v && <title>{`${v.label} · ${v.z} · ${v.verdict}\n${v.reason}`}</title>}
                </g>
              );
            })}
            <rect x={X(floor.B.x)} y={Y(floor.B.y)} width={X(floor.B.w)} height={Y(floor.B.h)} fill="none" stroke="var(--mantine-color-dark-9)" strokeWidth={7} pointerEvents="none" />
            <rect x={X(floor.B.x + floor.B.w / 3)} y={Y(floor.B.y + floor.B.h / 3)} width={X(floor.B.w / 3)} height={Y(floor.B.h / 3)} fill="none" stroke="var(--mantine-color-orange-7)" strokeDasharray="8 6" strokeWidth={2} pointerEvents="none" />
            {designed && (
              <>
                <rect x={-60} y={VH + 40} width={VW + 120} height={50} fill="var(--mantine-color-gray-3)" />
                <text x={VW / 2} y={VH + 72} textAnchor="middle" fontSize={fs} fontWeight={700} fill="var(--mantine-color-dark-5)">{t('webVastu.ed.road')}</text>
              </>
            )}
          </>
        )}

        {/* uploaded plans without room boxes: room markers */}
        {!floor && (r?.rooms ?? []).map(rm => {
          const live = drag?.kind === 'room' && drag.id === rm.id ? { fx: drag.fx, fy: drag.fy } : rm.pos;
          return (
            <g key={rm.id} className="vastu-plan-room" onPointerDown={start('room', rm.id)}>
              {selectedRoom === rm.id && <circle cx={X(live.fx)} cy={Y(live.fy)} r={26} fill="none" stroke="var(--mantine-color-orange-6)" strokeWidth={4} />}
              <circle cx={X(live.fx)} cy={Y(live.fy)} r={15} fill={EDGE[rm.fx ?? 'none']} stroke="var(--mantine-color-white)" strokeWidth={4} />
              <text x={X(live.fx)} y={Y(live.fy) + 38} textAnchor="middle" fontSize={fs * 0.8} fontWeight={700} className="vastu-plan-lbl">{rm.label}</text>
              <title>{`${rm.label} · ${rm.z} · ${rm.verdict}\n${rm.reason}`}</title>
            </g>
          );
        })}

        {/* walls you can move: a grip in the middle, a wide invisible grab line, live sizes while dragging */}
        {floor && !(drag && drag.kind === 'room') && walls.map((w, i) => {
          const pos = dragWall === i && preview ? snapWall(w, w.orient === 'v' ? drag!.fx : drag!.fy) : w.pos;
          const active = dragWall === i || selWall === i, lit = active || hoverWall === i || onSel(w);
          const [x1, y1, x2, y2] = w.orient === 'v' ? [X(pos), Y(w.from), X(pos), Y(w.to)] : [X(w.from), Y(pos), X(w.to), Y(pos)];
          const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
          return (
            <g key={`w${i}`} className={`vastu-plan-wall ${w.orient}`} onPointerDown={start('wall', String(i))}
              onPointerEnter={() => setHoverWall(i)} onPointerLeave={() => setHoverWall(h => (h === i ? null : h))}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={hit * 2} />
              {lit && <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={active ? 'var(--mantine-color-orange-6)' : 'var(--mantine-color-blue-5)'} strokeWidth={5 * upp} strokeLinecap="round" />}
              <g transform={`translate(${mx} ${my}) rotate(${w.orient === 'v' ? 0 : 90})`} opacity={lit ? 1 : 0.75}>
                <rect x={-grip} y={-grip * 1.6} width={grip * 2} height={grip * 3.2} rx={grip} fill={active ? 'var(--mantine-color-orange-6)' : 'var(--mantine-color-white)'} stroke="var(--mantine-color-dark-6)" strokeWidth={1.5 * upp} />
                <path d={`M${-grip * 0.45} ${-grip * 0.6}L${-grip * 0.45} ${grip * 0.6}M${grip * 0.45} ${-grip * 0.6}L${grip * 0.45} ${grip * 0.6}`} stroke={active ? 'var(--mantine-color-white)' : 'var(--mantine-color-dark-6)'} strokeWidth={1.5 * upp} />
              </g>
              <title>{t('webVastu.ed.wallHint')}</title>
            </g>
          );
        })}

        {/* sizes of the rooms on both sides of the wall being moved */}
        {preview && drag?.kind === 'wall' && (() => {
          const w = walls[+drag.id], f = preview.floor;
          if (!w || !f) return null;
          const tags = [...w.before, ...w.after].filter(m => m.kind === 'rect').map(m => {
            const rc = f.rects[m.i];
            return { x: X(rc.x + rc.w / 2), y: Y(rc.y + rc.h / 2), text: w.orient === 'v' ? fmtFtIn(rc.w * W) : fmtFtIn(rc.h * D) };
          });
          return (
            <g pointerEvents="none">
              {tags.map((tg, i) => (
                <g key={i} transform={`translate(${tg.x} ${tg.y + fs * 2.2})`}>
                  <rect x={-fs * 2.4} y={-fs * 0.85} width={fs * 4.8} height={fs * 1.7} rx={fs * 0.4} fill="var(--mantine-color-orange-6)" />
                  <text textAnchor="middle" dominantBaseline="central" fontSize={fs * 0.95} fontWeight={800} fill="var(--mantine-color-white)">{tg.text}</text>
                </g>
              ))}
            </g>
          );
        })()}

        {/* main-door guide: good / neutral / avoid padas along the front wall */}
        {r && s.showDoorGuide !== false && (() => {
          const n = ({ top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] } as const)[r.side];
          return (
            <g pointerEvents="none">
              {r.front.map((sg, i) => (
                <line key={`fg${i}`} x1={X(sg.p0[0]) + n[0] * 16} y1={Y(sg.p0[1]) + n[1] * 16} x2={X(sg.p1[0]) + n[0] * 16} y2={Y(sg.p1[1]) + n[1] * 16}
                  stroke={EDGE[sg.fx]} strokeWidth={12} />
              ))}
            </g>
          );
        })()}

        {preview && drag && drag.kind !== 'pan' && r && (
          <g transform={`translate(${X(drag.fx)} ${Y(drag.fy)}) scale(${Math.max(1, upp)})`} pointerEvents="none">
            <rect x={14} y={-46} rx={8} width={Math.max(220, ((preview.label || t('webVastu.ed.previewWall')).length + 12) * fs * 0.55)} height={fs * 2.6} fill="var(--color-bg-tooltip)" opacity={0.95} />
            <text x={24} y={-46 + fs * 1.05} fontSize={fs * 0.8} fontWeight={700} fill="var(--mantine-color-white)">{preview.label || t('webVastu.ed.previewWall')}</text>
            <text x={24} y={-46 + fs * 2.1} fontSize={fs * 0.8} fill="var(--mantine-color-white)">
              {t('webVastu.ed.score')} {r.score ?? '–'}{r0?.score != null && r.score != null ? ` (${r.score - r0.score >= 0 ? '+' : ''}${r.score - r0.score})` : ''}
            </text>
          </g>
        )}

        {highlight.map((h, i) => (
          <g key={`h${i}`} transform={`translate(${X(h.fx)} ${Y(h.fy)})`} pointerEvents="none">
            <circle r={34} fill="var(--mantine-color-green-5)" fillOpacity={0.3} stroke="var(--mantine-color-green-7)" strokeWidth={4} className="vastu-pulse" />
            <text y={-44} textAnchor="middle" fontSize={fs * 0.8} fontWeight={700} fill="var(--mantine-color-green-9)">{h.label}</text>
          </g>
        ))}

        {s.door && (() => {
          const p = drag?.kind === 'door' ? { fx: drag.fx, fy: drag.fy } : s.door;
          return (
            <g className="vastu-plan-room" onPointerDown={start('door', 'door')}>
              <circle cx={X(p.fx)} cy={Y(p.fy)} r={17} fill="var(--mantine-color-orange-6)" stroke="var(--mantine-color-white)" strokeWidth={4} />
              <text x={X(p.fx)} y={Y(p.fy) + 40} textAnchor="middle" fontSize={fs * 0.75} fontWeight={700} fill="var(--mantine-color-orange-8)">{t('webVastu.ed.mainDoor')}</text>
              {r?.door && <title>{`${r.door.b.toFixed(1)}° · ${r.door.pada.code} ${r.door.pada.name} — ${r.door.pada.note}`}</title>}
            </g>
          );
        })()}

        {!compassOn && (
          <g transform={`translate(${VW + 20} -20) rotate(${screenAngle(0)})`} pointerEvents="none">
            <path d="M0 -30 L-12 12 L0 4 L12 12 Z" fill="var(--mantine-color-red-7)" />
            <text y={-38} textAnchor="middle" fontSize={fs * 0.8} fontWeight={800}>N</text>
          </g>
        )}
      </svg>
      <Text className="vastu-plan-hint" size="xs" c="dimmed">
        {floor ? t('webVastu.ed.planHintWalls') : t('webVastu.ed.planHintUploaded')}
      </Text>
    </div>
  );
}
