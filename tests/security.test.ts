import { describe, expect, it } from 'vitest';

import { assertTrustedRequest, newCsrfToken, readCookie, timingSafeEqual } from '@/lib/security';
import {
  createRentalSchema,
  deployMinerSchema,
  qubicAddressSchema,
  settingsSchema,
  setupSchema,
  workerAliasSchema,
} from '@/lib/validation';

function makeRequest(options: {
  method?: string;
  url?: string;
  origin?: string;
  cookie?: string;
  token?: string;
  contentType?: string;
  body?: string;
}): Request {
  const headers = new Headers();
  if (options.origin) headers.set('origin', options.origin);
  if (options.cookie) headers.set('cookie', options.cookie);
  if (options.token) headers.set('x-qrc-token', options.token);
  if (options.contentType) headers.set('content-type', options.contentType);
  return new Request(options.url ?? 'http://127.0.0.1:3000/api/rentals', {
    method: options.method ?? 'POST',
    headers,
    body: options.body,
  });
}

describe('csrf protection', () => {
  const token = 'test-token-value';

  it('accepts a same-origin request with a matching token', () => {
    const request = makeRequest({
      origin: 'http://127.0.0.1:3000',
      cookie: `qrc_csrf=${token}`,
      token,
      contentType: 'application/json',
      body: '{}',
    });
    expect(() => assertTrustedRequest(request)).not.toThrow();
  });

  it('rejects a cross-origin request', () => {
    const request = makeRequest({
      origin: 'http://evil.example',
      cookie: `qrc_csrf=${token}`,
      token,
      contentType: 'application/json',
      body: '{}',
    });
    expect(() => assertTrustedRequest(request)).toThrow(/Cross-origin/);
  });

  it('rejects a mismatched token', () => {
    const request = makeRequest({
      origin: 'http://127.0.0.1:3000',
      cookie: `qrc_csrf=${token}`,
      token: 'something-else',
      contentType: 'application/json',
      body: '{}',
    });
    expect(() => assertTrustedRequest(request)).toThrow(/CSRF token mismatch/);
  });

  it('rejects a request with no token at all', () => {
    const request = makeRequest({
      origin: 'http://127.0.0.1:3000',
      contentType: 'application/json',
      body: '{}',
    });
    expect(() => assertTrustedRequest(request)).toThrow(/Missing CSRF/);
  });

  it('rejects a form-encoded mutation', () => {
    const request = makeRequest({
      origin: 'http://127.0.0.1:3000',
      cookie: `qrc_csrf=${token}`,
      token,
      contentType: 'application/x-www-form-urlencoded',
      body: 'a=1',
    });
    expect(() => assertTrustedRequest(request)).toThrow(/application\/json/);
  });

  it('lets read-only requests through untouched', () => {
    const request = makeRequest({ method: 'GET', url: 'http://127.0.0.1:3000/api/dashboard' });
    expect(() => assertTrustedRequest(request)).not.toThrow();
  });

  it('matches the Origin against the Host header, not the server-side URL', () => {
    // Next.js rebuilds `request.url` from its own configuration, so on a
    // server reached at 127.0.0.1 the URL says "localhost" while the browser
    // sends Host and Origin for 127.0.0.1. Comparing against request.url
    // would reject every legitimate request.
    const headers = new Headers({
      origin: 'http://127.0.0.1:3000',
      host: '127.0.0.1:3000',
      cookie: `qrc_csrf=${token}`,
      'x-qrc-token': token,
      'content-type': 'application/json',
    });
    const request = new Request('http://localhost:3000/api/rentals', {
      method: 'POST',
      headers,
      body: '{}',
    });
    expect(() => assertTrustedRequest(request)).not.toThrow();
  });
});

describe('cookie helpers', () => {
  it('reads a cookie value', () => {
    expect(readCookie('a=1; qrc_csrf=abc; b=2', 'qrc_csrf')).toBe('abc');
    expect(readCookie(null, 'qrc_csrf')).toBeNull();
    expect(readCookie('a=1', 'qrc_csrf')).toBeNull();
  });

  it('compares in constant time without throwing on length mismatch', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
  });

  it('issues unique tokens', () => {
    expect(newCsrfToken()).not.toBe(newCsrfToken());
  });
});

describe('input validation', () => {
  it('accepts a plausible Qubic address', () => {
    expect(
      qubicAddressSchema.safeParse(
        'WDCGJPGSAIENFHGXNWSWFDRVFKHDLKQPHNYEVTFZFDDYYIPYHXPZNADDXSRB',
      ).success,
    ).toBe(true);
  });

  it('rejects a lowercase or short address', () => {
    expect(qubicAddressSchema.safeParse('abc').success).toBe(false);
    expect(
      qubicAddressSchema.safeParse(
        'wdcgjpgsaienfhgxnwswfrvfkhdlkqphnyevtfz fdd yyipyhxpznaddxsrb',
      ).success,
    ).toBe(false);
  });

  it('rejects a worker name that could break out of a shell argument', () => {
    expect(workerAliasSchema.safeParse('worker; rm -rf /').success).toBe(false);
    expect(workerAliasSchema.safeParse('qrc-42').success).toBe(true);
    expect(workerAliasSchema.safeParse('qrc.42_x').success).toBe(true);
  });

  it('requires an explicit approval on a rental', () => {
    const withoutApproval = createRentalSchema.safeParse({ serverId: 1 });
    expect(withoutApproval.success).toBe(false);

    const withApproval = createRentalSchema.safeParse({ serverId: 1, approved: true });
    expect(withApproval.success).toBe(true);
    if (withApproval.success) {
      expect(withApproval.data.type).toBe('on-demand');
    }
  });

  it('rejects unknown fields so nothing unexpected reaches the API', () => {
    const result = createRentalSchema.safeParse({ serverId: 1, approved: true, evil: 'x' });
    expect(result.success).toBe(false);
  });

  it('requires an explicit approval to deploy a miner', () => {
    expect(deployMinerSchema.safeParse({ orderId: 1 }).success).toBe(false);
    const ok = deployMinerSchema.safeParse({ orderId: 1, approved: true });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.mode).toBe('pplns');
      expect(ok.data.useGpu).toBeUndefined();
    }
  });

  it('validates the setup payload', () => {
    expect(
      setupSchema.safeParse({
        cloreApiKey: 'abcdefgh1234',
        qubicWallet: 'WDCGJPGSAIENFHGXNWSWFDRVFKHDLKQPHNYEVTFZFDDYYIPYHXPZNADDXSRB',
      }).success,
    ).toBe(true);
    expect(setupSchema.safeParse({ cloreApiKey: 'short' }).success).toBe(false);
  });

  it('bounds the poll interval', () => {
    expect(settingsSchema.safeParse({ pollIntervalMs: 1000 }).success).toBe(false);
    expect(settingsSchema.safeParse({ pollIntervalMs: 30000 }).success).toBe(true);
  });
});
