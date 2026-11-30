'use client';

import { useState } from 'react';
import { ActionIcon, Button, Image, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useResolvedMediaUrl } from '@/hooks/useResolvedMediaUrl';
import { VastuService, type VastuStoneProduct } from '@/services/vastu.service';
import { IconArrowsExchange, IconChevronDown, IconChevronRight, IconDoor, IconPrinter } from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { ELEMENTS, ELEMENT_INFO, scoreBand, type DoctorProblem, type DoctorReport, type Element, type Rearrange, type Remedy } from '../lib';
import { useRearrangeLabel } from './DoctorReport';
import '../vastu-screens.css';

const SEV_RANK = { severe: 0, major: 1, minor: 2 } as const;

type Props = {
  doc: DoctorReport | null;
  problemId: string | null;
  remedyId: string | null;
  onProblem: (id: string | null) => void;
  onRemedy: (id: string | null) => void;
  onRearrange: (x: Rearrange) => void;
  onPreview: (x: Rearrange | null) => void;
  onPrint: () => void;
};

function StoneTile({ p }: { p: VastuStoneProduct }) {
  const img = useResolvedMediaUrl(p.images?.[0] ?? null, null, null, { previewWidth: 200 });
  return (
    <div className="vs-remedy-stone">
      {img.url ? <Image src={img.url} alt="" loading="lazy" /> : <div className="vs-remedy-stone-empty" />}
      <span>{p.name}</span>
    </div>
  );
}

/** Catalog stones in the colours of a remedy's element (earth → yellow / beige, water → blue / black…): what to offer. */
function RemedyStones({ element }: { element: Element }) {
  const { t } = useT();
  const colours = ELEMENT_INFO[element].colours;
  const q = useQuery({
    queryKey: ['vastu', 'remedy-stones', element],
    queryFn: async () => {
      for (const c of colours) {
        const r = await VastuService.stones({ search: c });
        const items = r.items.filter(p => p.images?.length).slice(0, 4);
        if (items.length) return { colour: c, items };
      }
      return { colour: colours[0], items: [] as VastuStoneProduct[] };
    },
    staleTime: 10 * 60_000,
  });
  if (q.isLoading) return <Loader size="xs" mt={8} />;
  if (!q.data?.items.length) return null;
  return (
    <div onClick={e => e.stopPropagation()} style={{ marginTop: 10 }}>
      <Text size="xs" fw={600} c="var(--color-status-success-fg)">{t('webVastu.doc.remedyStones', { colour: q.data.colour })}</Text>
      <div className="vs-remedy-stones">{q.data.items.map(p => <StoneTile key={p.id} p={p} />)}</div>
    </div>
  );
}

/** One remedy: title, what to do, then where / what you need / element / ruler. Click = show it on the plan. */
function RemedyCard({ m, active, onClick }: { m: Remedy; active: boolean; onClick: () => void }) {
  const { t } = useT();
  const prio = m.priority === 1 ? 'vs-sev-severe' : m.priority === 2 ? 'vs-sev-major' : 'vs-is-none';
  return (
    <div
      role="button" tabIndex={0} aria-pressed={active} onClick={onClick}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      className={`vs-remedy vs-focus${active ? ' is-active' : ''}`}
    >
      <div className="vs-remedy-top">
        <span className="vs-remedy-title">{m.title}</span>
        <span className={`vs-pill ${prio}`}>{t(`webVastu.doc.prio_${m.priority}` as never)}</span>
      </div>
      <p className="vs-remedy-what">{m.what}</p>
      <dl className="vs-remedy-facts">
        <dt>{t('webVastu.doc.where')}</dt><dd>{m.where}</dd>
        {m.materials.length > 0 && <><dt>{t('webVastu.doc.materials')}</dt><dd>{m.materials.join(', ')}</dd></>}
        <dt>{t('webVastu.doc.element')}</dt>
        <dd><span className={`vs-element-dot vs-el-${m.element}`} style={{ display: 'inline-block', marginRight: 5 }} />{t(`webVastu.doc.el_${m.element}` as never)}</dd>
        <dt>{t('webVastu.doc.ruler')}</dt><dd>{m.ruler}</dd>
      </dl>
      {active && <RemedyStones element={m.element} />}
    </div>
  );
}

/** "Remedies (upay): n" that opens the remedy list. */
function Upay({ remedies, open: open0, remedyId, onRemedy }: { remedies: Remedy[]; open: boolean; remedyId: string | null; onRemedy: (id: string | null) => void }) {
  const { t } = useT();
  const [open, setOpen] = useState(open0);
  return (
    <div>
      <button type="button" className="vs-upay-toggle vs-focus" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <IconChevronRight size={14} />{t('webVastu.doc.upayN', { n: remedies.length })}
      </button>
      {open && (
        <Stack gap={6} mt={4}>
          {remedies.map(m => <RemedyCard key={m.id} m={m} active={remedyId === m.id} onClick={() => onRemedy(remedyId === m.id ? null : m.id)} />)}
        </Stack>
      )}
    </div>
  );
}

function FixButton({ x, primary, onRearrange, onPreview }: { x: Rearrange; primary: boolean; onRearrange: (x: Rearrange) => void; onPreview: (x: Rearrange | null) => void }) {
  const label = useRearrangeLabel();
  return (
    <Button
      className="vs-fix-btn" fullWidth justify="space-between" color="teal" size="sm"
      variant={primary ? 'filled' : 'light'}
      leftSection={x.kind === 'door' ? <IconDoor size={16} /> : <IconArrowsExchange size={16} />}
      rightSection={x.kind === 'room-move' && x.option.gain > 0 ? <span className="vs-fix-gain">+{Math.round(x.option.gain)}</span> : undefined}
      onMouseEnter={() => onPreview(x)} onMouseLeave={() => onPreview(null)} onFocus={() => onPreview(x)} onBlur={() => onPreview(null)}
      onClick={() => { onPreview(null); onRearrange(x); }}
    >
      {label(x)}
    </Button>
  );
}

/** One problem: severity stripe + title; the best fix is the main button even while closed; details open below. */
function IssueItem({ p, open, onToggle, remedyId, onRemedy, onRearrange, onPreview }: {
  p: DoctorProblem; open: boolean; onToggle: () => void; remedyId: string | null;
  onRemedy: (id: string | null) => void; onRearrange: (x: Rearrange) => void; onPreview: (x: Rearrange | null) => void;
}) {
  const { t } = useT();
  const movable = p.kind === 'room' || p.kind === 'brahma' || p.kind === 'door';
  const [best, ...more] = movable ? p.rearrange : [];
  const bodyId = `vs-issue-${p.id}`;
  return (
    <div className={`vs-issue vs-sev-${p.severity}${open ? ' is-open' : ''}`}>
      <button type="button" className="vs-issue-head" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
        <div className="vs-issue-title">
          {p.title}
          <div className="vs-issue-sub">
            <span className="vs-pill">{t(`webVastu.doc.sev_${p.severity}` as never)}</span>
            {p.zone && p.kind !== 'habits' && <span className="vs-pill vs-is-none">{p.zone === 'centre' ? t('webVastu.doc.zoneCentre') : p.zone}</span>}
            {p.remedies.length > 0 && <span className="vs-pill vs-is-none">{t('webVastu.doc.upayN', { n: p.remedies.length })}</span>}
          </div>
        </div>
        <IconChevronDown size={18} className="vs-issue-chev" aria-hidden />
      </button>
      {best && <div className="vs-issue-fix"><FixButton x={best} primary onRearrange={onRearrange} onPreview={onPreview} /></div>}
      {open && (
        <div className="vs-issue-body" id={bodyId}>
          <p className="vs-issue-reason">{p.reason}</p>
          {more.length > 0 && (
            <Stack gap={6}>
              <span className="vs-issue-label">{t('webVastu.doc.otherFixes')}</span>
              {more.map((x, i) => <FixButton key={i} x={x} primary={false} onRearrange={onRearrange} onPreview={onPreview} />)}
            </Stack>
          )}
          {movable && !best && <Text size="sm" c="dimmed">{t('webVastu.doc.rearrangeNone')}</Text>}
          {p.remedies.length > 0 && <Upay remedies={p.remedies} open={p.kind === 'habits' || !best} remedyId={remedyId} onRemedy={onRemedy} />}
        </div>
      )}
    </div>
  );
}

function ScoreRing({ value }: { value: number | null }) {
  const R = 36, C = 2 * Math.PI * R;
  const band = value == null ? 'none' : scoreBand(value);
  return (
    <div className={`vs-ring vs-is-${band}`}>
      <svg viewBox="0 0 84 84" aria-hidden>
        <circle className="vs-ring-track" cx={42} cy={42} r={R} fill="none" strokeWidth={8} />
        {value != null && (
          <circle className="vs-ring-val" cx={42} cy={42} r={R} fill="none" strokeWidth={8} strokeLinecap="round"
            strokeDasharray={C} strokeDashoffset={C * (1 - Math.max(0, Math.min(100, value)) / 100)} />
        )}
      </svg>
      <div className="vs-ring-num"><div><b>{value ?? '–'}</b><small>/ 100</small></div></div>
    </div>
  );
}

/** Left side of the doctor: the score, the fixes worst first, then five elements and facing. */
export function DoctorPanel({ doc, problemId, remedyId, onProblem, onRemedy, onRearrange, onPreview, onPrint }: Props) {
  const { t } = useT();

  if (!doc) {
    return (
      <div className="vs-doc">
        <div className="vs-card">
          <h2 className="vs-doc-verdict">{t('webVastu.doc.title')}</h2>
          <Text size="sm" c="dimmed" mt={4}>{t('webVastu.doc.noResults')}</Text>
        </div>
      </div>
    );
  }

  const b = doc.breakdown;
  const parts: [string, number | null][] = [
    [t('webVastu.doc.partRooms'), b.rooms], [t('webVastu.doc.partDoor'), b.door], [t('webVastu.doc.partShape'), b.shape],
    [t('webVastu.doc.partBrahma'), b.brahma], [t('webVastu.doc.partElements'), b.elements],
  ];
  const real = doc.problems.filter(p => p.kind !== 'habits');
  // Worst first; habits always last. Array.sort is stable, so the engine's own weight order holds inside a severity.
  const ranked = [...doc.problems].sort((x, y) =>
    (x.kind === 'habits' ? 1 : 0) - (y.kind === 'habits' ? 1 : 0) || SEV_RANK[x.severity] - SEV_RANK[y.severity]);
  const count = (sev: keyof typeof SEV_RANK) => real.filter(p => p.severity === sev).length;
  const counts = [['severe', count('severe')], ['major', count('major')], ['minor', count('minor')]] as const;
  const band = b.overall == null ? 'none' : scoreBand(b.overall);

  return (
    <div className="vs-doc">
      <section className="vs-card" aria-label={t('webVastu.doc.breakdown')}>
        <div className="vs-doc-hero-top">
          <ScoreRing value={b.overall} />
          <div style={{ minWidth: 0 }}>
            <h2 className="vs-doc-verdict">{t(`webVastu.doc.verdict_${band}` as never)}</h2>
            <div className="vs-doc-counts">
              {counts.filter(([, n]) => n > 0).map(([sev, n]) => (
                <span key={sev} className={`vs-pill vs-sev-${sev}`}>{t(`webVastu.doc.count_${sev}` as never, { n })}</span>
              ))}
              {!real.length && <span className="vs-pill vs-is-good">{t('webVastu.doc.countNone')}</span>}
            </div>
          </div>
          <Tooltip label={t('webVastu.doc.print')}>
            <ActionIcon className="vs-doc-print" variant="default" size="lg" onClick={onPrint} aria-label={t('webVastu.doc.print')}>
              <IconPrinter size={18} />
            </ActionIcon>
          </Tooltip>
        </div>
        <div className="vs-doc-parts">
          {parts.map(([name, v]) => (
            <div key={name} style={{ display: 'contents' }}>
              <span className="vs-doc-part-name">{name}</span>
              <div className={`vs-meter vs-is-${v == null ? 'none' : scoreBand(v)}`}><span style={{ width: `${v ?? 0}%` }} /></div>
              <span className={`vs-doc-part-val${v == null ? ' is-none' : ''}`}>{v ?? '–'}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="vs-doc-section-head">
        <h3 className="vs-h">{t('webVastu.doc.fixRanked', { n: real.length })}</h3>
      </div>
      {!real.length && <div className="vs-doc-ok">{t('webVastu.doc.noProblems')}</div>}
      <Stack gap={8}>
        {ranked.map(p => (
          <IssueItem
            key={p.id} p={p} open={problemId === p.id} remedyId={remedyId} onRemedy={onRemedy} onRearrange={onRearrange} onPreview={onPreview}
            onToggle={() => { onProblem(problemId === p.id ? null : p.id); onRemedy(null); }}
          />
        ))}
      </Stack>

      <section className="vs-card">
        <h3 className="vs-h">{t('webVastu.doc.elementsTitle')}</h3>
        <Text size="xs" c="dimmed" mt={2}>{t('webVastu.doc.elementsHint')}</Text>
        <div className="vs-elements">
          {ELEMENTS.map(e => {
            const pe = doc.elements.per[e];
            return (
              <div key={e} className="vs-element">
                <span className="vs-element-name"><span className={`vs-element-dot vs-el-${e}`} />{t(`webVastu.doc.el_${e}` as never)}</span>
                <span className="vs-element-val">{pe.score ?? '–'}</span>
                <div className={`vs-meter vs-is-${pe.score == null ? 'none' : scoreBand(pe.score)}`}><span style={{ width: `${pe.score ?? 0}%` }} /></div>
                {pe.clashes > 0 && <span className="vs-element-clash">{t('webVastu.doc.elClashes', { n: pe.clashes })}</span>}
              </div>
            );
          })}
        </div>
      </section>

      <section className={`vs-card vs-is-${doc.facing.info.fx}`}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="vs-pill">{doc.facing.zone}</span>
          <h3 className="vs-h">{t('webVastu.doc.facingTitle', { zone: doc.facing.zone })}</h3>
        </div>
        <p className="vs-issue-reason" style={{ marginTop: 6 }}>{doc.facing.info.note}</p>
        {doc.facing.remedies.length > 0 && (
          <div style={{ marginTop: 6 }}>
            <Upay remedies={doc.facing.remedies} open={false} remedyId={remedyId} onRemedy={onRemedy} />
          </div>
        )}
      </section>

      <p className="vs-doc-note">{t('webVastu.doc.disclaimer')}</p>
    </div>
  );
}
