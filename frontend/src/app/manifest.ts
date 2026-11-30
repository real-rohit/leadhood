import type { MetadataRoute } from 'next';
import { color } from '@/theme/tokens.generated';

/** Install / home-screen details for the web app (name, icons, colors). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Leadhood — AI employee for WhatsApp sales',
    short_name: 'Leadhood',
    description: 'AI-powered WhatsApp sales platform for Indian MSMEs.',
    start_url: '/dashboard',
    display: 'standalone',
    background_color: color.bg.page,
    theme_color: color.brand.logoBg,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
