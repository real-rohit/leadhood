import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** G10.5: blog post previews — never indexed, never followed. */
export const metadata: Metadata = {
  title: { absolute: 'Post preview' },
  robots: { index: false, follow: false },
};

export default function BlogPreviewLayout({ children }: { children: ReactNode }) {
  return children;
}
