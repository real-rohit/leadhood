import { notFound } from 'next/navigation';
import { MenubarDemo } from '@/components/desktop/menubar/MenubarDemo';

// Fixture page for the Desktop OS menu bar (Playwright: tests/desktop-os/menubar.spec.ts).
// Not on prod unless NEXT_PUBLIC_DESKTOP_OS_DEMO=1 is set at build time.
export const metadata = { title: 'Desktop OS menu bar', robots: { index: false, follow: false } };

export default function DesktopOsMenubarDemoPage() {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_DESKTOP_OS_DEMO !== '1') notFound();
  return <MenubarDemo />;
}
