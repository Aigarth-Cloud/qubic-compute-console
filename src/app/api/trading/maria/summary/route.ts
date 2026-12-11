import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { parseMariaAccuracy, parseMariaCall, parseMariaConfidence, readMariaFeed } from '@/lib/trading/maria';

export const dynamic = 'force-dynamic';

/** Public source data for the Core and Advanced dashboard cards. */
export const GET = withErrorHandling(async () => {
  if (process.env.QRC_SURFACE && process.env.QRC_SURFACE !== 'core' && process.env.QRC_SURFACE !== 'advanced') return jsonError('Maria is unavailable on this surface.', 404);
  const now = Date.now();
  const feed = await readMariaFeed();
  const call = parseMariaCall(feed, now);
  return jsonOk({
    call: call ? { hour: call.hour, side: call.side } : null,
    accuracy: parseMariaAccuracy(feed),
    confidence: parseMariaConfidence(feed, call),
    observedAt: now,
  });
});
