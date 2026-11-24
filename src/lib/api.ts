import { NextResponse } from 'next/server';

import { SecurityError } from './security';
import { ValidationError } from './validation';

/**
 * Shared helpers for the JSON API.
 *
 * Every mutating route returns a consistent error envelope so the UI can
 * always show a readable message instead of a stack trace.
 */

export interface ApiError {
  error: string;
  issues?: Array<{ path: string; message: string }>;
}

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data as unknown as Record<string, unknown>, { status });
}

export function jsonError(
  message: string,
  status = 400,
  issues?: Array<{ path: string; message: string }>,
): NextResponse {
  const body: ApiError = { error: message };
  if (issues?.length) body.issues = issues;
  return NextResponse.json(body, { status });
}

/** Wrap a route handler so every failure becomes a clean JSON response. */
export function withErrorHandling<Args extends unknown[]>(
  handler: (...args: Args) => Promise<NextResponse>,
): (...args: Args) => Promise<NextResponse> {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof ValidationError) {
        return jsonError(error.message, 422, error.issues);
      }
      if (error instanceof SecurityError) {
        return jsonError(error.message, error.status);
      }
      const status =
        typeof (error as { status?: number })?.status === 'number'
          ? ((error as { status?: number }).status as number)
          : 500;
      const message =
        error instanceof Error ? error.message : 'Something went wrong.';
      if (status >= 500) {
        console.error('[api]', error);
      }
      return jsonError(message, status);
    }
  };
}
