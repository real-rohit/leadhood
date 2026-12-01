import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { absoluteMediaUrl, fetchAppBranding, isVentaiqHost, serverApiBase } from '@/lib/app-host';

/**
 * White-label CRM: on a business's own app domain (crm.company.com) the tab shows its name and
 * favicon from the first byte, before the page's script runs.
 */
export async function generateMetadata(): Promise<Metadata> {
  const host = (await headers()).get('host') || '';
  if (isVentaiqHost(host)) return { title: 'Log in' };
  const branding = await fetchAppBranding(serverApiBase(), host);
  if (!branding) return { title: 'Log in' };
  const icon = absoluteMediaUrl(branding.faviconUrl, process.env.NEXT_PUBLIC_API_URL || serverApiBase());
  return {
    title: { absolute: `Log in | ${branding.name}` },
    applicationName: branding.name,
    ...(icon ? { icons: { icon: [{ url: icon }], apple: [{ url: icon }] } } : {}),
  };
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
