import { jsonOk, withErrorHandling } from '@/lib/api';
import { readQubicDepth } from '@/lib/trading/qubicDepth';

export const dynamic = 'force-dynamic';
export const GET = withErrorHandling(async () => jsonOk(await readQubicDepth()));
