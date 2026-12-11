import type { NextConfig } from 'next';
import { execFileSync } from 'node:child_process';

function buildRevision(): string {
  if (process.env.QRC_SURFACE === 'advanced' || process.env.QRC_SURFACE === 'reastudio') return '';
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 2000 }).trim(); }
  catch { return ''; }
}

const nextConfig: NextConfig = {
  distDir: '.next-core',
  reactStrictMode: true,
  env: { NEXT_PUBLIC_QRC_BUILD_SHA: buildRevision() },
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
