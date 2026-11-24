import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  distDir: '.next-core',
  reactStrictMode: true,
  // ssh2 is a native-ish node library: keep it out of the bundler.
  serverExternalPackages: ['ssh2'],
  eslint: {
    dirs: ['src'],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-DNS-Prefetch-Control', value: 'off' },
        ],
      },
    ];
  },
};

export default nextConfig;
