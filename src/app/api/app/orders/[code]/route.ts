import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { describeOrder } from '@/lib/app/describe';
import { findClientOrderByCode, markOrderSubmitted } from '@/lib/app/orders';
import { assertTrustedRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * The client's own order, looked up by the code they hold.
 *
 * The code is the credential: it is long, it is random, and it is never
 * guessed by the server. Anyone holding it can see that order and nothing
 * else.
 */
export const GET = withErrorHandling(async (request: Request) => {
  const code = decodeURIComponent(new URL(request.url).pathname.split('/').pop() ?? '');
  const order = findClientOrderByCode(code);
  if (!order) {
    return jsonError('No order matches that code.', 404);
  }
  return jsonOk({ order: describeOrder(order) });
});

/**
 * The client says the money has been sent.
 *
 * This only moves the order to "submitted". It does not confirm anything:
 * the operator still has to see the money on the chain before the share
 * starts.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);

  const code = decodeURIComponent(new URL(request.url).pathname.split('/').pop() ?? '');
  const order = findClientOrderByCode(code);
  if (!order) {
    return jsonError('No order matches that code.', 404);
  }
  if (order.status === 'awaiting_deposit') {
    const updated = markOrderSubmitted(code);
    return jsonOk({ order: updated ? describeOrder(updated) : null });
  }
  return jsonOk({ order: describeOrder(order) });
});
