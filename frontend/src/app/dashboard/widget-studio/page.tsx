'use client';

import { WidgetStudio } from '@/components/custom-widgets/WidgetStudio';

/** Widget Studio (web page; the Desktop app opens the same page in a window). */
export default function WidgetStudioPage() {
  return (
    <div style={{ height: '100%', minHeight: 640 }}>
      <WidgetStudio />
    </div>
  );
}
