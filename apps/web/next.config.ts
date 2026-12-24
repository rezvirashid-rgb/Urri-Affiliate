import type { NextConfig } from 'next'

const config: NextConfig = {
  transpilePackages: ['@app/domain'],
  poweredByHeader: false,
  headers: async () => [{
    source: '/:path*',
    headers: [
      { key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' },
      // Keeps private payment links out of other sites' logs.
      { key: 'Referrer-Policy', value: 'same-origin' },
    ],
  }],
}
export default config
