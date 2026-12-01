import api from '@/utils/api';

/** White-label CRM: the CRM on the business's own domain (Settings → App domain). */
export type AppDomainStatus = 'waiting_dns' | 'certificate' | 'live';

export interface AppDomainBrand {
  name?: string;
  primaryColor?: string;
  logoUrl?: string;
  faviconUrl?: string;
}

export interface AppDomain {
  domain: string | null;
  status: AppDomainStatus | null;
  problem: string | null;
  checkedAt: string | null;
  liveAt: string | null;
  url: string | null;
  dns: {
    apex: boolean;
    /** What the DNS provider calls "Name" or "Host": "@" or "crm". */
    host: string;
    cname: { name: string; value: string | null };
    a: { name: string; values: string[] };
    txt: { name: string; host: string; value: string };
  } | null;
  /** Where every app domain points (the Leadhood app address). */
  target: string | null;
  certificatesOn: boolean;
  /** What the owner saved (empty fields use the defaults). */
  brand: AppDomainBrand;
  /** What the login page shows (defaults filled in). */
  branding: { name: string; logoUrl: string | null; faviconUrl: string | null; primaryColor: string | null };
}

/** A branding change: a string sets a field, null clears it, a missing key keeps it. */
export type AppBrandInput = { [K in keyof AppDomainBrand]?: string | null };

export const APP_DOMAIN_KEY = ['app-domain'] as const;

export const AppDomainService = {
  get: () => api.get<AppDomain>('/organizations/me/app-domain'),
  set: (domain: string, brand: AppBrandInput = {}) => api.put<AppDomain>('/organizations/me/app-domain', { domain, ...brand }),
  setBrand: (brand: AppBrandInput) => api.patch<AppDomain>('/organizations/me/app-domain/brand', brand),
  check: () => api.post<AppDomain>('/organizations/me/app-domain/check', {}),
  remove: () => api.delete<AppDomain>('/organizations/me/app-domain'),
};
