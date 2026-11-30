'use client';

import { useMemo, useState } from 'react';
import { Box, Portal, ScrollArea, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useT } from '@/i18n/app';
import { applyFloor, applyRoomMove, computeDoctor, dropDoor, type DoctorProblem, type Rearrange, type Results, type VastuState } from '../lib';
import { DoctorPanel } from './DoctorPanel';
import { DoctorPlan, type DoctorLayers, type DoctorMarker } from './DoctorPlan';
import { DoctorRemediesSection } from './DoctorReport';
import './vastu-doctor.css';

type Picked = Pick<DoctorProblem, 'id' | 'spot' | 'severity' | 'zone' | 'rearrange' | 'remedies'>;
type Patch = (p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null)) => void;
type Props = {
  state: VastuState;
  results: Results | null;
  planSrc: string | null;
  patch: Patch;
};

/**
 * "Vastu doctor" tab: the score broken into rooms / door / shape / Brahmasthan / elements, a prioritised fix list
 * (rearrange first, then traditional remedies) on the left, and the plan with the 16 zones, the 81-pada mandala,
 * marma points and remedy spots on the right. "Remedies report" prints the full list.
 */
export function VastuDoctor({ state: s, results, planSrc, patch }: Props) {
  const { t } = useT();
  const doc = useMemo(() => computeDoctor(s, results), [s, results]);
  const [problemId, setProblemId] = useState<string | null>(null);
  const [remedyId, setRemedyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Rearrange | null>(null);
  const [layers, setLayers] = useState<DoctorLayers>({ zones: true, mandala: false, devtas: true, marma: false, markers: true });
  const editable = !!(s.generated && s.floorsData && s.genCtx);

  const apply = (x: Rearrange) => {
    if (x.kind === 'room-move') {
      patch(prev => {
        const cur = prev.curFloor || 0, f = prev.floorsData?.[cur];
        if (!f) return null;
        const floorsData = [...(prev.floorsData || [])];
        floorsData[cur] = applyRoomMove(f, x.roomIndex, x.option);
        return { floorsData, ...(applyFloor({ floorsData }, cur) ?? {}) };
      });
    } else if (x.kind === 'room-spot') {
      patch(prev => ({ rooms: prev.rooms.map(r => (r.id === x.roomId ? { ...r, fx: x.spot.fx, fy: x.spot.fy } : r)) }));
    } else {
      patch(prev => (editable ? dropDoor({ ...prev, door: x.spot }) : { door: x.spot }));
    }
    const room = x.kind === 'door' ? null : results?.rooms.find(r => r.id === x.roomId)?.label ?? '';
    notifications.show({
      color: 'teal',
      message: x.kind === 'door' ? t('webVastu.doc.doorMoved', { code: x.code, name: x.name }) : t('webVastu.doc.moved', { room: room ?? '', zone: x.zone }),
    });
    setProblemId(null);
    setRemedyId(null);
  };

  // What to mark on the plan: a hovered move, else the picked problem (its spot, its moves, its remedies), else every problem.
  const markers = useMemo<DoctorMarker[]>(() => {
    if (!doc) return [];
    if (preview) return [{ id: 'preview', at: preview.spot ?? { fx: 0.5, fy: 0.5 }, label: preview.zone, kind: 'target', active: true }];
    const facing: Picked = { id: 'facing', spot: null, severity: 'minor', zone: doc.facing.zone, rearrange: [], remedies: doc.facing.remedies };
    const p: Picked | undefined = doc.problems.find(x => x.id === problemId) ?? (remedyId ? doc.problems.find(x => x.remedies.some(m => m.id === remedyId)) : undefined)
      ?? (remedyId?.startsWith('facing') ? facing : undefined);
    if (!p) {
      return doc.problems.filter(x => x.spot).map(x => ({ id: x.id, at: x.spot!, label: x.zone ?? '', kind: 'problem' as const, severity: x.severity }));
    }
    const out: DoctorMarker[] = [];
    if (p.spot) out.push({ id: p.id, at: p.spot, label: p.zone ?? '', kind: 'problem', severity: p.severity, active: !remedyId });
    p.rearrange.forEach((x, i) => { if (x.spot) out.push({ id: `${p.id}>${i}`, at: x.spot, label: x.zone, kind: 'target' }); });
    // remedies that share a spot are drawn once
    const seen = new Set<string>();
    for (const m of p.remedies) {
      if (!m.spot) continue;
      const key = `${m.spot.fx.toFixed(3)},${m.spot.fy.toFixed(3)}`;
      if (m.id !== remedyId && seen.has(key)) continue;
      seen.add(key);
      out.push({ id: m.id, at: m.spot, label: m.id === remedyId ? m.title : '', kind: 'remedy', active: m.id === remedyId });
    }
    return out;
  }, [doc, preview, problemId, remedyId]);

  const onMarker = (id: string) => {
    if (doc?.problems.some(p => p.id === id)) { setProblemId(id); setRemedyId(null); }
  };

  return (
    <Box className="vastu-ed-body">
      <ScrollArea className="vastu-ed-side wide" p="md">
        <DoctorPanel
          doc={doc}
          problemId={problemId}
          remedyId={remedyId}
          onProblem={setProblemId}
          onRemedy={setRemedyId}
          onRearrange={apply}
          onPreview={setPreview}
          onPrint={() => window.print()}
        />
      </ScrollArea>
      <Box className="vastu-ed-main">
        <DoctorPlan state={s} results={results} planSrc={planSrc} layers={layers} onLayers={setLayers} markers={markers} onMarker={onMarker} />
      </Box>
      {doc && (
        <Portal>
          {/* Hidden on screen even if the stylesheet is late; the print rule shows it. */}
          <div className="vastu-doctor-print" style={{ display: 'none' }}>
            <Title order={2} mb="sm">{t('webVastu.doc.printTitle')}</Title>
            <DoctorRemediesSection state={s} results={results} doc={doc} />
          </div>
        </Portal>
      )}
    </Box>
  );
}
