import crypto from 'node:crypto';

/**
 * Request protection for a local, single-operator console.
 *
 * The app binds to loopback, but a browser on the same machine could still be
 * tricked into POSTing to it. Three independent checks are applied to every
 * mutating request:
 *
 *   1. **Origin / Host match** - rejects requests the browser says came from
 *      another site.
 *   2. **Double-submit CSRF token** - a cookie is issued with the app, and the
 *      request must echo it in a header. A cross-site attacker can cause the
 *      cookie to be sent but cannot read it to set the header.
 *   3. **Content-Type check** - mutating endpoints only accept JSON, which
 *      forces a CORS preflight for any cross-origin attempt.
 *
 * None of this protects against another local process on the same machine.
 * That is the accepted trade-off for a single-user local tool; the real
 * protection for the API token is that it is encrypted at rest and never
 * leaves the server.
 */

export const CSRF_COOKIE = 'qrc_csrf';
export const CSRF_HEADER = 'x-qrc-token';

export class SecurityError extends Error {
  readonly status: number;
  constructor(message: string, status = 403) {
    super(message);
    this.name = 'SecurityError';
    this.status = status;
  }
}

/** Generate a fresh CSRF token. */
export function newCsrfToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

/**
 * The host the client actually asked for.
 *
 * The `Host` header is the authority here, not `request.url`: Next.js
 * reconstructs `request.url` from the server's own configuration, so it reads
 * `localhost:3000` even when the browser asked for `127.0.0.1:3000`.
 * Comparing against `request.url` would reject every legitimate request from
 * a browser that is not using the `localhost` name.
 */
function requestHost(request: Request): string | null {
  const hostHeader = request.headers.get('host');
  if (hostHeader) return hostHeader;

  try {
    return new URL(request.url).host;
  } catch {
    return null;
  }
}

/**
 * Verify that a mutating request came from this app.
 *
 * Throws `SecurityError` when anything does not line up.
 */
export function assertTrustedRequest(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;

  const host = requestHost(request);
  const origin = request.headers.get('origin');

  // A same-origin fetch from the browser always sends Origin for POST.
  // `null` origin means a sandboxed/file page - reject it.
  if (origin) {
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new SecurityError('Malformed Origin header.', 400);
    }
    if (host && originHost !== host) {
      throw new SecurityError(
        `Cross-origin request blocked (origin ${originHost} != host ${host}).`,
      );
    }
  } else {
    // No Origin header: only allow clients that also skip the cookie check
    // below, i.e. the console's own CLI. Browsers always send Origin on POST.
    const hasHeader = request.headers.get(CSRF_HEADER);
    if (!hasHeader) {
      throw new SecurityError('Missing Origin header on a mutating request.', 400);
    }
  }

  const cookieToken = readCookie(request.headers.get('cookie'), CSRF_COOKIE);
  const headerToken = request.headers.get(CSRF_HEADER);

  if (!cookieToken || !headerToken) {
    throw new SecurityError('Missing CSRF token.', 403);
  }
  if (!timingSafeEqual(cookieToken, headerToken)) {
    throw new SecurityError('CSRF token mismatch.', 403);
  }

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new SecurityError('Mutating requests must use application/json.', 415);
  }
}

/** Read one cookie value from a raw Cookie header. */
export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

/** Constant-time string comparison that tolerates length differences. */
export function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Still compare something of equal length to keep the timing profile flat.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
