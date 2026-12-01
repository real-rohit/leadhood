'use client';

import { useState } from 'react';
import { Button } from '@mantine/core';
import {
  IconAdjustments, IconArrowDown, IconArrowLeft, IconArrowRight, IconArrowUp, IconChevronDown, IconDoor, IconRotate2, IconRotateClockwise2,
} from '@tabler/icons-react';
import { useT } from '@/i18n/app';
import { FXLABEL, ZNAME, combine, frontChoices, moveLL, scoreBand, type Results, type Side, type VastuState } from '../lib';
import '../vastu-screens.css';

type Props = {
  state: VastuState;
  results: Results;
  onFront: (side: Side) => void;
  patch: (p: Partial<VastuState> | ((s: VastuState) => Partial<VastuState> | null)) => void;
};

const CONF = { high: 'good', medium: 'ok', low: 'bad' } as const;

/**
 * Facing card in the side panel. The facing degree is the one big number (it is what this step settles); the front
 * choice sits right under it, then the main door (or what to do next when it is not marked) and fine-tune.
 */
export function ResultCard({ state: s, results: r, onFront, patch }: Props) {
  const { t } = useT();
  const [fine, setFine] = useState(false);
  const band = r.score != null ? scoreBand(r.score) : null;
  const nudge = (dr: number, east = 0, north = 0) => patch(cur => ({
    manual: true,
    rot: dr ? Math.round(((cur.rot + dr) % 360 + 360) % 360 * 10) / 10 : cur.rot,
    center: (east || north) && cur.center ? moveLL(cur.center, east * 0.25, north * 0.25) : cur.center,
  }));

  return (
    <div className="vs-result">
      <div className="vs-result-top">
        <div style={{ minWidth: 0 }}>
          <div className="vs-result-label">{t('webVastu.ed.facing')}</div>
          <div className="vs-result-face">
            <span className="vs-result-deg">{r.face.toFixed(1)}°</span>
            <span className="vs-result-zone"><b>{r.z16}</b> {ZNAME[r.z16]}</span>
          </div>
        </div>
        {r.score != null && band && (
          <div className={`vs-result-score vs-is-${band}`}>
            <div className="vs-result-label">{t('webVastu.ed.score')}</div>
            <div className="vs-result-score-num" style={{ marginTop: 4 }}>{r.score}<small> / 100</small></div>
            <div className="vs-meter"><span style={{ width: `${r.score}%` }} /></div>
            {r.issues.length > 0 && <div className="vs-result-label">{t('webVastu.ed.fixesCount', { n: r.issues.length })}</div>}
          </div>
        )}
      </div>

      <div>
        <div className="vs-result-label">{t('webVastu.ed.frontAsk')}</div>
        <div className="vs-front" role="group" aria-label={t('webVastu.ed.frontAsk')}>
          {frontChoices(s).map(c => (
            <button key={c.side} type="button" className="vs-front-btn" aria-pressed={c.side === r.side} onClick={() => onFront(c.side)}>
              <b>{c.zone}</b>
              <span>{c.b.toFixed(1)}°</span>
            </button>
          ))}
        </div>
      </div>

      {r.door ? (
        <div className={`vs-result-row vs-is-${r.door.pada.fx}`}>
          <div className="vs-result-row-main">
            <IconDoor size={20} className="vs-result-row-icon" />
            <div className="vs-result-row-text">
              {t('webVastu.ed.mainDoor')}: <b>{r.door.pada.code} {r.door.pada.name}</b>
              <small className="vs-num">{r.door.b.toFixed(1)}°</small>
            </div>
          </div>
          <span className="vs-pill">{FXLABEL[r.door.pada.fx]}</span>
        </div>
      ) : (
        <div className="vs-result-row is-todo">
          <div className="vs-result-row-main">
            <IconDoor size={20} className="vs-result-row-icon" />
            <div className="vs-result-row-text">
              <b>{t('webVastu.ed.doorTodo')}</b>
              <small>{t('webVastu.ed.doorTodoHint')}</small>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        {s.auto ? <span className={`vs-pill vs-is-${CONF[s.auto.conf]}`}>{t('webVastu.ed.confidence', { c: s.auto.conf })}</span> : <span />}
        <Button
          size="compact-sm" variant="subtle" color="gray" aria-expanded={fine}
          leftSection={<IconAdjustments size={14} />}
          rightSection={<IconChevronDown size={14} style={{ transform: fine ? 'rotate(180deg)' : undefined }} />}
          onClick={() => setFine(f => !f)}
        >
          {t('webVastu.ed.fine')}
        </Button>
      </div>
      {fine && (
        <div className="vs-result-fine">
          <div className="vs-result-label">{t('webVastu.ed.rotateNow', { deg: s.rot.toFixed(1) })}</div>
          <div className="vs-result-fine-grid">
            {[-1, -0.1, 0.1, 1].map(d => (
              <Button key={d} size="compact-sm" variant="default" px={4} onClick={() => nudge(d)}
                leftSection={d < 0 ? <IconRotate2 size={14} /> : <IconRotateClockwise2 size={14} />}>
                {Math.abs(d)}°
              </Button>
            ))}
          </div>
          <div className="vs-result-label">{t('webVastu.ed.moveStep')}</div>
          <div className="vs-result-fine-grid">
            <Button size="compact-sm" variant="default" px={4} leftSection={<IconArrowUp size={14} />} onClick={() => nudge(0, 0, 1)}>N</Button>
            <Button size="compact-sm" variant="default" px={4} leftSection={<IconArrowDown size={14} />} onClick={() => nudge(0, 0, -1)}>S</Button>
            <Button size="compact-sm" variant="default" px={4} leftSection={<IconArrowLeft size={14} />} onClick={() => nudge(0, -1, 0)}>W</Button>
            <Button size="compact-sm" variant="default" px={4} leftSection={<IconArrowRight size={14} />} onClick={() => nudge(0, 1, 0)}>E</Button>
          </div>
          {s.manual && s.raw && (
            <Button size="compact-sm" variant="light" onClick={() => patch(cur => { const n = { ...cur, manual: false }; return { manual: false, ...(combine(n.raw, n) ?? {}) }; })}>
              {t('webVastu.ed.backToAuto')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
