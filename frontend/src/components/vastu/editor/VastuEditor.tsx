'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Accordion, ActionIcon, Alert, Badge, Box, Button, Center, CloseButton, FileButton, Group, Loader, Modal, ScrollArea, SegmentedControl, Select, Stack,
  Text, TextInput, Tooltip, UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft, IconArrowRight, IconCompass, IconCurrentLocation, IconFocus2, IconHome, IconLock, IconLockOpen, IconPolygon,
  IconSearch, IconSettings, IconShare, IconSparkles, IconStack2, IconTag, IconUpload, IconMap, IconLayoutGrid, IconCube, IconStethoscope,
  IconBuildingSkyscraper,
} from '@tabler/icons-react';
import { fetchMediaBlob, useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { VastuService, VASTU_CONFIG_KEY } from '@/services/vastu.service';
import { useT } from '@/i18n/app';
import {
  applyAI, applyFloor, applyRooms, combine, computeResults, deleteRoom, detectAt, dropDoor, dropRoom, fitPlanToPlot,
  agentContext, furnishHouse, refitFurniture, googleRoad, send3d, has3dModel, houseModel, parseLL, squarePlot, upperFromAI, pickVariant, planFromPlot, plotRoadProbe, plotShape, setFront, updateRoom, zoomCanvasSize,
  zoomCropRect, zoomToSheet, type FurnitureItem, type LatLng, type RoomType, type Side, type UpperFloor, type VastuState, type Variant,
} from '../lib';
import { VastuMap, type MapHandle } from './VastuMap';
import { useFloorImage, useVastuProject } from './useVastuProject';
import { base64Of, cropToJpeg, readPlanFile, thumbnailOf, type PlanFile } from './plan-file';
import { SidePanel } from './SidePanel';
import { BuildPanel } from './BuildPanel';
import { RoomsPanel } from './RoomsPanel';
import { RoomPopover } from './RoomPopover';
import { PlanEditor } from './PlanEditor';
import { VastuDoctor } from '../doctor/VastuDoctor';
import dynamic from 'next/dynamic';

// three.js only runs in the browser and is big: load the 3D view when it is opened.
const House3D = dynamic(() => import('../three/House3D'), { ssr: false, loading: () => <Center h="100%"><Loader /></Center> });
import { SettingsDrawer } from './SettingsDrawer';
import { VastuAgent } from './VastuAgent';
import { makeAgentTools } from './agentTools';
import { ShareModal } from './ShareModal';
import { SaveBadge } from './SaveBadge';
import { BuilderTab } from '../builder/BuilderTab';

export type RoadPick = 'auto' | number;
type View = 'map' | 'plan' | '3d' | 'doctor' | 'builder';

/** The Vastu Map editor: map on the right, steps on the left, autosaved to the project. */
/**
 * A new layout moves every room, so furniture saved for the old one would stand in walls: furnish the new house
 * afresh (only when the project had furniture).
 */
function refurnish(prev: VastuState, next: VastuState): Partial<VastuState> {
  if (!prev.design?.objects?.length) return {};
  const m = houseModel(next);
  return { design: { ...(next.design ?? { floorStone: {}, defaultStone: null }), objects: m ? furnishHouse(m, next, []) : [] } };
}

export default function VastuEditor({ id }: { id: string }) {
  const { t } = useT();
  const P = useVastuProject(id);
  const { state: s, patch, undo, redo } = P;
  const config = useQuery({ queryKey: VASTU_CONFIG_KEY, queryFn: VastuService.config, staleTime: 5 * 60_000 });
  const cfg = config.data?.enabled ? config.data : null;

  const mapRef = useRef<MapHandle>(null);
  const [mode, setMode] = useState<'plot' | null>(null);
  const [plotDraft, setPlotDraft] = useState<LatLng[]>([]);
  const [banner, setBanner] = useState('');
  const [locked, setLocked] = useState(true);
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [roadPick, setRoadPick] = useState<RoadPick>('auto');
  const [plan, setPlan] = useState<PlanFile | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [upperBusy, setUpperBusy] = useState(false);
  // Vastu AI agent: its tools act through the editor's own actions (patch, generate, undo, the view).
  const [agentOpen, setAgentOpen] = useState(false);
  const [floorName, setFloorName] = useState<'ground' | 'first' | 'second' | 'third' | 'terrace' | 'basement'>('ground');
  const [popRoom, setPopRoom] = useState<{ id: string; x: number; y: number } | null>(null);
  const [fixRoom, setFixRoom] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ fx: number; fy: number; label: string }[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [fitPending, setFitPending] = useState(false);
  const [view, setView] = useState<View | null>(null);
  /** Reading of the compass ring under the pointer, shown in the side panel. */
  const [compassRead, setCompassRead] = useState<string | null>(null);
  const detecting = useRef(0);
  const stateRef = useRef<VastuState | null>(null);
  useEffect(() => { stateRef.current = s; }, [s]);
  // Furniture saved before a wall moved or the house was redesigned can stand in a wall: put it back in its room.
  useEffect(() => {
    if (!s?.design?.objects?.length) return;
    const m = houseModel(s);
    const fixed = m ? refitFurniture(m, s, s.design.objects as FurnitureItem[]) : null;
    if (!fixed) return;
    const id = setTimeout(() => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), objects: fixed } }), { history: false }), 0);
    return () => clearTimeout(id);
  }, [s, patch]);

  const stored = useResolvedMediaUrl(null, s?.img?.key ?? null, null, { enabled: !!s?.img?.key && !plan && !s?.generated });
  const uploadedSrc = plan?.src ?? stored.url;
  const planSrc = useFloorImage(s, s?.generated ? null : uploadedSrc);
  const results = useMemo(() => (s ? computeResults(s) : null), [s]);

  const toast = (message: string, color?: string) => notifications.show({ message, color });

  // Zoom to the house once a new placement shows up.
  useEffect(() => {
    if (fitPending && s?.center && planSrc) { setFitPending(false); setTimeout(() => mapRef.current?.fitHouse(), 50); }
  }, [fitPending, s?.center, planSrc]);

  // Thumbnail for the projects list, a few seconds after the picture changes.
  useEffect(() => {
    if (!planSrc) return;
    const h = setTimeout(() => { thumbnailOf(planSrc).then(src => P.uploadImage('thumb', base64Of(src))).catch(() => {}); }, 4000);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planSrc]);

  // ---------- house detection (tap on a roof) ----------
  const detect = useCallback(async (ll: LatLng) => {
    const run = ++detecting.current;
    patch({ pin: ll, searchPin: null, manual: false, facePref: 'road', frontLock: null, raw: null });
    setLocked(true);
    setFitPending(true);
    setBanner(t('webVastu.ed.detecting'));
    await detectAt(ll, {
      roads: cfg?.roadsAvailable ? pts => VastuService.roads(pts) as never : undefined,
      onRaw: (raw, stage) => {
        if (run !== detecting.current) return false;
        patch(cur => ({ raw, ...(combine(raw, cur) ?? {}) }));
        if (stage === 'edges') setBanner(t('webVastu.ed.findingOutline'));
        return true;
      },
    }).catch(() => null);
    if (run === detecting.current) setBanner('');
  }, [cfg?.roadsAvailable, patch, t]);

  const onMapTap = (ll: LatLng) => {
    if (mode === 'plot') { setPlotDraft(d => [...d, ll]); return; }
    if (popRoom) { setPopRoom(null); return; }
    if (s && (s.pin || s.plotPts) && locked) { toast(t('webVastu.ed.lockedHint')); return; }
    void detect(ll);
  };

  // ---------- plot corners ----------
  const generate = useCallback(async (base?: Partial<VastuState>, pickNow?: RoadPick) => {
    const pick = pickNow ?? roadPick;
    const cur = { ...stateRef.current!, ...base };
    if (!cur.plotPts || cur.plotPts.length < 3) return;
    let roadB: number | null = null, src = '';
    if (pick !== 'auto') { roadB = pick; src = t('webVastu.ed.srcRoadChosen'); }
    else if (cur.frontB != null) { roadB = cur.frontB; src = t('webVastu.ed.srcFrontChosen'); }
    else if (cfg?.roadsAvailable) {
      setBanner(t('webVastu.ed.findingRoad'));
      const probe = plotRoadProbe(cur.plotPts, true);
      const rd = probe ? await googleRoad(probe, pts => VastuService.roads(pts) as never).catch(() => null) : null;
      if (rd?.bearing != null) { roadB = rd.bearing; src = t('webVastu.ed.srcGoogleRoad'); }
      setBanner('');
    }
    const out = planFromPlot(cur, roadB, src);
    if (!out) return;
    setVariants(out.variants);
    patch(prev => {
      const next = { ...prev, ...base, ...out.patch };
      const picked = { ...base, ...out.patch, ...(pickVariant(next, out.variants, out.pick) ?? {}) };
      return { ...picked, ...refurnish(prev, { ...next, ...picked }) };
    });
  }, [cfg?.roadsAvailable, patch, roadPick, t]);

  const afterPlot = useCallback(async (pts: LatLng[]) => {
    const cur = stateRef.current!;
    const base: Partial<VastuState> = { plotPts: pts, shape: plotShape(pts, cur.decl) };
    setFitPending(true);
    setLocked(true);
    if (cur.flow === 'build') return generate(base);
    if (cur.img) {
      const next = { ...cur, ...base };
      patch({ ...base, ...(fitPlanToPlot(next, roadPick === 'auto' ? null : roadPick, roadPick === 'auto' ? '' : t('webVastu.ed.srcRoadChosen')) ?? {}) });
      return;
    }
    patch(base);
    toast(t('webVastu.ed.plotNowUpload'));
  }, [generate, patch, roadPick, t]);

  const finishPlot = () => {
    if (plotDraft.length < 3) return toast(t('webVastu.ed.plotNeed3'));
    setMode(null);
    void afterPlot(plotDraft);
    setPlotDraft([]);
  };

  // ---------- plan upload + AI read ----------
  const aiRead = useCallback(async (file: PlanFile, floor = floorName) => {
    if (!cfg?.aiAvailable) return;
    setAiBusy(true);
    try {
      const a = await VastuService.readPlan({ imageBase64: base64Of(file.src), floor });
      patch(cur => { const p = applyAI(a.result, cur); const next = { ...cur, ...p }; return { ...p, ...(combine(next.raw, next) ?? {}) }; });
      const cur = stateRef.current!, z = zoomCropRect(cur.crop);
      if (z) {
        const size = zoomCanvasSize(z, file.big.width, file.big.height);
        const b = await VastuService.readPlan({ imageBase64: base64Of(cropToJpeg(file.big, z, size)), floor, zoomed: true });
        patch(c2 => applyRooms(zoomToSheet(z, b.result), true, c2));
      }
      toast(stateRef.current?.aiMsg || t('webVastu.ed.aiDone'), 'teal');
    } catch (e: any) {
      toast(e?.message || t('webVastu.ed.aiFailed'), 'red');
    } finally {
      setAiBusy(false);
    }
  }, [cfg?.aiAvailable, floorName, patch, t]);

  // Read the saved plan again (after a reload the uploaded file is gone; the stored copy is the same 2400 px JPEG).
  const readStoredAgain = async () => {
    const key = s?.img?.key;
    if (!key) return;
    try {
      const blob = await fetchMediaBlob(key, key);
      const file = await readPlanFile(new File([blob], 'plan.jpg', { type: blob.type || 'image/jpeg' }));
      setPlan(file);
      await aiRead(file);
    } catch (e: any) {
      toast(e?.message || t('webVastu.ed.aiFailed'), 'red');
    }
  };

  // An upper floor's plan: stored, read by AI once (no zoom pass), its rooms stacked on the ground floor in 3D.
  const UPPER: UpperFloor['name'][] = ['first', 'second', 'third'];
  const onUpperFile = async (f: File | null, name: UpperFloor['name']) => {
    if (!f || !cfg?.aiAvailable) return;
    setUpperBusy(true);
    try {
      const file = await readPlanFile(f);
      const [up, read] = await Promise.all([
        P.uploadImage('floor', base64Of(file.src), UPPER.indexOf(name) + 1).catch(() => null),
        VastuService.readPlan({ imageBase64: base64Of(file.src), floor: name }),
      ]);
      let n = 0;
      patch(cur => {
        const u = upperFromAI(read.result, name, { key: up?.key ?? null, w: file.w, h: file.h }, cur);
        n = u.rooms.length;
        return { upper: [...(cur.upper ?? []).filter(x => x.name !== name), u] };
      });
      toast(t('webVastu.ed.upperDone', { floor: t(`webVastu.ed.floor_${name}` as never), n }), 'teal');
    } catch (e: any) {
      toast(e?.message || t('webVastu.ed.aiFailed'), 'red');
    } finally {
      setUpperBusy(false);
    }
  };

  const onPlanFile = async (f: File | null) => {
    if (!f) return;
    try {
      const file = await readPlanFile(f);
      setPlan(file);
      setFitPending(true);
      patch(cur => {
        const next: Partial<VastuState> = {
          img: { key: null, w: file.w, h: file.h }, crop: { x: 0, y: 0, w: 1, h: 1 }, door: null, rooms: [], arrow: null, roadSide: 'unknown',
          manual: false, generated: null, floorsData: null, frontLock: null, genCtx: null,
        };
        const merged = { ...cur, ...next };
        return { ...next, ...(combine(merged.raw, merged) ?? {}) };
      });
      setVariants(null);
      P.uploadImage('plan', base64Of(file.src)).then(r => patch(cur => ({ img: cur.img ? { ...cur.img, key: r.key } : cur.img }))).catch(() => toast(t('webVastu.ed.uploadFailed'), 'red'));
      void aiRead(file);
    } catch (e: any) {
      toast(e?.message || t('webVastu.ed.fileFailed'), 'red');
    }
  };

  // ---------- search / location ----------
  const search = async () => {
    const q = query.trim();
    if (!q) return;
    const ll = parseLL(q);
    if (ll) { mapRef.current?.setView(ll, 20); void detect(ll); return; }
    try {
      const res = await VastuService.geocode(q);
      const hit = res.results[0];
      if (!hit) return toast(t('webVastu.ed.searchNone'));
      mapRef.current?.setView({ lat: hit.lat, lng: hit.lng }, 19);
      patch({ searchPin: { lat: hit.lat, lng: hit.lng } });
      toast(t('webVastu.ed.searchTapRoof'));
    } catch (e: any) {
      toast(e?.message || t('webVastu.ed.searchFailed'), 'red');
    }
  };
  const myLocation = () => {
    if (!navigator.geolocation) return toast(t('webVastu.ed.geoNone'));
    setBanner(t('webVastu.ed.geoFinding'));
    navigator.geolocation.getCurrentPosition(
      p => { setBanner(''); const ll = { lat: p.coords.latitude, lng: p.coords.longitude }; mapRef.current?.setView(ll, 20); void detect(ll); },
      () => { setBanner(''); toast(t('webVastu.ed.geoBlocked'), 'orange'); },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  // Built when a tool runs (not during render): they read the live state through the ref.
  const agentTools = (name: string, args: Record<string, unknown>) => makeAgentTools({
    get: () => stateRef.current, patch, undo,
    generate: (base, pick) => generate(base, pick),
    setView: v => setView(v),
    show3d: send3d,
  })(name, args);

  // ---------- front, rooms, door ----------
  const onWallTap = (side: Side) => {
    if (!s) return;
    const out = setFront(s, side);
    toast(out.toast);
    if (out.regenerate) void generate(out.patch); else patch(out.patch);
  };
  const editable = !!(s?.generated && s.floorsData && s.genCtx);
  const onRoomDrop = (rid: string, fx: number, fy: number) => {
    if (!s) return;
    const moved = { ...s, rooms: s.rooms.map(r => (r.id === rid ? { ...r, fx, fy } : r)) };
    if (editable) {
      const out = dropRoom(moved, rid);
      if (out) { patch(out.patch); if (out.toast) toast(out.toast); }
      return;
    }
    patch({ rooms: moved.rooms });
  };
  const onDoorDrop = (fx: number, fy: number) => {
    if (!s) return;
    const moved = { ...s, door: { fx, fy } };
    patch(editable ? (dropDoor(moved) ?? {}) : { door: { fx, fy } });
  };
  const changeRoom = (rid: string, change: { name?: string; type?: RoomType }) => {
    if (!s) return;
    patch(editable ? (updateRoom(s, rid, change) ?? {}) : { rooms: s.rooms.map(r => (r.id === rid ? { ...r, ...change } : r)) });
  };
  const removeRoom = (rid: string) => {
    if (!s) return;
    patch(editable ? (deleteRoom(s, rid) ?? {}) : { rooms: s.rooms.filter(r => r.id !== rid) });
    setPopRoom(null);
  };

  // Ctrl / Cmd + Z = undo, + Shift + Z (or Y) = redo — not while typing in a field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || (e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // ---------- loading / errors ----------
  if (P.query.isError) return <Center p="xl"><Alert color="red">{t('webVastu.ed.loadFailed')}</Alert></Center>;
  if (!s || config.isLoading) return <Center p="xl"><Loader /></Center>;
  if (!cfg) return <Center p="xl"><Alert color="gray">{t('webVastu.list.off')}</Alert></Center>;

  // First screen, chosen once when the project opens: the plan editor for a project that is already placed, else the
  // map. Later uploads or edits never switch the screen on their own.
  if (view === null) setView(s.center && (s.img || s.floorsData) ? 'plan' : 'map');
  const shown: View = view ?? 'map';
  const has3d = has3dModel(s);
  const popRoomResult = popRoom ? results?.rooms.find(r => r.id === popRoom.id) ?? null : null;
  const placed = !!(s.center && (s.img || s.floorsData));
  const steps: { value: View; label: string; icon: typeof IconMap; off: boolean }[] = [
    { value: 'map', label: t('webVastu.ed.navMap'), icon: IconMap, off: false },
    { value: 'plan', label: t('webVastu.ed.navPlan'), icon: IconLayoutGrid, off: !placed },
    { value: '3d', label: t('webVastu.ed.nav3d'), icon: IconCube, off: !has3d },
    { value: 'doctor', label: t('webVastu.ed.navDoctor'), icon: IconStethoscope, off: !placed },
    { value: 'builder', label: t('webVastu.ed.navBuilder'), icon: IconBuildingSkyscraper, off: !has3d },
  ];
  const header = (
    <Box className="vastu-editor-head">
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Group gap={6} wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
          <ActionIcon component={Link} href="/dashboard/vastu" variant="subtle" aria-label={t('webVastu.ed.back')}><IconArrowLeft size={18} /></ActionIcon>
          <TextInput value={P.name} onChange={e => P.setName(e.currentTarget.value)} variant="unstyled" fw={700} size="md" style={{ flex: 1, minWidth: 0 }} maxLength={160} aria-label={t('webVastu.start.name')} />
        </Group>
        <Group gap={6} wrap="nowrap">
          <SaveBadge status={P.status} />
          <Tooltip label={t('webVastu.share.button')}>
            <ActionIcon variant="subtle" onClick={() => setShareOpen(true)} aria-label={t('webVastu.share.button')}><IconShare size={18} /></ActionIcon>
          </Tooltip>
          <ActionIcon variant="subtle" onClick={() => setSettingsOpen(true)} aria-label={t('webVastu.settings.title')}><IconSettings size={18} /></ActionIcon>
        </Group>
      </Group>
      <nav className="vastu-steps" aria-label={t('webVastu.ed.navLabel')}>
        {steps.map((st, i) => {
          const Icon = st.icon;
          return (
            <UnstyledButton key={st.value} className="vastu-step" title={st.label} aria-label={`${i + 1}. ${st.label}`} data-active={shown === st.value || undefined} disabled={st.off}
              aria-current={shown === st.value ? 'step' : undefined}
              onClick={() => { setView(st.value); setPopRoom(null); setHighlight([]); }}>
              <span className="vastu-step-num">{i + 1}</span>
              <Icon size={16} className="vastu-step-icon" />
              <span className="vastu-step-label">{st.label}</span>
            </UnstyledButton>
          );
        })}
      </nav>
    </Box>
  );

  return (
    <Box className="vastu-editor" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100dvh - 120px)', minHeight: 520 }}>
      {header}
      {cfg.aiAvailable && (agentOpen
        ? <VastuAgent context={() => { const cur = stateRef.current!; return agentContext(cur, computeResults(cur), houseModel(cur)); }} runTool={agentTools} onUndo={undo} onClose={() => setAgentOpen(false)} />
        : <Button className="vastu-agent-fab" radius="xl" size="md" leftSection={<IconSparkles size={18} />} onClick={() => setAgentOpen(true)}>{t('webVastu.ag.open')}</Button>)}
      {shown === 'doctor' ? <VastuDoctor state={s} results={results} planSrc={planSrc} patch={patch} /> : shown === 'builder' ? (
        <BuilderTab state={s} projectName={P.name}
          onCeiling={ceiling => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), ceiling } }))}
          onBuilder={builder => patch(cur => ({ design: { ...(cur.design ?? { floorStone: {}, defaultStone: null }), builder } }), { history: false })} />
      ) : (
      <Box className="vastu-ed-body">
        <ScrollArea className="vastu-ed-side" p="md">
          {shown === 'map' ? (
            <Stack gap="md">
              <SegmentedControl
                fullWidth
                value={s.flow ?? 'have'}
                onChange={v => patch({ flow: v as 'have' | 'build' })}
                data={[{ value: 'have', label: t('webVastu.start.have') }, { value: 'build', label: t('webVastu.start.build') }]}
              />
              <Stack gap={6}>
                <Text fw={600} size="sm">{s.flow === 'build' ? t('webVastu.ed.step1Build') : t('webVastu.ed.step1Have')}</Text>
                <Group gap={6} wrap="nowrap">
                  <TextInput flex={1} placeholder={t('webVastu.ed.searchPh')} value={query} onChange={e => setQuery(e.currentTarget.value)} onKeyDown={e => { if (e.key === 'Enter') void search(); }} leftSection={<IconSearch size={14} />} />
                  <Button variant="default" onClick={() => void search()}>{t('webVastu.ed.search')}</Button>
                </Group>
                <Group gap={6}>
                  <Button size="xs" variant="light" leftSection={<IconCurrentLocation size={14} />} onClick={myLocation}>{t('webVastu.ed.myLocation')}</Button>
                  <Button size="xs" variant={s.flow === 'build' ? 'filled' : 'light'} leftSection={<IconPolygon size={14} />} onClick={() => { setPlotDraft([]); setMode(m => (m === 'plot' ? null : 'plot')); }}>
                    {mode === 'plot' ? t('webVastu.ed.plotCancel') : t('webVastu.ed.plotDraw')}
                  </Button>
                </Group>
                <Text size="xs" c="dimmed">{s.flow === 'build' ? t('webVastu.ed.hintBuild') : t('webVastu.ed.hintHave')}</Text>
                {s.plotPts && s.shape && <Badge variant="light" color="yellow">{t('webVastu.ed.plotBadge', { sqft: s.shape.sqft, n: s.shape.sides })}</Badge>}
              </Stack>

              {s.flow !== 'build' && (
                <Stack gap={6}>
                  <Text fw={600} size="sm">{t('webVastu.ed.step2Have')}</Text>
                  <Group gap={6}>
                    <FileButton onChange={f => void onPlanFile(f)} accept="image/*,application/pdf">
                      {props => <Button {...props} leftSection={<IconUpload size={14} />} variant={s.img ? 'default' : 'filled'}>{s.img ? t('webVastu.ed.replacePlan') : t('webVastu.ed.uploadPlan')}</Button>}
                    </FileButton>
                    {cfg.aiAvailable && (plan || s.img?.key) && <Button variant="light" loading={aiBusy} onClick={() => void (plan ? aiRead(plan) : readStoredAgain())}>{t('webVastu.ed.aiReadAgain')}</Button>}
                  </Group>
                  <SegmentedControl size="xs" value={floorName} onChange={v => setFloorName(v as typeof floorName)}
                    data={['ground', 'first', 'second'].map(v => ({ value: v, label: t(`webVastu.ed.floor_${v}` as never) }))} />
                  {s.img && !s.floorsData && (() => {
                    const next = UPPER.find(n => !(s.upper ?? []).some(u => u.name === n));
                    return (
                      <Stack gap={4}>
                        {(s.upper ?? []).length > 0 && (
                          <Group gap={4}>
                            {(s.upper ?? []).map(u => (
                              <Badge key={u.name} variant="light" pr={2}
                                rightSection={<CloseButton size="xs" aria-label={t('webVastu.ed.upperRemove')} onClick={() => patch(cur => ({ upper: (cur.upper ?? []).filter(x => x.name !== u.name) }))} />}>
                                {t('webVastu.ed.upperBadge', { floor: t(`webVastu.ed.floor_${u.name}` as never), n: u.rooms.length })}
                              </Badge>
                            ))}
                          </Group>
                        )}
                        {cfg.aiAvailable && next && (
                          <FileButton onChange={f => void onUpperFile(f, next)} accept="image/*,application/pdf">
                            {props => <Button {...props} size="xs" variant="light" loading={upperBusy} leftSection={<IconStack2 size={14} />}>{t('webVastu.ed.upperAdd', { floor: t(`webVastu.ed.floor_${next}` as never) })}</Button>}
                          </FileButton>
                        )}
                        <Text size="xs" c="dimmed">{t('webVastu.ed.upperHelp')}</Text>
                      </Stack>
                    );
                  })()}
                  {!cfg.aiAvailable && <Text size="xs" c="dimmed">{t('webVastu.settings.noAi')}</Text>}
                  {aiBusy && <Text size="xs" c="dimmed">{t('webVastu.ed.aiReading')}</Text>}
                  {!aiBusy && cfg.aiAvailable && s.img && !s.floorsData && s.rooms.length > 0 && !has3d && (
                    <Text size="xs" c="dimmed">{plan || s.img?.key ? t('webVastu.ed.no3dReadAgain') : t('webVastu.ed.no3dUpload')}</Text>
                  )}
                  {s.img && (
                    <Group grow gap={6}>
                      <TextInput size="xs" label={t('webVastu.ed.width')} value={s.W ?? ''} onChange={e => patch(cur => { const n = { ...cur, W: +e.currentTarget.value || null }; return { W: n.W, ...(combine(n.raw, n) ?? {}) }; })} />
                      <TextInput size="xs" label={t('webVastu.ed.depth')} value={s.D ?? ''} onChange={e => patch(cur => { const n = { ...cur, D: +e.currentTarget.value || null }; return { D: n.D, ...(combine(n.raw, n) ?? {}) }; })} />
                      <SegmentedControl size="xs" mt={20} value={s.unit} onChange={v => patch({ unit: v as 'ft' | 'm' })} data={['ft', 'm']} />
                    </Group>
                  )}
                </Stack>
              )}

              <Stack gap={6}>
                <Text fw={600} size="sm">{t('webVastu.ed.stepFacing')}</Text>
                <Text size="xs" c="dimmed">{t('webVastu.ed.facingHint')}</Text>
                {s.flow === 'build' && (
                  <Select size="xs" label={t('webVastu.ed.frontRoad')} value={String(roadPick)} allowDeselect={false}
                    onChange={v => { const next: RoadPick = v === 'auto' || v == null ? 'auto' : +v; setRoadPick(next); patch({ frontB: null }); if (s.plotPts && s.generated) void generate({ frontB: null }, next); }}
                    data={[{ value: 'auto', label: t('webVastu.ed.roadAuto') }, ...[0, 45, 90, 135, 180, 225, 270, 315].map(b => ({ value: String(b), label: t(`webVastu.ed.dir_${b}` as never) }))]} />
                )}
              </Stack>

              <Button size="md" rightSection={<IconArrowRight size={16} />} disabled={!placed} onClick={() => setView('plan')}>
                {t('webVastu.ed.nextPlan')}
              </Button>
              {!placed && <Text size="xs" c="dimmed">{s.flow === 'build' ? t('webVastu.ed.drawPlotFirst') : t('webVastu.ed.placeFirst')}</Text>}
              <SidePanel state={s} results={results} hover={compassRead} onFront={onWallTap} patch={patch} />
            </Stack>
          ) : (
            <Accordion multiple defaultValue={['design', 'rooms']} variant="separated" radius="md" className="vastu-side-acc"
              chevronPosition="right">
              {s.flow === 'build' && (
                <Accordion.Item value="design">
                  <Accordion.Control icon={<IconHome size={16} />}>{t('webVastu.ed.designTitle')}</Accordion.Control>
                  <Accordion.Panel>
                    <BuildPanel
                      state={s}
                      variants={variants}
                      onHouse={(house, regen) => { patch({ house }); if (regen && s.plotPts) void generate({ house }); }}
                      onGenerate={() => void generate()}
                      onRegenerateVariants={() => void generate()}
                      onPickVariant={key => variants && patch(cur => { const v = pickVariant(cur, variants, key); return v && { ...v, ...refurnish(cur, { ...cur, ...v }) }; })}
                    />
                  </Accordion.Panel>
                </Accordion.Item>
              )}
              {results && (
                <Accordion.Item value="rooms">
                  <Accordion.Control icon={<IconLayoutGrid size={16} />}>{t('webVastu.ed.roomsTitle')}</Accordion.Control>
                  <Accordion.Panel>
                    <RoomsPanel state={s} results={results} fixRoom={fixRoom} onFixRoom={setFixRoom} onHighlight={setHighlight} patch={patch} onRemove={removeRoom} />
                  </Accordion.Panel>
                </Accordion.Item>
              )}
              {shown === 'plan' && (
                <Accordion.Item value="compass">
                  <Accordion.Control icon={<IconCompass size={16} />}>{t('webVastu.cp.title')}</Accordion.Control>
                  <Accordion.Panel>
                    <SidePanel state={s} results={results} hover={compassRead} card={false} onFront={onWallTap} patch={patch} />
                  </Accordion.Panel>
                </Accordion.Item>
              )}
            </Accordion>
          )}
        </ScrollArea>

        <Box className="vastu-ed-main">
          {shown === 'map' ? (
            <>
              <VastuMap
                ref={mapRef}
                state={s}
                results={results}
                planSrc={planSrc}
                mapsKey={cfg.mapsKey}
                mode={mode}
                plotDraft={plotDraft}
                onMapTap={onMapTap}
                onCornerDrop={(i, ll) => { const pts = [...(s.plotPts || [])]; pts[i] = ll; void afterPlot(pts); }}
                onWallTap={onWallTap}
                onRoomOpen={rid => { setView('plan'); setFixRoom(rid); }}
                onViewChange={v => patch({ view: v }, { history: false })}
                onCompassHover={setCompassRead}
              />
              {banner && <div className="vastu-banner">{banner}</div>}
              {mode === 'plot' && (
                <div className="vastu-plotbar">
                  <Text size="sm">{t('webVastu.ed.plotTapCorners', { n: plotDraft.length })}</Text>
                  <Button size="xs" variant="default" disabled={!plotDraft.length} onClick={() => setPlotDraft(d => d.slice(0, -1))}>{t('webVastu.ed.undo')}</Button>
                  <Button size="xs" disabled={plotDraft.length < 3} onClick={finishPlot}>{t('webVastu.ed.done')}</Button>
                  <Button size="xs" variant="subtle" onClick={() => { setMode(null); setPlotDraft([]); }}>{t('webVastu.ed.cancel')}</Button>
                </div>
              )}
              <div className="vastu-tools">
                <Tooltip label={t('webVastu.ed.toolCompass')} position="left"><ActionIcon size="lg" variant={s.chakra !== 'off' ? 'filled' : 'default'} onClick={() => patch(cur => ({ chakra: cur.chakra === 'off' ? (cur.lastChakra || 'compass') : 'off', lastChakra: cur.chakra === 'off' ? cur.lastChakra : cur.chakra }))}><IconCompass size={18} /></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.toolPlan')} position="left"><ActionIcon size="lg" variant={s.showPlan !== false ? 'filled' : 'default'} onClick={() => patch(cur => ({ showPlan: cur.showPlan === false }))}><IconHome size={18} /></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.toolLabels')} position="left"><ActionIcon size="lg" variant={s.showLabels ? 'filled' : 'default'} onClick={() => patch(cur => ({ showLabels: !cur.showLabels }))}><IconTag size={18} /></ActionIcon></Tooltip>
                <Tooltip label={t('webVastu.ed.toolFocus')} position="left"><ActionIcon size="lg" variant="default" onClick={() => mapRef.current?.fitHouse()}><IconFocus2 size={18} /></ActionIcon></Tooltip>
                {(s.pin || s.plotPts) && (
                  <Tooltip label={locked ? t('webVastu.ed.toolLocked') : t('webVastu.ed.toolUnlocked')} position="left">
                    <ActionIcon size="lg" variant={locked ? 'filled' : 'default'} color={locked ? undefined : 'orange'} onClick={() => { setLocked(l => !l); toast(locked ? t('webVastu.ed.unlockedToast') : t('webVastu.ed.lockedToast')); }}>
                      {locked ? <IconLock size={18} /> : <IconLockOpen size={18} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </div>
            </>
          ) : shown === '3d' ? (
            <House3D state={s} results={results} patch={patch} aiAvailable={cfg.aiAvailable} projectId={id}
              onSquarePlot={s.flow === 'build' && s.plotPts ? b => { const pts = squarePlot(s.plotPts!, b), base = { plotPts: pts, shape: plotShape(pts, s.decl) }; patch(base); void generate(base); } : undefined}
              onTurnFront={s.flow === 'build' && s.plotPts && s.generated ? b => { setRoadPick(b); void generate({ frontB: b }, b); } : undefined}
              onHouseStoreys={s.flow === 'build' && s.plotPts ? n => { const house = { ...s.house, floors: Math.max(1, Math.min(3, n)) }; patch({ house }); void generate({ house }); } : undefined} />
          ) : (
            <PlanEditor
              state={s}
              results={results}
              planSrc={planSrc}
              highlight={highlight}
              selectedRoom={fixRoom ?? popRoom?.id ?? null}
              onRoomTap={(rid, at) => setPopRoom({ id: rid, x: at.x, y: at.y })}
              onRoomDrop={onRoomDrop}
              onDoorDrop={onDoorDrop}
              onPickFloor={i => patch(cur => applyFloor(cur, i))}
              onFloorChange={f => patch(cur => {
                const floorsData = [...(cur.floorsData || [])];
                floorsData[cur.curFloor || 0] = f;
                return { floorsData, ...(applyFloor({ floorsData }, cur.curFloor || 0) ?? {}) };
              })}
              onRoomsChange={rooms => patch({ rooms })}
              onUndo={P.undo}
              onRedo={P.redo}
              canUndo={P.canUndo}
              canRedo={P.canRedo}
              onCompassHover={setCompassRead}
            />
          )}
          {shown === 'plan' && popRoom && popRoomResult && (
            <RoomPopover
              at={popRoom}
              room={popRoomResult}
              state={s}
              onClose={() => setPopRoom(null)}
              onChange={change => changeRoom(popRoom.id, change)}
              onRemove={() => removeRoom(popRoom.id)}
              onFix={() => { setFixRoom(popRoom.id); setPopRoom(null); }}
            />
          )}
        </Box>
      </Box>
      )}

      <ShareModal opened={shareOpen} onClose={() => setShareOpen(false)} projectId={id} projectName={P.name} initialToken={P.query.data?.shareToken ?? null} />
      <SettingsDrawer opened={settingsOpen} onClose={() => setSettingsOpen(false)} state={s} patch={patch} config={cfg} planSrc={planSrc} />

      <Modal opened={P.status === 'conflict'} onClose={() => {}} withCloseButton={false} title={t('webVastu.save.conflictTitle')} centered>
        <Stack>
          <Text size="sm">{t('webVastu.save.conflictBody')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={P.takeTheirs}>{t('webVastu.save.loadTheirs')}</Button>
            <Button onClick={P.keepMine}>{t('webVastu.save.keepMine')}</Button>
          </Group>
        </Stack>
      </Modal>
    </Box>
  );
}
