import { NextResponse, type NextRequest } from 'next/server';

const HOSTED_PAGES = new Set(['/', '/wallets', '/marketplace', '/trading']);
const HOSTED_APIS = new Set(['/api/pool-wallet', '/api/marketplace', '/api/trading/maria', '/api/trading/maria/summary', '/api/trading/qubic-depth', '/api/trading/report-btc']);

const ADVANCED_ONLY_PATHS = [
  '/analytics',
  '/cluster',
  '/ai-studio',
  '/evolution-lab',
  '/clients',
  '/app/packages',
];

/** Keep only operator-research and client-management routes on Advanced. */
export function middleware(request: NextRequest) {
  if (process.env.QRC_HOSTED_VIEW_ONLY === '1') {
    const path = request.nextUrl.pathname;
    if (path.startsWith('/_next/') || path === '/favicon.ico' || path === '/support-qubic.svg') return NextResponse.next();
    if (!['GET', 'HEAD'].includes(request.method)) return new NextResponse('View only', { status: 405 });
    if (HOSTED_PAGES.has(path) || HOSTED_APIS.has(path)) return NextResponse.next();
    return new NextResponse('Not available in Core Basic Online', { status: 404 });
  }
  if (process.env.QRC_SURFACE === 'advanced' || process.env.QRC_SURFACE === 'reastudio') {
    return NextResponse.next();
  }

  const blocked = ADVANCED_ONLY_PATHS.some(
    (path) => request.nextUrl.pathname === path || request.nextUrl.pathname.startsWith(`${path}/`),
  );
  if (!blocked) return NextResponse.next();

  // Core still renders a few deep links into the advanced surface (for
  // example, the dashboard's Analytics actions). Send those clicks to the
  // surface that owns the route instead of bouncing the user back to the
  // dashboard with no explanation.
  const target = request.nextUrl.clone();
  // A manually started or recovered Advanced process may not have
  // QRC_SURFACE in its environment. Never redirect an advanced-only route to
  // the same port, or the browser will loop forever on localhost.
  if (target.port === request.nextUrl.port) return NextResponse.next();
  target.port = '3001';
  return NextResponse.redirect(target);
}

export const config = { matcher: ['/:path*'] };
