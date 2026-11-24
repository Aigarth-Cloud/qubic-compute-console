import { jsonOk, withErrorHandling } from '@/lib/api';
import { createRental, cancelRental } from '@/lib/services/rental';
import { assertTrustedRequest } from '@/lib/security';
import { readState } from '@/lib/store';
import { cancelRentalSchema, createRentalSchema, parseBody } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Every rental this console knows about. */
export const GET = withErrorHandling(async () => {
  const state = readState();
  return jsonOk({ sessions: state.sessions.slice().reverse(), workers: state.workers });
});

/**
 * Rent a machine.
 *
 * Requires `approved: true` in the body: the UI only sends that after the
 * operator has seen the real price and confirmed the spend.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, createRentalSchema);
  const result = await createRental(input);
  return jsonOk(result, 201);
});

/** Cancel a rental (and optionally stop its miner first). */
export const DELETE = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, cancelRentalSchema);
  const result = await cancelRental(input);
  return jsonOk(result);
});
