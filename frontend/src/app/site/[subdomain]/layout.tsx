import type { ReactNode } from 'react';

/** Public org websites: no dashboard chrome; each page sets its own metadata. */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return children;
}
