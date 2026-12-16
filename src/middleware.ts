import { NextResponse, type NextRequest } from 'next/server';

const PAGES = new Set(['/', '/wallets', '/marketplace', '/trading']);
const APIS = new Set([
  '/api/pool-wallet', '/api/marketplace', '/api/trading/maria',
  '/api/trading/maria/summary', '/api/trading/qubic-depth', '/api/trading/report-btc',
]);

export function middleware(request: NextRequest) {
  if (process.env.QRC_HOSTED_VIEW_ONLY !== '1') return NextResponse.next();
  const path = request.nextUrl.pathname;
  if (path.startsWith('/_next/') || path === '/favicon.ico' || path === '/support-qubic.svg') return NextResponse.next();
  if (!['GET', 'HEAD'].includes(request.method)) return new NextResponse('View only', { status: 405 });
  if (PAGES.has(path) || APIS.has(path)) return NextResponse.next();
  return new NextResponse('Not available in Core Basic Online', { status: 404 });
}
