'use client';

import { CalendarApp } from '@/components/calendar/CalendarApp';

/** The AI calendar: everything scheduled for the people (and AI employees) you can see. */
export default function CalendarPage() {
  return (
    <div
      style={{
        // A desktop window gives the page its full height (--vq-fill-h); the classic layout keeps
        // the browser height minus the header.
        height: 'var(--vq-fill-h, calc(100dvh - 120px))',
        minHeight: 420,
        border: '1px solid var(--color-border-default)',
        borderRadius: 8,
        overflow: 'hidden',
      }}
    >
      <CalendarApp />
    </div>
  );
}
