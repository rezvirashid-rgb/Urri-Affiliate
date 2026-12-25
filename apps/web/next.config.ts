import type { NextConfig } from 'next'

const config: NextConfig = {
  transpilePackages: ['@app/domain'],
  poweredByHeader: false,
  // Files are limited to 10 MB. The form around them needs a little more.
  experimental: { serverActions: { bodySizeLimit: '11mb' } },
  headers: async () => [{
    source: '/:path*',
    headers: [
      // Once a browser has used a secure connection here, it keeps doing so.
      { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
      { key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' },
      // Keeps private payment links out of other sites' logs.
      { key: 'Referrer-Policy', value: 'same-origin' },
    ],
  }],
}
export default config
