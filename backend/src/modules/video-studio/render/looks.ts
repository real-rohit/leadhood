/**
 * Look presets: a 3D LUT (generated here, also shipped as .cube files in ./luts) plus small
 * eq / colorbalance tweaks. The LUTs are our own maths, free to ship and use.
 */

export const LOOK_IDS = [
  'natural',
  'warm',
  'clean_bright',
  'cinematic',
  'showroom',
  'mono',
] as const;
export type LookId = (typeof LOOK_IDS)[number];

export interface LookPreset {
  id: LookId;
  label: string;
  /** ffmpeg eq options (contrast, brightness, saturation, gamma), applied after the LUT. */
  eq?: {
    contrast?: number;
    brightness?: number;
    saturation?: number;
    gamma?: number;
  };
  /** ffmpeg colorbalance options (rs/gs/bs shadows, rm/gm/bm mids, rh/gh/bh highlights). */
  colorbalance?: Partial<
    Record<'rs' | 'gs' | 'bs' | 'rm' | 'gm' | 'bm' | 'rh' | 'gh' | 'bh', number>
  >;
  /** Pixel transform baked into the LUT: rgb in 0–1 → rgb in 0–1. */
  transform: (r: number, g: number, b: number) => [number, number, number];
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const luma = (r: number, g: number, b: number) =>
  0.2126 * r + 0.7152 * g + 0.0722 * b;
/** Soft S-curve around mid grey; amount 0 = identity. */
const sCurve = (x: number, amount: number) =>
  mix(x, x * x * (3 - 2 * x), amount);
function saturate(
  r: number,
  g: number,
  b: number,
  s: number,
): [number, number, number] {
  const y = luma(r, g, b);
  return [y + (r - y) * s, y + (g - y) * s, y + (b - y) * s];
}

export const LOOKS: Record<LookId, LookPreset> = {
  natural: {
    id: 'natural',
    label: 'Natural',
    eq: { contrast: 1.02, saturation: 1.02 },
    transform: (r, g, b) => {
      [r, g, b] = saturate(r, g, b, 1.05);
      return [
        sCurve(r + 0.008, 0.15),
        sCurve(g, 0.15),
        sCurve(b - 0.008, 0.15),
      ];
    },
  },
  warm: {
    id: 'warm',
    label: 'Warm',
    eq: { saturation: 1.04 },
    colorbalance: { rm: 0.03, bm: -0.03 },
    transform: (r, g, b) => {
      [r, g, b] = saturate(r * 1.06 + 0.01, g * 1.01 + 0.004, b * 0.9, 1.05);
      return [sCurve(r, 0.12), sCurve(g, 0.12), sCurve(b, 0.12)];
    },
  },
  clean_bright: {
    id: 'clean_bright',
    label: 'Clean Bright',
    eq: { brightness: 0.02 },
    transform: (r, g, b) => {
      const lift = (x: number) => Math.pow(clamp01(0.035 + x * 0.975), 0.88);
      [r, g, b] = saturate(lift(r), lift(g), lift(b), 0.97);
      return [r - 0.004, g, b + 0.006];
    },
  },
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic',
    eq: { contrast: 1.04, saturation: 0.95 },
    colorbalance: { rs: -0.03, bs: 0.04, rh: 0.04, bh: -0.03 },
    transform: (r, g, b) => {
      const y = luma(r, g, b);
      const shadow = (1 - y) * (1 - y) * 0.06;
      const high = y * y * 0.06;
      r = r - shadow + high;
      g = g + shadow * 0.3 + high * 0.3;
      b = b + shadow - high;
      [r, g, b] = saturate(r, g, b, 0.92);
      const fade = (x: number) => 0.03 + sCurve(clamp01(x), 0.25) * 0.96;
      return [fade(r), fade(g), fade(b)];
    },
  },
  showroom: {
    id: 'showroom',
    label: 'Showroom',
    eq: { contrast: 1.05, saturation: 1.08 },
    transform: (r, g, b) => {
      [r, g, b] = saturate(r, g, b, 1.18);
      const pop = (x: number) => Math.pow(sCurve(clamp01(x), 0.2), 0.95);
      return [pop(r), pop(g), pop(b + 0.004)];
    },
  },
  mono: {
    id: 'mono',
    label: 'Black and white',
    eq: { contrast: 1.06 },
    transform: (r, g, b) => {
      const y = sCurve(clamp01(luma(r, g, b)), 0.2);
      return [y, y, y];
    },
  },
};

/** Names the studio core and the editor use for the same looks. */
const LOOK_ALIASES: Record<string, LookId> = {
  auto: 'natural',
  cool: 'clean_bright',
  vivid: 'showroom',
  black_and_white: 'mono',
};

/** "Clean Bright", "clean-bright", "CLEAN_BRIGHT" → clean_bright. Unknown / "none" → null. */
export function resolveLook(
  preset: string | undefined | null,
): LookPreset | null {
  const id = String(preset ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return (LOOKS as Record<string, LookPreset>)[LOOK_ALIASES[id] ?? id] ?? null;
}

export const LUT_SIZE = 17;

/** Adobe/Resolve .cube text for a look (R changes fastest, as the format requires). */
export function lutCube(look: LookPreset, size = LUT_SIZE): string {
  const lines = [
    `TITLE "Leadhood ${look.label}"`,
    `# Leadhood Video Studio look — free to use.`,
    `LUT_3D_SIZE ${size}`,
    'DOMAIN_MIN 0.0 0.0 0.0',
    'DOMAIN_MAX 1.0 1.0 1.0',
  ];
  const n = size - 1;
  for (let bi = 0; bi < size; bi++)
    for (let gi = 0; gi < size; gi++)
      for (let ri = 0; ri < size; ri++) {
        const out = look.transform(ri / n, gi / n, bi / n).map(clamp01);
        lines.push(out.map((v) => v.toFixed(6)).join(' '));
      }
  return lines.join('\n') + '\n';
}

/** File name of a look's shipped LUT (in ./luts). */
export const lutFileName = (id: LookId) => `${id}.cube`;
