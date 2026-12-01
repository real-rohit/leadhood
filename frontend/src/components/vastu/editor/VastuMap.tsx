'use client';

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  COMPASS_REF,
  OB_ATTR,
  chakraSvg,
  compassHit,
  compassHitText,
  compassInnerRadius,
  compassSvg,
  fitZoom,
  planSizeM,
  proj,
  type CompassGeom,
  type CompassLayer,
  type LatLng,
  type Results,
  type Side,
  type VastuState,
} from '../lib';

const C = {
  good: 'var(--mantine-color-green-6)',
  ok: 'var(--mantine-color-yellow-6)',
  bad: 'var(--mantine-color-red-6)',
  info: 'var(--mantine-color-blue-5)',
  front: 'var(--mantine-color-orange-6)',
  plot: 'var(--mantine-color-yellow-4)',
  white: 'var(--mantine-color-white)',
  black: 'var(--mantine-color-black)',
  pinSearch: 'var(--mantine-color-blue-6)',
  pinHouse: 'var(--mantine-color-red-6)',
};
const FX_COLOR: Record<string, string> = { good: C.good, ok: C.ok, bad: C.bad };
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

export type MapHandle = {
  fitHouse: () => void;
  setView: (ll: LatLng, zoom?: number) => void;
  center: () => LatLng | null;
};

type Props = {
  state: VastuState;
  results: Results | null;
  planSrc: string | null;
  mapsKey: string | null;
  /** 'plot' while tapping plot corners. */
  mode: 'plot' | null;
  plotDraft: LatLng[];
  onMapTap: (ll: LatLng) => void;
  onCornerDrop: (i: number, ll: LatLng) => void;
  onWallTap: (side: Side) => void;
  /** Tap on a room: open it in the plan editor (the map only shows rooms). */
  onRoomOpen: (id: string) => void;
  onViewChange: (v: { lat: number; lng: number; z: number }) => void;
  /** What the pointer is over on the compass (shown in the side panel, not over the map); null = nothing. */
  onCompassHover?: (text: string | null) => void;
};

type Drag = { kind: 'corner'; id: string; x: number; y: number; moved: boolean; sx: number; sy: number };

/**
 * Leaflet satellite map for placing the house: plot corners, the plan outline, the compass and the walls to pick
 * the front. Rooms are edited in the plan editor, not here.
 */
export const VastuMap = forwardRef<MapHandle, Props>(function VastuMap(props, ref) {
  const { state: s, results: r, planSrc, mapsKey, mode, plotDraft } = props;
  const host = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const [tick, setTick] = useState(0);
  const [drag, setDrag] = useState<Drag | null>(null);
  const cb = useRef(props);
  cb.current = props;
  const tip = useRef<string | null>(null);
  const setTip = (text: string | null) => { if (tip.current !== text) { tip.current = text; cb.current.onCompassHover?.(text); } };
  const hide = (s.compassHide ?? []) as CompassLayer[];

  // ---------- map ----------
  useEffect(() => {
    if (!host.current || mapRef.current) return;
    const v = s.view || { lat: 22.5, lng: 79, z: 5 };
    const map = L.map(host.current, { zoomSnap: 0.25, zoomDelta: 0.5, zoomAnimation: false, maxZoom: 23, attributionControl: true }).setView([v.lat, v.lng], v.z);
    mapRef.current = map;
    const esri = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxNativeZoom: 19, maxZoom: 23, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    });
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 23, attribution: '© OpenStreetMap contributors' });
    const bases: Record<string, L.TileLayer> = {};
    let cancelled = false;
    const done = (google: L.TileLayer | null) => {
      if (cancelled) return;
      if (google) bases['Google satellite'] = google;
      bases['Esri satellite'] = esri;
      bases['Street map'] = osm;
      (google || esri).addTo(map);
      L.control.layers(bases, {}, { position: 'topright' }).addTo(map);
    };
    // Google Map Tiles needs a session; on any failure the free Esri imagery is used.
    if (mapsKey) {
      fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(mapsKey)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mapType: 'satellite', language: 'en-US', region: 'IN' }),
      })
        .then(x => x.json())
        .then((j: { session?: string }) => {
          if (!j.session) return done(null);
          const g = L.tileLayer(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${j.session}&key=${encodeURIComponent(mapsKey)}`, { maxNativeZoom: 20, maxZoom: 23 });
          let credit = '';
          const refreshCredit = () => {
            const b = map.getBounds();
            fetch(`https://tile.googleapis.com/tile/v1/viewport?session=${j.session}&key=${encodeURIComponent(mapsKey)}&zoom=${Math.min(20, Math.round(map.getZoom()))}&north=${b.getNorth()}&south=${b.getSouth()}&east=${b.getEast()}&west=${b.getWest()}`)
              .then(x => x.json())
              .then((vp: { copyright?: string }) => {
                const next = `Google · ${vp.copyright || 'Imagery © Google'}`;
                if (credit) map.attributionControl.removeAttribution(credit);
                map.attributionControl.addAttribution(next);
                credit = next;
              })
              .catch(() => {});
          };
          map.on('moveend', refreshCredit);
          refreshCredit();
          done(g);
        })
        .catch(() => done(null));
    } else done(null);

    const redraw = () => setTick(t => t + 1);
    map.on('move zoom resize viewreset', redraw);
    // The overlay reads the map on render: draw once now that it exists.
    redraw();
    map.on('moveend', () => { const c = map.getCenter(); cb.current.onViewChange({ lat: c.lat, lng: c.lng, z: map.getZoom() }); });
    map.on('click', e => cb.current.onMapTap({ lat: e.latlng.lat, lng: e.latlng.lng }));
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(host.current);
    return () => { cancelled = true; ro.disconnect(); map.remove(); mapRef.current = null; };
    // The map is made once; later state changes only redraw the overlay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map && s.raw?.fp) map.attributionControl.addAttribution(OB_ATTR);
  }, [s.raw?.fp]);

  // ---------- geometry ----------
  const map = mapRef.current;
  const toPt = (ll: LatLng) => { const p = map!.latLngToContainerPoint([ll.lat, ll.lng]); return { x: p.x, y: p.y }; };
  const toLL = (x: number, y: number): LatLng => { const l = map!.containerPointToLatLng([x, y]); return { lat: l.lat, lng: l.lng }; };
  const { Wm, Dm } = planSizeM(s);
  const geom = useMemo(() => {
    if (!map || !s.center || !Wm || !Dm) return null;
    const c = map.latLngToContainerPoint([s.center.lat, s.center.lng]);
    const e = map.latLngToContainerPoint([s.center.lat, s.center.lng + 10 / (111320 * Math.cos(s.center.lat * Math.PI / 180))]);
    return { cx: c.x, cy: c.y, s: Math.hypot(e.x - c.x, e.y - c.y) / 10, th: s.rot * Math.PI / 180 };
    // `tick` re-runs this on every pan / zoom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, s.center, s.rot, Wm, Dm, tick]);

  const l2s = (u: number, v: number) => {
    const g = geom!, c = Math.cos(g.th), n = Math.sin(g.th);
    return { x: g.cx + g.s * (u * c - v * n), y: g.cy + g.s * (u * n + v * c) };
  };
  const atFrac = (fx: number, fy: number) => l2s((fx - 0.5) * Wm, (fy - 0.5) * Dm);

  useImperativeHandle(ref, () => ({
    fitHouse: () => {
      const m = mapRef.current;
      if (!m || !geom || !s.center) return;
      const sz = m.getSize();
      m.setView([s.center.lat, s.center.lng], fitZoom(m.getZoom(), { x: sz.x, y: sz.y }, geom.s, Wm, Dm, s.chakra, (cb.current.state.compassHide ?? []) as CompassLayer[]));
    },
    setView: (ll, zoom) => { const m = mapRef.current; if (m) m.setView([ll.lat, ll.lng], zoom ?? Math.max(m.getZoom(), 20)); },
    center: () => { const m = mapRef.current; if (!m) return null; const c = m.getCenter(); return { lat: c.lat, lng: c.lng }; },
  }), [geom, s.center, s.chakra, Wm, Dm]);

  // The compass is drawn once per facing / door / declination and only moved and scaled with the plan.
  const face = r?.face ?? null, doorB = r?.door?.b ?? null;
  const compassMarkup = useMemo(
    () => (s.chakra === 'compass' ? compassSvg(0, 0, COMPASS_REF, { face, door: doorB, decl: s.decl, hide }) : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `hide` is derived from s.compassHide
    [s.chakra, face, doorB, s.decl, s.compassHide],
  );

  // ---------- pointer: drag dots and corners, tap vs drag ----------
  useEffect(() => {
    if (!drag) return;
    const rect = host.current!.getBoundingClientRect();
    const move = (e: PointerEvent) => {
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      setDrag(d => (d ? { ...d, x, y, moved: d.moved || Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4 } : d));
    };
    const up = (e: PointerEvent) => {
      const d = drag;
      setDrag(null);
      if (!d) return;
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const moved = d.moved || Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4;
      if (moved) cb.current.onCornerDrop(+d.id, toLL(x, y));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.id, drag?.kind]);

  const startDrag = (kind: Drag['kind'], id: string) => (e: React.PointerEvent) => {
    if (mode) return;
    e.preventDefault(); e.stopPropagation();
    const rect = host.current!.getBoundingClientRect();
    setTip(null);
    setDrag({ kind, id, x: e.clientX - rect.left, y: e.clientY - rect.top, moved: false, sx: e.clientX, sy: e.clientY });
  };

  // Hover help over the compass rings (rooms and walls carry their own titles).
  const onHover = (e: React.MouseEvent) => {
    if (drag || !geom || s.chakra !== 'compass') { setTip(null); return; }
    const rect = host.current!.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
    const cg: CompassGeom = { cx: geom.cx, cy: geom.cy, r0: compassInnerRadius(Wm * geom.s, Dm * geom.s), k: compassInnerRadius(Wm * geom.s, Dm * geom.s) / COMPASS_REF };
    const hit = compassHit(x, y, cg, s.decl, hide);
    setTip(hit ? compassHitText(hit) : null);
  };

  // ---------- overlay ----------
  const parts: React.ReactNode[] = [];
  if (map) {
    const pin = (ll: LatLng | null, color: string, key: string) => {
      if (!ll) return;
      const p = toPt(ll);
      parts.push(<g key={key} transform={`translate(${p.x} ${p.y})`}><path d="M0 0C-4-10-13-15-13-24a13 13 0 1 1 26 0C13-15 4-10 0 0Z" fill={color} stroke={C.white} strokeWidth={2.5} /><circle cy={-24} r={5} fill={C.white} /></g>);
    };
    if (s.raw?.fp) parts.push(<polygon key="fp" points={s.raw.fp.g.map(ll => { const p = toPt(ll); return `${p.x},${p.y}`; }).join(' ')} fill="none" stroke={C.info} strokeWidth={2} strokeDasharray="6 4" />);
    if (s.raw?.road?.seg) parts.push(<polyline key="road" points={s.raw.road.seg.map(ll => { const p = toPt(ll); return `${p.x},${p.y}`; }).join(' ')} fill="none" stroke={C.plot} strokeWidth={5} strokeLinecap="round" opacity={0.85} />);
    if (!s.pin) pin(s.searchPin, C.pinSearch, 'spin');
    pin(s.pin, C.pinHouse, 'pin');

    // plot corners: drafting or finished (finished corners are draggable)
    const drafting = mode === 'plot', plot = drafting ? plotDraft : s.plotPts || [];
    if (plot.length) {
      const closed = !drafting && plot.length >= 3;
      const pts = plot.map((ll, i) => (drag?.kind === 'corner' && +drag.id === i ? { x: drag.x, y: drag.y } : toPt(ll)));
      const P0 = proj(plot[0]);
      parts.push(closed
        ? <polygon key="plot" points={pts.map(p => `${p.x},${p.y}`).join(' ')} fill={C.plot} fillOpacity={0.1} stroke={C.plot} strokeWidth={2.5} strokeDasharray="7 4" />
        : <polyline key="plot" points={pts.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke={C.plot} strokeWidth={2.5} strokeDasharray="7 4" />);
      for (let i = 0; i < plot.length - (closed ? 0 : 1); i++) {
        const a = pts[i], b = pts[(i + 1) % plot.length], qa = P0.fwd(plot[i]), qb = P0.fwd(plot[(i + 1) % plot.length]);
        parts.push(<text key={`len${i}`} className="vastu-lbl" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} textAnchor="middle" fill={C.plot}>{Math.round(Math.hypot(qa.x - qb.x, qa.y - qb.y) / 0.3048)}&apos;</text>);
      }
      pts.forEach((p, i) => {
        if (drafting && i === 0 && plot.length >= 3) parts.push(<circle key="first" cx={p.x} cy={p.y} r={13} fill="none" stroke={C.plot} strokeWidth={3} />);
        parts.push(<circle key={`v${i}`} className={drafting ? undefined : 'vastu-drag'} onPointerDown={drafting ? undefined : startDrag('corner', String(i))} cx={p.x} cy={p.y} r={drafting ? 6 : 7} fill={C.plot} stroke={C.black} strokeWidth={1.5} />);
      });
    }
  }

  if (geom && planSrc && s.img) {
    const w = Wm * geom.s, h = Dm * geom.s, side = r?.side ?? null;
    const crop = s.crop;
    const E: Record<Side, [number, number, number, number]> = { top: [-w / 2, -h / 2, w / 2, -h / 2], right: [w / 2, -h / 2, w / 2, h / 2], bottom: [-w / 2, h / 2, w / 2, h / 2], left: [-w / 2, -h / 2, -w / 2, h / 2] };
    parts.push(
      <g key="plan" transform={`translate(${geom.cx} ${geom.cy}) rotate(${s.rot})`}>
        <svg x={-w / 2} y={-h / 2} width={w} height={h} preserveAspectRatio="none" viewBox={`${crop.x * s.img.w} ${crop.y * s.img.h} ${crop.w * s.img.w} ${crop.h * s.img.h}`} opacity={s.showPlan === false ? 0 : s.opacity}>
          <image href={planSrc} width={s.img.w} height={s.img.h} />
        </svg>
        <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="none" stroke={C.white} strokeWidth={1.5} />
        {s.chakra !== 'off' && <rect x={-w / 6} y={-h / 6} width={w / 3} height={h / 3} fill="none" stroke={C.plot} strokeWidth={1.2} strokeDasharray="4 3" />}
        {side && <line x1={E[side][0]} y1={E[side][1]} x2={E[side][2]} y2={E[side][3]} stroke={C.front} strokeWidth={4} strokeLinecap="round" />}
        {!mode && SIDES.filter(sd => sd !== side).map(sd => (
          <line key={sd} className="vastu-wall" x1={E[sd][0]} y1={E[sd][1]} x2={E[sd][2]} y2={E[sd][3]} onClick={e => { e.stopPropagation(); cb.current.onWallTap(sd); }}>
            <title>Make this wall the front</title>
          </line>
        ))}
      </g>,
    );
    if (s.chakra === 'compass') {
      const r0 = compassInnerRadius(w, h);
      parts.push(<g key="compass" transform={`translate(${geom.cx} ${geom.cy}) scale(${r0 / COMPASS_REF})`} dangerouslySetInnerHTML={{ __html: compassMarkup }} />);
    } else if (s.chakra !== 'off') {
      parts.push(<g key="chakra" dangerouslySetInnerHTML={{ __html: chakraSvg(geom.cx, geom.cy, w, h, +s.chakra as 8 | 16 | 32, s.decl) }} />);
    }

    // Read-only vastu view: main-door guide, rooms by verdict and the door. Editing happens in the plan editor.
    if (r && s.showDoorGuide !== false) {
      const n = ({ top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] } as const)[r.side];
      const sp = (f: [number, number]) => l2s((f[0] - 0.5) * Wm + n[0] * 0.7, (f[1] - 0.5) * Dm + n[1] * 0.7);
      r.front.forEach((sg, i) => {
        const a = sp(sg.p0), b = sp(sg.p1);
        parts.push(<line key={`fg${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={FX_COLOR[sg.fx]} strokeWidth={6} opacity={0.9}><title>{`Door: ${sg.code} ${sg.name} — ${sg.note}`}</title></line>);
      });
    }
    if (r && s.showPlan !== false) {
      r.rooms.forEach(rm => {
        const p = atFrac(rm.pos.fx, rm.pos.fy);
        parts.push(
          <g key={`rm${rm.id}`} className="vastu-pick" onClick={e => { e.stopPropagation(); cb.current.onRoomOpen(rm.id); }}>
            <circle cx={p.x} cy={p.y} r={7} fill={rm.fx ? FX_COLOR[rm.fx] : C.info} stroke={C.white} strokeWidth={2} />
            {s.showLabels && <text className="vastu-lbl sm" x={p.x} y={p.y + 16} textAnchor="middle" fill={C.white}>{rm.label}</text>}
            <title>{`${rm.label} · ${rm.b.toFixed(1)}° ${rm.z}${rm.verdict ? ' · ' + rm.verdict : ''}\n${rm.reason}\n(tap to open in the plan editor)`}</title>
          </g>,
        );
      });
      if (s.door) {
        const p = atFrac(s.door.fx, s.door.fy);
        parts.push(<circle key="door" cx={p.x} cy={p.y} r={9} fill={C.front} stroke={C.white} strokeWidth={2.5}><title>{r.door ? `Main door · ${r.door.b.toFixed(1)}° · ${r.door.pada.code} ${r.door.pada.name} — ${r.door.pada.note}` : 'Main door'}</title></circle>);
      }
    }
  }

  return (
    <div className="vastu-map" onMouseMove={onHover} onMouseLeave={() => setTip(null)}>
      <div ref={host} className="vastu-map-canvas" />
      <svg className="vastu-overlay">{parts}</svg>
    </div>
  );
});
