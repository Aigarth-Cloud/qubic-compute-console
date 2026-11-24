import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { fetchWorkerLogs } from '@/lib/services/miner';

export const dynamic = 'force-dynamic';

/** Live log lines for one worker, read from the remote container. */
export const GET = withErrorHandling(async (request: Request) => {
  const url = new URL(request.url);
  const workerId = url.searchParams.get('workerId');
  if (!workerId) {
    return jsonError('A workerId is required.', 400);
  }
  const limit = Number(url.searchParams.get('limit') ?? 200);
  const lines = await fetchWorkerLogs(workerId, Number.isFinite(limit) ? limit : 200);
  return jsonOk({ workerId, lines });
});
