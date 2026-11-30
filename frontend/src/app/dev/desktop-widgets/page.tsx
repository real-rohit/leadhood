import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { WidgetsStory } from '@/components/desktop/widgets/WidgetsStory';

// Story of the Desktop OS widgets for screenshots (mock `/api/**` with the Playwright fixtures in
// tests/desktop-os/fixtures/widgets). Not on prod unless NEXT_PUBLIC_DESKTOP_WIDGETS_STORY=1.
export const metadata = { title: 'Desktop widgets story', robots: { index: false, follow: false } };

export default function DesktopWidgetsStoryPage() {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_DESKTOP_WIDGETS_STORY !== '1') notFound();
  return (
    <Suspense>
      <WidgetsStory />
    </Suspense>
  );
}
