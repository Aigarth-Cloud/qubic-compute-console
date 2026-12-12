import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { observeMariaEntry, readMariaEntrySamples } from '@/lib/trading/mariaEntry';

export const dynamic = 'force-dynamic';

export const GET = withErrorHandling(async () => {
  if (process.env.QRC_SURFACE !== 'advanced' && process.env.QRC_SURFACE !== 'core') return jsonError('Maria entry watch is unavailable on this surface.', 404);
  // The background observer samples even when this page is closed. This also
  // starts it in custom servers where Next instrumentation did not run.
  await observeMariaEntry().catch(() => {});
  const now = Date.now();
  const hour = Math.floor(now / 3_600_000) * 3_600_000;
  return jsonOk({ hour, samples: readMariaEntrySamples(hour), intervalMs: 3 * 60_000, observedAt: now });
});
