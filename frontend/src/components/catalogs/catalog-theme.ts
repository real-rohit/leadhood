export type CatalogTheme = {
  backgroundColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  accentColor: string;
  headerBackground: string;
};

export type CatalogSettings = {
  whatsappTemplate?: string;
  showPrices?: boolean;
  theme?: Partial<CatalogTheme>;
};

export type CatalogProduct = {
  id: string;
  name: string;
  slug?: string;
  description?: string | null;
  type?: string;
  basePrice?: string | number | null;
  currency?: string | null;
  unit?: string | null;
  images?: string[] | null;
  videos?: string[] | null;
  isFeatured?: boolean;
  categoryId?: string | null;
  categoryName?: string | null;
  position?: number;
};

export type PublicCatalog = {
  id?: string;
  name: string;
  slug: string;
  description?: string | null;
  isPublic?: boolean;
  isActive?: boolean;
  settings?: CatalogSettings | Record<string, any> | null;
  companyName?: string | null;
  logoUrl?: string | null;
  organizationName?: string | null;
  products?: CatalogProduct[];
};

export const DEFAULT_CATALOG_THEME: CatalogTheme = {
  backgroundColor: '#09090b',
  surfaceColor: '#18181b',
  textColor: '#fafafa',
  mutedTextColor: '#a1a1aa',
  accentColor: '#6366f1',
  headerBackground: '#0c0a1f',
};

export const CATALOG_THEME_PRESETS: Array<{
  id: string;
  label: string;
  theme: CatalogTheme;
}> = [
  {
    id: 'dark',
    label: 'Dark',
    theme: DEFAULT_CATALOG_THEME,
  },
  {
    id: 'light',
    label: 'Light',
    theme: {
      backgroundColor: '#f8fafc',
      surfaceColor: '#ffffff',
      textColor: '#0f172a',
      mutedTextColor: '#64748b',
      accentColor: '#4f46e5',
      headerBackground: '#eef2ff',
    },
  },
  {
    id: 'warm',
    label: 'Warm',
    theme: {
      backgroundColor: '#faf6f1',
      surfaceColor: '#ffffff',
      textColor: '#3f2e1f',
      mutedTextColor: '#8b7355',
      accentColor: '#c2410c',
      headerBackground: '#fff7ed',
    },
  },
  {
    id: 'forest',
    label: 'Forest',
    theme: {
      backgroundColor: '#0f1f17',
      surfaceColor: '#163024',
      textColor: '#ecfdf5',
      mutedTextColor: '#6ee7b7',
      accentColor: '#10b981',
      headerBackground: '#052e16',
    },
  },
];

export function mergeCatalogTheme(
  theme?: Partial<CatalogTheme> | null,
): CatalogTheme {
  return { ...DEFAULT_CATALOG_THEME, ...(theme || {}) };
}

function parseHexColor(input: string): [number, number, number] | null {
  const hex = input.trim().replace('#', '');
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
    ];
  }
  if (!/^[0-9a-f]{6}/i.test(hex)) return null;
  const n = parseInt(hex.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function catalogColorLuminance(color: string): number {
  const rgb = parseHexColor(color);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((channel) => {
    const s = channel / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: number, b: number): number {
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour that stays readable on a hex background in any catalogue theme. */
export function catalogOnColor(bg: string): '#0f172a' | '#fafafa' {
  const bgLum = catalogColorLuminance(bg);
  const dark = '#0f172a' as const;
  const light = '#fafafa' as const;
  return contrastRatio(bgLum, catalogColorLuminance(dark)) >=
    contrastRatio(bgLum, catalogColorLuminance(light))
    ? dark
    : light;
}

export function catalogColorScheme(theme: CatalogTheme): 'light' | 'dark' {
  return catalogColorLuminance(theme.backgroundColor) > 0.45 ? 'light' : 'dark';
}

export function catalogChipStyle(
  theme: CatalogTheme,
  selected: boolean,
): { background: string; color: string; border: string } {
  if (selected) {
    return {
      background: theme.accentColor,
      color: catalogOnColor(theme.accentColor),
      border: `1px solid ${theme.accentColor}`,
    };
  }
  return {
    background: 'transparent',
    color: theme.textColor,
    border: `1.5px solid ${theme.mutedTextColor}99`,
  };
}

export function catalogShareUrl(slug: string): string {
  if (typeof window === 'undefined') return `/catalog/${slug}`;
  return `${window.location.origin}/catalog/${slug}`;
}

export function catalogShareMessage(name: string, link: string): string {
  const title = (name || 'our catalogue').trim();
  return `Here's our catalogue — ${title}\n${link}`;
}

export function formatCatalogPrice(
  basePrice?: string | number | null,
  currency?: string | null,
  unit?: string | null,
): string {
  const n = Number(basePrice ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 'Price on Request';
  const curr = currency || 'INR';
  const formatted = n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return unit ? `${curr} ${formatted} / ${unit}` : `${curr} ${formatted}`;
}
