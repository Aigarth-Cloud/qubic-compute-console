import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { readReportBtc } from '@/lib/trading/qubicReportBtc';

export const dynamic = 'force-dynamic';

export const GET = withErrorHandling(async () => {
  if (process.env.QRC_SURFACE && process.env.QRC_SURFACE !== 'core' && process.env.QRC_SURFACE !== 'advanced') return jsonError('BTC comparison is unavailable on this surface.', 404);
  return jsonOk(await readReportBtc());
});
