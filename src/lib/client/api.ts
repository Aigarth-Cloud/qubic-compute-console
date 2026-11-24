'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Browser-side API client.
 *
 * Mutations carry the double-submit CSRF token that the server issued in a
 * cookie. The token is read from `document.cookie` on demand - it is
 * deliberately not `httpOnly`, because the browser has to copy it into a
 * request header.
 */

const CSRF_COOKIE = 'qrc_csrf';

export function readCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === CSRF_COOKIE) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

export class ApiRequestError extends Error {
  readonly status: number;
  readonly issues?: Array<{ path: string; message: string }>;

  constructor(message: string, status: number, issues?: Array<{ path: string; message: string }>) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.issues = issues;
  }
}

async function ensureCsrfCookie(): Promise<string | null> {
  let token = readCsrfToken();
  if (token) return token;
  try {
    const response = await fetch('/api/csrf', { cache: 'no-store' });
    const body = (await response.json()) as { token?: string };
    token = body.token ?? null;
  } catch {
    token = null;
  }
  return token;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit & { json?: unknown } = {},
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);

  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const token = await ensureCsrfCookie();
    if (token) headers.set('X-QRC-Token', token);
  }

  const response = await fetch(path, { ...init, method, headers, body, cache: 'no-store' });

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { error: text.slice(0, 300) };
    }
  }

  if (!response.ok) {
    const errorPayload = (payload ?? {}) as {
      error?: string;
      issues?: Array<{ path: string; message: string }>;
    };
    throw new ApiRequestError(
      errorPayload.error ?? `Request failed with HTTP ${response.status}.`,
      response.status,
      errorPayload.issues,
    );
  }

  return payload as T;
}

export interface UseApiResult<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refreshing: boolean;
  reload: () => Promise<void>;
}

/**
 * Fetch JSON on mount and on an interval.
 *
 * `intervalMs` of 0 disables polling. The hook never throws: failures land in
 * `error` so the page can show the message without an error boundary.
 */
export function useApi<T>(
  path: string | null,
  options: { intervalMs?: number; enabled?: boolean } = {},
): UseApiResult<T> {
  const { intervalMs = 0, enabled = true } = options;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path) && enabled);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(
    async (isRefresh: boolean) => {
      if (!path || !enabled) return;
      if (isRefresh) setRefreshing(true);
      try {
        const result = await apiFetch<T>(path);
        if (!mounted.current) return;
        setData(result);
        setError(null);
      } catch (caught) {
        if (!mounted.current) return;
        setError((caught as Error).message);
      } finally {
        if (!mounted.current) return;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [path, enabled],
  );

  useEffect(() => {
    if (!path || !enabled) {
      setLoading(false);
      return;
    }
    void load(false);
  }, [path, enabled, load]);

  useEffect(() => {
    if (!intervalMs || !path || !enabled) return;
    const timer = setInterval(() => void load(true), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, path, enabled, load]);

  const reload = useCallback(async () => {
    await load(true);
  }, [load]);

  return { data, error, loading, refreshing, reload };
}

/**
 * Format a USD amount for display.
 *
 * Cents are shown for anything worth a cent, and only an amount smaller than a
 * cent is shown to four decimals - so a real amount never reads as `$0.00`.
 * The threshold used to be a whole dollar, which made a column of figures
 * read as `$1.28, $1.19, $0.9567` because some of them were under a dollar
 * and some were not.
 */
export function usd(value: number | undefined | null, digits = 2): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '-';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1000) return `${sign}$${abs.toFixed(0)}`;
  if (abs >= 0.01) return `${sign}$${abs.toFixed(digits)}`;
  if (abs === 0) return '$0.00';
  return `${sign}$${abs.toFixed(Math.max(4, digits + 2))}`;
}

/**
 * Format a sub-cent USD price (the QUBIC price is around $0.0000004).
 * Picks enough decimals to be readable without falling back to exponential
 * notation.
 */
export function usdTiny(value: number | undefined | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '-';
  if (value === 0) return '$0.00000000';
  const decimals = Math.min(12, Math.max(2, Math.ceil(-Math.log10(Math.abs(value))) + 2));
  return `$${value.toFixed(decimals)}`;
}

/** Format a compact number (hash rates, SOL counts). */
export function compact(value: number | undefined | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '-';
  const abs = Math.abs(value);
  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  if (abs >= 1) return value.toFixed(2);
  return value.toFixed(4);
}

/** Relative time, e.g. "2m ago". */
export function relativeTime(timestamp: number | undefined | null): string {
  if (!timestamp) return '-';
  const delta = Date.now() - timestamp;
  if (delta < 0) return 'just now';
  const seconds = Math.floor(delta / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

/** Duration between two epoch-millisecond timestamps. */
export function duration(from: number | undefined, to = Date.now()): string {
  if (!from) return '-';
  const seconds = Math.max(0, Math.floor((to - from) / 1000));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
}

/**
 * Describe the CPU on a rental.
 *
 * Clore publishes the exact model and the physical-core / thread split in the
 * listing specs - "AMD Ryzen 9 5950X 16-Core Processor" and "16/32" - so the
 * machine can be identified without logging into it. The miner adds what it
 * actually detected on the box: which instruction set the CPU trainer can
 * use, which is what decides the hash rate.
 *
 * Clore's model strings carry noise that adds nothing - the core count is
 * already shown, and the trailing "Unknown CPU @ 3.2GHz" is the host's own
 * guess at the clock rather than part of the name.
 */
export function cpuLabel(
  specs?: { cpu?: string; cpus?: string } | null,
  environment?: { cpuCount?: number; avx512?: boolean; avx512vnni?: boolean; avx2?: boolean } | null,
): string {
  const parts: string[] = [];

  const model = specs?.cpu?.trim();
  if (model) {
    parts.push(
      model
        .replace(/\s+with\s+Radeon\s+Graphics/gi, '')
        .replace(/\s+Unknown CPU\s*(@\s*[\d.]+\s*GHz)?/gi, '')
        .replace(/\s+\d+-Cores?\b/gi, '')
        .replace(/\s+Processor\b/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim(),
    );
  }

  // Clore writes the split as "<physical cores>/<threads>".
  const split = specs?.cpus?.trim();
  if (split && /^\d+\/\d+$/.test(split)) {
    const [cores, threads] = split.split('/');
    parts.push(`${cores} cores / ${threads} threads`);
  } else if (environment?.cpuCount) {
    parts.push(`${environment.cpuCount} threads`);
  }

  if (environment?.avx512) {
    // AVX-512 without VNNI cannot run the Jetski AVX-512 trainer, so saying
    // only "AVX-512" overstates what the machine can actually do. An absent
    // flag means "not measured", not "known to be missing".
    parts.push(environment.avx512vnni === false ? 'AVX-512 (no VNNI)' : 'AVX-512');
  } else if (environment?.avx2) parts.push('AVX2');

  return parts.join(' · ') || '-';
}
