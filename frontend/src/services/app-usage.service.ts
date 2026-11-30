import api from '@/utils/api';

export type AppUsageScreen = {
  route: string;
  opens: number;
  totalSeconds: number;
  medianSeconds: number;
  members: number;
  desktopOpens: number;
  classicOpens: number;
  desktopShare: number;
  desktopSeconds: number;
  lastSeenAt: string | null;
  /** Opens per day, one number per entry of `days`. */
  daily: number[];
};

export type AppUsageMember = {
  userId: string;
  name: string;
  role: string;
  opens: number;
  totalSeconds: number;
  screens: number;
  desktopOpens: number;
  lastSeenAt: string | null;
};

export type AppUsageSummary = {
  from: string;
  to: string;
  days: string[];
  totals: { opens: number; totalSeconds: number; desktopOpens: number; screens: number; members: number; desktopShare: number };
  screens: AppUsageScreen[];
  /** Opened before the range (same filters) but not inside it. */
  notInRange: { route: string; lastSeenAt: string | null }[];
  members: AppUsageMember[];
  filter: { role: string | null; userId: string | null; shell: string | null };
};

export type AppUsageFilter = { from?: string; to?: string; role?: string; userId?: string; shell?: string };

export const APP_USAGE_KEY = ['app-usage'];

export const appUsageService = {
  summary: (filter: AppUsageFilter) => {
    const params = Object.fromEntries(Object.entries(filter).filter(([, v]) => !!v));
    return api.get<AppUsageSummary>('/screen-views/summary', params);
  },
};
