import type { MetadataRoute } from 'next'
import { PLATFORM } from '@/lib/api.ts'

/** Lets the platform be added to a phone's home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return { name: PLATFORM, short_name: PLATFORM.slice(0, 30), start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#1e1b4b',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }, { src: '/apple-icon.png', sizes: '512x512', type: 'image/png' }] }
}
