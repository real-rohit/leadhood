/**
 * Overlay styles, injected once as a <style> tag (the engine also runs on plain fixture pages).
 * Colours are design tokens only (`var(--color-*)`, the theme's `--mantine-color-*` with a token
 * fallback); durations are the `--motion-*` variables, which drop to 0ms under OS reduced motion
 * and the member's Animations switch (the glow then stands still, the shimmer stops).
 */
export const STYLE_ID = 'agent-cursor-style';

/** Theme hues for the edge glow and the bar's live dot (fallbacks for bare fixture pages). */
const HUE_A = 'var(--mantine-color-primary-4, var(--color-action-primary))';
const HUE_B = 'var(--mantine-color-series5-4, var(--color-hud-cyan))';
const HUE_C = 'var(--mantine-color-highlight-4, var(--color-action-primary-soft))';
const HUE_D = 'var(--mantine-color-accent-4, var(--color-hud-cyan-glow))';
/** Any opaque colour works for a mask; this keeps the file free of colour literals. */
const SOLID = 'linear-gradient(var(--color-text-primary) 0 0)';
const GLASS_DARK = 'color-mix(in srgb, var(--color-bg-inverse) 74%, transparent)';
const GLASS_LIGHT = 'color-mix(in srgb, var(--color-bg-card) 78%, transparent)';
const HAIRLINE = 'color-mix(in srgb, var(--color-text-inverse) 18%, transparent)';

export const AGENT_CURSOR_CSS = `
@property --ac-angle { syntax: '<angle>'; inherits: true; initial-value: 0deg; }

.ac-root { position: fixed; inset: 0; pointer-events: none; z-index: var(--vq-z-agent-cursor, 2147483000); }
.ac-root[data-active="false"] { visibility: hidden; }

/* Siri-style edge glow: a slowly turning conic gradient, masked to a thin edge, with a blurred
   twin for the bloom. Only the angle animates (no animated filter). */
.ac-glow { position: fixed; inset: 0; opacity: 0; transition: top var(--motion-spatial) var(--motion-curve-standard);
  animation: ac-turn calc(var(--motion-loop-breathe) * 1.6) linear infinite backwards; }
.ac-glow i { position: absolute; inset: 0; border-radius: 14px; box-sizing: border-box;
  background: conic-gradient(from var(--ac-angle), ${HUE_A}, ${HUE_B}, ${HUE_C}, ${HUE_D}, ${HUE_A});
  -webkit-mask: ${SOLID} content-box, ${SOLID}; -webkit-mask-composite: xor;
  mask: ${SOLID} content-box exclude, ${SOLID}; }
.ac-glow .ac-edge { padding: 3px; }
.ac-glow .ac-bloom { padding: 14px; filter: blur(12px); opacity: 0.35;
  animation: ac-breathe var(--motion-loop-breathe) ease-in-out infinite backwards; }
.ac-root[data-paused="true"] .ac-glow { animation-play-state: paused; }
.ac-root[data-paused="true"] .ac-glow .ac-bloom { animation-play-state: paused; opacity: 0.15; }
@keyframes ac-turn { to { --ac-angle: 360deg; } }
@keyframes ac-breathe { 0%, 100% { opacity: 0.35; } 50% { opacity: 0.22; } }

/* The cursor: a crisp vector arrow with a soft shadow, an AI spark, and an I-beam while typing. */
.ac-cursor { position: fixed; left: 0; top: 0; width: 34px; height: 40px; opacity: 0; will-change: transform; }
.ac-cursor svg { display: block; overflow: visible; filter: drop-shadow(0 3px 6px var(--color-overlay-scrim)) drop-shadow(0 1px 1px var(--color-overlay-scrim)); }
.ac-cursor .ac-arrow { fill: var(--color-action-primary); stroke: var(--color-text-inverse); stroke-width: 1.75; stroke-linejoin: round; paint-order: stroke; }
.ac-cursor .ac-spark { fill: ${HUE_B}; stroke: var(--color-text-inverse); stroke-width: 1.25; stroke-linejoin: round; transform-origin: 27px 9px;
  animation: ac-twinkle calc(var(--motion-loop-breathe) / 2) ease-in-out infinite backwards; }
.ac-cursor .ac-ibeam { opacity: 0; stroke: var(--color-action-primary); stroke-width: 2.25; stroke-linecap: round; fill: none; }
.ac-cursor .ac-ibeam-halo { opacity: 0; stroke: var(--color-text-inverse); stroke-width: 5; stroke-linecap: round; fill: none; }
.ac-cursor[data-mode="type"] .ac-arrow { opacity: 0; }
.ac-cursor[data-mode="type"] .ac-ibeam, .ac-cursor[data-mode="type"] .ac-ibeam-halo { opacity: 1; }
.ac-cursor[data-mode="type"] .ac-ibeam { animation: ac-caret calc(var(--motion-loop-breathe) / 4) steps(2, jump-none) infinite backwards; }
.ac-cursor .ac-arrow, .ac-cursor .ac-ibeam, .ac-cursor .ac-ibeam-halo { transition: opacity var(--motion-effects-fast) var(--motion-curve-standard); }
@keyframes ac-twinkle { 50% { transform: scale(0.72) rotate(45deg); } }
@keyframes ac-caret { 50% { stroke-opacity: 0.25; } }

/* A short comet trail behind the moving cursor. */
.ac-dot { position: fixed; left: 0; top: 0; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; opacity: 0;
  background: ${HUE_B}; box-shadow: 0 0 10px ${HUE_A}; will-change: transform, opacity; }

.ac-ripple { position: fixed; left: 0; top: 0; width: 0; height: 0; border-radius: 50%; opacity: 0;
  border: 2.5px solid var(--color-action-primary); background: var(--color-action-primary-faint); }
.ac-ripple + .ac-ripple { background: none; border-width: 1.5px; }

.ac-ring { position: fixed; left: 0; top: 0; width: 0; height: 0; opacity: 0; border-radius: 12px;
  box-shadow: 0 0 0 2.5px var(--color-action-primary), 0 0 0 8px var(--color-action-primary-soft), 0 0 28px 6px ${HUE_B}; }

/* Narration: a glass pill that eases after the cursor and steps around the target. */
.ac-pill { position: fixed; left: 0; top: 0; opacity: 0; max-width: min(420px, calc(100vw - 32px));
  padding: 9px 18px 9px 34px; border-radius: 999px; background: ${GLASS_DARK}; color: var(--color-text-inverse);
  -webkit-backdrop-filter: blur(20px) saturate(180%); backdrop-filter: blur(20px) saturate(180%);
  font-family: inherit; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.3;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  box-shadow: 0 10px 34px var(--color-overlay-scrim), inset 0 0 0 1px ${HAIRLINE}, inset 0 1px 0 ${HAIRLINE}; will-change: transform; }
.ac-pill::before { content: ''; position: absolute; left: 16px; top: 50%; width: 10px; height: 10px; margin-top: -5px; border-radius: 50%;
  background: conic-gradient(from var(--ac-angle), ${HUE_A}, ${HUE_B}, ${HUE_C}, ${HUE_D}, ${HUE_A});
  animation: ac-turn calc(var(--motion-loop-breathe) / 3) linear infinite backwards; }

/* Control bar: glass, live dot, Pause / Take over / Stop, a progress line with a shimmer. */
.ac-bar { position: fixed; top: 36px; left: 50%; transform: translateX(-50%); opacity: 0; pointer-events: none; overflow: hidden;
  transition: top var(--motion-spatial) var(--motion-curve-standard);
  display: flex; align-items: center; gap: 4px; height: 32px; box-sizing: border-box; padding: 2px 2px 2px 12px; border-radius: 999px;
  background: ${GLASS_LIGHT}; color: var(--color-text-primary);
  -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%);
  box-shadow: 0 6px 18px color-mix(in srgb, var(--color-overlay-scrim) 45%, transparent), inset 0 0 0 1px var(--color-border-default), inset 0 1px 0 var(--color-bg-card);
  font-family: inherit; max-width: calc(100vw - 32px); }
.ac-root[data-active="true"] .ac-bar { pointer-events: auto; }
.ac-bar-dot { flex: none; width: 9px; height: 9px; border-radius: 50%;
  background: conic-gradient(from var(--ac-angle), ${HUE_A}, ${HUE_B}, ${HUE_C}, ${HUE_D}, ${HUE_A});
  box-shadow: 0 0 10px ${HUE_B}; animation: ac-turn calc(var(--motion-loop-breathe) / 3) linear infinite backwards; }
.ac-root[data-paused="true"] .ac-bar-dot { animation-play-state: paused; filter: grayscale(1); }
.ac-bar-msg { font-size: 13.5px; font-weight: 600; letter-spacing: -0.005em; padding: 0 8px 0 4px; white-space: nowrap; }
.ac-bar button { display: inline-flex; align-items: center; gap: 6px; height: 28px; min-width: 28px; padding: 0 12px; border-radius: 999px;
  font-family: inherit; font-size: 13px; font-weight: 600; line-height: 1; cursor: pointer;
  border: 0; background: color-mix(in srgb, var(--color-text-primary) 7%, transparent); color: var(--color-text-primary);
  transition: background var(--motion-effects-fast) var(--motion-curve-standard), transform var(--motion-effects-fast) var(--motion-curve-standard); }
.ac-bar button svg { width: 12px; height: 12px; flex: none; fill: currentColor; }
.ac-bar button:hover { background: color-mix(in srgb, var(--color-text-primary) 12%, transparent); }
.ac-bar button:active { transform: scale(0.95); }
.ac-bar button:focus-visible { outline: 3px solid var(--color-action-focus-ring); outline-offset: 2px; }
.ac-bar button[data-ac="resume"] { background: var(--color-action-primary); color: var(--color-text-on-primary); }
.ac-bar button[data-ac="stop"] { color: var(--color-status-danger-fg); background: var(--color-status-danger-bg); }
.ac-bar button[hidden] { display: none; }
.ac-progress { position: absolute; left: 16px; right: 16px; bottom: 1px; height: 2px; border-radius: 3px; overflow: hidden;
  background: color-mix(in srgb, var(--color-text-primary) 8%, transparent); }
.ac-progress-fill { height: 100%; width: 0; border-radius: inherit; transform-origin: left;
  background: linear-gradient(90deg, ${HUE_A}, ${HUE_B}, ${HUE_A}); background-size: 200% 100%;
  transition: width var(--motion-spatial) var(--motion-curve-standard);
  animation: ac-shimmer calc(var(--motion-loop-breathe) / 3) linear infinite backwards; }
.ac-root[data-paused="true"] .ac-progress-fill { animation-play-state: paused; }
@keyframes ac-shimmer { from { background-position: 200% 0; } to { background-position: 0 0; } }

/* While the agent drives, the dock's tooltips and hints stay out of the way. */
html.ac-driving .vq-tip, html.ac-driving .vq-dock-hint { visibility: hidden !important; }
`;
