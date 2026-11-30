'use client';

import classes from './StudioRecorder.module.css';

/**
 * Head-and-shoulders outline, eye line (top third) and rule-of-thirds grid, drawn in the
 * camera frame's own aspect so the lines match the recorded picture.
 */
export function FramingGuide({ aspect }: { aspect: number }) {
  const h = 100;
  const w = Math.max(40, Math.round(h * (aspect || 16 / 9)));
  const cx = w / 2;
  // Head: eyes on the upper third line, head about a quarter of the frame tall.
  const headRx = 10;
  const headRy = 13;
  const headCy = h / 3 + 1;
  const chin = headCy + headRy;
  const neck = 5;
  const shoulder = Math.min(w / 2 - 2, 36);
  const body = [
    `M ${cx - neck} ${chin - 1}`,
    `L ${cx - neck} ${chin + 5}`,
    `C ${cx - neck - 6} ${chin + 9}, ${cx - shoulder + 8} ${chin + 10}, ${cx - shoulder + 3} ${chin + 18}`,
    `L ${cx - shoulder} ${h}`,
    `M ${cx + neck} ${chin - 1}`,
    `L ${cx + neck} ${chin + 5}`,
    `C ${cx + neck + 6} ${chin + 9}, ${cx + shoulder - 8} ${chin + 10}, ${cx + shoulder - 3} ${chin + 18}`,
    `L ${cx + shoulder} ${h}`,
  ].join(' ');
  return (
    <svg className={classes.guide} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden data-testid="framing-guide">
      <line className={classes.guideThird} x1={w / 3} y1={0} x2={w / 3} y2={h} vectorEffect="non-scaling-stroke" />
      <line className={classes.guideThird} x1={(2 * w) / 3} y1={0} x2={(2 * w) / 3} y2={h} vectorEffect="non-scaling-stroke" />
      <line className={classes.guideThird} x1={0} y1={(2 * h) / 3} x2={w} y2={(2 * h) / 3} vectorEffect="non-scaling-stroke" />
      <line className={classes.guideEye} x1={0} y1={h / 3} x2={w} y2={h / 3} vectorEffect="non-scaling-stroke" />
      <ellipse className={classes.guideBody} cx={cx} cy={headCy} rx={headRx} ry={headRy} vectorEffect="non-scaling-stroke" />
      <path className={classes.guideBody} d={body} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
