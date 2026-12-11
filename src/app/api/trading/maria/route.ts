import { jsonOk, withErrorHandling } from '@/lib/api';
import { assessMariaTicket, parseMariaAccuracy, parseMariaCall, parseMariaConfidence, parseMariaHistory, readMariaCandles, readMariaFeed } from '@/lib/trading/maria';

export const dynamic = 'force-dynamic';
export const GET = withErrorHandling(async () => {
  const now = Date.now();
  const [feed, candles] = await Promise.all([readMariaFeed(), readMariaCandles().catch(() => [])]);
  const ticket = assessMariaTicket(parseMariaCall(feed, now), null, null, now, 0);
  return jsonOk({ ...ticket, account: null, order: null, history: parseMariaHistory(feed, now), candles, accuracy: parseMariaAccuracy(feed), confidence: parseMariaConfidence(feed, ticket.call) });
});
