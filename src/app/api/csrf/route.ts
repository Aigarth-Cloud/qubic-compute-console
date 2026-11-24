import { withErrorHandling, jsonOk } from '@/lib/api';
import { assertTrustedRequest } from '@/lib/security';

/**
 * Issues a CSRF token cookie when the console is first opened.
 *
 * The cookie is deliberately readable by the browser's JavaScript: the
 * double-submit pattern requires the page to copy the cookie value into a
 * request header, which a cross-site attacker cannot do.
 */
export const dynamic = 'force-dynamic';

export const GET = withErrorHandling(async (request: Request) => {
  const { readCookie, CSRF_COOKIE, newCsrfToken } = await import('@/lib/security');
  const existing = readCookie(request.headers.get('cookie'), CSRF_COOKIE);
  const token = existing ?? newCsrfToken();

  const response = jsonOk({ token, configured: true });
  if (!existing) {
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: false,
      sameSite: 'strict',
      path: '/',
      secure: false,
      maxAge: 60 * 60 * 12,
    });
  }
  return response;
});

export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  return jsonOk({ ok: true });
});
